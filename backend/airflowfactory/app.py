"""HTTP API, plus the built frontend when it is available."""

import os
from pathlib import Path
from typing import Any

from fastapi import FastAPI, HTTPException
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from .catalog import ACTIVITY_TYPES
from .codegen import generate
from .spec import Pipeline, PipelineId
from .store import NotOurFile, Store
from .validation import Issue, validate


class PipelineSummary(BaseModel):
    id: str
    published: bool


class ValidationResult(BaseModel):
    issues: list[Issue]
    code: str | None = None


def create_app(store: Store, static_dir: Path | None = None) -> FastAPI:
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
            PipelineSummary(id=i, published=store.published_source(i) is not None)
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
    def validate_pipeline(pipeline: Pipeline) -> ValidationResult:
        issues = validate(pipeline)
        return ValidationResult(issues=issues, code=None if issues else generate(pipeline))

    @app.post("/api/pipelines/{pipeline_id}/publish")
    def publish_pipeline(pipeline_id: PipelineId) -> ValidationResult:
        """Write the saved draft to the DAGs folder, if it is valid."""
        pipeline = load(pipeline_id)
        if issues := validate(pipeline):
            raise HTTPException(422, [i.model_dump() for i in issues])
        source = generate(pipeline)
        try:
            store.publish(pipeline_id, source)
        except NotOurFile as error:
            raise HTTPException(
                409, f"{error} bestaat al in de DAGs-map en is niet door deze app gemaakt."
            ) from error
        return ValidationResult(issues=[], code=source)

    if static_dir and static_dir.is_dir():
        app.mount("/", StaticFiles(directory=static_dir, html=True))
    return app


def from_env() -> FastAPI:
    """Entry point: `uvicorn --factory airflowfactory.app:from_env`."""
    return create_app(
        Store(
            Path(os.environ.get("AIRFLOWFACTORY_PIPELINES_DIR", "data/pipelines")),
            Path(os.environ.get("AIRFLOWFACTORY_DAGS_DIR", "data/dags")),
        ),
        Path(os.environ.get("AIRFLOWFACTORY_STATIC_DIR", "frontend/dist")),
    )
