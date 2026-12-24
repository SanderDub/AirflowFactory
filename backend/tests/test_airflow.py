"""Loads and runs generated DAGs in a real Airflow. Skipped when it is not installed."""

import json
import os
import sqlite3
import subprocess
import sys
from pathlib import Path

import pytest

from airflowfactory.codegen import generate
from airflowfactory.validation import validate
from test_backend import act, pipe

pytest.importorskip("airflow")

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
        act("nb", "notebook", input="a.ipynb", output="b.ipynb", parameters={"n": "1"}),
        act("query", "sql", conn_id="db", sql="select 1\nfrom x"),
        act("models", "dbt"), act("code", "python"), act("shell"),
        act("child", "pipeline", pipeline="other", parameters={"x": "1"}),
        act("call", "http", conn_id="api", endpoint="/x", headers={"A": "b"}, body="{}"),
        act("pause", "wait"),
        id="all_types", schedule="0 6 * * *", tags=["t"], parameters={"env": "dev"},
        description="Test 'quotes'",
    ))
    script = (
        "from airflow.dag_processing.dagbag import DagBag; import sys\n"
        f"bag = DagBag({str(home / 'dags' / 'all_types.py')!r})\n"
        "assert not bag.import_errors, bag.import_errors\n"
        "assert len(bag.dags['all_types'].tasks) == 8\n"
    )
    result = subprocess.run([sys.executable, "-c", script], capture_output=True, text=True,
                            env={**os.environ, "AIRFLOW_HOME": str(home)})
    assert result.returncode == 0, result.stderr


def test_pipeline_runs(home):
    """SQL, notebook, Python and all three dependency conditions, for real."""
    database = home / "test.db"
    notebook = home / "in.ipynb"
    notebook.write_text(json.dumps(NOTEBOOK))
    append = "insert into log values ('{}')"
    write(home, pipe(
        act("create_table", "sql", conn_id="db", sql="create table log (name text)"),
        act("run_notebook", "notebook", input=str(notebook), output=str(home / "out.ipynb"),
            parameters={"n": "42"}),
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
