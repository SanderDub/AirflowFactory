"""Starts and follows runs through the Airflow REST API (v2)."""

import json
import threading
from datetime import datetime, timezone
from typing import Any, Literal
from urllib.parse import quote

import httpx
from pydantic import BaseModel

from .codegen import version_line
from .naming import condition_id, items_id

# The many Airflow task states, reduced to what the editor shows.
TASK_STATES = {
    "success": "success",
    "failed": "failed",
    "upstream_failed": "skipped",  # never ran, because something before it failed
    "skipped": "skipped",
    "removed": "skipped",
    "running": "running",
    "deferred": "running",
    "restarting": "running",
    "up_for_retry": "retrying",
    "up_for_reschedule": "running",
    "queued": "queued",
    "scheduled": "queued",
}


MAX_OUTPUT = 1_000_000  # characters of JSON sent to the browser


class AirflowError(Exception):
    """Airflow could not be reached or refused the request."""


class Run(BaseModel):
    id: str
    pipeline_id: str
    state: Literal["queued", "running", "success", "failed"]
    trigger: Literal["manual", "scheduled"]
    start: datetime | None
    end: datetime | None
    parameters: dict[str, Any]


class TaskRun(BaseModel):
    task_id: str
    name: str
    index: int  # the ForEach iteration, or -1
    state: Literal["waiting", "queued", "running", "retrying", "success", "failed", "skipped"]
    start: datetime | None
    end: datetime | None
    log_task_id: str
    attempt: int


class TaskData(BaseModel):
    """What an activity received and returned."""

    input: dict[str, Any]
    output: Any
    has_output: bool
    too_large: bool = False  # `output` is left out


class Connection(BaseModel):
    """Only what is needed to choose one: no host, login or password."""

    id: str
    type: str
    description: str


class Airflow:
    def __init__(self, url: str, username: str = "", password: str = "",
                 client: httpx.Client | None = None) -> None:
        self.url = url.rstrip("/")
        self._credentials = {"username": username, "password": password}
        self._client = client or httpx.Client(timeout=20)
        self._token = ""
        self._lock = threading.Lock()

    def _login(self) -> str:
        # Without credentials, Airflow hands out a token only if it runs in
        # "everyone is admin" mode, as in compose.yaml.
        if self._credentials["username"]:
            reply = self._client.post(f"{self.url}/auth/token", json=self._credentials)
        else:
            reply = self._client.get(f"{self.url}/auth/token")
        if reply.is_error:
            raise AirflowError(f"Aanmelden bij Airflow is mislukt ({reply.status_code}).")
        return reply.json()["access_token"]

    def _request(self, method: str, path: list[str], missing_ok: bool = False,
                 **kwargs: Any) -> Any:
        url = f"{self.url}/api/v2/" + "/".join(quote(part, safe="~") for part in path)
        try:
            for attempt in range(2):
                with self._lock:
                    self._token = self._token or self._login()
                    token = self._token
                headers = {"Authorization": f"Bearer {token}", "Accept": "application/json"}
                reply = self._client.request(method, url, headers=headers, **kwargs)
                if reply.status_code != 401 or attempt:
                    break
                with self._lock:
                    self._token = ""  # expired
        except httpx.HTTPError as error:
            raise AirflowError("Airflow is niet bereikbaar.") from error
        if reply.status_code == 404 and missing_ok:
            return None
        if reply.is_error:
            try:
                detail = reply.json()["detail"]
            except (ValueError, KeyError, TypeError):
                detail = reply.reason_phrase
            raise AirflowError(f"Airflow weigert dit ({reply.status_code}): {detail}")
        return reply.json() if reply.content else None

    def has_loaded(self, dag_id: str, source: str) -> bool:
        """Would a run started now use exactly this version of the DAG?

        Comparing `dagSources` is not enough: Airflow updates the source at once, but
        the structure at most every `min_serialized_dag_update_interval` seconds.
        """
        version = version_line(source)
        if version is None:
            raise AirflowError("Publiceer de pipeline opnieuw; de DAG heeft nog geen versie.")
        found = self._request("GET", ["dags", dag_id, "details"], missing_ok=True)
        return bool(found) and version in (found["doc_md"] or "")

    def import_error(self, file_name: str) -> str | None:
        found = self._request("GET", ["importErrors"], params={"limit": 100})
        for error in found["import_errors"]:
            if error["filename"].rsplit("/", 1)[-1] == file_name:
                return error["stack_trace"].strip().splitlines()[-1]
        return None

    def start(self, dag_id: str, parameters: dict[str, Any]) -> Run:
        # A run of a paused DAG would stay queued forever.
        self._request("PATCH", ["dags", dag_id], json={"is_paused": False})
        return _run(self._request(
            "POST", ["dags", dag_id, "dagRuns"],
            json={"logical_date": None, "conf": parameters},
        ))

    def runs(self, dag_ids: list[str], limit: int = 100) -> list[Run]:
        if not dag_ids:
            return []
        found = self._request(
            "POST", ["dags", "~", "dagRuns", "list"],
            json={"dag_ids": dag_ids, "order_by": "-run_after", "page_limit": limit},
        )
        return [_run(r) for r in found["dag_runs"]]

    def run(self, dag_id: str, run_id: str) -> Run:
        return _run(self._request("GET", ["dags", dag_id, "dagRuns", run_id]))

    def tasks(self, dag_id: str, run_id: str) -> list[TaskRun]:
        instances: list[dict[str, Any]] = []
        while True:
            page = self._request(
                "GET", ["dags", dag_id, "dagRuns", run_id, "taskInstances"],
                params={"limit": 100, "offset": len(instances)},
            )
            instances += page["task_instances"]
            if not page["task_instances"] or len(instances) >= min(page["total_entries"], 2000):
                return merge_tasks(instances)

    def log(self, dag_id: str, run_id: str, task_id: str, index: int, attempt: int) -> str:
        found = self._request(
            "GET", ["dags", dag_id, "dagRuns", run_id, "taskInstances", task_id, "logs",
                    str(attempt)],
            params={"map_index": index, "full_content": True},
        )
        return format_log(found["content"])

    def data(self, dag_id: str, run_id: str, task_id: str, index: int) -> TaskData:
        task = ["dags", dag_id, "dagRuns", run_id, "taskInstances", task_id]
        found = self._request("GET", task if index < 0 else [*task, str(index)])
        fields = {k: v for k, v in (found.get("rendered_fields") or {}).items()
                  if v not in (None, "", [], {}, "[]", "{}")}
        entry = self._request(
            "GET", [*task, "xcomEntries", "return_value"], missing_ok=True,
            params={"map_index": index},
        )
        output = plain(parse(entry["value"])) if entry else None
        too_large = len(json.dumps(output)) > MAX_OUTPUT
        return TaskData(input=fields, output=None if too_large else output,
                        has_output=entry is not None, too_large=too_large)

    def connections(self) -> list[Connection]:
        found: list[dict[str, Any]] = []
        while True:
            page = self._request("GET", ["connections"],
                                 params={"limit": 100, "offset": len(found)})
            found += page["connections"]
            if not page["connections"] or len(found) >= page["total_entries"]:
                break
        return sorted(
            (Connection(id=c["connection_id"], type=c["conn_type"] or "",
                        description=c["description"] or "") for c in found),
            key=lambda c: c.id.lower(),
        )

    def cancel(self, dag_id: str, run_id: str) -> Run:
        return _run(self._request(
            "PATCH", ["dags", dag_id, "dagRuns", run_id], json={"state": "failed"}
        ))

    def retry_failed(self, dag_id: str, run_id: str) -> None:
        self._request(
            "POST", ["dags", dag_id, "dagRuns", run_id, "clear"],
            json={"dry_run": False, "only_failed": True},
        )


def _run(data: dict[str, Any]) -> Run:
    return Run(
        id=data["dag_run_id"],
        pipeline_id=data["dag_id"],
        state=data["state"],
        trigger="manual" if data["run_type"] == "manual" else "scheduled",
        start=data["start_date"] or data["queued_at"],
        end=data["end_date"],
        parameters=data["conf"] or {},
    )


def parse(stored: Any) -> Any:
    """Airflow returns a stored result as JSON text, or already parsed."""
    if isinstance(stored, str):
        try:
            return json.loads(stored)
        except ValueError:
            pass
    return stored


def plain(value: Any) -> Any:
    """Unwraps the types Airflow stores as `{"__classname__": ..., "__data__": ...}`."""
    if isinstance(value, dict):
        if "__classname__" in value:
            data = value.get("__data__")
            if value["__classname__"].endswith("datetime.datetime") and isinstance(data, dict):
                return datetime.fromtimestamp(data["timestamp"], timezone.utc).isoformat()
            return plain(data)
        return {k: plain(v) for k, v in value.items()}
    if isinstance(value, list):
        return [plain(v) for v in value]
    return value


def merge_tasks(instances: list[dict[str, Any]]) -> list[TaskRun]:
    """One row per activity: folds the helper tasks of a container into its own row."""
    by_key = {(i["task_id"], i["map_index"]): i for i in instances}
    # Airflow leaves the display name out for some iterations that it adds during the run.
    names = {i["task_id"]: i["task_display_name"] for i in instances
             if i["task_display_name"] != i["task_id"]}
    rows = []
    for (task_id, index), instance in by_key.items():
        if "__" in task_id:
            continue
        starts = [by_key.get((helper(task_id), index)) for helper in (condition_id, items_id)]
        entry = next((s for s in starts if s), None)
        state = TASK_STATES.get(instance["state"], "waiting")
        start, log_task = instance["start_date"], instance
        if entry:
            start = entry["start_date"] or start
            log_task = entry
            entry_state = TASK_STATES.get(entry["state"], "waiting")
            if instance["state"] == "upstream_failed":
                # The join was not reached: something inside failed, or before the container.
                state = "skipped" if entry["state"] == "upstream_failed" else "failed"
            elif state in ("waiting", "queued") and entry_state != "waiting":
                state = "running" if entry_state == "success" else entry_state
        rows.append(TaskRun(
            task_id=task_id,
            name=names.get(task_id, instance["task_display_name"]),
            index=index,
            state=state,
            start=start,
            end=instance["end_date"] if state in ("success", "failed", "skipped") else None,
            log_task_id=log_task["task_id"],
            attempt=max(1, log_task["try_number"]),
        ))
    return sorted(rows, key=lambda r: (r.start is None, r.start.timestamp() if r.start else 0,
                                       r.index))


def format_log(content: Any) -> str:
    """Airflow returns structured events, or plain text for older logs."""
    if isinstance(content, str):
        return content
    lines = []
    for entry in content or []:
        if isinstance(entry, str):
            lines.append(entry)
            continue
        event = str(entry.get("event", ""))
        if event.startswith("::"):  # markers for folding in the Airflow UI
            continue
        time = str(entry.get("timestamp") or "")[11:19]
        level = str(entry.get("level") or "").upper()
        lines.append(" ".join(part for part in (time, level, event) if part))
        for error in entry.get("error_detail") or []:
            lines.append(f"{error.get('exc_type')}: {error.get('exc_value')}")
            for frame in error.get("frames") or []:
                lines.append(f"  {frame.get('filename')}:{frame.get('lineno')} "
                             f"in {frame.get('name')}")
    return "\n".join(lines)

