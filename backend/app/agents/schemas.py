from typing import Literal, get_args

from pydantic import BaseModel, Field, field_validator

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


class ExecutionPlan(BaseModel):
    tools: list[READ_TOOL_NAMES] = Field(description="Read-only tools needed to answer the request. Do not add unnecessary tools.")
    needs_risk_analysis: bool = Field(description="True if the request needs project risk/health analysis.")
    project_name: str | None = Field(default=None, description="Project mentioned in the request, if any.")

    @field_validator("tools", mode="before")
    @classmethod
    def _keep_read_tools(cls, value):
        """Drop unknown or write tool names instead of failing the whole plan."""
        if isinstance(value, str):
            value = [value]
        if not isinstance(value, list):
            return value
        return [name for name in value if isinstance(name, str) and name in _READ_TOOL_NAME_SET]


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
