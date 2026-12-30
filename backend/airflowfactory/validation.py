"""Semantic checks. An empty result means the pipeline can be published."""

import ast
import re
from typing import Any
from zoneinfo import ZoneInfo

from croniter import croniter
from pydantic import BaseModel

from .catalog import ACTIVITY_TYPES, FieldDef, branches_of, check_cases
from .codegen import generate
from .naming import ancestors, is_enabled, task_id, task_ids
from .pysource import indent_code, typed
from .spec import Activity, Parameter, Pipeline

SCHEDULE_PRESETS = {"@once", "@continuous", "@hourly", "@daily", "@weekly", "@monthly",
                    "@quarterly", "@yearly"}

class Issue(BaseModel):
    message: str
    activity_id: str | None = None
    field: str | None = None


class CheckResult(BaseModel):
    issues: list[Issue]
    task_ids: dict[str, str]
    code: str | None  # the DAG source, when there are no issues


def check(pipeline: Pipeline) -> CheckResult:
    issues = validate(pipeline)
    return CheckResult(
        issues=issues,
        task_ids=task_ids(pipeline),
        code=None if issues else generate(pipeline),
    )


def validate(pipeline: Pipeline) -> list[Issue]:
    issues = _check_settings(pipeline)
    if not pipeline.activities:
        issues.append(Issue(message="De pipeline heeft nog geen activiteiten."))
    by_id = {a.id: a for a in pipeline.activities}
    names: set[str] = set()
    ids: set[str] = set()
    for activity in pipeline.activities:
        if activity.id in ids:
            issues.append(Issue(message=f"Dubbele activiteit-ID '{activity.id}'."))
        ids.add(activity.id)
        issues += _check_name(activity, names)
        names.add(task_id(activity.name))
        if is_enabled(activity, by_id):
            issues += _check_params(activity, pipeline.id)
    issues += _check_containers(pipeline)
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
    if pipeline.end_date and pipeline.end_date < pipeline.start_date:
        issues.append(Issue(field="end_date", message="De einddatum ligt voor de startdatum."))
    if message := _check_parameters([p.model_dump() for p in pipeline.parameters]):
        issues.append(Issue(field="parameters", message=f"Parameters: {message}"))
    if any(not tag.strip() or len(tag) > 100 for tag in pipeline.tags):
        issues.append(Issue(field="tags", message="Tags moeten 1 tot 100 tekens lang zijn."))
    return issues


def _check_name(activity: Activity, seen: set[str]) -> list[Issue]:
    derived = task_id(activity.name)
    if not derived:
        message = "Geef een naam met minstens één letter of cijfer."
    elif derived in seen:
        message = f"De naam '{activity.name}' (taak-ID {derived}) komt vaker voor."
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
    if activity.type in ("sql", "lookup") and values["sql"].strip().endswith(".sql"):
        add("Zet hier de SQL zelf neer, geen bestandsnaam.", "sql")
    if activity.type == "if" and "{{" not in values["expression"]:
        add("Gebruik een expressie, bijv. {{ params.dagen > 7 }}.", "expression")
    if activity.type == "filter" and "{{" not in values["condition"]:
        add("Gebruik een expressie, bijv. {{ item['aantal'] > 0 }}.", "condition")
    if activity.type == "variable":
        try:
            typed(values["type"], values["value"])
        except (KeyError, ValueError):
            add(f"Geen geldige waarde voor het type {values['type']}.", "value")
    if activity.type == "foreach":
        if not 1 <= values["batch_count"] <= 50:
            add("Aantal tegelijk: kies 1 tot en met 50.", "batch_count")
    if activity.type in ("foreach", "filter") and "{{" not in values["items"]:
        try:
            is_list = isinstance(ast.literal_eval(values["items"].strip()), list)
        except (SyntaxError, ValueError):
            is_list = False
        if not is_list:
            add('Items: gebruik een lijst zoals ["nl", "be"] of een expressie.', "items")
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
    if field.kind in ("parameters", "headers"):
        message = _check_parameters(value)
        return message and f"{label}: {message}"
    if field.kind == "cases":
        return _check_cases(value)
    if not isinstance(value, str):
        return f"{label}: moet tekst zijn."
    if field.required and not value.strip():
        return f"{label} is verplicht."
    if not field.templated and field.language != "python" and "{{" in value:
        return f"{label}: dynamische inhoud kan hier niet."
    if field.kind == "select" and value not in field.options:
        return f"{label}: '{value}' is geen geldige keuze."
    if field.kind == "pipeline" and not re.fullmatch(r"[\w.-]{1,250}", value):
        return f"{label}: '{value}' is geen geldige DAG-ID."
    return None


def _check_cases(cases: Any) -> str | None:
    if message := check_cases(cases):
        return message
    values = [c["value"] for c in cases]
    if not 1 <= len(cases) <= 25:
        return "Voeg 1 tot en met 25 cases toe."
    if any(not v or v != v.strip() for v in values):
        return "Elke case heeft een waarde nodig, zonder spaties aan het begin of eind."
    if len(set(values)) < len(values):
        return "Elke case moet een andere waarde hebben."
    return None


def _check_parameters(items: Any) -> str | None:
    try:
        parameters = [Parameter.model_validate(item) for item in items]
    except (TypeError, ValueError):
        return "ongeldige opbouw."
    seen: set[str] = set()
    for parameter in parameters:
        name = parameter.name
        if not name.strip():
            return "elke regel heeft een naam nodig."
        if name in seen:
            return f"'{name}' komt vaker voor."
        seen.add(name)
        try:
            typed(parameter.type, parameter.value)
        except (KeyError, ValueError):
            return f"'{parameter.value}' is geen geldige waarde voor '{name}' ({parameter.type})."
    return None


def _check_containers(pipeline: Pipeline) -> list[Issue]:
    issues = []
    by_id = {a.id: a for a in pipeline.activities}
    filled = {a.parent.id for a in pipeline.activities if a.parent}
    for activity in pipeline.activities:
        def add(message: str) -> None:
            issues.append(Issue(activity_id=activity.id, message=message))

        if parent := activity.parent:
            container = by_id.get(parent.id)
            if not container or parent.branch not in branches_of(container):
                add("Deze activiteit zit in een onbekende container.")
                continue
            chain = ancestors(activity, by_id)
            if chain is None:
                add("Containers kunnen niet in elkaar rondverwijzen.")
                continue
            if activity.type == "foreach" and any(a.type == "foreach" for a in chain):
                add("Een ForEach kan niet in een andere ForEach staan.")
        definition = ACTIVITY_TYPES.get(activity.type)
        if definition and definition.branches and activity.id not in filled:
            if is_enabled(activity, by_id):
                add("Voeg minstens één activiteit toe aan deze container.")
    return issues


def _check_graph(pipeline: Pipeline, ids: set[str]) -> list[Issue]:
    issues = []
    incoming: dict[str, set[str]] = {i: set() for i in ids}
    conditions: dict[str, set[str]] = {i: set() for i in ids}
    parents = {a.id: a.parent for a in pipeline.activities}
    for dep in pipeline.dependencies:
        if dep.source not in ids or dep.target not in ids:
            issues.append(Issue(message="Een verbinding verwijst naar een onbekende activiteit."))
            continue
        if parents[dep.source] != parents[dep.target]:
            issues.append(Issue(message="Een verbinding kan niet in of uit een container lopen."))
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
