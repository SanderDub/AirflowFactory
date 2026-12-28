"""HTTP API, plus the built frontend when it is available."""

import os
from pathlib import Path
from typing import Any

from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import JSONResponse, PlainTextResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from .airflow_api import Airflow, AirflowError, Connection, Run, TaskData, TaskRun
from .catalog import ACTIVITY_TYPES
from .spec import Pipeline, PipelineId
from .store import NotOurFile, Store
from .validation import CheckResult, check


class PipelineSummary(BaseModel):
    id: str
    name: str
    published: bool


class Config(BaseModel):
    can_run: bool
    airflow_url: str | None  # for links in the browser


class StartRequest(BaseModel):
    parameters: dict[str, Any] = {}


class StartResult(BaseModel):
    """`run` is empty while Airflow has not read the published DAG yet; ask again."""

    run: Run | None = None


def create_app(
    store: Store,
    static_dir: Path | None = None,
    airflow: Airflow | None = None,
    airflow_public_url: str | None = None,
) -> FastAPI:
    app = FastAPI(title="AirflowFactory")

    def load(pipeline_id: str) -> Pipeline:
        pipeline = store.get(pipeline_id)
        if pipeline is None:
            raise HTTPException(404, "Pipeline niet gevonden.")
        return pipeline

    @app.get("/api/activity-types")
    def activity_types() -> list[dict[str, Any]]:
        return [a.public() for a in ACTIVITY_TYPES.values()]

    @app.get("/api/pipelines")
    def list_pipelines() -> list[PipelineSummary]:
        return [
            PipelineSummary(
                id=i, name=load(i).name or i, published=store.published_source(i) is not None
            )
            for i in store.list_ids()
        ]

    @app.get("/api/pipelines/{pipeline_id}")
    def get_pipeline(pipeline_id: PipelineId) -> Pipeline:
        return load(pipeline_id)

    @app.put("/api/pipelines/{pipeline_id}")
    def save_pipeline(pipeline_id: PipelineId, pipeline: Pipeline) -> Pipeline:
        """Save a draft. Drafts may be incomplete."""
        if pipeline.id != pipeline_id:
            raise HTTPException(400, "De ID in de URL en in de pipeline verschillen.")
        store.save(pipeline)
        return pipeline

    @app.delete("/api/pipelines/{pipeline_id}", status_code=204)
    def delete_pipeline(pipeline_id: PipelineId) -> None:
        load(pipeline_id)
        store.delete(pipeline_id)

    @app.post("/api/validate")
    def validate_pipeline(pipeline: Pipeline) -> CheckResult:
        return check(pipeline)

    @app.post("/api/pipelines/{pipeline_id}/publish")
    def publish_pipeline(pipeline_id: PipelineId) -> CheckResult:
        """Write the saved draft to the DAGs folder, if it is valid."""
        pipeline = load(pipeline_id)
        result = check(pipeline)
        if result.code is None:
            raise HTTPException(422, [i.model_dump() for i in result.issues])
        try:
            store.publish(pipeline_id, result.code)
        except NotOurFile as error:
            raise HTTPException(
                409, f"{error} bestaat al in de DAGs-map en is niet door deze app gemaakt."
            ) from error
        return result

    @app.exception_handler(AirflowError)
    def airflow_failed(_: Request, error: AirflowError) -> JSONResponse:
        return JSONResponse({"detail": str(error)}, 502)

    def connected() -> Airflow:
        if airflow is None:
            raise HTTPException(503, "Er is geen Airflow gekoppeld (AIRFLOWFACTORY_AIRFLOW_URL).")
        return airflow

    @app.get("/api/config")
    def config() -> Config:
        return Config(can_run=airflow is not None, airflow_url=airflow_public_url)

    @app.get("/api/connections")
    def list_connections() -> list[Connection]:
        return connected().connections()

    @app.get("/api/runs")
    def list_runs() -> list[Run]:
        published = [i for i in store.list_ids() if store.published_source(i) is not None]
        return connected().runs(published)

    @app.post("/api/pipelines/{pipeline_id}/runs")
    def start_run(pipeline_id: PipelineId, request: StartRequest) -> StartResult:
        """Start the published version of a pipeline."""
        source = store.published_source(pipeline_id)
        if source is None:
            raise HTTPException(409, "Publiceer de pipeline eerst.")
        if not connected().has_loaded(pipeline_id, source):
            if error := connected().import_error(f"{pipeline_id}.py"):
                raise HTTPException(409, f"Airflow kan de DAG niet laden: {error}")
            return StartResult()
        return StartResult(run=connected().start(pipeline_id, request.parameters))

    @app.get("/api/pipelines/{pipeline_id}/runs/{run_id:path}/tasks")
    def list_tasks(pipeline_id: PipelineId, run_id: str) -> list[TaskRun]:
        return connected().tasks(pipeline_id, run_id)

    @app.get("/api/pipelines/{pipeline_id}/runs/{run_id:path}/log")
    def task_log(
        pipeline_id: PipelineId, run_id: str, task_id: str, index: int = -1, attempt: int = 1
    ) -> PlainTextResponse:
        return PlainTextResponse(
            connected().log(pipeline_id, run_id, task_id, index, attempt)
        )

    @app.get("/api/pipelines/{pipeline_id}/runs/{run_id:path}/data")
    def task_data(
        pipeline_id: PipelineId, run_id: str, task_id: str, index: int = -1
    ) -> TaskData:
        return connected().data(pipeline_id, run_id, task_id, index)

    @app.post("/api/pipelines/{pipeline_id}/runs/{run_id:path}/cancel", status_code=204)
    def cancel_run(pipeline_id: PipelineId, run_id: str) -> None:
        connected().cancel(pipeline_id, run_id)

    @app.post("/api/pipelines/{pipeline_id}/runs/{run_id:path}/retry", status_code=204)
    def retry_run(pipeline_id: PipelineId, run_id: str) -> None:
        """Run the failed activities again, and everything after them."""
        connected().retry_failed(pipeline_id, run_id)

    @app.get("/api/pipelines/{pipeline_id}/runs/{run_id:path}")
    def get_run(pipeline_id: PipelineId, run_id: str) -> Run:
        return connected().run(pipeline_id, run_id)

    if static_dir and static_dir.is_dir():
        app.mount("/", StaticFiles(directory=static_dir, html=True))
    return app


def from_env() -> FastAPI:
    """Entry point: `uvicorn --factory airflowfactory.app:from_env`."""
    env = os.environ
    url = env.get("AIRFLOWFACTORY_AIRFLOW_URL")
    return create_app(
        Store(
            Path(env.get("AIRFLOWFACTORY_PIPELINES_DIR", "data/pipelines")),
            Path(env.get("AIRFLOWFACTORY_DAGS_DIR", "data/dags")),
        ),
        Path(env.get("AIRFLOWFACTORY_STATIC_DIR", "frontend/dist")),
        Airflow(
            url,
            env.get("AIRFLOWFACTORY_AIRFLOW_USERNAME", ""),
            env.get("AIRFLOWFACTORY_AIRFLOW_PASSWORD", ""),
        ) if url else None,
        env.get("AIRFLOWFACTORY_AIRFLOW_PUBLIC_URL") or url,
    )
