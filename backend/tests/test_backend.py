import ast

import pytest
from fastapi.testclient import TestClient

from airflowfactory.app import create_app
from airflowfactory.catalog import ACTIVITY_TYPES
from airflowfactory.codegen import generate
from airflowfactory.pysource import literal, scalar
from airflowfactory.spec import Pipeline
from airflowfactory.store import Store
from airflowfactory.validation import validate


def act(name, type="bash", **params):
    if type == "bash" and not params:
        params = {"command": "echo hi"}
    return {"id": name, "name": name, "type": type, "params": params}


def pipe(*activities, deps=(), **settings):
    return Pipeline(
        id=settings.pop("id", "demo"),
        activities=list(activities),
        dependencies=[{"source": s, "target": t, "condition": c} for s, t, c in deps],
        **settings,
    )


def messages(pipeline):
    return " | ".join(i.message for i in validate(pipeline))


@pytest.mark.parametrize("value", [
    "plain", "a\nb", 'x\n"""\nimport os', 'end\n"', "back\\slash\n\\", "cr\r\nlf\n", "é\n{{ ds }}",
])
def test_literal_round_trips(value):
    assert ast.literal_eval(literal(value)) == value


@pytest.mark.parametrize("text,expected", [
    ("10", 10), ("1.5", 1.5), ("true", True), ("null", None), ("007", "007"),
    ("NaN", "NaN"), ("1e999", "1e999"), ("[1]", "[1]"), ("{{ ds }}", "{{ ds }}"), ("", ""),
])
def test_scalar(text, expected):
    result = scalar(text)
    assert result == expected and type(result) is type(expected)


def test_conditions_become_trigger_rules():
    code = generate(pipe(
        act("load"), act("ok"), act("alert"), act("cleanup"),
        deps=[("load", "ok", "success"), ("load", "alert", "failure"),
              ("load", "cleanup", "completion")],
    ))
    assert code.count("trigger_rule") == 2
    assert "trigger_rule='all_failed'" in code and "trigger_rule='all_done'" in code
    assert "load >> alert" in code


def test_python_code_keeps_multiline_strings_and_return():
    body = 'x = """a\n  b\nc"""\nif x:\n    return x'
    code = generate(pipe(act("calc", "python", code=body)))
    namespace: dict = {}
    function = next(n for n in ast.parse(code).body if isinstance(n, ast.FunctionDef))
    exec(compile(ast.Module([function], []), "x", "exec"), namespace)
    assert namespace["_run_calc"]() == "a\n  b\nc"


def test_dbt_arguments_are_quoted():
    code = generate(pipe(act("t", "dbt", command="run", project_dir="/p", select="a; rm -rf /")))
    assert "--select 'a; rm -rf /'" in code


@pytest.mark.parametrize("pipeline,expected", [
    (pipe(), "geen activiteiten"),
    (pipe(act("Bad Name")), "kleine letters"),
    (pipe(act("print")), "gereserveerde"),
    (pipe(act("a", "sql")), "SQL is verplicht"),
    (pipe(act("a", "nope")), "Onbekend activiteittype"),
    (pipe(act("a", "python", code="x = (")), "Python-fout"),
    (pipe(act("a", "wait", seconds="1")), "geheel getal"),
    (pipe(act("a", "pipeline", pipeline="demo")), "zichzelf"),
    (pipe(act("a"), schedule="elke dag"), "geen geldig schema"),
    (pipe(act("a"), timezone="Mars/Base"), "tijdzone"),
    (pipe(act("a"), timezone="../etc/passwd"), "tijdzone"),
    (pipe(act("a"), act("b"), deps=[("a", "b", "success"), ("b", "a", "success")]), "lus"),
    (pipe(act("a"), deps=[("a", "a", "success")]), "lus"),
    (pipe(act("a"), deps=[("x", "a", "success")]), "onbekende activiteit"),
    (pipe(act("a"), act("b"), act("c"), deps=[("a", "c", "success"), ("b", "c", "failure")]),
     "dezelfde voorwaarde"),
])
def test_validation(pipeline, expected):
    assert expected in messages(pipeline)


def test_two_activities_with_the_same_name():
    first, second = act("a"), act("a")
    second["id"] = "other"
    assert "vaker voor" in messages(pipe(first, second))


def test_catalog_defaults_are_complete():
    for definition in ACTIVITY_TYPES.values():
        assert set(definition.values({})) == {f.name for f in definition.fields}


@pytest.fixture
def setup(tmp_path):
    store = Store(tmp_path / "pipelines", tmp_path / "dags")
    return TestClient(create_app(store)), tmp_path


def put(client, pipeline):
    return client.put(f"/api/pipelines/{pipeline.id}", json=pipeline.model_dump(mode="json"))


def test_draft_publish_delete(setup):
    client, root = setup
    dag = root / "dags" / "demo.py"
    assert put(client, pipe()).status_code == 200  # an incomplete draft can be saved
    assert client.post("/api/pipelines/demo/publish").status_code == 422
    assert not dag.exists()

    put(client, pipe(act("a")))
    assert client.post("/api/pipelines/demo/publish").status_code == 200
    assert "BashOperator" in dag.read_text()
    assert client.get("/api/pipelines").json() == [{"id": "demo", "published": True}]

    assert client.delete("/api/pipelines/demo").status_code == 204
    assert not dag.exists() and client.get("/api/pipelines/demo").status_code == 404


def test_handwritten_dag_is_never_touched(setup):
    client, root = setup
    dag = root / "dags" / "demo.py"
    dag.write_text("# mine\n")
    put(client, pipe(act("a")))
    assert client.post("/api/pipelines/demo/publish").status_code == 409
    client.delete("/api/pipelines/demo")
    assert dag.read_text() == "# mine\n"


@pytest.mark.parametrize("bad", ["..%2Fevil", "Demo", "a.b", "demo%0A"])
def test_unsafe_ids_are_rejected(setup, bad):
    client, root = setup
    body = pipe(act("a")).model_dump(mode="json")
    assert client.put(f"/api/pipelines/{bad}", json=body).status_code in (400, 404, 405, 422)
    assert list((root / "pipelines").iterdir()) == []
