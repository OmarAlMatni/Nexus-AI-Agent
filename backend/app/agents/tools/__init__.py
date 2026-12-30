import logging
import time
import uuid
from typing import Any

from pydantic import ValidationError

from app.agents.tools import reads, writes
from app.agents.tools.registry import ToolContext, ToolError, ToolSpec, ToolResult
from app.agents.tools.writes import CreateTaskArgs, UpdateTaskArgs

logger = logging.getLogger("nexus.tools")

READ_TOOL_SPECS: dict[str, ToolSpec] = {
    "get_project_status": ToolSpec(
        "get_project_status",
        "Get a project's status, completion percentage, overdue and blocked counts, deadline and risk level.",
        reads.ProjectStatusArgs,
        reads.get_project_status,
    ),
    "get_project_tasks": ToolSpec(
        "get_project_tasks",
        "List tasks of a project with status, priority, assignee, due date and blocked flag. Optional status/assignee filters.",
        reads.ProjectTasksArgs,
        reads.get_project_tasks,
    ),
    "get_overdue_tasks": ToolSpec(
        "get_overdue_tasks",
        "List unfinished tasks whose due date has passed, for the selected project or the whole workspace.",
        reads.OverdueTasksArgs,
        reads.get_overdue_tasks,
    ),
    "get_blocked_tasks": ToolSpec(
        "get_blocked_tasks",
        "List unfinished tasks that wait on at least one unfinished dependency.",
        reads.BlockedTasksArgs,
        reads.get_blocked_tasks,
    ),
    "get_team_workload": ToolSpec(
        "get_team_workload",
        "Get workspace members' open, in-progress, overdue and completed task counts and their capacity state.",
        reads.TeamWorkloadArgs,
        reads.get_team_workload,
    ),
    "get_upcoming_deadlines": ToolSpec(
        "get_upcoming_deadlines",
        "List task deadlines and project deadlines in the next N days (default 7).",
        reads.UpcomingDeadlinesArgs,
        reads.get_upcoming_deadlines,
    ),
    "suggest_priorities": ToolSpec(
        "suggest_priorities",
        "Rank open tasks of a project by a deterministic priority score (priority, due date, blocking impact, critical flag).",
        reads.SuggestPrioritiesArgs,
        reads.suggest_priorities,
    ),
    "generate_project_report": ToolSpec(
        "generate_project_report",
        "Collect all data needed for a project status report: metrics, risk findings, task counts, upcoming deadlines.",
        reads.ReportArgs,
        reads.generate_project_report,
    ),
}

CONSEQUENTIAL_TOOL_ARG_MODELS: dict[str, type] = {
    "create_task": CreateTaskArgs,
    "update_task": UpdateTaskArgs,
}

TOOL_DESCRIPTIONS: dict[str, str] = {name: spec.description for name, spec in READ_TOOL_SPECS.items()}
TOOL_DESCRIPTIONS.update(writes.WRITE_TOOL_DESCRIPTIONS)


def get_tool_descriptions(names: list[str] | None = None) -> list[dict[str, Any]]:
    names = names or list(TOOL_DESCRIPTIONS.keys())
    entries: list[dict[str, Any]] = []
    for n in names:
        entry: dict[str, Any] = {"name": n, "description": TOOL_DESCRIPTIONS.get(n, "")}
        spec = READ_TOOL_SPECS.get(n)
        if spec is not None:
            entry["arguments"] = spec.args_model.model_json_schema()
        entries.append(entry)
    return entries


def run_read_tool(ctx: ToolContext, name: str, raw_args: dict[str, Any] | None = None) -> ToolResult:
    """Validate and run a read-only tool. Never raises: failures become structured ToolResult errors."""
    started = time.perf_counter()
    raw_args = raw_args or {}
    spec = READ_TOOL_SPECS.get(name)
    if spec is None:
        return ToolResult(tool=name, arguments=raw_args, ok=False, error=f"Unknown tool “{name}”. This tool is not available.", summary="Unknown tool")
    try:
        args = spec.args_model.model_validate(raw_args)
        if getattr(args, "project_name", None) is not None:
            raise ToolError(
                f"Unresolved reference field project_name for {name}. Names must be converted to ids by the resolution step before the tool runs."
            )
        data, summary = spec.handler(ctx, args)
        return ToolResult(
            tool=name,
            arguments=args.model_dump(mode="json"),
            ok=True,
            data=data,
            summary=summary,
            duration_ms=int((time.perf_counter() - started) * 1000),
        )
    except ValidationError as exc:
        errs = "; ".join(f"{'.'.join(str(p) for p in e['loc'])}: {e['msg']}" for e in exc.errors())
        return ToolResult(
            tool=name,
            arguments=raw_args,
            ok=False,
            error=f"Invalid arguments for {name}: {errs}",
            summary="Invalid arguments",
            duration_ms=int((time.perf_counter() - started) * 1000),
        )
    except ToolError as exc:
        return ToolResult(
            tool=name,
            arguments=raw_args,
            ok=False,
            error=str(exc),
            summary=str(exc),
            duration_ms=int((time.perf_counter() - started) * 1000),
        )
    except Exception as exc:  # unexpected: log and return a safe error
        logger.exception("Tool %s failed unexpectedly", name)
        return ToolResult(
            tool=name,
            arguments=raw_args,
            ok=False,
            error="The tool failed unexpectedly. No data was changed.",
            summary="Tool failed",
            duration_ms=int((time.perf_counter() - started) * 1000),
        )


__all__ = [
    "ToolContext",
    "ToolError",
    "ToolResult",
    "READ_TOOL_SPECS",
    "CONSEQUENTIAL_TOOL_ARG_MODELS",
    "TOOL_DESCRIPTIONS",
    "get_tool_descriptions",
    "run_read_tool",
    "CreateTaskArgs",
    "UpdateTaskArgs",
    "writes",
]
