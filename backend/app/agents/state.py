from typing import Any, TypedDict


class AgentState(TypedDict, total=False):
    # identity / scope
    user_id: str
    workspace_id: str
    project_id: str | None
    conversation_id: str
    run_id: str
    user_message: str

    # memory
    history: list[dict[str, Any]]
    memory: list[dict[str, Any]]

    # context
    context: dict[str, Any]

    # reasoning
    intent: str
    intent_reason: str
    mode: str  # llm | offline | offline_fallback
    grounding: str  # passed | fallback | offline
    grounding_violations: list[str]
    plan: dict[str, Any]
    selected_tools: list[str]
    planned_calls: list[dict[str, Any]]
    resolved_calls: list[dict[str, Any]]
    tool_argument_error: str | None

    # tool execution
    tool_calls: list[dict[str, Any]]
    tool_results: list[dict[str, Any]]
    validation: dict[str, Any]

    # risk
    risk_assessment: dict[str, Any] | None
    risk_findings: list[dict[str, Any]]

    # proposals + approval
    proposed_actions: list[dict[str, Any]]
    proposal_errors: list[str]
    needs_approval: bool
    approval: dict[str, Any] | None
    execution_status: str
    execution_results: list[dict[str, Any]]

    # output
    final_response: str
    error: str | None
    warnings: list[str]
    events: list[dict[str, Any]]
    token_usage: dict[str, Any]


def fresh_turn_state(
    *,
    user_id: str,
    workspace_id: str,
    project_id: str | None,
    conversation_id: str,
    run_id: str,
    user_message: str,
) -> AgentState:
    """State for a new turn. Explicit empty values prevent leaking data from a previous turn on the same thread."""
    return AgentState(
        user_id=user_id,
        workspace_id=workspace_id,
        project_id=project_id,
        conversation_id=conversation_id,
        run_id=run_id,
        user_message=user_message,
        history=[],
        memory=[],
        context={},
        intent="",
        intent_reason="",
        mode="offline",
        grounding="offline",
        grounding_violations=[],
        plan={},
        selected_tools=[],
        planned_calls=[],
        resolved_calls=[],
        tool_argument_error=None,
        tool_calls=[],
        tool_results=[],
        validation={},
        risk_assessment=None,
        risk_findings=[],
        proposed_actions=[],
        proposal_errors=[],
        needs_approval=False,
        approval=None,
        execution_status="",
        execution_results=[],
        final_response="",
        error=None,
        warnings=[],
        events=[],
        token_usage={},
    )
