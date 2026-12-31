import uuid
from datetime import datetime
from typing import Any

from pydantic import BaseModel, Field


class ChatRequest(BaseModel):
    message: str = Field(min_length=1, max_length=4000)
    conversation_id: uuid.UUID | None = None
    project_id: uuid.UUID | None = None


class SetContextRequest(BaseModel):
    project_id: uuid.UUID | None = None


class ConversationOut(BaseModel):
    id: uuid.UUID
    title: str
    project_id: uuid.UUID | None = None
    project_name: str | None = None
    created_at: datetime
    updated_at: datetime
    last_message: str | None = None
    pending_proposals: int = 0


class AgentMessageOut(BaseModel):
    id: uuid.UUID
    role: str
    content: str
    events: list[dict[str, Any]] = []
    run_id: uuid.UUID | None = None
    created_at: datetime


class ToolCallOut(BaseModel):
    tool: str
    arguments: dict[str, Any] = {}
    ok: bool = True
    error: str | None = None
    duration_ms: int | None = None


class AgentRunOut(BaseModel):
    id: uuid.UUID
    conversation_id: uuid.UUID
    project_id: uuid.UUID | None
    status: str
    intent: str | None
    mode: str
    grounding: str = "offline"
    grounding_violations: list[str] = []
    prompt_version: str | None = None
    model: str | None
    plan: dict[str, Any] = {}
    tool_calls: list[dict[str, Any]] = []
    tool_results: list[dict[str, Any]] = []
    risk_findings: list[dict[str, Any]] = []
    events: list[dict[str, Any]] = []
    token_usage: dict[str, Any] = {}
    final_response: str | None = None
    error: str | None = None
    started_at: datetime
    finished_at: datetime | None = None


class ProposalOut(BaseModel):
    id: uuid.UUID
    workspace_id: uuid.UUID
    project_id: uuid.UUID | None
    project_name: str | None = None
    run_id: uuid.UUID | None
    conversation_id: uuid.UUID | None
    action_type: str
    tool_name: str
    arguments: dict[str, Any]
    current_values: dict[str, Any]
    proposed_values: dict[str, Any]
    explanation: str
    status: str
    expires_at: datetime
    expected_updated_at: datetime | None = None
    decided_by: uuid.UUID | None
    decided_at: datetime | None
    executed_at: datetime | None
    result: dict[str, Any] | None
    error: str | None
    created_at: datetime
    updated_at: datetime


class ProposalDecisionOut(BaseModel):
    proposal: ProposalOut
    message: str
    executed: bool


class ConversationDetailOut(BaseModel):
    conversation: ConversationOut
    messages: list[AgentMessageOut]
    runs: list[AgentRunOut]
    proposals: list[ProposalOut]


class AgentConfigOut(BaseModel):
    llm_enabled: bool
    mode: str
    model: str | None
    suggested_questions: list[str]
