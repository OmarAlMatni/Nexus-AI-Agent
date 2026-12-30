"""Deterministic response composers built only from tool results and risk findings."""
from typing import Any

STATUS_LABEL = {
    "backlog": "Backlog",
    "todo": "To do",
    "in_progress": "In progress",
    "in_review": "In review",
    "done": "Done",
    "planning": "Planning",
    "active": "Active",
    "on_hold": "On hold",
    "completed": "Completed",
    "archived": "Archived",
}
SEVERITY_LABEL = {"critical": "Critical", "high": "High", "medium": "Medium", "low": "Low"}


def _label(value: str) -> str:
    return STATUS_LABEL.get(value, value.replace("_", " ").capitalize())


def _by_tool(results: list[dict[str, Any]]) -> dict[str, dict[str, Any]]:
    found: dict[str, dict[str, Any]] = {}
    for r in results:
        if r.get("ok") and r.get("data") is not None:
            found[r["tool"]] = r["data"]
    return found


def _fmt_days(n: int) -> str:
    return "1 day" if n == 1 else f"{n} days"


def _section_project_status(d: dict[str, Any]) -> str:
    p, m = d["project"], d["metrics"]
    lines = [
        f"**{p['name']}** is {_label(p['status']).lower()} — {m['completion_percentage']}% complete "
        f"({m['completed_tasks']}/{m['total_tasks']} tasks).",
    ]
    counts = f"{m['overdue_tasks']} overdue · {m['blocked_tasks']} blocked · {m['in_progress_tasks']} in progress · {m['unassigned_open_tasks']} unassigned"
    lines.append(counts)
    if p.get("days_until_due") is not None:
        if p["days_until_due"] < 0:
            lines.append(f"Deadline {p['due_date']} passed {_fmt_days(abs(p['days_until_due']))} ago.")
        elif p["days_until_due"] == 0:
            lines.append(f"Deadline is today ({p['due_date']}).")
        else:
            lines.append(f"Deadline {p['due_date']} — {_fmt_days(p['days_until_due'])} left.")
    else:
        lines.append("No project deadline is set.")
    lines.append(f"Rule-based risk level: **{d['risk_level']}** (score {d['risk_score']:.0f}/100).")
    return "\n".join(lines)


def _section_tasks(d: dict[str, Any]) -> str:
    tasks = d.get("tasks", [])
    if not tasks:
        return f"**Tasks in {d['project']['name']}**: none match this view."
    lines = [f"**Tasks in {d['project']['name']}** ({d['total']})"]
    for status in ("backlog", "todo", "in_progress", "in_review", "done"):
        group = [t for t in tasks if t["status"] == status]
        if not group:
            continue
        lines.append(f"- **{_label(status)}** ({len(group)}):")
        for t in group[:8]:
            meta = [t["assignee"] or "Unassigned", t["priority"]]
            if t.get("due_date"):
                meta.append(f"due {t['due_date']}" + (" · overdue" if t.get("is_overdue") else ""))
            if t.get("is_blocked"):
                meta.append("blocked")
            if t.get("is_critical"):
                meta.append("critical")
            lines.append(f"  - {t['title']} — {', '.join(meta)}")
        if len(group) > 8:
            lines.append(f"  - …and {len(group) - 8} more")
    return "\n".join(lines)


def _section_overdue(d: dict[str, Any]) -> str:
    items = d.get("overdue_tasks", [])
    if not items:
        return "**Overdue tasks:** none. No unfinished task has passed its due date."
    lines = [f"**Overdue tasks ({len(items)})**"]
    for t in items:
        who = t["assignee"] or "Unassigned"
        proj = f" · {t['project_name']}" if d.get("scope") == "workspace" and t.get("project_name") else ""
        lines.append(f"- “{t['title']}” — due {t['due_date']}, {_fmt_days(t['days_overdue'])} late · {who}{proj}")
    return "\n".join(lines)


def _section_blocked(d: dict[str, Any]) -> str:
    items = d.get("blocked_tasks", [])
    if not items:
        return "**Blocked tasks:** none. Every unfinished task has its dependencies satisfied."
    lines = [f"**Blocked tasks ({len(items)})**"]
    for t in items:
        deps = ", ".join(f"“{b['title']}” ({_label(b['status']).lower()})" for b in t["blocked_by"])
        lines.append(f"- “{t['title']}” ({_label(t['status']).lower()}, {t['assignee'] or 'Unassigned'}) waits on {deps}")
    return "\n".join(lines)


def _section_deadlines(d: dict[str, Any]) -> str:
    tasks = d.get("upcoming_tasks", [])
    projects = d.get("project_deadlines", [])
    if not tasks and not projects:
        return f"**Upcoming deadlines (next {d['window_days']} days):** none."
    lines = [f"**Upcoming deadlines (next {d['window_days']} days)**"]
    for p in projects:
        lines.append(f"- Project **{p['name']}** — due {p['due_date']} ({_fmt_days(p['days_left'])} left)")
    for t in tasks:
        when = "today" if t["days_left"] == 0 else f"in {_fmt_days(t['days_left'])}"
        who = t["assignee"] or "Unassigned"
        proj = f" · {t['project_name']}" if t.get("project_name") else ""
        lines.append(f"- “{t['title']}” — due {t['due_date']} ({when}) · {who} · {t['priority']}{proj}")
    return "\n".join(lines)


def _section_workload(d: dict[str, Any]) -> str:
    members = d.get("members", [])
    if not members:
        lines = ["**Team workload:** no members found in this workspace."]
    else:
        lines = [f"**Team workload** — {d.get('scope', 'workspace')}"]
        for w in members:
            lines.append(
                f"- **{w['name']}** — {w['open_tasks']} open ({w['in_progress']} in progress, {w['overdue']} overdue), "
                f"{w['completed']} done · capacity: {w['capacity_state']}"
            )
        lines.append(f"Average open tasks per active member: {d.get('average_open_tasks', 0)}. Unassigned open tasks: {d.get('unassigned_open_tasks', 0)}.")
    return "\n".join(lines)


def _section_priorities(d: dict[str, Any]) -> str:
    ranked = d.get("ranked_tasks", [])
    if not ranked:
        return f"**Priorities for {d['project']['name']}:** no open tasks to rank."
    lines = [f"**Suggested priority order — {d['project']['name']}**"]
    for i, t in enumerate(ranked, start=1):
        who = t["assignee"] or "Unassigned"
        due = f", due {t['due_date']}" if t.get("due_date") else ""
        lines.append(f"{i}. **{t['title']}** (score {t['score']}, {who}{due}) — {'; '.join(t['reasons'])}")
    lines.append(f"_Method: {d['method']}_")
    return "\n".join(lines)


def _section_findings(findings: list[dict[str, Any]]) -> str:
    if not findings:
        return "**Risk findings:** none detected by the current checks."
    lines = ["**Findings** (computed from stored task data)"]
    for f in findings:
        lines.append(f"- **{SEVERITY_LABEL.get(f['severity'], f['severity'])} · {f['title']}**")
        for ev in f.get("evidence", [])[:4]:
            lines.append(f"  - {ev}")
        lines.append(f"  - _Next step:_ {f['recommended_next_step']}")
    return "\n".join(lines)


def _report(data: dict[str, Any]) -> str:
    p = data["project"]
    m = data["metrics"]
    lines = [
        f"## Project report — {p['name']}",
        f"_Generated {data['generated_at']} from stored task data. Metrics are calculated. The risk level is a rule-based score, not a prediction._",
        "",
        f"**Completion:** {m['completion_percentage']}% ({m['completed_tasks']}/{m['total_tasks']} tasks)  ",
        f"**Risk level:** {data['risk_level']} (score {data['risk_score']:.0f}/100)  ",
    ]
    if m.get("project_due_date"):
        days = m.get("days_until_due")
        if days is not None and days < 0:
            lines.append(f"**Deadline:** {m['project_due_date']} (passed {_fmt_days(abs(days))} ago)")
        else:
            lines.append(f"**Deadline:** {m['project_due_date']} ({_fmt_days(days or 0)} left)")
    lines += ["", "**Summary**", data["deterministic_summary"], ""]
    by_status = data.get("tasks_by_status", {})
    by_priority = data.get("tasks_by_priority", {})
    lines.append("**Task breakdown**")
    lines.append("- By status: " + " · ".join(f"{_label(k)} {v}" for k, v in by_status.items()))
    lines.append("- By priority: " + " · ".join(f"{k} {v}" for k, v in by_priority.items()))
    lines.append("")
    lines.append("**Risk findings**")
    if data.get("findings"):
        for f in data["findings"]:
            lines.append(f"- **{SEVERITY_LABEL.get(f['severity'], f['severity'])} · {f['title']}** — {f['recommended_next_step']}")
    else:
        lines.append("- None detected by the current checks.")
    upcoming = data.get("upcoming_deadlines", [])
    lines += ["", "**Upcoming deadlines (next 7 days)**"]
    if upcoming:
        for t in upcoming:
            when = "today" if t["days_left"] == 0 else f"in {_fmt_days(t['days_left'])}"
            lines.append(f"- “{t['title']}” — due {t['due_date']} ({when}) · {t['assignee'] or 'Unassigned'}")
    else:
        lines.append("- None.")
    if data.get("findings"):
        lines += ["", "**Recommended next steps**"]
        for i, f in enumerate(data["findings"][:4], start=1):
            lines.append(f"{i}. {f['recommended_next_step']}")
    return "\n".join(lines)


GENERAL_HELP = """I'm Nexus, your project manager assistant. I answer from your workspace's stored data. For example:

- “What is the status of the Website Redesign project?”
- “Which tasks are overdue?”
- “Why is my project behind schedule?”
- “Who has too much work right now?”
- “Create a task to resolve the API integration issue and assign it to Alex.”
- “Mark ‘Set up CI pipeline’ as done.”
- “Generate a project report.”

I never change data without your approval: task changes appear as proposals with **Approve** and **Reject** buttons."""


_PROJECT_SELECTION_REASON = {
    "named": "named in your request",
    "conversation": "from this conversation's selected project",
    "only_project": "the only active project in the workspace",
    "auto": "auto-selected: the active project with the nearest deadline",
}


def basic_mode_note(state: dict[str, Any]) -> str:
    """Honest disclosure for answers built without the AI planner (offline or fallback)."""
    plan = state.get("plan") or {}
    mode = state.get("mode") or "offline"
    if mode == "llm" and plan.get("source") == "llm":
        return ""
    context = state.get("context") or {}
    selection = context.get("project_selection") or {}
    if selection:
        name = selection.get("name")
        reason = _PROJECT_SELECTION_REASON.get(str(selection.get("reason") or ""), "selected for this run")
        scope = f"**{name}** ({reason})" if name else "no project selected (workspace-wide)"
    else:
        project = context.get("project") or {}
        scope = f"**{project.get('name')}** (selection reason not recorded)" if project.get("name") else "no project selected (workspace-wide)"
    if mode == "offline":
        intro = "Basic mode was used (no AI planner is configured)."
    else:
        intro = "The AI planner was unavailable for at least one step, so basic mode was used for that step."
    unapplied = plan.get("unapplied_references") or []
    if unapplied:
        unapplied_text = "Stated member/project names that could not be applied: " + "; ".join(unapplied) + "."
    else:
        unapplied_text = "Stated member/project names not applied: none."
    return (
        f"**Basic mode note:** {intro} Project scope: {scope}. {unapplied_text} "
        "Other qualifiers (priority, status, dates) may not be reflected in basic mode."
    )


def compose_offline_response(state: dict[str, Any]) -> str:
    intent = state.get("intent", "information")
    results = state.get("tool_results", [])
    data = _by_tool(results)
    errors = [r["error"] for r in results if not r.get("ok") and r.get("error")]

    if intent == "general" and not results:
        return GENERAL_HELP

    if intent == "report" and "generate_project_report" in data:
        body = _report(data["generate_project_report"])
        if errors:
            body += "\n\n_Some checks could not run: " + " ".join(errors) + "_"
        return body

    sections: list[str] = []
    if intent == "analytical" and state.get("risk_assessment"):
        m = state["risk_assessment"]["metrics"]
        pname = state["risk_assessment"].get("project_name", "This project")
        sections.append(
            f"I analyzed **{pname}** from stored task data: {m['completed_tasks']} of {m['total_tasks']} tasks done "
            f"({m['completion_percentage']}%), {m['overdue_tasks']} overdue, {m['blocked_tasks']} blocked. "
            "These are the findings the rules engine detected:"
        )
    for tool in (
        "get_project_status",
        "get_project_tasks",
        "get_overdue_tasks",
        "get_blocked_tasks",
        "get_upcoming_deadlines",
        "get_team_workload",
        "suggest_priorities",
    ):
        if tool not in data:
            continue
        d = data[tool]
        if tool == "get_project_status":
            sections.append(_section_project_status(d))
        elif tool == "get_project_tasks":
            sections.append(_section_tasks(d))
        elif tool == "get_overdue_tasks":
            sections.append(_section_overdue(d))
        elif tool == "get_blocked_tasks":
            sections.append(_section_blocked(d))
        elif tool == "get_upcoming_deadlines":
            sections.append(_section_deadlines(d))
        elif tool == "get_team_workload":
            sections.append(_section_workload(d))
        elif tool == "suggest_priorities":
            sections.append(_section_priorities(d))

    findings = state.get("risk_findings") or []
    if intent in ("analytical",) or findings:
        if findings or state.get("risk_assessment"):
            sections.append(_section_findings(findings))
    if findings:
        top = findings[0]
        sections.append(f"**Recommendation:** {top['recommended_next_step']}")
    if intent == "analytical" and state.get("risk_assessment"):
        sections.append(
            "_Risk level is a rule-based assessment (deterministic checks on task data), not a prediction of future delays._"
        )
    if not sections:
        sections.append(GENERAL_HELP)
    if errors:
        sections.append("**Could not complete:** " + " ".join(errors))
    return "\n\n".join(sections)


def compose_pending_message(state: dict[str, Any]) -> str:
    proposals = state.get("proposed_actions", [])
    errors = state.get("proposal_errors", [])
    lines: list[str] = []
    if proposals:
        n = len(proposals)
        lines.append(
            f"I prepared {n} proposal{'s' if n != 1 else ''} for your approval. **Nothing has changed yet** — a proposal only runs after you approve it."
        )
        lines.append("")
        for p in proposals:
            pv = p.get("proposed_values", {})
            if p.get("tool_name") == "create_task":
                details = [f"project **{pv.get('project_name')}**", f"priority {pv.get('priority')}"]
                if pv.get("assignee"):
                    details.append(f"assignee {pv['assignee']}")
                if pv.get("due_date"):
                    details.append(f"due {pv['due_date']}")
                if pv.get("is_critical"):
                    details.append("critical")
                lines.append(f"- **Create task** “{pv.get('title')}” — {', '.join(details)}")
            else:
                changes = ", ".join(f"{k} → {v}" for k, v in (pv.get("changes") or {}).items() if k != "task")
                lines.append(f"- **Update task** “{pv.get('title')}” — {changes}")
        lines.append("")
        lines.append("Use **Approve** to execute or **Reject** to discard. Proposals expire automatically.")
    if errors:
        if lines:
            lines.append("")
        lines.append("**I could not prepare part of the request:** " + " ".join(errors))
    return "\n".join(lines) if lines else GENERAL_HELP


def compose_rejection_message(state: dict[str, Any]) -> str:
    approval = state.get("approval") or {}
    proposals = {p["id"]: p for p in state.get("proposed_actions", [])}
    rejected = proposals.get(str(approval.get("proposal_id", "")))
    lines = ["No changes were made. I rejected the proposal" + (f" to {rejected.get('proposed_values', {}).get('title') and '“' + rejected['proposed_values']['title'] + '”' or ''}") + " as you asked."]
    remaining = [p for p in proposals.values() if p.get("id") != str(approval.get("proposal_id", "")) and p.get("status") == "pending"]
    if remaining:
        lines.append("")
        lines.append(f"{len(remaining)} other proposal{'s' if len(remaining) != 1 else ''} still wait for your decision in the proposal list.")
    lines.append("Tell me if you want a different change.")
    return "\n".join(lines)


def _remaining_line(remaining: int) -> list[str]:
    if not remaining:
        return []
    return ["", f"{remaining} other proposal{'s' if remaining != 1 else ''} still wait for your decision in the proposal list."]


def expiry_message_for(proposed_values: dict[str, Any], *, remaining: int = 0) -> str:
    title = str(proposed_values.get("title") or "")
    label = f" “{title}”" if title else ""
    lines = [f"No changes were made. The proposal{label} expired before you approved it."]
    lines.extend(_remaining_line(remaining))
    lines.append("Ask me to prepare it again if you still want this change.")
    return "\n".join(lines)


def stale_message_for(proposed_values: dict[str, Any], *, reason: str | None = None, remaining: int = 0) -> str:
    lines = [f"No changes were made. {reason or 'The board changed since this was proposed — please re-propose it.'}"]
    lines.extend(_remaining_line(remaining))
    return "\n".join(lines)


def failure_message_for(proposed_values: dict[str, Any], *, error: str | None = None, remaining: int = 0) -> str:
    title = str(proposed_values.get("title") or "")
    label = f" “{title}”" if title else ""
    lines = [f"The approved action{label} could not be completed. {error or 'Unknown error'}"]
    lines.extend(_remaining_line(remaining))
    return "\n".join(lines)


def rejection_message_for(proposed_values: dict[str, Any], *, remaining: int = 0) -> str:
    title = str(proposed_values.get("title") or "")
    label = f" “{title}”" if title else ""
    lines = [f"No changes were made. I rejected the proposal{label} as you asked."]
    lines.extend(_remaining_line(remaining))
    lines.append("Tell me if you want a different change.")
    return "\n".join(lines)


def compose_expiry_message(state: dict[str, Any]) -> str:
    approval = state.get("approval") or {}
    proposals = {p["id"]: p for p in state.get("proposed_actions", [])}
    expired_id = str(approval.get("proposal_id", ""))
    expired = proposals.get(expired_id)
    remaining = len([p for p in proposals.values() if p.get("id") != expired_id and p.get("status") == "pending"])
    return expiry_message_for((expired or {}).get("proposed_values") or {}, remaining=remaining)


def _proposal_for_approval(state: dict[str, Any]) -> tuple[dict[str, Any], int]:
    approval = state.get("approval") or {}
    proposals = {p["id"]: p for p in state.get("proposed_actions", [])}
    target_id = str(approval.get("proposal_id", ""))
    target = proposals.get(target_id) or {}
    remaining = len([p for p in proposals.values() if p.get("id") != target_id and p.get("status") == "pending"])
    return target, remaining


def compose_stale_message(state: dict[str, Any]) -> str:
    approval = state.get("approval") or {}
    target, remaining = _proposal_for_approval(state)
    return stale_message_for(target.get("proposed_values") or {}, reason=approval.get("outcome_message"), remaining=remaining)


def compose_failure_message(state: dict[str, Any]) -> str:
    approval = state.get("approval") or {}
    target, remaining = _proposal_for_approval(state)
    return failure_message_for(target.get("proposed_values") or {}, error=approval.get("outcome_message"), remaining=remaining)


def compose_execution_message(state: dict[str, Any]) -> str:
    results = state.get("execution_results", [])
    if not results:
        return "No approved action was executed."
    ok = [r for r in results if r.get("status") == "executed"]
    failed = [r for r in results if r.get("status") != "executed"]
    lines: list[str] = []
    for r in ok:
        lines.append(f"**Approved and executed.** {r.get('message', '')}")
        res = r.get("result") or {}
        if res.get("task_id"):
            lines.append(f"- Task ID: `{res['task_id']}`")
        lines.append("- The change is saved in the database and recorded in the audit log.")
    for r in failed:
        lines.append(f"**The approved action could not be completed.** {r.get('error', 'Unknown error')}")
    return "\n".join(lines)
