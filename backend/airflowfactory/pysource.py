"""Helpers that turn values into Python source. All user input passes through here."""

import ast
import json
import math
from dataclasses import dataclass, field
from typing import Any


@dataclass(frozen=True)
class Raw:
    """A trusted source fragment, emitted as is. Never build one from user input."""

    code: str


@dataclass(frozen=True)
class Typed:
    """Named values of which some templates must give another type than text."""

    values: dict[str, Any]
    types: dict[str, str]


@dataclass(frozen=True)
class Call:
    """A call of a shared function, whose arguments may contain expressions."""

    function: str
    arguments: tuple[Any, ...]
    # Kept as they are inside a ForEach, where `item` otherwise means its current item.
    keywords: dict[str, Any] = field(default_factory=dict)


def literal(value: Any) -> str:
    """Render a value as a Python literal, using readable triple quotes where safe."""
    if isinstance(value, Raw):
        return value.code
    if isinstance(value, Call):
        arguments = [literal(a) for a in value.arguments]
        arguments += [f"{k}={literal(v)}" for k, v in value.keywords.items()]
        return f"{value.function}({', '.join(arguments)})"
    if isinstance(value, Typed):
        return f"_typed({value.values!r}, {value.types!r})"
    if isinstance(value, str) and "\n" in value:
        candidate = f'"""{value}"""'
        try:
            if ast.literal_eval(candidate) == value:
                return candidate
        except (SyntaxError, ValueError):
            pass
    return repr(value)


def typed(type_: str, value: str) -> Any:
    """Convert a parameter to its type. Templates stay text: they are rendered during the run."""
    if type_ == "string" or "{{" in value:
        return value
    if type_ == "bool":
        return {"true": True, "false": False}[value.strip().lower()]
    if type_ == "int":
        return int(value)
    if type_ in ("array", "object"):
        parsed = json.loads(value)
        if not isinstance(parsed, list if type_ == "array" else dict):
            raise ValueError(value)
        return parsed
    number = float(value)
    if not math.isfinite(number):
        raise ValueError(value)
    return number


def parameters(items: list[dict[str, str]]) -> dict[str, Any]:
    return {p["name"]: typed(p["type"], p["value"]) for p in items}


def templated_parameters(items: list[dict[str, str]]) -> dict[str, Any] | Typed:
    """Parameters for an operator, where a template keeps the type of its parameter."""
    types = {p["name"]: p["type"] for p in items if p["type"] != "string" and "{{" in p["value"]}
    return Typed(parameters(items), types) if types else parameters(items)


def duration(seconds: int) -> Raw:
    """A readable timedelta expression."""
    for unit, size in (("hours", 3600), ("minutes", 60)):
        if seconds and seconds % size == 0:
            return Raw(f"timedelta({unit}={seconds // size})")
    return Raw(f"timedelta(seconds={seconds})")


def indent_code(code: str, prefix: str = "    ") -> str:
    """Indent user code without altering the contents of multi-line strings."""
    inside_string: set[int] = set()
    for node in ast.walk(ast.parse(code)):
        is_string = isinstance(node, ast.JoinedStr) or (
            isinstance(node, ast.Constant) and isinstance(node.value, (str, bytes))
        )
        if is_string and node.end_lineno and node.end_lineno > node.lineno:
            inside_string.update(range(node.lineno + 1, node.end_lineno + 1))
    return "\n".join(
        line if number in inside_string or not line.strip() else prefix + line
        for number, line in enumerate(code.split("\n"), start=1)
    )
