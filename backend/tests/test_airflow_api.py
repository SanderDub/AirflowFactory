import httpx
import pytest
from fastapi.testclient import TestClient

from airflowfactory.airflow_api import Airflow, format_log, merge_tasks, plain
from airflowfactory.app import create_app
from airflowfactory.codegen import version_line
from airflowfactory.store import Store
from test_backend import act, pipe, put


def instance(task_id, state, index=-1, start="2026-01-01T00:00:00Z", tries=1):
    return {"task_id": task_id, "map_index": index, "state": state, "start_date": start,
            "end_date": start, "try_number": tries, "task_display_name": task_id.split("__")[0]}


def states(*instances):
    return {(r.task_id, r.index): r.state for r in merge_tasks(list(instances))}


@pytest.mark.parametrize("entry,join,expected", [
    ("running", None, "running"),
    ("success", None, "running"),  # the activities inside are still busy
    ("success", "success", "success"),
    ("success", "upstream_failed", "failed"),  # something inside failed
    ("failed", "upstream_failed", "failed"),
    ("upstream_failed", "upstream_failed", "skipped"),  # never reached
    ("skipped", "skipped", "skipped"),
])
def test_container_state(entry, join, expected):
    assert states(instance("loop__items", entry), instance("loop__item", "success", 0),
                  instance("loop", join)) == {("loop", -1): expected}


def test_iterations_stay_separate():
    assert states(instance("a", "success", 0), instance("a", "failed", 1)) == {
        ("a", 0): "success", ("a", 1): "failed"}


def test_iterations_share_a_name():
    renamed = instance("load", "success", 0) | {"task_display_name": "Load it"}
    assert {r.name for r in merge_tasks([renamed, instance("load", "success", 1)])} == {"Load it"}


def test_format_log():
    text = format_log([
        {"event": "::group::x"}, "plain",
        {"timestamp": "2026-01-01T10:11:12Z", "level": "error", "event": "Task failed",
         "error_detail": [{"exc_type": "ValueError", "exc_value": "bad", "frames": []}]},
    ])
    assert text == "plain\n10:11:12 ERROR Task failed\nValueError: bad"


class FakeAirflow:
    """Accepts only the newest token, and knows the DAG once `doc` is set."""

    def __init__(self):
        self.logins, self.doc, self.calls, self.import_errors = 0, None, [], []

    def __call__(self, request):
        path = request.url.path
        self.calls.append((request.method, path))
        if path == "/auth/token":
            self.logins += 1
            return httpx.Response(201, json={"access_token": f"t{self.logins}"})
        if request.headers["Authorization"] != f"Bearer t{max(self.logins, 2)}":
            return httpx.Response(401, json={"detail": "expired"})
        if path.endswith("/details"):
            if self.doc is None:
                return httpx.Response(404, json={"detail": "unknown"})
            return httpx.Response(200, json={"doc_md": self.doc})
        if path.endswith("/importErrors"):
            return httpx.Response(200, json={"import_errors": self.import_errors})
        if path.endswith("/dagRuns"):
            return httpx.Response(200, json={
                "dag_run_id": "r1", "dag_id": "demo", "state": "queued", "run_type": "manual",
                "start_date": None, "queued_at": None, "end_date": None, "conf": {}})
        return httpx.Response(200, json={})


def test_start_waits_until_airflow_has_this_version(tmp_path):
    fake = FakeAirflow()
    airflow = Airflow("http://airflow", client=httpx.Client(transport=httpx.MockTransport(fake)))
    client = TestClient(create_app(Store(tmp_path / "p", tmp_path / "d"), airflow=airflow))
    url = "/api/pipelines/demo/runs"
    put(client, pipe(act("a")))
    assert client.post(url, json={}).status_code == 409  # not published
    client.post("/api/pipelines/demo/publish")

    assert client.post(url, json={}).json() == {"run": None}  # unknown to Airflow
    assert fake.logins == 2  # the first token had expired
    fake.doc = "Made with AirflowFactory, version 0123456789ab."
    assert client.post(url, json={}).json() == {"run": None}
    assert ("POST", "/api/v2/dags/demo/dagRuns") not in fake.calls

    fake.import_errors = [{"filename": "demo.py", "stack_trace": "Traceback\nImportError: x\n"}]
    assert "ImportError: x" in client.post(url, json={}).json()["detail"]

    fake.doc = version_line((tmp_path / "d" / "demo.py").read_text())
    assert client.post(url, json={}).json()["run"]["id"] == "r1"
    assert ("PATCH", "/api/v2/dags/demo") in fake.calls  # taken off pause


def test_without_airflow(tmp_path):
    client = TestClient(create_app(Store(tmp_path / "p", tmp_path / "d")))
    assert client.get("/api/config").json() == {"can_run": False, "airflow_url": None}
    assert client.get("/api/runs").status_code == 503


def test_unreachable_airflow(tmp_path):
    def refuse(request):
        raise httpx.ConnectError("refused")

    airflow = Airflow("http://airflow", client=httpx.Client(transport=httpx.MockTransport(refuse)))
    client = TestClient(create_app(Store(tmp_path / "p", tmp_path / "d"), airflow=airflow))
    put(client, pipe(act("a")))
    client.post("/api/pipelines/demo/publish")
    reply = client.get("/api/runs")
    assert reply.status_code == 502 and "niet bereikbaar" in reply.json()["detail"]


def test_plain_unwraps_stored_types():
    def wrapped(name, data):
        return {"__classname__": name, "__version__": 1, "__data__": data}

    assert plain([{"a": wrapped("decimal.Decimal", "1.50")},
                  wrapped("builtins.tuple", [1, wrapped("datetime.date", "2026-01-02")])]) == [
        {"a": "1.50"}, [1, "2026-01-02"]]


def test_connections_do_not_expose_credentials(tmp_path):
    def reply(request):
        if request.url.path == "/auth/token":
            return httpx.Response(201, json={"access_token": "t"})
        secret = {"password": "SECRET", "login": "SECRET", "host": "SECRET", "extra": "SECRET"}
        return httpx.Response(200, json={"total_entries": 2, "connections": [
            {"connection_id": "warehouse", "conn_type": "postgres", "description": None} | secret,
            {"connection_id": "api", "conn_type": "http", "description": "x"} | secret]})

    airflow = Airflow("http://airflow", client=httpx.Client(transport=httpx.MockTransport(reply)))
    client = TestClient(create_app(Store(tmp_path / "p", tmp_path / "d"), airflow=airflow))
    found = client.get("/api/connections")
    assert [c["id"] for c in found.json()] == ["api", "warehouse"]
    assert "SECRET" not in found.text
