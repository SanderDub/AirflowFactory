"""Derives Airflow task ids from the free-text activity names."""

import builtins
import keyword
import re
import unicodedata

from .spec import Activity, Pipeline

# Task ids double as module-level variables in the DAG file, so they must not
# shadow what that file (or user code in it) relies on.
RESERVED = {*keyword.kwlist, *dir(builtins), "dag", "datetime", "timedelta", "context"}


def task_id(name: str) -> str:
    """`Klanten opschonen` -> `klanten_opschonen`. Empty when nothing usable is left."""
    ascii_name = unicodedata.normalize("NFKD", name).encode("ascii", "ignore").decode()
    slug = re.sub(r"[^a-z0-9]+", "_", ascii_name.lower()).strip("_")[:100]
    if not slug:
        return ""
    return f"task_{slug}" if slug[0].isdigit() or slug in RESERVED else slug


def task_ids(pipeline: Pipeline) -> dict[str, str]:
    return {a.id: task_id(a.name) for a in pipeline.activities}


def ancestors(activity: Activity, by_id: dict[str, Activity]) -> list[Activity] | None:
    """The containers around an activity, innermost first. None if they form a loop."""
    found: list[Activity] = []
    while activity.parent and (container := by_id.get(activity.parent.id)):
        if container in found:
            return None
        found.append(container)
        activity = container
    return found


def is_enabled(activity: Activity, by_id: dict[str, Activity]) -> bool:
    """Active itself, and not inside a deactivated container."""
    return activity.active and all(a.active for a in ancestors(activity, by_id) or [])


# Containers need a few extra tasks. Their ids contain a double underscore,
# which `task_id` never produces, so they cannot clash with an activity.
def condition_id(container: str) -> str:
    return f"{container}__condition"


def gate_id(container: str, number: int) -> str:
    return f"{container}__branch_{number}"


def items_id(container: str) -> str:
    return f"{container}__items"


def item_id(container: str) -> str:
    return f"{container}__item"
