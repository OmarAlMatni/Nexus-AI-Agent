from typing import Any, Literal, get_args

from pydantic import BaseModel, Field, field_validator, model_validator

Intent = Literal["information", "analytical", "action", "report", "general"]

READ_TOOL_NAMES = Literal[
    "get_project_status",
    "get_project_tasks",
    "get_overdue_tasks",
    "get_blocked_tasks",
    "get_team_workload",
    "get_upcoming_deadlines",
    "suggest_priorities",
    "generate_project_report",
]


class IntentDecision(BaseModel):
    intent: Intent
    reasoning: str = Field(description="One short sentence why this intent was chosen.")


_READ_TOOL_NAME_SET = frozenset(get_args(READ_TOOL_NAMES))

# A malformed arguments value from the model is stored under this key so the
# resolution step can report it honestly instead of failing the whole plan or
# silently defaulting the arguments.
INVALID_ARGUMENTS_KEY = "__invalid_arguments__"


class PlannedTool(BaseModel):
    """One planned read-tool call: tool name plus optional filter arguments."""

    name: READ_TOOL_NAMES = Field(description="Read-only tool name.")
    arguments: dict[str, Any] = Field(
        default_factory=dict,
        description="Filter arguments for the tool, as shown in its argument schema. Use {} when no filters are needed. Never pass workspace or user scope.",
    )

    @model_validator(mode="before")
    @classmethod
    def _normalize(cls, value):
        """Accept legacy name strings and keep malformed arguments for an honest error."""
        if isinstance(value, str):
            return {"name": value, "arguments": {}}
        if isinstance(value, dict):
            data = dict(value)
            arguments = data.get("arguments", {})
            if arguments is None:
                data["arguments"] = {}
            elif not isinstance(arguments, dict):
                data["arguments"] = {INVALID_ARGUMENTS_KEY: arguments}
            return data
        return value


class ExecutionPlan(BaseModel):
    tools: list[PlannedTool] = Field(
        description="Read-only tools needed to answer the request, each with its filter arguments. Do not add unnecessary tools."
    )
    needs_risk_analysis: bool = Field(description="True if the request needs project risk/health analysis.")

    @field_validator("tools", mode="before")
    @classmethod
    def _keep_read_tools(cls, value):
        """Drop unknown or write tool names instead of failing the whole plan.

        A plain name string is legacy syntax; PlannedTool normalizes it to {}.
        """
        if isinstance(value, str):
            value = [value]
        if not isinstance(value, list):
            return value
        kept = []
        for entry in value:
            name = entry if isinstance(entry, str) else entry.get("name") if isinstance(entry, dict) else None
            if isinstance(name, str) and name in _READ_TOOL_NAME_SET:
                kept.append(entry)
        return kept


class ActionItem(BaseModel):
    tool_name: Literal["create_task", "update_task"]
    project_name: str | None = Field(default=None, description="Project name mentioned by the user.")
    task_title: str | None = Field(default=None, description="Existing task title to update (update_task only).")
    title: str | None = Field(default=None, description="New title (create_task: required; update_task: only if renaming).")
    description: str | None = None
    status: Literal["backlog", "todo", "in_progress", "in_review", "done"] | None = None
    priority: Literal["low", "medium", "high", "urgent"] | None = None
    assignee_name: str | None = Field(default=None, description="Full name of the assignee mentioned by the user.")
    due_date: str | None = Field(default=None, description="Due date in YYYY-MM-DD format.")
    is_critical: bool | None = None
    explanation: str = Field(description="Why this action is proposed, in one or two sentences.")


class ActionPlan(BaseModel):
    actions: list[ActionItem] = Field(default_factory=list)
