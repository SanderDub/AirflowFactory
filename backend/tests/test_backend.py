import json
import ast

import pytest
from fastapi.testclient import TestClient

from airflowfactory.app import create_app
from airflowfactory.catalog import ACTIVITY_TYPES
from airflowfactory.helpers import HELPERS
from airflowfactory.codegen import generate, version_line
from airflowfactory.naming import task_id
from airflowfactory.pysource import duration, literal, typed
from airflowfactory.spec import Pipeline
from airflowfactory.store import Store
from airflowfactory.validation import validate


def act(name, type="bash", /, **params):
    if type == "bash" and not params:
        params = {"command": "echo hi"}
    return {"id": name, "name": name, "type": type, "params": params}


def inside(name, container, branch, type="bash", /, **params):
    return act(name, type, **params) | {"parent": {"id": container, "branch": branch}}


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


@pytest.mark.parametrize("type_,text,expected", [
    ("int", "10", 10), ("float", "1.5", 1.5), ("bool", "True", True), ("string", "007", "007"),
    ("int", "{{ params.n }}", "{{ params.n }}"),
])
def test_typed(type_, text, expected):
    result = typed(type_, text)
    assert result == expected and type(result) is type(expected)


@pytest.mark.parametrize("name,expected", [
    ("Klanten opschonen", "klanten_opschonen"), ("Café (é)!", "cafe_e"), ("1e stap", "task_1e_stap"),
    ("print", "task_print"), ("DAG", "task_dag"), ("!!", ""),
])
def test_task_id(name, expected):
    assert task_id(name) == expected


def test_duration():
    assert [duration(s).code for s in (0, 30, 90, 120, 43200)] == [
        "timedelta(seconds=0)", "timedelta(seconds=30)", "timedelta(seconds=90)",
        "timedelta(minutes=2)", "timedelta(hours=12)",
    ]


def test_container_loop_is_reported():
    first = act("a", "if", expression="{{ x }}") | {"parent": {"id": "b", "branch": "true"}}
    second = act("b", "if", expression="{{ x }}") | {"parent": {"id": "a", "branch": "true"}}
    assert "rondverwijzen" in messages(pipe(first, second))


def test_branches_inside_a_foreach_guard_themselves():
    """Before Airflow 3.4 a branch operator does not skip anything in a mapped group."""
    condition = act("check", "if", expression="{{ item }}")
    outside = generate(pipe(condition, inside("yes", "check", "true")))
    assert "BranchPythonOperator" in outside and "_gate" not in outside

    code = generate(pipe(
        act("loop", "foreach", items="[true]"),
        inside("check", "loop", "body", "if", expression="{{ item }}"),
        inside("yes", "check", "true"),
    ))
    assert "BranchPythonOperator" not in code
    assert "return ['check__branch_1']" in code and "return ['check']" in code
    assert "check__condition >> check__branch_1" in code and "check__branch_1 >> yes" in code
    assert "check__condition >> yes" not in code and "check__branch_2" not in code


def test_expression_is_refused_where_airflow_does_not_render_it():
    call = act("a", "http", conn_id="{{ params.x }}", endpoint="/")
    assert "dynamische inhoud kan hier niet" in messages(pipe(call))


def test_inactive_container_leaves_out_its_activities():
    pipeline = pipe(act("a", "if") | {"active": False}, inside("b", "a", "true", "sql"))
    assert validate(pipeline) == []
    code = generate(pipeline)
    assert "a = EmptyOperator(" in code and "SQLExecute" not in code


def test_inactive_activity_is_empty_and_not_validated():
    broken = act("Oud script", "sql") | {"active": False, "retries": 3}
    assert validate(pipe(broken)) == []
    code = generate(pipe(broken))
    assert "EmptyOperator(" in code and "retries" not in code


def test_conditions_become_trigger_rules():
    code = generate(pipe(
        act("load"), act("ok"), act("alert"), act("cleanup"),
        deps=[("load", "ok", "success"), ("load", "alert", "failure"),
              ("load", "cleanup", "completion")],
    ))
    assert code.count("trigger_rule") == 2
    assert "trigger_rule='all_failed'" in code and "trigger_rule='none_skipped'" in code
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
    (pipe(act("!!")), "Geef een naam"),
    (pipe(act("Stap 1"), act("stap_1")), "vaker voor"),
    (pipe(act("a", "sql")), "SQL is verplicht"),
    (pipe(act("a", "nope")), "Onbekend activiteittype"),
    (pipe(act("a", "python", code="x = (")), "Python-fout"),
    (pipe(act("a", "wait", seconds="1")), "geheel getal"),
    (pipe(act("a"), end_date="2020-01-01"), "einddatum"),
    (pipe(act("a"), parameters=[{"name": "n", "type": "int", "value": "x"}]), "geen geldige waarde"),
    (pipe(act("a"), parameters=[{"name": "n", "type": "float", "value": "nan"}]), "geen geldige"),
    (pipe(act("a", "if", expression="{{ 1 > 0 }}")), "minstens één activiteit"),
    (pipe(act("a", "if", expression="true"), inside("b", "a", "true")), "Gebruik een expressie"),
    (pipe(act("a", "foreach", items="nl"), inside("b", "a", "body")), "gebruik een lijst"),
    (pipe(act("a", "foreach", items="[1]"), inside("b", "a", "true")), "onbekende container"),
    (pipe(act("a", "foreach", items="[1]"), inside("b", "a", "body"),
          act("c"), deps=[("c", "b", "success")]), "in of uit een container"),
    (pipe(act("a", "foreach", items="[1]"),
          inside("b", "a", "body", "foreach", items="[1]"), inside("c", "b", "body")),
     "niet in een andere ForEach"),
    (pipe(act("a", "bash", command="x", oops=1)), "Onbekende instelling"),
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
    assert client.get("/api/pipelines").json() == [{"id": "demo", "name": "demo", "published": True}]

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


def param(type_, value, name="p"):
    return {"name": name, "type": type_, "value": value}


@pytest.mark.parametrize("type_,value,ok", [
    ("array", '["nl", 1]', True), ("array", '{"a": 1}', False), ("array", "nl, be", False),
    ("object", '{"a": 1}', True), ("object", "[1]", False), ("array", "{{ params.x }}", True),
])
def test_array_and_object_parameters(type_, value, ok):
    issues = validate(pipe(act("nb", "notebook", input="a", output="b",
                               parameters=[param(type_, value)])))
    assert (issues == []) == ok


def helpers(*names):
    from decimal import Decimal

    from jinja2 import Environment, StrictUndefined
    from jinja2.nativetypes import NativeEnvironment

    scope = {"json": json, "StrictUndefined": StrictUndefined,
             "NativeEnvironment": NativeEnvironment, "Decimal": Decimal}
    for name in names:
        exec(HELPERS[name], scope)
    return scope, Environment()


@pytest.mark.parametrize("type_,value,expected", [
    ("int", 7, 7), ("int", "7", 7), ("int", 7.0, 7), ("int", 7.5, None), ("int", True, None),
    ("int", None, None), ("int", "x", None), ("float", 1, 1.0), ("float", "1.5", 1.5),
    ("bool", False, False), ("bool", "true", True), ("bool", 1, None), ("bool", "ja", None),
    ("array", [1, "a"], [1, "a"]), ("array", (1,), [1]), ("array", '["a", null]', ["a", None]),
    ("array", {"a": 1}, None), ("array", "x", None),
    ("object", {"a": [1]}, {"a": [1]}), ("object", '{"a": true}', {"a": True}),
    ("object", [["a", 1]], None),
])
def test_dynamic_parameters_keep_their_type(type_, value, expected):
    scope, jinja = helpers("_evaluate", "_convert", "_typed")
    render = scope["_typed"]({"p": "{{ x }}", "text": "{{ x }}", "fixed": 3}, {"p": type_})
    if expected is None:
        with pytest.raises(ValueError, match=f"'p' must be of type {type_}"):
            render({"x": value}, jinja)
    else:
        result = render({"x": value}, jinja)
        assert result == {"p": expected, "text": str(value), "fixed": 3}
        assert type(result["p"]) is type(expected)


def test_lookup_rejects_too_many_rows():
    scope, _ = helpers("_rows", "_first_row", "_all_rows")
    columns = [[("id", None), ("naam", None)]]
    assert scope["_all_rows"]([[(1, "a")]], columns) == [[{"id": 1, "naam": "a"}]]
    assert scope["_first_row"]([[]], columns) == [None]
    with pytest.raises(ValueError, match="more than 5000"):
        scope["_all_rows"]([[(1, "a")] * 5001], columns)


def test_only_needed_helpers_are_generated():
    code = generate(pipe(act("a", "http", conn_id="c", endpoint="/")))
    assert "def _body(" in code and "NativeEnvironment" not in code and "import json" not in code


def test_version_follows_the_content():
    first, same, other = (generate(pipe(act("a", command=c))) for c in ("x", "x", "y"))
    assert first == same
    assert version_line(first) and version_line(first) != version_line(other)


def case(key, value):
    return {"key": key, "value": value}


@pytest.mark.parametrize("cases,message", [
    ([case("a", "nl")], ""), ([], "1 tot en met 25"), ([case("a", "")], "waarde nodig"),
    ([case("a", "nl"), case("b", "nl")], "andere waarde"),
    ([case("a", "nl"), case("a", "be")], "opbouw"), ([case("default", "nl")], "opbouw"),
    ([case(["a"], "nl")], "opbouw"), ("nl", "opbouw"), ([{"key": "a"}], "opbouw"),
])
def test_switch_cases(cases, message):
    found = messages(pipe(act("s", "switch", expression="{{ ds }}", cases=cases),
                          inside("x", "s", "default")))
    assert message in found if message else found == ""


def test_switch_without_that_case():
    assert "onbekende container" in messages(pipe(
        act("s", "switch", expression="{{ ds }}", cases=[case("a", "nl")]), inside("x", "s", "b")))


@pytest.mark.parametrize("type_,value,ok", [
    ("string", "", True), ("int", "7", True), ("int", "x", False), ("array", "[1]", True),
    ("array", "1", False), ("int", "{{ params.x }}", True),
])
def test_variable_value(type_, value, ok):
    assert (messages(pipe(act("v", "variable", type=type_, value=value))) == "") == ok
