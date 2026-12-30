"""The activity catalog.

Adding an activity type means adding one `ActivityType` here: the frontend
builds the palette and the settings form from this catalog, and validation and
code generation use the same definition.
"""

import shlex
from collections.abc import Callable
from dataclasses import dataclass, field
from typing import Any, Literal

from pydantic import BaseModel

from .helpers import LOOKUP_LIMIT
from .pysource import Call, Raw, duration, indent_code, parameters, templated_parameters
from .spec import Activity


class FieldDef(BaseModel):
    name: str
    label: str
    kind: Literal["text", "code", "boolean", "number", "parameters", "headers", "select", "pipeline",
                  "connection", "cases"] = "text"
    required: bool = False
    default: Any = ""
    help: str = ""
    language: Literal["sql", "python", "text"] = "text"
    options: list[str] = []
    templated: bool = False  # does Airflow render Jinja templates in this field?
    advanced: bool = False


@dataclass
class Rendered:
    """What an activity contributes to the DAG file."""

    operator: str
    module: str
    kwargs: dict[str, Any]
    preamble: str = ""  # module-level source, e.g. a callable
    helpers: tuple[str, ...] = ()  # names of shared functions in `helpers.py`


@dataclass(frozen=True)
class ActivityType:
    type: str
    label: str
    category: str
    icon: str
    color: str
    description: str
    provider: str
    render: Callable[[str, dict[str, Any]], Rendered] | None  # None for containers
    fields: list[FieldDef] = field(default_factory=list)
    # Containers hold other activities; `codegen.py` knows how to build them.
    branches: dict[str, str] = field(default_factory=dict)
    # Whether later activities can use a result of this one.
    has_output: bool = False

    def values(self, params: dict[str, Any]) -> dict[str, Any]:
        return {f.name: params.get(f.name, f.default) for f in self.fields}

    def public(self) -> dict[str, Any]:
        return {
            "type": self.type,
            "label": self.label,
            "category": self.category,
            "icon": self.icon,
            "color": self.color,
            "description": self.description,
            "provider": self.provider,
            "fields": [f.model_dump() for f in self.fields],
            "has_output": self.has_output,
            "branches": [{"key": k, "label": v} for k, v in self.branches.items()],
        }


def check_cases(cases: Any) -> str | None:
    """What is wrong with the structure of the cases of a Switch, if anything."""
    if isinstance(cases, list) and all(
        isinstance(c, dict) and c.keys() == {"key", "value"}
        and all(isinstance(v, str) for v in c.values()) for c in cases
    ):
        keys = {c["key"] for c in cases} - {"default"}
        if len(keys) == len(cases):
            return None
    return "Cases: ongeldige opbouw."


def branches_of(activity: Activity) -> dict[str, str]:
    """The branches of a container, with their labels. A Switch has its own cases."""
    definition = ACTIVITY_TYPES.get(activity.type)
    if definition is None:
        return {}
    if activity.type != "switch" or check_cases(cases := activity.params.get("cases")):
        return definition.branches
    return {c["key"]: c["value"] for c in cases} | definition.branches


STANDARD = "apache-airflow-providers-standard"
BASH_MODULE = "airflow.providers.standard.operators.bash"


def _notebook(name: str, p: dict[str, Any]) -> Rendered:
    kwargs = {"input_nb": p["input"], "output_nb": p["output"]}
    if p["parameters"]:
        kwargs["parameters"] = templated_parameters(p["parameters"])
    if p["kernel"]:
        kwargs["kernel_name"] = p["kernel"]
    return Rendered(
        "PapermillOperator", "airflow.providers.papermill.operators.papermill", kwargs
    )


def _sql(name: str, p: dict[str, Any]) -> Rendered:
    kwargs = {"conn_id": p["conn_id"], "sql": p["sql"]}
    if not p["push_result"]:
        kwargs["do_xcom_push"] = False
    return Rendered(
        "SQLExecuteQueryOperator", "airflow.providers.common.sql.operators.sql", kwargs
    )


def _lookup(name: str, p: dict[str, Any]) -> Rendered:
    # One row more than allowed, to notice that there are too many.
    count = 1 if p["first_row"] else LOOKUP_LIMIT + 1
    return Rendered(
        "SQLExecuteQueryOperator", "airflow.providers.common.sql.operators.sql",
        {
            "conn_id": p["conn_id"], "sql": p["sql"],
            "handler": Raw(f"_fetch({count})"),
            "output_processor": Raw("_first_row" if p["first_row"] else "_all_rows"),
        },
        helpers=("_fetch", "_rows", "_first_row" if p["first_row"] else "_all_rows"),
    )


PYTHON_MODULE = "airflow.providers.standard.operators.python"


def _filter(name: str, p: dict[str, Any]) -> Rendered:
    call = Call("_filter", (p["items"],), {"condition": p["condition"]})
    return Rendered("PythonOperator", PYTHON_MODULE, {"python_callable": call}, helpers=("_filter",))


def _variable(name: str, p: dict[str, Any]) -> Rendered:
    call = Call("_variable", (p["value"], p["type"]))
    return Rendered(
        "PythonOperator", PYTHON_MODULE, {"python_callable": call}, helpers=("_variable",)
    )


def _fail(name: str, p: dict[str, Any]) -> Rendered:
    return Rendered(
        "PythonOperator", PYTHON_MODULE,
        {"python_callable": Raw("_fail"), "op_kwargs": {"message": p["message"]}},
        helpers=("_fail",),
    )


def _dbt(name: str, p: dict[str, Any]) -> Rendered:
    command = ["dbt", p["command"], "--project-dir", p["project_dir"]]
    for option, key in (("--select", "select"), ("--target", "target")):
        if p[key]:
            command += [option, p[key]]
    return Rendered("BashOperator", BASH_MODULE, {"bash_command": shlex.join(command)})


def _python(name: str, p: dict[str, Any]) -> Rendered:
    function = f"_run_{name}"
    return Rendered(
        "PythonOperator",
        "airflow.providers.standard.operators.python",
        {"python_callable": Raw(function)},
        preamble=f"def {function}(**context):\n{indent_code(p['code'].strip(chr(10)))}",
    )


def _bash(name: str, p: dict[str, Any]) -> Rendered:
    command = p["command"]
    # Airflow treats a value ending in .sh/.bash as a template file to load.
    if command.endswith((".sh", ".bash")):
        command += " "
    return Rendered("BashOperator", BASH_MODULE, {"bash_command": command})


def _http(name: str, p: dict[str, Any]) -> Rendered:
    kwargs = {"http_conn_id": p["conn_id"], "endpoint": p["endpoint"], "method": p["method"]}
    if p["headers"]:
        kwargs["headers"] = parameters(p["headers"])
    if p["body"]:
        kwargs["data"] = p["body"]
    kwargs["response_filter"] = Raw("_body")
    return Rendered(
        "HttpOperator", "airflow.providers.http.operators.http", kwargs, helpers=("_body",)
    )


def _pipeline(name: str, p: dict[str, Any]) -> Rendered:
    kwargs = {
        "trigger_dag_id": p["pipeline"],
        "wait_for_completion": bool(p["wait"]),
    }
    if p["wait"]:
        kwargs["poke_interval"] = 15
    if p["parameters"]:
        kwargs["conf"] = templated_parameters(p["parameters"])
    return Rendered(
        "TriggerDagRunOperator", "airflow.providers.standard.operators.trigger_dagrun", kwargs
    )


def _wait(name: str, p: dict[str, Any]) -> Rendered:
    return Rendered(
        "WaitSensor",
        "airflow.providers.standard.sensors.time_delta",
        # Deferrable: waiting happens in the triggerer and holds no worker slot.
        {"time_to_wait": duration(p["seconds"]), "deferrable": True},
    )


ACTIVITY_TYPES: dict[str, ActivityType] = {
    a.type: a
    for a in [
        ActivityType(
            "notebook", "Notebook", "Transformatie", "notebook", "#0f6cbd",
            "Voert een Jupyter-notebook uit met Papermill.",
            "apache-airflow-providers-papermill", _notebook,
            [
                FieldDef(name="input", label="Notebook", required=True, templated=True,
                         help="Pad of URL, bijv. /opt/airflow/notebooks/laden.ipynb"),
                FieldDef(name="output", label="Uitvoer", required=True, templated=True,
                         help="Bijv. /opt/airflow/notebooks/out/laden_{{ ds }}.ipynb"),
                FieldDef(name="parameters", label="Parameters", kind="parameters", default=[],
                         templated=True),
                FieldDef(name="kernel", label="Kernel", templated=True, advanced=True,
                         help="Leeg = de kernel uit het notebook"),
            ],
        ),
        ActivityType(
            "sql", "SQL-script", "Transformatie", "database", "#5c2e91",
            "Voert SQL uit op een Airflow-connectie (Postgres, Trino, DuckDB, ...).",
            "apache-airflow-providers-common-sql", _sql,
            [
                FieldDef(name="conn_id", label="Connectie", kind="connection", required=True,
                         templated=True, help="Een connectie uit Airflow"),
                FieldDef(name="sql", label="SQL", kind="code", language="sql", required=True, templated=True),
                FieldDef(name="push_result", label="Resultaat doorgeven", kind="boolean",
                         default=False,
                         help="Alleen voor kleine resultaten; met Lookup krijg je ook kolomnamen"),
            ],
            has_output=True,
        ),
        ActivityType(
            "lookup", "Lookup", "Orkestratie", "lookup", "#0f6cbd",
            "Leest een kleine tabel of lijst uit een database, om verderop te gebruiken.",
            "apache-airflow-providers-common-sql", _lookup,
            [
                FieldDef(name="conn_id", label="Connectie", kind="connection", required=True,
                         templated=True, help="Een connectie uit Airflow"),
                FieldDef(name="sql", label="Query", kind="code", language="sql", required=True,
                         templated=True),
                FieldDef(name="first_row", label="Alleen eerste rij", kind="boolean", default=True,
                         help=f"Uit = een lijst met alle rijen, bijv. voor ForEach "
                              f"(maximaal {LOOKUP_LIMIT})"),
            ],
            has_output=True,
        ),
        ActivityType(
            "dbt", "dbt", "Transformatie", "transform", "#d9480f",
            "Draait een dbt-commando; dbt moet op de worker staan.",
            STANDARD, _dbt,
            [
                FieldDef(name="command", label="Commando", kind="select", default="build",
                         required=True,
                         options=["build", "run", "test", "seed", "snapshot"]),
                FieldDef(name="project_dir", label="Projectmap", required=True, templated=True,
                         default="/opt/airflow/dbt"),
                FieldDef(name="select", label="Selectie", templated=True, help="Bijv. staging.klanten+"),
                FieldDef(name="target", label="Target", templated=True, advanced=True),
            ],
        ),
        ActivityType(
            "python", "Python", "Code", "python", "#2b6a99",
            "Voert een stuk Python uit. `context` bevat de Airflow-context.",
            STANDARD, _python,
            [
                FieldDef(name="code", label="Code", kind="code", language="python", required=True,
                         default='print("Hallo vanuit", context["dag"].dag_id)',
                         help="De body van een functie; met return geef je een waarde door"),
            ],
            has_output=True,
        ),
        ActivityType(
            "bash", "Shell-script", "Code", "terminal", "#424242",
            "Voert een shell-commando uit op de worker.",
            STANDARD, _bash,
            [FieldDef(name="command", label="Commando", kind="code", required=True, templated=True,
                      help="De laatste regel van de uitvoer wordt doorgegeven")],
            has_output=True,
        ),
        ActivityType(
            "pipeline", "Pipeline aanroepen", "Orkestratie", "pipeline", "#117865",
            "Start een andere pipeline (DAG).",
            STANDARD, _pipeline,
            [
                FieldDef(name="pipeline", label="Pipeline", kind="pipeline", required=True, templated=True,
                         help="Een pipeline uit deze app, of de DAG-ID van een andere DAG"),
                FieldDef(name="wait", label="Wachten tot deze klaar is", kind="boolean",
                         default=True),
                FieldDef(name="parameters", label="Parameters", kind="parameters", default=[],
                         templated=True),
            ],
        ),
        ActivityType(
            "http", "Web", "Orkestratie", "web", "#0078d4",
            "Roept een HTTP-endpoint aan via een Airflow-connectie.",
            "apache-airflow-providers-http", _http,
            [
                FieldDef(name="conn_id", label="Connectie", kind="connection", required=True,
                         help="De connectie bevat host en inloggegevens"),  # templated from Airflow 3.4
                FieldDef(name="method", label="Methode", kind="select", default="GET",
                         required=True, options=["GET", "POST", "PUT", "PATCH", "DELETE"]),
                FieldDef(name="endpoint", label="Endpoint", required=True, templated=True,
                         help="Bijv. /api/v1/refresh"),
                FieldDef(name="headers", label="Headers", kind="headers", default=[],
                         templated=True, advanced=True),
                FieldDef(name="body", label="Body", kind="code", templated=True, advanced=True),
            ],
            has_output=True,
        ),
        ActivityType(
            "wait", "Wachten", "Orkestratie", "wait", "#8a5a00",
            "Wacht een vaste tijd, zonder een worker bezet te houden.",
            STANDARD, _wait,
            [FieldDef(name="seconds", label="Seconden", kind="number", required=True,
                      default=60)],
        ),
        ActivityType(
            "foreach", "ForEach", "Iteratie en voorwaarden", "foreach", "#ca5010",
            "Voert activiteiten uit voor elk item in een lijst.",
            STANDARD, None,
            [
                FieldDef(name="items", label="Items", required=True, templated=True,
                         help='Een lijst zoals ["nl", "be"], of een expressie die een lijst '
                              "oplevert, zoals {{ params.landen }}"),
                FieldDef(name="sequential", label="Sequentieel", kind="boolean", default=False,
                         help="Voert elke activiteit voor één item tegelijk uit; de volgorde staat niet vast"),
                FieldDef(name="batch_count", label="Aantal tegelijk", kind="number", default=20,
                         help="Airflow begrenst per activiteit, niet per hele iteratie"),
            ],
            {"body": "Activiteiten"},
        ),
        ActivityType(
            "if", "If-voorwaarde", "Iteratie en voorwaarden", "if", "#8764b8",
            "Kiest op basis van een voorwaarde welke activiteiten worden uitgevoerd.",
            STANDARD, None,
            [
                FieldDef(name="expression", label="Expressie", required=True, templated=True,
                         help="Moet waar of onwaar opleveren, bijv. {{ params.dagen > 7 }}"),
            ],
            {"true": "Waar", "false": "Onwaar"},
        ),
        ActivityType(
            "switch", "Switch", "Iteratie en voorwaarden", "switch", "#8764b8",
            "Kiest op basis van een waarde welke activiteiten worden uitgevoerd.",
            STANDARD, None,
            [
                FieldDef(name="expression", label="Expressie", required=True, templated=True,
                         help="De waarde die met de cases wordt vergeleken, bijv. {{ params.land }}"),
                FieldDef(name="cases", label="Cases", kind="cases", required=True, default=[],
                         help="Past geen enkele case, dan wordt Standaard uitgevoerd"),
            ],
            {"default": "Standaard"},
        ),
        ActivityType(
            "filter", "Filter", "Iteratie en voorwaarden", "filter", "#ca5010",
            "Houdt van een lijst alleen de items over die aan een voorwaarde voldoen.",
            STANDARD, _filter,
            [
                FieldDef(name="items", label="Items", required=True, templated=True,
                         help="Een lijst, of een expressie die een lijst oplevert"),
                FieldDef(name="condition", label="Voorwaarde", required=True, templated=True,
                         help="Per item waar of onwaar, bijv. {{ item['aantal'] > 0 }}"),
            ],
            has_output=True,
        ),
        ActivityType(
            "variable", "Variabele", "Orkestratie", "variable", "#4f6bed",
            "Berekent één waarde, om verderop op meerdere plekken te gebruiken.",
            STANDARD, _variable,
            [
                FieldDef(name="type", label="Type", kind="select", default="string", required=True,
                         options=["string", "int", "float", "bool", "array", "object"]),
                FieldDef(name="value", label="Waarde", templated=True),
            ],
            has_output=True,
        ),
        ActivityType(
            "fail", "Fail", "Orkestratie", "fail", "#c50f1f",
            "Laat de pipeline mislukken met een eigen foutmelding.",
            STANDARD, _fail,
            [FieldDef(name="message", label="Foutmelding", required=True, templated=True)],
        ),
    ]
}
