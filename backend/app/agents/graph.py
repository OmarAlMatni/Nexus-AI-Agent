"""LangGraph workflow for the Nexus AI project manager.

START -> classify_intent -> retrieve_context -> plan_execution -> execute_tools
      -> validate_results -> risk_analysis -> [action?] propose_actions
      -> [has proposals?] human_approval (interrupt) -> [approved?] execute_actions
      -> final_response -> END
"""
from datetime import date
import json
import logging
import re
from typing import Any
import uuid

from langgraph.config import get_stream_writer
from langgraph.graph import END, START, StateGraph
from langgraph.types import interrupt
from pydantic import ValidationError
from sqlalchemy import select, text
from sqlalchemy.orm import Session, selectinload

from app.agents import grounding, llm, offline, prompts, resolution, responder, schemas
from app.agents.state import AgentState
from app.core import clock
from app.agents.tools import CreateTaskArgs, UpdateTaskArgs, READ_TOOL_SPECS, ToolContext, ToolError, get_tool_descriptions, run_read_tool
from app.agents.tools import writes
from app.core.errors import AppError
from app.database.session import SessionLocal
from app.models import AgentMemory, Project, Task, User
from app.services import proposals as proposal_service
from app.services.risk import assess_project, deterministic_summary

logger = logging.getLogger("nexus.agent")

PROJECT_SCOPED_INTENTS = {"information", "analytical", "report"}
SELF_ASSIGN_RE = re.compile(
    r"\b(?:assign(?:ed)?\s+(?:it\s+|this\s+|the\s+task\s+|task\s+)?to|assignee\s*(?:is|:)\s*|assigned\s+to)\s+(?:me|myself)\b",
    re.I,
)
ASSIGN_TO_RE = re.compile(
    r"\b(?:assign(?:ed)?\s+(?:it\s+|this\s+|the\s+task\s+|task\s+)?to|assignee\s*(?:is|:)\s*|assigned\s+to)\s+([A-Za-z][A-Za-z'\-]*(?:\s+[A-Za-z][A-Za-z'\-]*)?)",
    re.I,
)


def _emit(state: AgentState, event: dict[str, Any]) -> list[dict[str, Any]]:
    events = [*state.get("events", []), event]
    try:
        get_stream_writer()(event)
    except Exception:  # writer is only available inside a graph stream
        pass
    return events


def _short_error(exc: Exception) -> str:
    msg = str(getattr(exc, "message", "") or exc) or exc.__class__.__name__
    return msg[:180]


def _warn(state: AgentState, message: str) -> tuple[list[str], str]:
    warnings = [*state.get("warnings", []), message]
    return warnings, "offline_fallback"


# ------------------------------------------------------------------ nodes
def classify_intent(state: AgentState) -> dict[str, Any]:
    events = _emit(state, {"type": "node", "node": "classify_intent", "label": "Understanding your request"})
    intent, reason = offline.classify_intent(state["user_message"])
    mode = state.get("mode") or "offline"
    warnings = list(state.get("warnings", []))
    if llm.llm_enabled():
        try:
            payload = json.dumps({"message": state["user_message"], "recent_history": state.get("history", [])[-4:]}, default=str)
            decision = llm.structured_call(schemas.IntentDecision, prompts.INTENT_SYSTEM, prompts.wrap_untrusted(payload))
            intent, reason = decision.intent, decision.reasoning
            mode = "llm"
        except Exception as exc:
            logger.warning("Intent classification via LLM failed: %s", _short_error(exc))
            warnings.append(f"AI provider error during intent classification ({_short_error(exc)}). Used rule-based logic.")
            mode = "offline_fallback"
            events = _emit({**state, "events": events}, {"type": "warning", "message": warnings[-1]})
    return {"intent": intent, "intent_reason": reason, "mode": mode, "warnings": warnings, "events": events}


def retrieve_context(state: AgentState) -> dict[str, Any]:
    events = _emit(state, {"type": "node", "node": "retrieve_context", "label": "Gathering workspace context"})
    db = SessionLocal()
    try:
        ws_id = uuid.UUID(state["workspace_id"])
        user_id = uuid.UUID(state["user_id"])
        projects = list(
            db.scalars(
                select(Project).where(Project.workspace_id == ws_id, Project.status != "archived").order_by(Project.created_at.desc())
            ).all()
        )
        members = writes.list_members(ToolContext(db=db, workspace_id=ws_id, user_id=user_id))
        message = state["user_message"].lower()
        resolved: Project | None = None
        selection_reason = "none"
        # 1) explicit mention in the message
        mentioned = [p for p in projects if p.name.lower() in message or (p.key.lower() in message.split() if len(p.key) >= 3 else False)]
        mentioned.sort(key=lambda p: len(p.name), reverse=True)
        if mentioned:
            resolved = mentioned[0]
            selection_reason = "named"
        # 2) project already bound to the conversation
        if resolved is None and state.get("project_id"):
            resolved = next((p for p in projects if str(p.id) == state["project_id"]), None)
            if resolved is not None:
                selection_reason = "conversation"
        # 3) single active project
        if resolved is None and len(projects) == 1:
            resolved = projects[0]
            selection_reason = "only_project"
        # 4) default: active project with the nearest deadline (documented in docs/ARCHITECTURE.md)
        if resolved is None and projects:
            candidate_pool = [p for p in projects if p.status in ("active", "on_hold", "planning")] or projects
            resolved = sorted(candidate_pool, key=lambda p: (p.due_date is None, p.due_date or date.max, -p.created_at.timestamp()))[0]
            selection_reason = "auto"

        # long-term memory (workspace scoped)
        memory_rows: list[AgentMemory] = []
        if resolved is not None:
            memory_rows += list(
                db.scalars(
                    select(AgentMemory)
                    .where(
                        AgentMemory.workspace_id == ws_id,
                        AgentMemory.kind.in_(("decision", "project_context")),
                        AgentMemory.project_id == resolved.id,
                    )
                    .order_by(AgentMemory.created_at.desc())
                    .limit(6)
                ).all()
            )
        memory_rows += list(
            db.scalars(
                select(AgentMemory)
                .where(AgentMemory.workspace_id == ws_id, AgentMemory.kind == "preference")
                .order_by(AgentMemory.created_at.desc())
                .limit(5)
            ).all()
        )
        user = db.get(User, user_id)
        memory = [{"kind": m.kind, "content": m.content} for m in memory_rows]
        if user and user.preferences:
            memory.append({"kind": "preference", "content": json.dumps(user.preferences, ensure_ascii=False)[:500]})
        me_name = user.full_name if user else None

        context = {
            "projects": [
                {
                    "id": str(p.id),
                    "name": p.name,
                    "key": p.key,
                    "status": p.status,
                    "due_date": p.due_date.isoformat() if p.due_date else None,
                }
                for p in projects
            ],
            "project": (
                {"id": str(resolved.id), "name": resolved.name, "key": resolved.key, "status": resolved.status}
                if resolved is not None
                else None
            ),
            "members": [{"id": str(u.id), "name": u.full_name, "email": u.email} for u in members],
            "me": me_name,
            "today": clock.today().isoformat(),
            "project_selection": {
                "name": resolved.name if resolved is not None else None,
                "reason": selection_reason,
            },
        }
        return {
            "context": context,
            "project_id": str(resolved.id) if resolved is not None else None,
            "memory": memory,
            "history": state.get("history", [])[-10:],
            "events": events,
        }
    finally:
        db.close()


def plan_execution(state: AgentState) -> dict[str, Any]:
    events = _emit(state, {"type": "node", "node": "plan_execution", "label": "Planning the steps"})
    intent = state["intent"]
    mode = state.get("mode", "offline")
    warnings = list(state.get("warnings", []))
    tools, needs_risk = offline.plan_tools(intent, state["user_message"])
    planned_calls, unapplied = offline.build_planned_calls(
        tools, state["user_message"], state.get("context") or {}, allow_assignee=intent != "action"
    )
    source = "offline"
    reason = "Rule-based tool selection."
    if llm.llm_enabled() and mode == "llm":
        try:
            system = prompts.PLAN_SYSTEM.format(tools=json.dumps(get_tool_descriptions(list(READ_TOOL_SPECS)), indent=1))
            payload = json.dumps(
                {
                    "message": state["user_message"],
                    "intent": intent,
                    "projects": state["context"].get("projects", []),
                    "selected_project": state["context"].get("project"),
                    "members": state["context"].get("members", []),
                    "recent_history": state.get("history", [])[-4:],
                    "memory": state.get("memory", []),
                },
                default=str,
            )
            decision = llm.structured_call(schemas.ExecutionPlan, system, prompts.wrap_untrusted(payload))
            chosen = [{"name": entry.name, "arguments": entry.arguments} for entry in decision.tools if entry.name in READ_TOOL_SPECS]
            if intent != "action" or chosen:
                planned_calls = chosen
                unapplied = []
            needs_risk = decision.needs_risk_analysis or intent in ("analytical", "report")
            source = "llm"
            reason = "LLM selected tools from the request and context."
        except Exception as exc:
            logger.warning("Plan via LLM failed: %s", _short_error(exc))
            warnings.append(f"AI provider error during planning ({_short_error(exc)}). Used rule-based logic.")
            mode = "offline_fallback"
            events = _emit({**state, "events": events}, {"type": "warning", "message": warnings[-1]})
    tools = [call["name"] for call in planned_calls]
    if intent == "report" and "generate_project_report" not in tools:
        planned_calls.append({"name": "generate_project_report", "arguments": {}})
        tools = [call["name"] for call in planned_calls]
    if source == "llm":
        fallback_reason = None
    else:
        fallback_reason = next((w for w in reversed(warnings) if "AI provider error" in w), None) or "Basic mode: no AI planner is configured."
    plan = {
        "tools": tools,
        "calls": planned_calls,
        "needs_risk_analysis": needs_risk,
        "source": source,
        "reason": reason,
        "fallback_reason": fallback_reason,
        "unapplied_references": unapplied if source != "llm" else [],
        "intent_reason": state.get("intent_reason"),
    }
    events = _emit(
        {**state, "events": events},
        {
            "type": "plan",
            "tools": tools,
            "calls": planned_calls,
            "needs_risk_analysis": needs_risk,
            "source": source,
            "fallback_reason": fallback_reason,
        },
    )
    return {"selected_tools": tools, "planned_calls": planned_calls, "plan": plan, "mode": mode, "warnings": warnings, "events": events}


def resolve_arguments(state: AgentState) -> dict[str, Any]:
    """Resolve model-chosen filter names to workspace ids before any tool runs."""
    events = _emit(state, {"type": "node", "node": "resolve_arguments", "label": "Resolving tool arguments"})
    plan = dict(state.get("plan") or {})
    calls = list(state.get("planned_calls") or [])
    if not calls:
        info = {"status": "ok", "message": "", "unresolved": [], "resolved_calls": []}
        plan["resolution"] = info
        events = _emit({**state, "events": events}, {"type": "resolution", **info})
        return {"resolved_calls": [], "tool_argument_error": None, "plan": plan, "events": events}
    db = SessionLocal()
    try:
        result = resolution.resolve_tool_arguments(
            db,
            workspace_id=uuid.UUID(state["workspace_id"]),
            user_id=uuid.UUID(state["user_id"]),
            calls=calls,
        )
    finally:
        db.close()
    # plan.calls stays exactly as the planner emitted it (pre-resolution).
    info = {
        "status": "ok" if result.ok else "error",
        "message": result.message,
        "unresolved": list(result.unresolved),
        "resolved_calls": result.calls if result.ok else [],
    }
    plan["resolution"] = info
    events = _emit({**state, "events": events}, {"type": "resolution", **info})
    if not result.ok:
        return {"resolved_calls": [], "tool_argument_error": result.message, "plan": plan, "events": events}
    return {"resolved_calls": result.calls, "tool_argument_error": None, "plan": plan, "events": events}


def execute_tools(state: AgentState) -> dict[str, Any]:
    events = list(state.get("events", []))
    tool_calls: list[dict[str, Any]] = []
    tool_results: list[dict[str, Any]] = []
    calls = list(state.get("resolved_calls") or [])
    if not calls:
        events = _emit(state, {"type": "node", "node": "execute_tools", "label": "No data tools needed", "skipped": True})
        return {"tool_calls": tool_calls, "tool_results": tool_results, "events": events}
    events = _emit(state, {"type": "node", "node": "execute_tools", "label": "Executing tools"})
    db = SessionLocal()
    try:
        ctx = ToolContext(
            db=db,
            workspace_id=uuid.UUID(state["workspace_id"]),
            user_id=uuid.UUID(state["user_id"]),
            project_id=uuid.UUID(state["project_id"]) if state.get("project_id") else None,
        )
        working: dict[str, Any] = {**state, "events": events}
        for call in calls:
            tool_name = call["name"]
            arguments = call.get("arguments") or {}
            working = {**working, "events": _emit(working, {"type": "tool_call", "tool": tool_name, "arguments": arguments})}
            result = run_read_tool(ctx, tool_name, arguments)
            record = result.as_record()
            tool_results.append(record)
            tool_calls.append(
                {"tool": tool_name, "arguments": record["arguments"], "ok": record["ok"], "error": record["error"], "duration_ms": result.duration_ms}
            )
            working = {
                **working,
                "events": _emit(
                    working,
                    {
                        "type": "tool_result",
                        "tool": tool_name,
                        "ok": record["ok"],
                        "summary": record["summary"],
                        "error": record["error"],
                        "duration_ms": result.duration_ms,
                        "data": record["data"] if tool_name in ("get_project_status", "generate_project_report") else None,
                    },
                ),
            }
        return {"tool_calls": tool_calls, "tool_results": tool_results, "events": working["events"]}
    finally:
        db.close()


def validate_results(state: AgentState) -> dict[str, Any]:
    events = _emit(state, {"type": "node", "node": "validate_results", "label": "Checking tool results"})
    results = state.get("tool_results", [])
    failed = [r for r in results if not r.get("ok")]
    empty = [r["tool"] for r in results if r.get("ok") and not r.get("data")]
    validation = {
        "ok": len(failed) == 0,
        "checked": len(results),
        "failed_tools": [{"tool": r["tool"], "error": r.get("error")} for r in failed],
        "empty_tools": empty,
    }
    return {"validation": validation, "events": events}


def risk_analysis(state: AgentState) -> dict[str, Any]:
    plan = state.get("plan") or {}
    if not plan.get("needs_risk_analysis") or not state.get("project_id"):
        return {"risk_assessment": None, "risk_findings": []}
    events = _emit(state, {"type": "node", "node": "risk_analysis", "label": "Assessing project risk"})
    db = SessionLocal()
    try:
        ws_id = uuid.UUID(state["workspace_id"])
        assessment = assess_project(db, ws_id, uuid.UUID(state["project_id"]))
    finally:
        db.close()
    summary = deterministic_summary(assessment["project_name"], assessment)
    source = "rules"
    mode = state.get("mode", "offline")
    warnings = list(state.get("warnings", []))
    if llm.llm_enabled() and mode == "llm":
        try:
            payload = json.dumps(
                {
                    "project": assessment["project_name"],
                    "risk_level": assessment["risk_level"],
                    "score": assessment["score"],
                    "metrics": assessment["metrics"],
                    "findings": assessment["findings"],
                },
                default=str,
            )
            summary = llm.text_call(prompts.RISK_SUMMARY_SYSTEM, prompts.wrap_untrusted(payload)).strip()
            source = "ai"
        except Exception as exc:
            logger.warning("Risk summary via LLM failed: %s", _short_error(exc))
            warnings.append(f"AI provider error during risk summary ({_short_error(exc)}). Used rule-based summary.")
            mode = "offline_fallback"
            events = _emit({**state, "events": events}, {"type": "warning", "message": warnings[-1]})
    assessment["summary"] = summary
    assessment["source"] = source
    assessment["ai_generated"] = source == "ai"
    findings = assessment["findings"]
    events = _emit(
        {**state, "events": events},
        {"type": "findings", "risk_level": assessment["risk_level"], "score": assessment["score"], "findings": findings, "source": source},
    )
    return {"risk_assessment": assessment, "risk_findings": findings, "mode": mode, "warnings": warnings, "events": events}


def _clean_error(exc: Exception) -> str:
    if isinstance(exc, ValidationError):
        return "; ".join(f"{'.'.join(str(p) for p in e['loc'])}: {e['msg']}" for e in exc.errors())
    if isinstance(exc, ToolError):
        return str(exc)
    return _short_error(exc)


def _resolve_due(value: str | None) -> date | None:
    if not value:
        return None
    value = value.strip()
    try:
        return date.fromisoformat(value)
    except ValueError:
        parsed = offline.parse_due_date(value, clock.today())
        if parsed:
            return date.fromisoformat(parsed)
    raise ValueError(f"unreadable due date “{value}”. Use YYYY-MM-DD.")


def _match_member_name(candidate: str | None, members: list[dict[str, Any]] | None) -> str | None:
    """Match a full name or a unique first name to a team member's full name."""
    value = " ".join((candidate or "").split()).strip().casefold()
    if not value or not members:
        return None
    names = [str(m.get("name") or "").strip() for m in members if isinstance(m, dict) and m.get("name")]
    for name in names:
        if name.casefold() == value:
            return name
    if " " in value:
        return None
    matches = [name for name in names if name.split()[0].casefold() == value]
    if len(matches) == 1:
        return matches[0]
    return None


def _assignee_from_message(message: str | None, members: list[dict[str, Any]] | None) -> str | None:
    """Find an assignee named in the request (for example 'assign to Sam').

    A stated name that matches no member is returned verbatim so the action path
    reports it honestly instead of silently dropping the assignee.
    """
    match = ASSIGN_TO_RE.search(message or "")
    if not match:
        return None
    words = match.group(1).split()
    for size in (min(2, len(words)), 1):
        candidate = " ".join(words[:size])
        resolved = _match_member_name(candidate, members)
        if resolved:
            return resolved
    return " ".join(words[: min(2, len(words))]).strip(" .,;:!?'\"") or None


def _resolve_assignee_name(
    item_name: str | None,
    me_name: str | None,
    self_requested: bool,
    members: list[dict[str, Any]] | None = None,
    user_message: str | None = None,
) -> str | None:
    """Resolve 'me'/'myself' and partial names (for example a first name) to a full member name."""
    if me_name and ((item_name or "").strip().lower() in ("me", "myself") or (not item_name and self_requested)):
        return me_name
    if item_name:
        return _match_member_name(item_name, members) or item_name
    return _assignee_from_message(user_message, members)



def _action_signature(item: schemas.ActionItem) -> tuple[Any, ...]:
    return (
        item.tool_name,
        (item.title or "").strip().lower(),
        (item.task_title or "").strip().lower(),
        item.description,
        item.status,
        item.priority,
        (item.assignee_name or "").strip().lower(),
        item.due_date,
        item.is_critical,
    )


def _dedupe_actions(items: list[schemas.ActionItem], selected_project: str | None) -> list[schemas.ActionItem]:
    """Drop duplicate actions that differ only by project; prefer the selected project."""
    selected = (selected_project or "").strip().lower()
    kept: list[schemas.ActionItem] = []
    index_by_signature: dict[tuple[Any, ...], int] = {}
    for item in items:
        signature = _action_signature(item)
        if signature not in index_by_signature:
            index_by_signature[signature] = len(kept)
            kept.append(item)
            continue
        existing = kept[index_by_signature[signature]]
        existing_project = (existing.project_name or "").strip().lower()
        item_project = (item.project_name or "").strip().lower()
        if selected and existing_project != selected and item_project == selected:
            kept[index_by_signature[signature]] = item
    return kept


def _extract_action_items(state: AgentState, db: Session) -> tuple[list[schemas.ActionItem], list[str], str, list[str]]:
    """Returns (items, errors, mode, warnings)."""
    context = dict(state.get("context") or {})
    tasks: list[dict[str, Any]] = []
    for r in state.get("tool_results", []):
        if r.get("tool") == "get_project_tasks" and r.get("ok") and r.get("data"):
            tasks = r["data"].get("tasks", [])
    context["tasks"] = tasks
    mode = state.get("mode", "offline")
    warnings = list(state.get("warnings", []))
    today = clock.today()

    if llm.llm_enabled() and mode == "llm":
        try:
            payload = json.dumps(
                {
                    "today": today.isoformat(),
                    "message": state["user_message"],
                    "projects": context.get("projects", []),
                    "selected_project": context.get("project"),
                    "me": context.get("me"),
                    "members": context.get("members", []),
                    "tasks": tasks,
                    "recent_history": state.get("history", [])[-4:],
                    "memory": state.get("memory", []),
                    "tool_results": [r.get("data") for r in state.get("tool_results", []) if r.get("ok")][:3],
                },
                default=str,
            )
            system = prompts.ACTION_SYSTEM.format(today=today.isoformat())
            plan = llm.structured_call(schemas.ActionPlan, system, prompts.wrap_untrusted(payload[:16000]))
            return plan.actions, [], "llm", warnings
        except Exception as exc:
            logger.warning("Action extraction via LLM failed: %s", _short_error(exc))
            warnings.append(f"AI provider error while preparing the action ({_short_error(exc)}). Used rule-based logic.")
            mode = "offline_fallback"
    items, errors = offline.extract_actions(state["user_message"], context, today)
    return items, errors, mode, warnings


def propose_actions(state: AgentState) -> dict[str, Any]:
    events = _emit(state, {"type": "node", "node": "propose_actions", "label": "Preparing change proposals"})
    db = SessionLocal()
    working: dict[str, Any] = {**state, "events": events}
    proposals: list[dict[str, Any]] = []
    try:
        ws_id = uuid.UUID(state["workspace_id"])
        user_id = uuid.UUID(state["user_id"])
        run_id = uuid.UUID(state["run_id"]) if state.get("run_id") else None
        conv_id = uuid.UUID(state["conversation_id"]) if state.get("conversation_id") else None
        items, errors, mode, warnings = _extract_action_items(state, db)
        context = state.get("context") or {}
        me_name = context.get("me")
        self_requested = bool(SELF_ASSIGN_RE.search(state.get("user_message") or ""))
        items = _dedupe_actions(items, (context.get("project") or {}).get("name"))
        ctx = ToolContext(db=db, workspace_id=ws_id, user_id=user_id, project_id=uuid.UUID(state["project_id"]) if state.get("project_id") else None)
        for item in items:
            try:
                assignee_name = _resolve_assignee_name(
                    item.assignee_name,
                    me_name,
                    self_requested,
                    context.get("members"),
                    state.get("user_message"),
                )
                if item.tool_name == "create_task":
                    project = writes.resolve_project(ctx, project_name=item.project_name)
                    assignee_id = None
                    if assignee_name:
                        member = writes.resolve_member(ctx, assignee_name)
                        assignee_id = member.id
                    if not item.title:
                        raise ToolError("A task title is required to create a task.")
                    args: CreateTaskArgs | UpdateTaskArgs = CreateTaskArgs(
                        project_id=project.id,
                        title=item.title,
                        description=item.description,
                        status=item.status or "todo",
                        priority=item.priority or "medium",
                        assignee_id=assignee_id,
                        due_date=_resolve_due(item.due_date),
                        is_critical=bool(item.is_critical),
                    )
                    tool_name = "create_task"
                else:
                    if not item.task_title:
                        raise ToolError("I need the title of the existing task to update.")
                    needle = item.task_title.strip().lower()
                    stmt = (
                        select(Task)
                        .options(selectinload(Task.assignee))
                        .where(Task.workspace_id == ws_id)
                    )
                    if ctx.project_id is not None:
                        stmt = stmt.where(Task.project_id == ctx.project_id)
                    all_tasks = list(db.scalars(stmt).all())
                    exact = [t for t in all_tasks if t.title.strip().lower() == needle]
                    matches = exact if len(exact) == 1 else [t for t in all_tasks if needle in t.title.lower()]
                    if not matches:
                        raise ToolError(f"Task “{item.task_title}” was not found in the selected project. Ask me to list tasks to find the exact title.")
                    if len(matches) > 1:
                        raise ToolError("More than one task matches “" + item.task_title + "”: " + ", ".join(t.title for t in matches[:4]) + ".")
                    task = matches[0]
                    writes.resolve_project(ctx, project_id=task.project_id)
                    fields: dict[str, Any] = {}
                    if item.title and item.title.strip().lower() != task.title.strip().lower():
                        fields["title"] = item.title.strip()
                    if item.description:
                        fields["description"] = item.description
                    if item.status:
                        fields["status"] = item.status
                    if item.priority:
                        fields["priority"] = item.priority
                    if assignee_name:
                        fields["assignee_id"] = writes.resolve_member(ctx, assignee_name).id
                    if item.due_date:
                        fields["due_date"] = _resolve_due(item.due_date)
                    if item.is_critical is not None:
                        fields["is_critical"] = item.is_critical
                    args = UpdateTaskArgs(task_id=task.id, **fields)
                    tool_name = "update_task"
                proposal = writes.build_proposal(
                    db,
                    ctx=ctx,
                    tool_name=tool_name,
                    args=args,
                    explanation=item.explanation or "Requested by the user.",
                    run_id=run_id,
                    conversation_id=conv_id,
                    actor_id=user_id,
                )
                db.commit()
                db.refresh(proposal)
                serialized = proposal_service.serialize_proposal(db, proposal).model_dump(mode="json")
                proposals.append(serialized)
                working = {**working, "events": _emit(working, {"type": "proposal", "proposal": serialized})}
            except (ValidationError, ToolError, ValueError, AppError) as exc:
                db.rollback()
                message = _clean_error(exc)
                errors.append(message)
                working = {**working, "events": _emit(working, {"type": "proposal_error", "message": message})}
        return {
            "proposed_actions": proposals,
            "proposal_errors": errors,
            "needs_approval": len(proposals) > 0,
            "mode": mode,
            "warnings": warnings,
            "events": working["events"],
        }
    finally:
        db.close()


def human_approval(state: AgentState) -> dict[str, Any]:
    pending = [p for p in state.get("proposed_actions", []) if p.get("status") == "pending"]
    target = pending[0]
    payload = {
        "type": "approval_required",
        "proposal_id": target["id"],
        "proposals": [
            {
                "id": p["id"],
                "tool_name": p["tool_name"],
                "proposed_values": p["proposed_values"],
                "explanation": p["explanation"],
            }
            for p in pending
        ],
    }
    decision = interrupt(payload)
    if not isinstance(decision, dict):
        decision = {"decision": "rejected", "proposal_id": target["id"]}
    requested = decision.get("decision")
    verdict = requested if requested in ("approved", "rejected", "expired", "executed", "failed", "stale") else "rejected"
    approval: dict[str, Any] = {
        "proposal_id": target["id"],
        "decision": verdict,
        "decided_by_user": verdict in ("approved", "rejected", "executed", "failed"),
    }
    if decision.get("outcome_message"):
        approval["outcome_message"] = str(decision["outcome_message"])
    return {"approval": approval}


def execute_actions(state: AgentState) -> dict[str, Any]:
    events = _emit(state, {"type": "node", "node": "execute_actions", "label": "Executing approved action"})
    approval = state.get("approval") or {}
    proposal_id = approval.get("proposal_id")
    db = SessionLocal()
    try:
        ws_id = uuid.UUID(state["workspace_id"])
        actor = db.get(User, uuid.UUID(state["user_id"]))
        if actor is None:
            raise AppError(401, "unauthorized", "User no longer exists")
        proposal, message, _ = proposal_service.approve_proposal(db, ws_id, uuid.UUID(str(proposal_id)), actor)
        record = {
            "proposal_id": str(proposal.id),
            "tool": proposal.tool_name,
            "status": "executed",
            "message": message,
            "result": proposal.result,
        }
        status = "executed"
    except AppError as exc:
        record = {
            "proposal_id": str(proposal_id),
            "tool": "",
            "status": "failed",
            "message": "",
            "error": exc.message,
            "result": None,
        }
        status = "failed"
    except Exception as exc:  # pragma: no cover - defensive
        logger.exception("execute_actions failed")
        record = {"proposal_id": str(proposal_id), "tool": "", "status": "failed", "message": "", "error": _short_error(exc), "result": None}
        status = "failed"
    finally:
        db.close()
    events = _emit({**state, "events": events}, {"type": "execution", "proposal_id": record["proposal_id"], "status": record["status"], "message": record.get("message") or record.get("error")})
    return {"execution_results": [*state.get("execution_results", []), record], "execution_status": status, "events": events}


def _llm_final_prompt(state: AgentState) -> str:
    payload = {
        "user_request": state["user_message"],
        "intent": state.get("intent"),
        "today": clock.today().isoformat(),
        "context": {k: v for k, v in (state.get("context") or {}).items()},
        "tool_results": [{"tool": r["tool"], "ok": r["ok"], "data": r.get("data"), "error": r.get("error")} for r in state.get("tool_results", [])],
        "validation": state.get("validation", {}),
        "risk_assessment": state.get("risk_assessment"),
        "memory": state.get("memory", []),
        "recent_history": state.get("history", [])[-6:],
    }
    return "Answer the user's request.\n" + prompts.wrap_untrusted(json.dumps(payload, default=str)[:24000])


def final_response(state: AgentState) -> dict[str, Any]:
    working: dict[str, Any] = {**state}
    working["events"] = _emit(working, {"type": "node", "node": "final_response", "label": "Writing the response"})
    events = working["events"]
    approval = state.get("approval") or {}
    mode = state.get("mode", "offline")
    warnings = list(state.get("warnings", []))

    def finish(text: str, grounding_status: str, violations: list[str] | None = None) -> dict[str, Any]:
        streamed = _emit({**working, "events": events}, {"type": "token", "text": text})
        return {
            "final_response": text,
            "events": streamed,
            "mode": mode,
            "grounding": grounding_status,
            "grounding_violations": list(violations or []),
            "warnings": warnings,
        }

    def finish_offline(text: str) -> dict[str, Any]:
        note = responder.basic_mode_note({**state, "mode": mode})
        if note:
            text = f"{text.rstrip()}\n\n{note}"
        return finish(text, grounding.GROUNDING_OFFLINE)

    if approval and approval.get("decision") in ("expired", "rejected", "stale", "failed", "executed"):
        decision = approval.get("decision")
        if approval.get("outcome_message"):
            return finish_offline(str(approval["outcome_message"]))
        if decision == "expired":
            return finish_offline(responder.compose_expiry_message(state))
        if decision == "stale":
            return finish_offline(responder.compose_stale_message(state))
        if decision == "failed":
            return finish_offline(responder.compose_failure_message(state))
        if decision == "executed":
            return finish_offline(responder.compose_execution_message(state))
        return finish_offline(responder.compose_rejection_message(state))

    if state.get("execution_results"):
        return finish_offline(responder.compose_execution_message(state))

    if state.get("tool_argument_error"):
        return finish_offline(
            "**I could not run the requested lookup.**\n\n"
            f"{state['tool_argument_error']}\n\n"
            "No data tools were run, so this answer does not fall back to a wider query."
        )

    if state.get("intent") == "action":
        return finish_offline(responder.compose_pending_message(state))

    if llm.llm_enabled() and mode == "llm":
        try:
            pieces: list[str] = []
            for piece in llm.stream_text(prompts.FINAL_SYSTEM, _llm_final_prompt(state)):
                pieces.append(piece)
            prose = "".join(pieces).strip()
            if not prose:
                raise RuntimeError("Empty response from the AI provider")
            # Grounding runs after the LLM composes the full answer. Only the
            # grounded text (or the deterministic fallback) is sent and stored.
            grounding_status, text, violations = grounding.finalize_llm_response_detailed(prose, state)
            if grounding_status == grounding.GROUNDING_FALLBACK:
                logger.warning("Final response failed grounding validation. Used the deterministic template.")
            return finish(text, grounding_status, violations)
        except Exception as exc:
            logger.warning("Final response via LLM failed: %s", _short_error(exc))
            warnings.append(f"AI provider error while writing the response ({_short_error(exc)}). Used rule-based summary.")
            mode = "offline_fallback"
            events = _emit({**working, "events": events}, {"type": "warning", "message": warnings[-1]})

    grounding_status, text = grounding.finalize_offline_response(state)
    note = responder.basic_mode_note({**state, "mode": mode})
    if note:
        text = f"{text.rstrip()}\n\n{note}"
    return finish(text, grounding_status)


# ------------------------------------------------------------------ routing
def route_after_resolution(state: AgentState) -> str:
    return "final_response" if state.get("tool_argument_error") else "execute_tools"


def route_after_risk(state: AgentState) -> str:
    return "propose_actions" if state.get("intent") == "action" else "final_response"


def route_after_proposals(state: AgentState) -> str:
    return "human_approval" if state.get("needs_approval") else "final_response"


def route_after_approval(state: AgentState) -> str:
    approval = state.get("approval") or {}
    return "execute_actions" if approval.get("decision") == "approved" else "final_response"


def build_graph(checkpointer: Any):
    graph = StateGraph(AgentState)
    graph.add_node("classify_intent", classify_intent)
    graph.add_node("retrieve_context", retrieve_context)
    graph.add_node("plan_execution", plan_execution)
    graph.add_node("resolve_arguments", resolve_arguments)
    graph.add_node("execute_tools", execute_tools)
    graph.add_node("validate_results", validate_results)
    graph.add_node("risk_analysis", risk_analysis)
    graph.add_node("propose_actions", propose_actions)
    graph.add_node("human_approval", human_approval)
    graph.add_node("execute_actions", execute_actions)
    graph.add_node("final_response", final_response)

    graph.add_edge(START, "classify_intent")
    graph.add_edge("classify_intent", "retrieve_context")
    graph.add_edge("retrieve_context", "plan_execution")
    graph.add_edge("plan_execution", "resolve_arguments")
    graph.add_conditional_edges("resolve_arguments", route_after_resolution, {"execute_tools": "execute_tools", "final_response": "final_response"})
    graph.add_edge("execute_tools", "validate_results")
    graph.add_edge("validate_results", "risk_analysis")
    graph.add_conditional_edges("risk_analysis", route_after_risk, {"propose_actions": "propose_actions", "final_response": "final_response"})
    graph.add_conditional_edges("propose_actions", route_after_proposals, {"human_approval": "human_approval", "final_response": "final_response"})
    graph.add_conditional_edges("human_approval", route_after_approval, {"execute_actions": "execute_actions", "final_response": "final_response"})
    graph.add_edge("execute_actions", "final_response")
    graph.add_edge("final_response", END)
    return graph.compile(checkpointer=checkpointer)
