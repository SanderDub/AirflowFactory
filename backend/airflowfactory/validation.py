"""Semantic checks. An empty result means the pipeline can be published."""

import builtins
import keyword
import re
from typing import Any
from zoneinfo import ZoneInfo

from croniter import croniter
from pydantic import BaseModel

from .catalog import ACTIVITY_TYPES, FieldDef
from .pysource import indent_code
from .spec import Activity, Pipeline

SCHEDULE_PRESETS = {"@once", "@continuous", "@hourly", "@daily", "@weekly", "@monthly",
                    "@quarterly", "@yearly"}
# Task names become module-level variables in the DAG file, so they must not
# shadow what that file (or user code in it) relies on.
RESERVED = {*keyword.kwlist, *dir(builtins), "dag", "datetime", "timedelta", "context"}


class Issue(BaseModel):
    message: str
    activity_id: str | None = None
    field: str | None = None


def validate(pipeline: Pipeline) -> list[Issue]:
    issues = _check_settings(pipeline)
    if not pipeline.activities:
        issues.append(Issue(message="De pipeline heeft nog geen activiteiten."))
    names: set[str] = set()
    ids: set[str] = set()
    for activity in pipeline.activities:
        if activity.id in ids:
            issues.append(Issue(message=f"Dubbele activiteit-ID '{activity.id}'."))
        ids.add(activity.id)
        issues += _check_name(activity, names)
        names.add(activity.name)
        issues += _check_params(activity, pipeline.id)
    issues += _check_graph(pipeline, ids)
    return issues


def _check_settings(pipeline: Pipeline) -> list[Issue]:
    issues = []
    schedule = pipeline.schedule
    if schedule and schedule not in SCHEDULE_PRESETS:
        if len(schedule.split()) != 5 or not croniter.is_valid(schedule):
            issues.append(Issue(
                field="schedule",
                message=f"'{schedule}' is geen geldig schema; gebruik cron (0 6 * * *) of @daily.",
            ))
    if schedule == "@continuous" and pipeline.max_active_runs != 1:
        issues.append(Issue(field="max_active_runs",
                            message="@continuous staat maximaal 1 gelijktijdige run toe."))
    try:
        ZoneInfo(pipeline.timezone)
    except (KeyError, ValueError, OSError):
        issues.append(Issue(field="timezone",
                            message=f"Onbekende tijdzone '{pipeline.timezone}'."))
    if any(not key.strip() for key in pipeline.parameters):
        issues.append(Issue(field="parameters", message="Een parameter heeft geen naam."))
    if any(not tag.strip() or len(tag) > 100 for tag in pipeline.tags):
        issues.append(Issue(field="tags", message="Tags moeten 1 tot 100 tekens lang zijn."))
    return issues


def _check_name(activity: Activity, seen: set[str]) -> list[Issue]:
    name = activity.name
    if not re.fullmatch(r"[a-z][a-z0-9_]{0,99}", name):
        message = "Gebruik kleine letters, cijfers en _ en begin met een letter."
    elif name in RESERVED:
        message = f"'{name}' is een gereserveerde naam."
    elif name in seen:
        message = f"De naam '{name}' komt vaker voor."
    else:
        return []
    return [Issue(activity_id=activity.id, field="name", message=message)]


def _check_params(activity: Activity, pipeline_id: str) -> list[Issue]:
    definition = ACTIVITY_TYPES.get(activity.type)
    if definition is None:
        return [Issue(activity_id=activity.id,
                      message=f"Onbekend activiteittype '{activity.type}'.")]
    issues = []

    def add(message: str, field: str | None = None) -> None:
        issues.append(Issue(activity_id=activity.id, field=field, message=message))

    for unknown in activity.params.keys() - {f.name for f in definition.fields}:
        add(f"Onbekende instelling '{unknown}'.")
    values = definition.values(activity.params)
    for field in definition.fields:
        if message := _check_value(field, values[field.name]):
            add(message, field.name)
    if issues:
        return issues
    if activity.type == "python":
        try:
            compile(f"def f(**context):\n{indent_code(values['code'])}", "<activity>", "exec")
        except (SyntaxError, ValueError) as error:
            line = getattr(error, "lineno", None)
            add(f"Python-fout{f' bij regel {line}' if line else ''}: {error.args[0]}", "code")
    if activity.type == "pipeline" and values["pipeline"] == pipeline_id and values["wait"]:
        add("Een pipeline kan niet op zichzelf wachten.", "pipeline")
    return issues


def _check_value(field: FieldDef, value: Any) -> str | None:
    label = field.label
    if field.kind == "boolean":
        return None if isinstance(value, bool) else f"{label}: moet waar of onwaar zijn."
    if field.kind == "number":
        ok = isinstance(value, int) and not isinstance(value, bool) and 0 <= value <= 31_536_000
        return None if ok else f"{label}: moet een geheel getal van 0 of hoger zijn."
    if field.kind == "keyvalue":
        ok = isinstance(value, dict) and all(
            isinstance(k, str) and k.strip() and isinstance(v, str) for k, v in value.items()
        )
        return None if ok else f"{label}: elke regel heeft een naam nodig."
    if not isinstance(value, str):
        return f"{label}: moet tekst zijn."
    if field.required and not value.strip():
        return f"{label} is verplicht."
    if field.kind == "select" and value not in field.options:
        return f"{label}: '{value}' is geen geldige keuze."
    if field.kind == "pipeline" and not re.fullmatch(r"[\w.-]{1,250}", value):
        return f"{label}: '{value}' is geen geldige DAG-ID."
    return None


def _check_graph(pipeline: Pipeline, ids: set[str]) -> list[Issue]:
    issues = []
    incoming: dict[str, set[str]] = {i: set() for i in ids}
    conditions: dict[str, set[str]] = {i: set() for i in ids}
    for dep in pipeline.dependencies:
        if dep.source not in ids or dep.target not in ids:
            issues.append(Issue(message="Een verbinding verwijst naar een onbekende activiteit."))
            continue
        incoming[dep.target].add(dep.source)
        conditions[dep.target].add(dep.condition)
    # Airflow has one trigger rule per task, not one condition per edge.
    for activity_id, found in conditions.items():
        if len(found) > 1:
            issues.append(Issue(
                activity_id=activity_id,
                message="Alle inkomende verbindingen moeten dezelfde voorwaarde hebben: "
                        "Airflow kent één trigger rule per taak.",
            ))
    remaining = dict(incoming)
    while ready := [i for i, sources in remaining.items() if not sources & remaining.keys()]:
        for activity_id in ready:
            del remaining[activity_id]
    if remaining:
        names = sorted(a.name for a in pipeline.activities if a.id in remaining)
        issues.append(Issue(message=f"De verbindingen vormen een lus via: {', '.join(names)}."))
    return issues
