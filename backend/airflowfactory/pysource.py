"""Helpers that turn values into Python source. All user input passes through here."""

import ast
import json
import math
from dataclasses import dataclass
from typing import Any


@dataclass(frozen=True)
class Raw:
    """A trusted source fragment, emitted as is. Never build one from user input."""

    code: str


def literal(value: Any) -> str:
    """Render a value as a Python literal, using readable triple quotes where safe."""
    if isinstance(value, Raw):
        return value.code
    if isinstance(value, str) and "\n" in value:
        candidate = f'"""{value}"""'
        try:
            if ast.literal_eval(candidate) == value:
                return candidate
        except (SyntaxError, ValueError):
            pass
    return repr(value)


def scalar(text: str) -> Any:
    """Interpret form input: `10`, `1.5`, `true` and `null` get a type, the rest is text."""
    try:
        value = json.loads(text)
    except ValueError:
        return text
    if isinstance(value, float) and not math.isfinite(value):
        return text
    return value if value is None or isinstance(value, (bool, int, float)) else text


def scalars(mapping: dict[str, str]) -> dict[str, Any]:
    return {key: scalar(value) for key, value in mapping.items()}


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
