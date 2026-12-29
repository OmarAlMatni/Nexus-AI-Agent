"""Runtime for agent runs: checkpointer, graph lifecycle, turn execution and resume."""
from datetime import datetime, timezone
import logging
import threading
import uuid
from typing import Any, Callable

from langgraph.types import Command
from sqlalchemy import select

from app.agents import llm, prompts, responder
from app.agents.graph import build_graph
from app.agents.state import fresh_turn_state
from app.core.config import settings
from app.core.errors import NotFoundError
from app.database.session import SessionLocal, psycopg_url
from app.models import AgentConversation, AgentMessage, AgentRun, Project
from app.schemas.agent import ChatRequest

logger = logging.getLogger("nexus.runtime")

_lock = threading.Lock()
_graph: Any = None
_checkpointer: Any = None
_checkpointer_kind: str | None = None


def init_runtime() -> None:
    global _graph, _checkpointer, _checkpointer_kind
    if _graph is not None:
        return
    with _lock:
        if _graph is not None:
            return
        checkpointer: Any = None
        kind = "memory"
        try:
            from langgraph.checkpoint.postgres import PostgresSaver
            from psycopg_pool import ConnectionPool

            pool = ConnectionPool(
                conninfo=psycopg_url(),
                max_size=8,
                kwargs={"autocommit": True, "prepare_threshold": 0},
                open=True,
            )
            saver = PostgresSaver(pool)
            saver.setup()
            checkpointer = saver
            kind = "postgres"
        except Exception as exc:
            logger.error("Postgres checkpointer unavailable (%s). Falling back to in-memory checkpointer.", exc)
            from langgraph.checkpoint.memory import InMemorySaver

            checkpointer = InMemorySaver()
        _checkpointer = checkpointer
        _checkpointer_kind = kind
        _graph = build_graph(checkpointer)
        logger.info("Agent runtime initialized (checkpointer=%s, llm=%s)", kind, "on" if llm.llm_enabled() else "offline")


def reset_runtime() -> None:
    global _graph, _checkpointer, _checkpointer_kind
    with _lock:
        _graph = None
        _checkpointer = None
        _checkpointer_kind = None


def checkpointer_kind() -> str | None:
    return _checkpointer_kind


def get_runtime():
    init_runtime()
    return _graph, _checkpointer_kind


def thread_id(workspace_id: str, user_id: str, conversation_id: str) -> str:
    return f"{workspace_id}:{user_id}:{conversation_id}"


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


def start_chat_turn(
    db, workspace_id: uuid.UUID, user_id: uuid.UUID, data: ChatRequest
) -> tuple[AgentConversation, AgentRun, list[dict[str, str]]]:
    if data.project_id is not None:
        project = db.scalar(select(Project).where(Project.id == data.project_id, Project.workspace_id == workspace_id))
        if project is None:
            raise NotFoundError("Project not found")
    conv: AgentConversation | None = None
    if data.conversation_id is not None:
        conv = db.scalar(
            select(AgentConversation).where(
                AgentConversation.id == data.conversation_id,
                AgentConversation.workspace_id == workspace_id,
                AgentConversation.user_id == user_id,
            )
        )
        if conv is None:
            raise NotFoundError("Conversation not found")
    message = data.message.strip()
    if conv is None:
        conv = AgentConversation(
            workspace_id=workspace_id, user_id=user_id, project_id=data.project_id, title=message[:80] or "New conversation"
        )
        db.add(conv)
        db.flush()
    elif data.project_id is not None and conv.project_id != data.project_id:
        conv.project_id = data.project_id

    history_rows = db.execute(
        select(AgentMessage.role, AgentMessage.content)
        .where(AgentMessage.conversation_id == conv.id)
        .order_by(AgentMessage.created_at.desc())
        .limit(10)
    ).all()
    history = [{"role": role, "content": content} for role, content in reversed(history_rows)]

    db.add(AgentMessage(conversation_id=conv.id, role="user", content=message))
    enabled = llm.llm_enabled()
    run = AgentRun(
        workspace_id=workspace_id,
        user_id=user_id,
        conversation_id=conv.id,
        project_id=conv.project_id,
        status="running",
        mode="llm" if enabled else "offline",
        prompt_version=prompts.PROMPT_VERSION,
        model=settings.gemini_model if enabled else None,
    )
    db.add(run)
    conv.updated_at = _utcnow()
    run_id = run.id
    db.commit()
    db.refresh(conv)
    db.refresh(run)
    return conv, run, history


def _persist_run(
    run_id: uuid.UUID,
    conversation_id: uuid.UUID,
    *,
    status: str,
    state: dict[str, Any],
    events: list[dict[str, Any]],
    text: str,
    error: str | None = None,
) -> uuid.UUID:
    db = SessionLocal()
    try:
        run = db.get(AgentRun, run_id)
        if run is None:
            raise RuntimeError("Run record missing")
        run.status = status
        run.intent = state.get("intent") or run.intent
        run.mode = state.get("mode") or run.mode
        run.grounding = state.get("grounding") or "offline"
        run.grounding_violations = state.get("grounding_violations") or []
        run.plan = state.get("plan") or {}
        run.tool_calls = state.get("tool_calls") or []
        run.tool_results = state.get("tool_results") or []
        run.risk_findings = state.get("risk_findings") or []
        run.events = events
        run.final_response = text
        run.error = error
        run.finished_at = _utcnow()
        msg = AgentMessage(conversation_id=conversation_id, role="assistant", content=text, events=events, run_id=run.id)
        db.add(msg)
        conv = db.get(AgentConversation, conversation_id)
        if conv is not None:
            conv.updated_at = _utcnow()
        db.commit()
        return msg.id
    finally:
        db.close()


def run_turn(
    *,
    run_id: uuid.UUID,
    conversation_id: uuid.UUID,
    workspace_id: uuid.UUID,
    user_id: uuid.UUID,
    project_id: uuid.UUID | None,
    message: str,
    history: list[dict[str, str]],
    emit: Callable[[dict[str, Any]], None],
) -> None:
    """Run one agent turn. Blocking; call from a worker thread."""
    events: list[dict[str, Any]] = []

    def forward(event: dict[str, Any]) -> None:
        events.append(event)
        try:
            emit(event)
        except Exception:
            pass

    state: dict[str, Any] = {}
    text = ""
    status = "completed"
    error: str | None = None
    try:
        graph, _ = get_runtime()
        config = {"configurable": {"thread_id": thread_id(str(workspace_id), str(user_id), str(conversation_id))}, "recursion_limit": 40}
        initial = fresh_turn_state(
            user_id=str(user_id),
            workspace_id=str(workspace_id),
            project_id=str(project_id) if project_id else None,
            conversation_id=str(conversation_id),
            run_id=str(run_id),
            user_message=message,
        )
        initial["history"] = history
        for mode, chunk in graph.stream(initial, config, stream_mode=["custom", "updates"]):
            if mode == "custom" and isinstance(chunk, dict):
                forward(chunk)
        snapshot = graph.get_state(config)
        state = dict(snapshot.values or {})
        interrupted = any(getattr(task, "interrupts", None) for task in snapshot.tasks)
        if interrupted:
            status = "awaiting_approval"
            text = responder.compose_pending_message(state)
        else:
            text = state.get("final_response") or "The agent finished without a response."
    except Exception as exc:
        logger.exception("Agent run %s failed", run_id)
        status = "failed"
        error = str(exc)[:500]
        text = "The agent could not finish this request because of an internal error. No changes were made. Please try again."
        forward({"type": "error", "message": "The agent run failed. No changes were made."})
        state = state or {}
    forward({"type": "status", "status": status})
    try:
        message_id = _persist_run(run_id, conversation_id, status=status, state=state, events=events, text=text, error=error)
    except Exception:
        logger.exception("Could not persist run %s", run_id)
        message_id = None
    emit({"type": "done", "run_id": str(run_id), "status": status, "text": text, "message_id": str(message_id) if message_id else None})


def resume_run(
    *,
    workspace_id: uuid.UUID,
    user_id: uuid.UUID,
    conversation_id: uuid.UUID,
    proposal_id: uuid.UUID,
    decision: str,
    outcome_message: str | None = None,
) -> dict[str, Any]:
    """Resume a paused graph after a human decision from the REST API."""
    graph, kind = get_runtime()
    config = {"configurable": {"thread_id": thread_id(str(workspace_id), str(user_id), str(conversation_id))}, "recursion_limit": 40}
    try:
        snapshot = graph.get_state(config)
    except Exception as exc:
        logger.warning("Could not read checkpoint state: %s", exc)
        return {"resumed": False, "reason": "state_unavailable"}
    interrupts = [i for task in snapshot.tasks for i in getattr(task, "interrupts", ()) or ()]
    matching = [i for i in interrupts if isinstance(i.value, dict) and str(i.value.get("proposal_id")) == str(proposal_id)]
    if not snapshot.values or not matching:
        return {"resumed": False, "reason": "no_pending_interrupt"}

    events: list[dict[str, Any]] = []
    error: str | None = None
    state: dict[str, Any] = dict(snapshot.values)
    text = ""
    status = "completed"
    try:
        resume_payload: dict[str, Any] = {"proposal_id": str(proposal_id), "decision": decision}
        if outcome_message:
            resume_payload["outcome_message"] = outcome_message
        for mode, chunk in graph.stream(
            Command(resume=resume_payload), config, stream_mode=["custom", "updates"]
        ):
            if mode == "custom" and isinstance(chunk, dict):
                events.append(chunk)
        snapshot = graph.get_state(config)
        state = dict(snapshot.values or state)
        text = state.get("final_response") or ""
        if any(getattr(task, "interrupts", None) for task in snapshot.tasks):
            status = "awaiting_approval"
    except Exception as exc:
        logger.exception("Resume of conversation %s failed", conversation_id)
        status = "failed"
        error = str(exc)[:500]
        text = "The decision was saved, but the agent could not finish the follow-up message."
    run_id = None
    if state.get("run_id"):
        try:
            run_id = uuid.UUID(str(state["run_id"]))
        except ValueError:
            run_id = None
    if run_id is not None:
        _persist_run(run_id, conversation_id, status=status, state=state, events=events, text=text, error=error)
    return {"resumed": True, "message": text, "run_id": str(run_id) if run_id else None, "status": status}
