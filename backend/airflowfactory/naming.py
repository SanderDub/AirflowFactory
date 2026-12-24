"""Derives Airflow task ids from the free-text activity names."""

import builtins
import keyword
import re
import unicodedata

from .spec import Pipeline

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
