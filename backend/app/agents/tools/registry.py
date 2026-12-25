from dataclasses import dataclass
from typing import Any, Callable
import uuid

from pydantic import BaseModel
from sqlalchemy.orm import Session


class ToolError(Exception):
    """Expected tool failure (bad arguments, missing project, permission problem)."""


@dataclass
class ToolContext:
    db: Session
    workspace_id: uuid.UUID
    user_id: uuid.UUID
    project_id: uuid.UUID | None = None


@dataclass
class ToolSpec:
    name: str
    description: str
    args_model: type[BaseModel]
    handler: Callable[[ToolContext, Any], tuple[dict[str, Any], str]]


@dataclass
class ToolResult:
    tool: str
    arguments: dict[str, Any]
    ok: bool
    data: dict[str, Any] | None = None
    error: str | None = None
    summary: str = ""
    duration_ms: int = 0

    def as_event(self) -> dict[str, Any]:
        return {
            "tool": self.tool,
            "arguments": self.arguments,
            "ok": self.ok,
            "error": self.error,
            "summary": self.summary,
            "duration_ms": self.duration_ms,
        }

    def as_record(self) -> dict[str, Any]:
        return {
            "tool": self.tool,
            "arguments": self.arguments,
            "ok": self.ok,
            "data": self.data,
            "error": self.error,
            "summary": self.summary,
        }


def resolve_project_id(ctx: ToolContext, requested: uuid.UUID | None) -> uuid.UUID | None:
    return requested or ctx.project_id
