"""Grounding validator for agent final responses (Phase 1a).

This is a pure, fail-closed check on LLM prose. It does not touch the approval or
write path. It builds an evidence corpus from one run, derives the allowed numbers,
dates and names from that corpus, and checks the LLM answer against those sets.
If any claim is not in the evidence, the prose is discarded and the deterministic
offline template is used (grounding=fallback).

The failure caveat is separate: every answer must name the tools that failed or
returned no data, even when the model text does not mention them.
"""
from __future__ import annotations

from dataclasses import dataclass, field
from datetime import date
from decimal import Decimal, InvalidOperation
import json
import re
from typing import Any

from app.agents import responder
from app.core import clock
from app.core.config import settings

GROUNDING_PASSED = "passed"
GROUNDING_FALLBACK = "fallback"
GROUNDING_OFFLINE = "offline"

_MONTH_PATTERN = (
    r"(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|"
    r"sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)"
)
_ISO_DATE_RE = re.compile(r"(?<!\d)(\d{4}-\d{2}-\d{2})(?!\d)")
_MONTH_DAY_RE = re.compile(
    rf"\b({_MONTH_PATTERN})\.?\s+(\d{{1,2}})(?:st|nd|rd|th)?(?:\s*,?\s*(\d{{4}}))?\b",
    re.IGNORECASE,
)
_DAY_MONTH_RE = re.compile(
    rf"\b(\d{{1,2}})(?:st|nd|rd|th)?\s+({_MONTH_PATTERN})\.?(?:\s*,?\s*(\d{{4}}))?\b",
    re.IGNORECASE,
)
_NUMBER_CORE = r"(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?"
_NUMBER_RE = re.compile(rf"(?<!\w){_NUMBER_CORE}(?!\w)")
_NUMBER_FULL_RE = re.compile(_NUMBER_CORE)
_QUOTED_RE = re.compile(r"“([^”]+)”|\"([^\"\n]+)\"|‘([^’]+)’")
_MONTHS = {
    "jan": 1,
    "feb": 2,
    "mar": 3,
    "apr": 4,
    "may": 5,
    "jun": 6,
    "jul": 7,
    "aug": 8,
    "sep": 9,
    "oct": 10,
    "nov": 11,
    "dec": 12,
}
# Keys that carry member names, project names or task titles in tool results,
# risk findings and serialized proposal payloads.
_NAME_KEYS = {
    "name",
    "title",
    "scope",
    "full_name",
    "assignee",
    "assignee_name",
    "project",
    "project_name",
    "task",
    "task_title",
}


@dataclass(frozen=True)
class _DateSpan:
    start: int
    end: int
    raw: str
    iso: str | None
    month_day: tuple[int, int] | None
    has_year: bool


@dataclass
class AllowedSets:
    numbers: set[Decimal] = field(default_factory=set)
    dates: set[str] = field(default_factory=set)
    month_days: set[tuple[int, int]] = field(default_factory=set)
    names: set[str] = field(default_factory=set)


# ------------------------------------------------------------------ dates
def _parse_month(token: str) -> int | None:
    return _MONTHS.get(token.strip().lower().rstrip(".")[:3])


def _valid_iso(year: int, month: int, day: int) -> str | None:
    try:
        return date(year, month, day).isoformat()
    except ValueError:
        return None


def _extract_date_spans(text: str) -> list[_DateSpan]:
    found: list[_DateSpan] = []
    occupied: list[tuple[int, int]] = []
    for match in _ISO_DATE_RE.finditer(text):
        raw = match.group(1)
        iso = _valid_iso(int(raw[0:4]), int(raw[5:7]), int(raw[8:10]))
        if iso is None:
            continue
        found.append(_DateSpan(match.start(), match.end(), match.group(0), iso, (int(iso[5:7]), int(iso[8:10])), True))
        occupied.append((match.start(), match.end()))
    for pattern, month_group, day_group, year_group in (
        (_MONTH_DAY_RE, 1, 2, 3),
        (_DAY_MONTH_RE, 2, 1, 3),
    ):
        for match in pattern.finditer(text):
            if any(match.start() < end and start < match.end() for start, end in occupied):
                continue
            month = _parse_month(match.group(month_group))
            if month is None:
                continue
            day = int(match.group(day_group))
            year_raw = match.group(year_group)
            if year_raw:
                iso = _valid_iso(int(year_raw), month, day)
                span = _DateSpan(match.start(), match.end(), match.group(0), iso, (month, day), True)
            else:
                valid = _valid_iso(2024, month, day)  # leap year accepts Feb 29
                span = _DateSpan(match.start(), match.end(), match.group(0), None, (month, day) if valid else None, False)
            found.append(span)
            occupied.append((match.start(), match.end()))
    found.sort(key=lambda span: span.start)
    return found


def _mask_spans(text: str, spans: list[_DateSpan]) -> str:
    if not spans:
        return text
    chars = list(text)
    for span in spans:
        for index in range(span.start, min(span.end, len(chars))):
            chars[index] = " "
    return "".join(chars)


def _mask_dates(text: str) -> str:
    return _mask_spans(text, _extract_date_spans(text))


def _is_only_date_or_number(value: str) -> bool:
    text = value.strip()
    if not text:
        return True
    if _NUMBER_FULL_RE.fullmatch(text):
        return True
    spans = _extract_date_spans(text)
    if not spans:
        return False
    masked = _mask_spans(text, spans)
    return not re.sub(r"[\s.,;:()]+", "", masked)


# ------------------------------------------------------------------ corpus + allowed sets
def build_evidence_corpus(state: dict[str, Any]) -> dict[str, Any]:
    """Serialize the evidence for one run: tool results, risk findings, proposal payloads."""
    raw = {
        "tool_results": state.get("tool_results") or [],
        "risk_findings": state.get("risk_findings") or [],
        "proposal_payloads": state.get("proposed_actions") or [],
    }
    return json.loads(json.dumps(raw, default=str))


def _add_number(numbers: set[Decimal], value: Any) -> None:
    if isinstance(value, bool):
        return
    try:
        numbers.add(Decimal(str(value)))
    except (InvalidOperation, ValueError):
        return


def _normalize_name(value: str) -> str:
    return " ".join(str(value).split()).strip().casefold()


def _add_name(names: set[str], value: str) -> None:
    normalized = _normalize_name(value)
    if normalized:
        names.add(normalized)


def _quoted_spans(text: str) -> list[str]:
    values: list[str] = []
    for match in _QUOTED_RE.finditer(text):
        content = next((group for group in match.groups() if group is not None), "")
        if content.strip():
            values.append(content.strip())
    return values


def _collect_dates(text: str, allowed: AllowedSets) -> None:
    for span in _extract_date_spans(text):
        if span.iso:
            allowed.dates.add(span.iso)
        if span.month_day is not None:
            allowed.month_days.add(span.month_day)


_CODE_TEXT_FINDING_FIELDS = ("title", "recommended_next_step")
_FINDINGS_KEYS = {"findings", "risk_findings"}


def _collect_code_text_numbers(text: str, allowed: AllowedSets) -> None:
    """Add numbers from code-generated text. Date-like tokens are masked first."""
    masked = _ISO_DATE_RE.sub(" ", text)
    for match in _NUMBER_RE.finditer(masked):
        _add_number(allowed.numbers, match.group(0).replace(",", ""))


def _collect_finding_numbers(entry: Any, allowed: AllowedSets) -> None:
    """Add numbers from a findings[] entry's code-generated text fields."""
    if not isinstance(entry, dict):
        return
    for key in _CODE_TEXT_FINDING_FIELDS:
        value = entry.get(key)
        if isinstance(value, str):
            _collect_code_text_numbers(value, allowed)
    evidence = entry.get("evidence")
    if isinstance(evidence, str):
        _collect_code_text_numbers(evidence, allowed)
    elif isinstance(evidence, list):
        for item in evidence:
            if isinstance(item, str):
                _collect_code_text_numbers(item, allowed)


def _walk_evidence(node: Any, allowed: AllowedSets) -> None:
    if isinstance(node, dict):
        for key, value in node.items():
            # Location-based allowlist: only code-generated finding fields and the
            # deterministic_summary field contribute numbers from strings. A bare
            # "title" key is not enough (task and deadline titles are user-written).
            if key in _FINDINGS_KEYS and isinstance(value, list):
                for entry in value:
                    _collect_finding_numbers(entry, allowed)
            elif key == "deterministic_summary" and isinstance(value, str):
                _collect_code_text_numbers(value, allowed)
            if isinstance(value, str) and str(key).lower() in _NAME_KEYS:
                _add_name(allowed.names, value)
            _walk_evidence(value, allowed)
    elif isinstance(node, list):
        _add_number(allowed.numbers, len(node))
        for item in node:
            _walk_evidence(item, allowed)
    elif isinstance(node, bool) or node is None:
        return
    elif isinstance(node, (int, float, Decimal)):
        _add_number(allowed.numbers, node)
    elif isinstance(node, str):
        # Strings only contribute dates and quoted names. Digit runs inside ids,
        # UUIDs and timestamps must never satisfy a numeric claim.
        _collect_dates(node, allowed)
        for quoted in _quoted_spans(node):
            _add_name(allowed.names, quoted)


def allowed_sets(corpus: dict[str, Any]) -> AllowedSets:
    """Build the allowed numbers, dates and names/titles from a serialized corpus.

    Numbers are built structurally: numeric leaf values in the evidence, list lengths
    and admitted system constants. Code-generated text contributes numbers only by
    location: findings[] entries (title, evidence[], recommended_next_step) and the
    deterministic_summary field, with date-like tokens masked first. All other
    strings never contribute numbers, so digits inside ids, UUIDs, timestamps,
    user-written titles and the AI risk summary cannot ground a claim.

    System constants are also admitted: today's date, the proposal TTL and the default
    7-day deadline window when a deadline-using tool ran (tool request arguments are
    already part of the corpus).
    """
    allowed = AllowedSets()
    _walk_evidence(corpus, allowed)
    today = clock.today()
    allowed.dates.add(today.isoformat())
    allowed.month_days.add((today.month, today.day))
    _add_number(allowed.numbers, settings.proposal_ttl_hours)
    tools = {str(result.get("tool")) for result in corpus.get("tool_results") or [] if isinstance(result, dict)}
    if tools & {"get_upcoming_deadlines", "generate_project_report"}:
        _add_number(allowed.numbers, 7)  # default upcoming-deadline window in days
    return allowed


# ------------------------------------------------------------------ validation
def _date_supported(span: _DateSpan, allowed: AllowedSets) -> bool:
    if span.has_year:
        return bool(span.iso and span.iso in allowed.dates)
    return span.month_day is not None and span.month_day in allowed.month_days


def check_prose(prose: str, allowed: AllowedSets) -> list[str]:
    """Return the list of unsupported claims in the prose. Empty means grounded."""
    issues: list[str] = []
    spans = _extract_date_spans(prose)
    for span in spans:
        if not _date_supported(span, allowed):
            issues.append(f"date “{span.raw}” is not in the evidence")

    masked = _mask_spans(prose, spans)
    for match in _NUMBER_RE.finditer(masked):
        raw = match.group(0).replace(",", "")
        try:
            value = Decimal(raw)
        except InvalidOperation:
            continue
        if value not in allowed.numbers:
            issues.append(f"number {raw} is not in the evidence")

    for quoted in _quoted_spans(prose):
        candidate = quoted.strip().rstrip(".,;:!?")
        if _is_only_date_or_number(candidate):
            continue
        if _normalize_name(candidate) not in allowed.names:
            issues.append(f"quoted text “{candidate}” is not a member, project or task in the evidence")
    return issues


def validate_prose(prose: str, state: dict[str, Any]) -> list[str]:
    """Check prose against the evidence of one run state."""
    return check_prose(prose, allowed_sets(build_evidence_corpus(state)))


# ------------------------------------------------------------------ failure caveat
def _has_records(node: Any) -> bool:
    """True when the data holds at least one non-empty list or non-zero number."""
    if isinstance(node, dict):
        return any(_has_records(value) for value in node.values())
    if isinstance(node, list):
        return bool(node)
    if isinstance(node, bool) or node is None or isinstance(node, str):
        return False
    return node != 0


def _is_empty_data(data: Any) -> bool:
    return not data or not _has_records(data)


def tool_failures(state: dict[str, Any]) -> list[str]:
    """Names of tools that failed or returned empty data, with the failure kind."""
    items: list[str] = []
    seen: set[str] = set()
    for result in state.get("tool_results") or []:
        if not isinstance(result, dict):
            continue
        tool = str(result.get("tool") or "unknown tool")
        if not result.get("ok"):
            label = f"{tool} (failed)"
        elif _is_empty_data(result.get("data")):
            label = f"{tool} (no data)"
        else:
            continue
        if label in seen:
            continue
        seen.add(label)
        items.append(label)
    return items


def failure_caveat(state: dict[str, Any]) -> str:
    items = tool_failures(state)
    if not items:
        return ""
    return (
        "**System note:** These checks failed or returned no data: "
        + ", ".join(items)
        + ". Treat this answer as incomplete."
    )


def append_failure_caveat(text: str, state: dict[str, Any]) -> str:
    note = failure_caveat(state)
    if not note:
        return text
    if not text.strip():
        return note
    return f"{text.rstrip()}\n\n{note}"


# ------------------------------------------------------------------ final decision
def ground_llm_response_detailed(prose: str, state: dict[str, Any]) -> tuple[str, str, list[str]]:
    """Return (grounding, text, violations) for LLM prose.

    Fail closed: discard on any unsupported claim. The violations list holds the exact
    unsupported claims so they can be stored on the run and shown in the eval report.

    General-intent turns with no tool calls have no evidence corpus (greetings, capability
    questions), so strict claim checking is skipped for them only. Data-bearing answers
    (tool results present) keep the full check.
    """
    text = (prose or "").strip()
    if not text:
        return GROUNDING_FALLBACK, responder.compose_offline_response(state), ["response was empty"]
    if state.get("intent") == "general" and not state.get("tool_results"):
        return GROUNDING_PASSED, text, []
    issues = validate_prose(text, state)
    if issues:
        return GROUNDING_FALLBACK, responder.compose_offline_response(state), issues
    return GROUNDING_PASSED, text, []


def ground_llm_response(prose: str, state: dict[str, Any]) -> tuple[str, str]:
    """Return (grounding, text) for LLM prose. Fail closed: discard on any unsupported claim."""
    grounding, text, _ = ground_llm_response_detailed(prose, state)
    return grounding, text


def finalize_llm_response_detailed(prose: str, state: dict[str, Any]) -> tuple[str, str, list[str]]:
    grounding, text, violations = ground_llm_response_detailed(prose, state)
    return grounding, append_failure_caveat(text, state), violations


def finalize_llm_response(prose: str, state: dict[str, Any]) -> tuple[str, str]:
    grounding, text, _ = finalize_llm_response_detailed(prose, state)
    return grounding, text


def finalize_offline_response(state: dict[str, Any]) -> tuple[str, str]:
    """Offline mode: skip validation, keep the deterministic template, add the caveat."""
    return GROUNDING_OFFLINE, append_failure_caveat(responder.compose_offline_response(state), state)
