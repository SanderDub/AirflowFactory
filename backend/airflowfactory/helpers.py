"""Functions that generated DAG files contain when they need them.

They are copied into the file, so that a DAG depends on Airflow alone.
"""

LOOKUP_LIMIT = 5000  # rows; results are kept in the Airflow database

HELPERS = {
    "_evaluate": '''\
def _evaluate(expression, context):
    """Render a template to a Python value instead of text."""
    return NativeEnvironment(undefined=StrictUndefined).from_string(expression).render(context)''',

    "_text": '''\
def _text(expression, context):
    return Environment(undefined=StrictUndefined).from_string(expression).render(context)''',

    "_condition": '''\
def _condition(expression, context):
    value = _evaluate(expression, context)
    if isinstance(value, str) and value.strip().lower() in ("true", "false"):
        value = value.strip().lower() == "true"
    if not isinstance(value, bool):
        raise ValueError(f"The condition must be true or false, not {value!r}")
    return value''',

    "_gate": '''\
def _gate(condition):
    """Lets the tasks after it run only in the iterations that chose this branch."""

    def run(ti):
        if ti.task_id not in ti.xcom_pull(task_ids=condition, map_indexes=ti.map_index):
            raise AirflowSkipException("Another branch was chosen")

    return run''',

    "_items": '''\
def _items(expression, context):
    value = _evaluate(expression, context)
    if isinstance(value, (str, dict)) or not hasattr(value, "__iter__"):
        raise ValueError(f"The items must be a list, not {value!r}")
    return list(value)''',

    "_convert": '''\
def _convert(value, type_):
    if type_ == "bool" and isinstance(value, str):
        return {"true": True, "false": False}[value.strip().lower()]
    if type_ in ("array", "object") and isinstance(value, str):
        value = json.loads(value)
    if type_ in ("int", "float") and not isinstance(value, bool):
        number = {"int": int, "float": float}[type_](value)
        if isinstance(value, str) or number == value:
            return number
    elif type_ == "array" and isinstance(value, (list, tuple)):
        return list(value)
    elif isinstance(value, {"bool": bool, "object": dict}.get(type_, ())):
        return value
    raise ValueError(value)''',

    "_typed": '''\
def _typed(values, types):
    """Values for a template field, where the ones in `types` do not become text."""

    def render(context, jinja_env):
        result = {}
        for name, value in values.items():
            if name in types:
                value = _evaluate(value, context)
                try:
                    value = _convert(value, types[name])
                except (KeyError, TypeError, ValueError) as error:
                    raise ValueError(f"{name!r} must be of type {types[name]}, not {value!r}") from error
            elif isinstance(value, str):
                value = jinja_env.from_string(value).render(context)
            result[name] = value
        return result

    return render''',

    "_filter": '''\
def _filter(items, condition):
    def run(**context):
        return [item for item in _items(items, context) if _condition(condition, {**context, "item": item})]

    return run''',

    "_variable": '''\
def _variable(value, type_):
    def run(**context):
        if type_ == "string":
            return _text(value, context)
        result = _evaluate(value, context)
        try:
            return _convert(result, type_)
        except (KeyError, TypeError, ValueError) as error:
            raise ValueError(f"The value must be of type {type_}, not {result!r}") from error

    return run''',

    "_fail": '''\
def _fail(message):
    raise AirflowFailException(message)  # fails at once, without retries''',

    "_fetch": '''\
def _fetch(count):
    def fetch(cursor):
        if cursor.description is None:
            raise ValueError("The query does not return rows")
        return list(cursor.fetchmany(count))

    return fetch''',

    "_rows": '''\
def _rows(results, descriptions):
    columns = [column[0] for column in descriptions[-1]]
    return [dict(zip(columns, row)) for row in results[-1]]''',

    "_first_row": '''\
def _first_row(results, descriptions):
    return [next(iter(_rows(results, descriptions)), None)]''',

    "_all_rows": f'''\
def _all_rows(results, descriptions):
    if len(results[-1]) > {LOOKUP_LIMIT}:
        raise ValueError("The query returns more than {LOOKUP_LIMIT} rows")
    return [_rows(results, descriptions)]''',

    "_body": '''\
def _body(response):
    """JSON as a value, anything else as text."""
    if response.content and "json" in response.headers.get("Content-Type", ""):
        return response.json()
    return response.text''',
}

# What the functions need besides themselves.
_JINJA = ("jinja2", "StrictUndefined")
REQUIRES = {
    "_condition": {"_evaluate"},
    "_items": {"_evaluate"},
    "_typed": {"_evaluate", "_convert"},
    "_filter": {"_items", "_condition"},
    "_variable": {"_evaluate", "_text", "_convert"},
    "_first_row": {"_rows"},
    "_all_rows": {"_rows"},
}
IMPORTS = {
    "_evaluate": {_JINJA, ("jinja2.nativetypes", "NativeEnvironment")},
    "_text": {_JINJA, ("jinja2", "Environment")},
    "_gate": {("airflow.sdk.exceptions", "AirflowSkipException")},
    "_fail": {("airflow.sdk.exceptions", "AirflowFailException")},
}


def with_requirements(names: set[str]) -> list[str]:
    """The given functions and what they use, in the order of `HELPERS`."""
    found: set[str] = set()
    todo = set(names)
    while todo:
        found |= todo
        todo = {r for n in todo for r in REQUIRES.get(n, ())} - found
    return [n for n in HELPERS if n in found]
