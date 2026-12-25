"""Deterministic (no-LLM) logic for the agent.

Used when no Gemini key is configured (documented "offline" mode) and as a
fallback when an LLM call fails. It only picks tools and parses requests; all
facts still come from the same tool implementations and risk engine.
"""
from datetime import date, timedelta
import re
from typing import Any

from app.agents.schemas import ActionItem
from app.agents.tools import READ_TOOL_SPECS

ACTION_START_RE = re.compile(
    r"^\s*(?:please\s+|can you\s+|could you\s+|would you\s+|i want you to\s+|i need you to\s+|hey\s+)?"
    r"(?:create|add|make|new|assign|reassign|mark|move|update|rename|set|change|close|complete|finish|delete|remove)\b",
    re.I,
)
ACTION_TASK_RE = re.compile(r"\b(?:create|add|make|new)\s+(?:a\s+|an\s+|new\s+)?task\b|\bassign\s+(?:it|this|that|the task)\b|\bmark\b[^.?!]*\bas\b", re.I)
REPORT_RE = re.compile(r"\b(report|weekly summary|status summary|executive summary|project summary|generate a summary)\b", re.I)
ANALYTICAL_RE = re.compile(
    r"(\bwhy\b|\bbehind\b|\brisks?\b|\bhealth\b|\bassess(ment)?\b|\banaly[sz]e\b|\banalysis\b|\bbottleneck\b|\bwhat should\b|"
    r"\brecommend\w*\b|\bfocus\b|\bworried\b|\bconcern\w*\b|\bon track\b|\bproblems?\b|\bdelay(ed|s)?\b|"
    r"\bwhat(?:'s| is) going wrong\b|\bwhat can we do\b|\bimprove\b|\bcritical situation\b)",
    re.I,
)
GENERAL_RE = re.compile(r"^\s*(hi|hello|hey|thanks|thank you|good (morning|evening|afternoon)|help)\b|\bwhat can you do\b", re.I)
LIST_TASKS_RE = re.compile(
    r"(\b(list|show|all|see|view|what|which)\b[^.?!]*\btasks?\b|\btasks? (?:in|of|for|assigned to|owned by)\b|^\s*(?:my\s+)?tasks\b|assigned to me)",
    re.I,
)
STATUS_RE = re.compile(r"\b(status|progress|overview|how (?:is|are|far)|percent|completion|complete)\b", re.I)

WEEKDAYS = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"]
MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"]

DUE_RE = re.compile(
    r"\b(?:due|by|deadline(?:\s+is)?|before|until)\s+(?:on\s+|next\s+)?"
    r"(tomorrow|today|tonight|next week|next month|in\s+\d+\s+(?:days?|weeks?)|next\s+\w+day|"
    r"(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday)|"
    r"(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+\d{1,2}|\d{4}-\d{2}-\d{2}|\d{1,2}/\d{1,2}(?:/\d{2,4})?)",
    re.I,
)
PRIORITY_RE = re.compile(r"\b(low|medium|high|urgent)\s*priority\b|\bpriority\s*(?:to|is|:|=)?\s*(low|medium|high|urgent)\b", re.I)
ASSIGN_RE = re.compile(r"\b(?:assign(?:ed)?\s+(?:it\s+|this\s+|the task\s+|task\s+)?to|assignee\s*(?:is|:)\s*|assigned\s+to)\s+@?([A-Za-z][\w.'-]*(?:\s+[A-Z][\w.'-]*)?)")
PROJECT_PHRASE_RE = re.compile(r"\b(?:in|for)\s+(?:the\s+)?project\s+[\"“']?([A-Za-z][\w\s-]*?)[\"”']?(?:[,.;!?]|$|\s+(?:due|assign|priority|by|with)\b)", re.I)


# ------------------------------------------------------------------ intent + plan
def classify_intent(message: str) -> tuple[str, str]:
    text = message.strip()
    if ACTION_START_RE.search(text) or ACTION_TASK_RE.search(text):
        return "action", "Rule-based match: the message starts with an action verb or asks to create/change a task."
    if REPORT_RE.search(text):
        return "report", "Rule-based match: the message asks for a report or summary document."
    if ANALYTICAL_RE.search(text):
        return "analytical", "Rule-based match: the message asks why, asks for risks, or asks for a recommendation."
    if GENERAL_RE.search(text) and len(text.split()) <= 8:
        return "general", "Rule-based match: greeting or capability question."
    return "information", "Rule-based match: the message asks for project facts."


def plan_tools(intent: str, message: str) -> tuple[list[str], bool]:
    text = message.lower()
    tools: list[str] = []

    def add(name: str) -> None:
        if name in READ_TOOL_SPECS and name not in tools:
            tools.append(name)

    if intent == "action":
        is_create = bool(re.search(r"\b(?:create|add|make|new)\b[^.?!]{0,30}\btask\b", text))
        if not is_create:
            add("get_project_tasks")
        return tools, False
    if intent == "report":
        return ["generate_project_report", "get_team_workload", "get_upcoming_deadlines"], True
    if intent == "general":
        return [], False
    if intent == "analytical":
        add("get_project_status")
        add("get_overdue_tasks")
        add("get_blocked_tasks")
        add("get_upcoming_deadlines")
        if re.search(r"workload|team|who|capacity|busy|overload|focus|priorit", text):
            add("get_team_workload")
        if re.search(r"priorit|focus|what should|recommend|improve", text):
            add("suggest_priorities")
        return tools, True

    # information
    has_specific = False
    if re.search(r"overdue|late\b|past due", text):
        add("get_overdue_tasks")
        has_specific = True
    if re.search(r"block|depend|waiting|stuck", text):
        add("get_blocked_tasks")
        has_specific = True
    if re.search(r"deadline|upcoming|milestone|due (?:soon|this|next|in)|coming up", text):
        add("get_upcoming_deadlines")
        has_specific = True
    if re.search(r"workload|team|who\b|busy|capacity|available|overload|assign", text):
        add("get_team_workload")
        has_specific = True
    if re.search(r"priorit", text):
        add("suggest_priorities")
        has_specific = True
    if STATUS_RE.search(text) and not re.search(r"\btasks?\b.*\b(status|progress)\b", text):
        add("get_project_status")
        add("get_overdue_tasks")
        add("get_blocked_tasks")
        add("get_upcoming_deadlines")
        has_specific = True
    if LIST_TASKS_RE.search(text) and not has_specific:
        add("get_project_tasks")
        has_specific = True
    if not has_specific:
        add("get_project_status")
    return tools, False


# ------------------------------------------------------------------ date parsing
def parse_due_date(raw: str | None, today: date) -> str | None:
    if not raw:
        return None
    value = raw.strip().lower().rstrip(".,")
    try:
        if re.fullmatch(r"\d{4}-\d{2}-\d{2}", value):
            return date.fromisoformat(value).isoformat()
        m = re.fullmatch(r"(\d{1,2})/(\d{1,2})(?:/(\d{2,4}))?", value)
        if m:
            month, day = int(m.group(1)), int(m.group(2))
            year = int(m.group(3)) if m.group(3) else today.year
            if year < 100:
                year += 2000
            return date(year, month, day).isoformat()
        if value in ("today", "tonight"):
            return today.isoformat()
        if value == "tomorrow":
            return (today + timedelta(days=1)).isoformat()
        if value == "next week":
            return (today + timedelta(days=7)).isoformat()
        if value == "next month":
            return (today + timedelta(days=30)).isoformat()
        m = re.fullmatch(r"in (\d+) (day|days|week|weeks)", value)
        if m:
            n = int(m.group(1)) * (7 if m.group(2).startswith("week") else 1)
            return (today + timedelta(days=n)).isoformat()
        for prefix in ("next ", "this ", ""):
            if value.startswith(prefix) or prefix == "":
                day_name = value[len(prefix):] if prefix else value
                if day_name in WEEKDAYS:
                    target = WEEKDAYS.index(day_name)
                    delta = (target - today.weekday()) % 7
                    if delta == 0 or prefix == "next ":
                        delta = delta or 7
                        if prefix == "next " and delta == 0:
                            delta = 7
                    return (today + timedelta(days=delta)).isoformat()
        m = re.fullmatch(r"([a-z]+)\.? (\d{1,2})", value)
        if m:
            for i, month_name in enumerate(MONTHS):
                if month_name.startswith(m.group(1)) or (m.group(1) == "sept" and month_name == "september"):
                    day = int(m.group(2))
                    candidate = date(today.year, i + 1, day)
                    if candidate < today:
                        candidate = date(today.year + 1, i + 1, day)
                    return candidate.isoformat()
    except ValueError:
        return None
    return None


# ------------------------------------------------------------------ action extraction
def _find_member_name(text: str, members: list[dict[str, Any]], me_name: str | None = None) -> str | None:
    m = ASSIGN_RE.search(text)
    hint = m.group(1).strip().lower().rstrip(".,;:!?'\"") if m else None
    if hint in ("me", "myself") and me_name:
        return me_name
    candidates = sorted(members, key=lambda u: len(u["name"]), reverse=True)
    if hint:
        for u in candidates:
            full = u["name"].lower()
            first = full.split()[0]
            if full == hint or full.startswith(hint) or first == hint or hint == u.get("email", "").lower().split("@")[0]:
                return u["name"]
    lowered = text.lower()
    for u in candidates:
        full = u["name"].lower()
        if re.search(r"\b(?:assign\w*|to|for)\b[^.?!]{0,25}" + re.escape(full), lowered):
            return u["name"]
    for u in candidates:
        first = u["name"].lower().split()[0]
        if re.search(r"\b(?:assign\w*|to|for)\b[^.?!]{0,25}\b" + re.escape(first) + r"\b", lowered):
            return u["name"]
    return None


def _find_project_name(text: str, projects: list[dict[str, Any]]) -> str | None:
    lowered = text.lower()
    for p in sorted(projects, key=lambda p: len(p["name"]), reverse=True):
        if p["name"].lower() in lowered:
            return p["name"]
    m = PROJECT_PHRASE_RE.search(text)
    if m:
        return m.group(1).strip()
    return None


def _find_priority(text: str) -> str | None:
    m = PRIORITY_RE.search(text)
    if not m:
        return None
    return (m.group(1) or m.group(2) or "").lower() or None


def _match_status(text: str) -> str | None:
    lowered = text.lower()
    if re.search(r"\b(mark|move|set|change|put)\b[^.?!]*\b(?:as|to)\s+(done|complete|completed|in progress|in review|to do|todo|backlog)\b", lowered):
        m = re.search(r"\b(?:as|to)\s+(done|complete|completed|in progress|in review|to do|todo|backlog)\b", lowered)
        raw = m.group(1) if m else ""
    elif re.search(r"\b(complete|finish|close)\b", lowered):
        raw = "done"
    elif re.search(r"\bstart\b", lowered):
        raw = "in progress"
    else:
        return None
    return {
        "done": "done",
        "complete": "done",
        "completed": "done",
        "in progress": "in_progress",
        "in review": "in_review",
        "to do": "todo",
        "todo": "todo",
        "backlog": "backlog",
    }.get(raw)


def _match_task(text: str, tasks: list[dict[str, Any]]) -> dict[str, Any] | None:
    lowered = text.lower().strip(" ?!.")
    best: tuple[float, dict[str, Any]] | None = None
    tie = False
    for task in tasks:
        title = task["title"].lower()
        if title and title in lowered:
            score = 2.0 + len(title)
        else:
            words = [w for w in re.findall(r"[a-z0-9]+", title) if len(w) > 2]
            if not words:
                continue
            hits = sum(1 for w in words if re.search(r"\b" + re.escape(w) + r"s?\b", lowered))
            score = hits / len(words)
            if score < 0.6:
                continue
        if best is None or score > best[0]:
            best, tie = (score, task), False
        elif score == best[0]:
            tie = True
    if best is None or tie:
        return None
    return best[1]


def extract_actions(message: str, context: dict[str, Any], today: date) -> tuple[list[ActionItem], list[str]]:
    """Rule-based action extraction. Returns (actions, errors)."""
    text = message.strip()
    projects = context.get("projects", [])
    members = context.get("members", [])
    tasks = context.get("tasks", [])
    project_name = _find_project_name(text, projects)
    is_create = bool(re.search(r"\b(?:create|add|make|new)\b[^.?!]{0,30}\btask\b", text, re.I))
    due_match = DUE_RE.search(text)
    due_date = parse_due_date(due_match.group(1), today) if due_match else None
    if due_match and not due_date:
        return [], [f"I could not read the due date “{due_match.group(1)}”. Please use a format like 2026-01-15 or “Friday”."]
    priority = _find_priority(text)
    assign_match = ASSIGN_RE.search(text)
    assignee = _find_member_name(text, members, context.get("me"))
    if assign_match and not assignee:
        requested = assign_match.group(1).strip().rstrip(".,;:!?").strip()
        names = ", ".join(m["name"] for m in members) or "none"
        return [], [f"No workspace member matches “{requested}”. Workspace members: {names}."]
    explanation = f'Requested by you: “{text[:160]}”'

    if is_create:
        m = re.search(r"\b(?:create|add|make|new)\s+(?:a\s+|an\s+|new\s+)?task\s*(?:to|titled|called|named|for|about|:|-)?\s*(.+)$", text, re.I)
        raw_title = m.group(1).strip() if m else ""
        title = re.split(
            r"\s+(?:and\s+assign|and\s+set|and\s+mark|assigned\s+to|assign\s+(?:it|this|to)|due\s|with\s+priority|priority\s|in\s+(?:the\s+)?project|for\s+(?:the\s+)?project|to\s+(?:the\s+)?project)\b|,\s*|\s+with\s+",
            raw_title,
            maxsplit=1,
            flags=re.I,
        )[0]
        title = title.strip(" .,:;\"'“”")
        if len(title) < 2:
            return [], ["I could not find a task title. Try: “Create a task to fix the login bug and assign it to Alex.”"]
        if len(title) > 240:
            title = title[:240].rstrip()
        status = "todo"
        if re.search(r"\bin progress\b", text, re.I):
            status = "in_progress"
        elif re.search(r"\bin review\b", text, re.I):
            status = "in_review"
        elif re.search(r"\bbacklog\b", text, re.I):
            status = "backlog"
        action = ActionItem(
            tool_name="create_task",
            project_name=project_name,
            title=title,
            status=status,
            priority=priority or "medium",
            assignee_name=assignee,
            due_date=due_date,
            is_critical=bool(re.search(r"\bcritical\b", text, re.I)),
            explanation=explanation,
        )
        return [action], []

    # update
    task = _match_task(text, tasks)
    if task is None:
        return [], ["I could not find which task you mean. Ask me to list the project tasks first, then use the task title."]
    status = _match_status(text)
    rename = None
    rm = re.search(r"\brename\b[^.?!]*\bto\s+[\"“']?([^\"”']+?)[\"”']?\s*$", text, re.I)
    if rm:
        rename = rm.group(1).strip(" .")
    description = None
    if status is None and priority is None and assignee is None and due_date is None and rename is None:
        return [], [f"I could not determine what to change on “{task['title']}”. Try: “Mark ‘{task['title']}’ as done” or “Set its priority to high”."]
    action = ActionItem(
        tool_name="update_task",
        project_name=project_name or task.get("project_name"),
        task_title=task["title"],
        title=rename,
        description=description,
        status=status,
        priority=priority,
        assignee_name=assignee,
        due_date=due_date,
        explanation=explanation,
    )
    return [action], []
