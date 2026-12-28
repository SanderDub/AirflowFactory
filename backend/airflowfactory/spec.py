"""The pipeline spec: the single source of truth, stored as JSON.

The spec is deliberately permissive so that a half-finished pipeline can be
saved as a draft. Semantic checks live in `validation.py` and gate publishing.
"""

from datetime import date
from typing import Annotated, Any, Literal

from pydantic import BaseModel, ConfigDict, Field, StringConstraints

PipelineId = Annotated[str, StringConstraints(pattern=r"^[a-z][a-z0-9_]{0,99}$")]
Condition = Literal["success", "failure", "completion"]


class Model(BaseModel):
    model_config = ConfigDict(extra="forbid")


class Position(Model):
    x: float = 0
    y: float = 0


class Parameter(Model):
    name: str
    type: Literal["string", "int", "float", "bool", "array", "object"] = "string"
    value: str = ""


class Parent(Model):
    """The container an activity sits in, and which of its branches."""

    id: str
    branch: str


class Activity(Model):
    id: str
    name: str  # free text; `naming.py` derives the Airflow task_id
    type: str
    description: str = ""
    active: bool = True
    parent: Parent | None = None
    position: Position = Position()
    params: dict[str, Any] = {}
    retries: int = Field(default=0, ge=0, le=100)
    retry_delay_seconds: int = Field(default=30, ge=0, le=86_400)
    timeout_seconds: int | None = Field(default=None, ge=1, le=604_800)


class Dependency(Model):
    source: str
    target: str
    condition: Condition = "success"


class Pipeline(Model):
    version: Literal[1] = 1
    id: PipelineId  # becomes the dag_id and never changes
    name: str = ""
    description: str = ""
    schedule: str | None = None
    timezone: str = "Europe/Amsterdam"
    start_date: date = date(2025, 1, 1)
    end_date: date | None = None
    catchup: bool = False
    max_active_runs: int = Field(default=1, ge=1, le=1000)
    tags: list[str] = []
    parameters: list[Parameter] = []
    activities: list[Activity] = []
    dependencies: list[Dependency] = []
