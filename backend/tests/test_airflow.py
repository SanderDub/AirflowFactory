"""Loads and runs generated DAGs in a real Airflow. Skipped when it is not installed."""

import importlib
import json
import os
import sqlite3
import subprocess
import sys
import threading
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

import pytest

from airflowfactory.catalog import ACTIVITY_TYPES
from airflowfactory.codegen import generate
from airflowfactory.validation import validate
from test_backend import act, inside, pipe

pytest.importorskip("airflow")

INT = {"name": "n", "type": "int", "value": "42"}
NOTEBOOK = {
    "nbformat": 4, "nbformat_minor": 5,
    "metadata": {"kernelspec": {"name": "python3", "display_name": "py", "language": "python"}},
    "cells": [
        {"id": "p", "cell_type": "code", "metadata": {"tags": ["parameters"]}, "outputs": [],
         "execution_count": None, "source": "n = 1"},
        {"id": "c", "cell_type": "code", "metadata": {}, "outputs": [],
         "execution_count": None, "source": "assert n + 1 == 43"},
    ],
}


def airflow(home: Path, *args: str, **env: str) -> subprocess.CompletedProcess:
    return subprocess.run(
        [sys.executable, "-m", "airflow", *args], capture_output=True, text=True, timeout=300,
        env={**os.environ, "AIRFLOW_HOME": str(home), "AIRFLOW__CORE__LOAD_EXAMPLES": "False",
             "AIRFLOW__CORE__DAGS_FOLDER": str(home / "dags"), **env},
    )


@pytest.fixture(scope="module")
def home(tmp_path_factory):
    root = tmp_path_factory.mktemp("airflow")
    (root / "dags").mkdir()
    result = airflow(root, "db", "migrate")
    assert result.returncode == 0, result.stderr
    return root


def write(home: Path, pipeline) -> None:
    assert validate(pipeline) == []
    (home / "dags" / f"{pipeline.id}.py").write_text(generate(pipeline))


def test_every_activity_type_loads(home):
    write(home, pipe(
        act("nb", "notebook", input="a.ipynb", output="b.ipynb", parameters=[INT]),
        act("query", "sql", conn_id="db", sql="select 1\nfrom x"),
        act("rows", "lookup", conn_id="db", sql="select 1"),
        act("models", "dbt"), act("code", "python"), act("shell"),
        act("child", "pipeline", pipeline="other", parameters=[INT]),
        act("call", "http", conn_id="api", endpoint="/x", headers=[{"name": "A", "type": "string", "value": "b"}], body="{}"),
        act("Even pauze", "wait") | {"description": "x", "retries": 2, "timeout_seconds": 43200},
        act("Uit", "sql") | {"active": False},
        id="all_types", schedule="0 6 * * *", tags=["t"], parameters=[INT],
        description="Test 'quotes'", name="Alle typen", end_date="2030-12-31",
    ))
    script = (
        "from airflow.dag_processing.dagbag import DagBag; import sys\n"
        f"bag = DagBag({str(home / 'dags' / 'all_types.py')!r})\n"
        "assert not bag.import_errors, bag.import_errors\n"
        "assert len(bag.dags['all_types'].tasks) == 10\n"
    )
    result = subprocess.run([sys.executable, "-c", script], capture_output=True, text=True,
                            env={**os.environ, "AIRFLOW_HOME": str(home)})
    assert result.returncode == 0, result.stderr


def test_templated_flags_match_airflow():
    """The editor offers dynamic content only where Airflow renders templates."""
    for definition in ACTIVITY_TYPES.values():
        if definition.branches:
            continue  # containers evaluate their expressions in a helper function
        for field in definition.fields:
            # Give every field a recognisable value and see which argument it ends up in.
            sample = [INT] if field.kind in ("parameters", "headers") else "zzz"
            if field.kind in ("boolean", "number", "select") or field.language == "python":
                assert not field.templated
                continue
            rendered = definition.render("x", definition.values({}) | {
                "wait": True, "code": "pass", field.name: sample})
            operator = getattr(importlib.import_module(rendered.module), rendered.operator)
            used = [k for k, v in rendered.kwargs.items() if "zzz" in str(v) or v == {"n": 42}]
            assert used and field.templated == all(
                k in operator.template_fields for k in used), (definition.type, field.name)


def test_pipeline_runs(home):
    """SQL, notebook, Python and all three dependency conditions, for real."""
    database = home / "test.db"
    notebook = home / "in.ipynb"
    notebook.write_text(json.dumps(NOTEBOOK))
    append = "insert into log values ('{}')"
    write(home, pipe(
        act("create_table", "sql", conn_id="db", sql="create table log (name text)"),
        act("run_notebook", "notebook", input=str(notebook), output=str(home / "out.ipynb"),
            parameters=[INT]),
        act("breaks", "python", code='raise RuntimeError("expected")'),
        act("on_success", "sql", conn_id="db", sql=append.format("success")),
        act("on_failure", "sql", conn_id="db", sql=append.format("failure")),
        act("on_completion", "sql", conn_id="db", sql=append.format("completion")),
        act("not_needed", "sql", conn_id="db", sql=append.format("not_needed")),
        deps=[("create_table", "run_notebook", "success"), ("run_notebook", "breaks", "success"),
              ("breaks", "on_success", "success"), ("breaks", "on_failure", "failure"),
              ("on_failure", "on_completion", "completion"),
              ("on_completion", "not_needed", "failure")],
        id="full_run",
    ))
    result = airflow(home, "dags", "test", "full_run",
                     AIRFLOW_CONN_DB=json.dumps({"conn_type": "sqlite", "host": str(database)}))
    rows = [r[0] for r in sqlite3.connect(database).execute("select name from log")]
    assert rows == ["failure", "completion"], result.stdout[-3000:] + result.stderr[-3000:]


def test_containers_run(home):
    """ForEach with an If inside it, a failure path, and connections around them."""
    database = home / "containers.db"
    log = "insert into log values ('{}')"

    def sql(name, text=None):
        return {"name": name, "type": "sql", "params": {
            "conn_id": "db", "sql": log.format(text or name)}}

    write(home, pipe(
        act("create_table", "sql", conn_id="db", sql="create table log (name text)"),
        act("loop", "foreach", items="{{ params.countries.split(',') }}", batch_count=1),
        inside("shout", "loop", "body", "python", code="return item.upper()"),
        inside("check", "loop", "body", "if", expression="{{ item == 'nl' }}"),
        inside("yes", "check", "true") | sql("yes", "yes-{{ item }}"),
        inside("no", "check", "false") | sql("no", "no-{{ item }}"),
        # Must not run for nl: it sits in the branch that was not chosen.
        inside("no_after", "check", "false") | sql("no_after", "after-{{ item }}"),
        inside("done", "loop", "body")
        | sql("done", "done-{{ ti.xcom_pull(task_ids='shout', map_indexes=ti.map_index) }}"),
        act("after_loop", "sql", conn_id="db", sql=log.format("after_loop")),
        act("only_true", "if", expression="{{ params.countries == '' }}"),
        inside("never", "only_true", "true") | sql("never"),
        act("after_if", "sql", conn_id="db", sql=log.format("after_if")),
        act("broken_loop", "foreach", items="[0, 1]"),
        inside("divide", "broken_loop", "body", "python", code="return 1 / item"),
        act("on_error", "sql", conn_id="db", sql=log.format("on_error")),
        act("on_success", "sql", conn_id="db", sql=log.format("on_success")),
        deps=[("create_table", "loop", "success"), ("shout", "check", "success"),
              ("no", "no_after", "completion"), ("check", "done", "success"),
              ("loop", "after_loop", "success"), ("after_loop", "only_true", "success"),
              ("only_true", "after_if", "success"), ("after_if", "broken_loop", "success"),
              ("broken_loop", "on_error", "failure"), ("broken_loop", "on_success", "success")],
        parameters=[{"name": "countries", "type": "string", "value": "nl,be"}],
        id="containers",
    ))
    result = airflow(home, "dags", "test", "containers",
                     AIRFLOW_CONN_DB=json.dumps({"conn_type": "sqlite", "host": str(database)}))
    rows = sorted(r[0] for r in sqlite3.connect(database).execute("select name from log"))
    assert rows == sorted([
        "yes-nl", "no-be", "after-be", "done-NL", "done-BE", "after_loop", "after_if", "on_error",
    ]), result.stdout[-3000:] + result.stderr[-3000:]


class Api(BaseHTTPRequestHandler):
    def do_GET(self):
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.end_headers()
        self.wfile.write(b'{"data": [{"factor": 3}]}')

    def log_message(self, *_):
        pass


def test_output_is_passed_on(home):
    """Lookup and Web results reach later activities, with their types."""
    server = HTTPServer(("127.0.0.1", 0), Api)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    database = home / "output.db"
    with sqlite3.connect(database) as db:
        db.executescript("create table tables (name text, days int); create table log (line text);"
                         "insert into tables values ('orders', 7), ('customers', 30)")
    notebook = home / "types.ipynb"
    cells = [dict(NOTEBOOK["cells"][0], source="days = 0\nfactors = []\nname = 0"),
             dict(NOTEBOOK["cells"][1], source=(
                 "import sqlite3\n"
                 f"with sqlite3.connect({str(database)!r}, timeout=20) as db:\n"
                 "    db.execute('insert into log values (?)', (repr((days, factors, name)),))"))]
    notebook.write_text(json.dumps(NOTEBOOK | {"cells": cells}))

    write(home, pipe(
        act("tables", "lookup", conn_id="db", sql="select * from tables", first_row=False),
        act("biggest", "lookup", conn_id="db", sql="select max(days) as days from tables"),
        act("nothing", "lookup", conn_id="db", sql="select * from tables where days > 99"),
        act("api", "http", conn_id="api", endpoint="/x"),
        act("loop", "foreach", items="{{ ti.xcom_pull(task_ids='tables') }}", batch_count=1),
        inside("nb", "loop", "body", "notebook", input=str(notebook),
               output=str(home / "types_{{ item['name'] }}.ipynb"), parameters=[
                   {"name": "days", "type": "int", "value": "{{ item['days'] }}"},
                   {"name": "name", "type": "string", "value": "{{ item['name'] }}"},
                   {"name": "factors", "type": "array", "value":
                    "{{ ti.xcom_pull(task_ids='api')['data'] }}"}]),
        act("enough", "if", expression="{{ ti.xcom_pull(task_ids='biggest')['days'] > 7 "
                                       "and ti.xcom_pull(task_ids='nothing') is none }}"),
        inside("yes", "enough", "true", "sql", conn_id="db", sql="insert into log values ('yes')"),
        deps=[("tables", "biggest", "success"), ("biggest", "nothing", "success"),
              ("nothing", "api", "success"), ("api", "loop", "success"),
              ("loop", "enough", "success")],
        id="outputs",
    ))
    result = airflow(
        home, "dags", "test", "outputs", NO_PROXY="127.0.0.1", no_proxy="127.0.0.1",
        AIRFLOW_CONN_DB=json.dumps({"conn_type": "sqlite", "host": str(database)}),
        AIRFLOW_CONN_API=json.dumps({"conn_type": "http", "host": "http://127.0.0.1",
                                     "port": server.server_port}))
    server.shutdown()
    # Airflow does not promise an order between the iterations.
    rows = sorted(r[0] for r in sqlite3.connect(database).execute("select line from log"))
    assert rows == ["(30, [{'factor': 3}], 'customers')", "(7, [{'factor': 3}], 'orders')", "yes"], \
        result.stdout[-3000:] + result.stderr[-3000:]
