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

from .pysource import Raw, indent_code, scalars


class FieldDef(BaseModel):
    name: str
    label: str
    kind: Literal["text", "code", "boolean", "number", "keyvalue", "select", "pipeline"] = "text"
    required: bool = False
    default: Any = ""
    help: str = ""
    language: Literal["sql", "python", "text"] = "text"
    options: list[str] = []


@dataclass
class Rendered:
    """What an activity contributes to the DAG file."""

    operator: str
    module: str
    kwargs: dict[str, Any]
    preamble: str = ""  # module-level source, e.g. a callable


@dataclass(frozen=True)
class ActivityType:
    type: str
    label: str
    category: str
    icon: str
    color: str
    description: str
    provider: str
    render: Callable[[str, dict[str, Any]], Rendered]
    fields: list[FieldDef] = field(default_factory=list)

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
        }


STANDARD = "apache-airflow-providers-standard"
BASH_MODULE = "airflow.providers.standard.operators.bash"


def _notebook(name: str, p: dict[str, Any]) -> Rendered:
    kwargs = {"input_nb": p["input"], "output_nb": p["output"]}
    if p["parameters"]:
        kwargs["parameters"] = scalars(p["parameters"])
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
        kwargs["headers"] = dict(p["headers"])
    if p["body"]:
        kwargs["data"] = p["body"]
    return Rendered("HttpOperator", "airflow.providers.http.operators.http", kwargs)


def _pipeline(name: str, p: dict[str, Any]) -> Rendered:
    kwargs = {
        "trigger_dag_id": p["pipeline"],
        "wait_for_completion": bool(p["wait"]),
    }
    if p["wait"]:
        kwargs["poke_interval"] = 15
    if p["parameters"]:
        kwargs["conf"] = scalars(p["parameters"])
    return Rendered(
        "TriggerDagRunOperator", "airflow.providers.standard.operators.trigger_dagrun", kwargs
    )


def _wait(name: str, p: dict[str, Any]) -> Rendered:
    return Rendered(
        "WaitSensor",
        "airflow.providers.standard.sensors.time_delta",
        # Deferrable: waiting happens in the triggerer and holds no worker slot.
        {"time_to_wait": Raw(f"timedelta(seconds={int(p['seconds'])})"), "deferrable": True},
    )


_TYPED = "Getallen, true/false en null krijgen hun eigen type; de rest is tekst."

ACTIVITY_TYPES: dict[str, ActivityType] = {
    a.type: a
    for a in [
        ActivityType(
            "notebook", "Notebook", "Transformatie", "📓", "#e8710a",
            "Voert een Jupyter-notebook uit met Papermill.",
            "apache-airflow-providers-papermill", _notebook,
            [
                FieldDef(name="input", label="Notebook", required=True,
                         help="Pad of URL, bijv. /opt/airflow/notebooks/laden.ipynb"),
                FieldDef(name="output", label="Uitvoer", required=True,
                         help="Bijv. /opt/airflow/notebooks/out/laden_{{ ds }}.ipynb"),
                FieldDef(name="parameters", label="Parameters", kind="keyvalue", default={},
                         help=_TYPED),
                FieldDef(name="kernel", label="Kernel",
                         help="Leeg = de kernel uit het notebook"),
            ],
        ),
        ActivityType(
            "sql", "SQL", "Transformatie", "🛢️", "#0b6fc2",
            "Voert SQL uit op een Airflow-connectie (Postgres, Trino, DuckDB, ...).",
            "apache-airflow-providers-common-sql", _sql,
            [
                FieldDef(name="conn_id", label="Connectie-ID", required=True,
                         help="De naam van de connectie in Airflow"),
                FieldDef(name="sql", label="SQL", kind="code", language="sql", required=True),
                FieldDef(name="push_result", label="Resultaat doorgeven (XCom)", kind="boolean",
                         default=False, help="Alleen voor kleine resultaten"),
            ],
        ),
        ActivityType(
            "dbt", "dbt", "Transformatie", "🔶", "#d9480f",
            "Draait een dbt-commando; dbt moet op de worker staan.",
            STANDARD, _dbt,
            [
                FieldDef(name="command", label="Commando", kind="select", default="build",
                         required=True,
                         options=["build", "run", "test", "seed", "snapshot"]),
                FieldDef(name="project_dir", label="Projectmap", required=True,
                         default="/opt/airflow/dbt"),
                FieldDef(name="select", label="Selectie", help="Bijv. staging.klanten+"),
                FieldDef(name="target", label="Target"),
            ],
        ),
        ActivityType(
            "python", "Python", "Code", "🐍", "#2f7d4f",
            "Voert een stuk Python uit. `context` bevat de Airflow-context.",
            STANDARD, _python,
            [
                FieldDef(name="code", label="Code", kind="code", language="python", required=True,
                         default='print("Hallo vanuit", context["dag"].dag_id)',
                         help="De body van een functie; met return geef je een waarde door"),
            ],
        ),
        ActivityType(
            "bash", "Shell-script", "Code", "⌨️", "#495057",
            "Voert een shell-commando uit op de worker.",
            STANDARD, _bash,
            [FieldDef(name="command", label="Commando", kind="code", required=True)],
        ),
        ActivityType(
            "pipeline", "Pipeline uitvoeren", "Orkestratie", "🔗", "#7048e8",
            "Start een andere pipeline (DAG).",
            STANDARD, _pipeline,
            [
                FieldDef(name="pipeline", label="Pipeline", kind="pipeline", required=True,
                         help="Een pipeline uit deze app, of de DAG-ID van een andere DAG"),
                FieldDef(name="wait", label="Wachten tot deze klaar is", kind="boolean",
                         default=True),
                FieldDef(name="parameters", label="Parameters", kind="keyvalue", default={},
                         help=_TYPED),
            ],
        ),
        ActivityType(
            "http", "Web (HTTP)", "Orkestratie", "🌐", "#0c8599",
            "Roept een HTTP-endpoint aan via een Airflow-connectie.",
            "apache-airflow-providers-http", _http,
            [
                FieldDef(name="conn_id", label="Connectie-ID", required=True,
                         help="De connectie bevat host en inloggegevens"),
                FieldDef(name="method", label="Methode", kind="select", default="GET",
                         required=True, options=["GET", "POST", "PUT", "PATCH", "DELETE"]),
                FieldDef(name="endpoint", label="Endpoint", required=True,
                         help="Bijv. /api/v1/refresh"),
                FieldDef(name="headers", label="Headers", kind="keyvalue", default={}),
                FieldDef(name="body", label="Body", kind="code"),
            ],
        ),
        ActivityType(
            "wait", "Wachten", "Orkestratie", "⏱️", "#868e96",
            "Wacht een vaste tijd, zonder een worker bezet te houden.",
            STANDARD, _wait,
            [FieldDef(name="seconds", label="Seconden", kind="number", required=True,
                      default=60)],
        ),
    ]
}
