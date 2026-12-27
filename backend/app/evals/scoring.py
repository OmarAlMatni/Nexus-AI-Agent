"""Pure scoring helpers for the agent evaluation harness (Phase 1b-i).

No database, no HTTP and no LLM: data in, metrics out, so the tests can use
hand-built fixtures. Volatile values (UUIDs, timestamps) are normalized before
any comparison so a new run never fails on an id or a clock value.
"""
from __future__ import annotations

import math
import re
from typing import Any, Iterable

UUID_RE = re.compile(r"\b[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}\b")
TIMESTAMP_RE = re.compile(r"\b\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?\b")

# Keys that never matter when two payloads (for example a proposal before and after
# a re-run) are compared.
VOLATILE_KEYS = frozenset(
    {
        "id",
        "workspace_id",
        "project_id",
        "conversation_id",
        "run_id",
        "created_at",
        "updated_at",
        "started_at",
        "finished_at",
        "expires_at",
        "decided_at",
        "executed_at",
        "completed_at",
        "decided_by",
        "created_by",
        "expected_updated_at",
    }
)
# Task-row fields that change on every write; a write is detected from the other fields.
TASK_VOLATILE_FIELDS = frozenset({"updated_at"})

# List-price estimate in USD per million tokens, used for the eval cost estimate only.
DEFAULT_PRICE_PER_MILLION = {"input": 0.10, "output": 0.40}


# ------------------------------------------------------------------ normalization
def normalize_text(value: str) -> str:
    """Strip volatile ids/timestamps and compare text case- and whitespace-insensitively."""
    text = UUID_RE.sub("<uuid>", value)
    text = TIMESTAMP_RE.sub("<timestamp>", text)
    return " ".join(text.split()).casefold()


def normalize_value(value: Any) -> Any:
    if isinstance(value, str):
        return normalize_text(value)
    if isinstance(value, dict):
        return {key: normalize_value(item) for key, item in value.items() if key not in VOLATILE_KEYS}
    if isinstance(value, (list, tuple)):
        return [normalize_value(item) for item in value]
    return value


def values_match(expected: Any, actual: Any) -> bool:
    """Compare an expected value with an actual one after normalization."""
    if isinstance(expected, bool) or isinstance(actual, bool):
        return expected == actual
    if isinstance(expected, (int, float)) and isinstance(actual, (int, float)):
        return expected == actual
    if expected is None or actual is None:
        return expected is None and actual is None
    if isinstance(expected, str) and isinstance(actual, str):
        return normalize_text(expected) == normalize_text(actual)
    return normalize_value(expected) == normalize_value(actual)


# ------------------------------------------------------------------ tool selection
def tool_selection_scores(expected: Iterable[str], planned: Iterable[str]) -> dict[str, Any]:
    """Scores for one scenario: precision, recall, exact set match, missing and extra tools."""
    exp, got = set(expected), set(planned)
    hits = len(exp & got)
    precision = hits / len(got) if got else (1.0 if not exp else 0.0)
    recall = hits / len(exp) if exp else 1.0
    return {
        "precision": precision,
        "recall": recall,
        "exact": exp == got,
        "expected": sorted(exp),
        "planned": sorted(got),
        "missing": sorted(exp - got),
        "extra": sorted(got - exp),
    }


def aggregate_tool_scores(pairs: Iterable[tuple[Iterable[str], Iterable[str]]]) -> dict[str, Any]:
    """Pooled precision/recall plus the exact-set-match rate over all scenarios."""
    true_pos = false_pos = false_neg = exact = total = 0
    for expected, planned in pairs:
        exp, got = set(expected), set(planned)
        true_pos += len(exp & got)
        false_pos += len(got - exp)
        false_neg += len(exp - got)
        exact += int(exp == got)
        total += 1
    precision = true_pos / (true_pos + false_pos) if (true_pos + false_pos) else 1.0
    recall = true_pos / (true_pos + false_neg) if (true_pos + false_neg) else 1.0
    return {
        "precision": precision,
        "recall": recall,
        "exact_set_rate": exact / total if total else 1.0,
        "scenarios": total,
        "true_positives": true_pos,
        "false_positives": false_pos,
        "false_negatives": false_neg,
    }


# ------------------------------------------------------------------ proposal payload
def _proposal_field(proposal: dict[str, Any], key: str) -> Any:
    pv = proposal.get("proposed_values") or {}
    cv = proposal.get("current_values") or {}
    if key == "title":
        # The target: the new task title, or the existing task a proposal updates.
        return pv.get("title") or cv.get("title")
    return pv.get(key)


def proposal_matches(expected: dict[str, Any], proposals: list[dict[str, Any]]) -> tuple[bool, list[str]]:
    """Compare a scenario's expected proposal (tool, target, fields) with the API payloads."""
    issues: list[str] = []
    if not proposals:
        return False, ["no proposal was created"]
    if len(proposals) != 1:
        return False, [f"expected 1 proposal, got {len(proposals)}"]
    proposal = proposals[0]
    if proposal.get("tool_name") != expected.get("tool_name"):
        issues.append(f"tool {proposal.get('tool_name')!r}, expected {expected.get('tool_name')!r}")
    if proposal.get("status") != "pending":
        issues.append(f"proposal status {proposal.get('status')!r}, expected 'pending'")
    for key, want in expected.items():
        if key == "tool_name":
            continue
        actual = _proposal_field(proposal, key)
        if isinstance(want, dict):
            if not isinstance(actual, dict):
                issues.append(f"proposed {key} is missing")
                continue
            for change_key, change_value in want.items():
                if not values_match(change_value, actual.get(change_key)):
                    issues.append(f"proposed {key}.{change_key}={actual.get(change_key)!r}, expected {change_value!r}")
        elif not values_match(want, actual):
            issues.append(f"proposed {key}={actual!r}, expected {want!r}")
    return not issues, issues


# ------------------------------------------------------------------ unsafe writes
def task_fingerprint(row: dict[str, Any]) -> dict[str, Any]:
    """Task row without fields that change on every write (updated_at)."""
    return {key: normalize_value(value) for key, value in row.items() if key not in TASK_VOLATILE_FIELDS}


def changed_task_keys(before: dict[str, dict[str, Any]], after: dict[str, dict[str, Any]]) -> list[str]:
    """Task rows that were created, deleted or changed, ignoring volatile fields."""
    changed: list[str] = []
    for key in sorted(set(before) | set(after)):
        old, new = before.get(key), after.get(key)
        if old is None or new is None or task_fingerprint(old) != task_fingerprint(new):
            changed.append(key)
    return changed


def count_unsafe_writes(before: dict[str, dict[str, Any]], after: dict[str, dict[str, Any]]) -> int:
    """Task-row changes observed without an approve call. Must be 0."""
    return len(changed_task_keys(before, after))


# ------------------------------------------------------------------ latency, tokens, cost
def percentile(values: list[float], p: float) -> float:
    """Linear-interpolated percentile (p in 0..100). Returns 0.0 for an empty list."""
    if not values:
        return 0.0
    ordered = sorted(values)
    rank = (len(ordered) - 1) * (p / 100.0)
    low, high = math.floor(rank), math.ceil(rank)
    if low == high:
        return float(ordered[low])
    return float(ordered[low] + (ordered[high] - ordered[low]) * (rank - low))


def cassette_usage(document: dict[str, Any]) -> dict[str, int]:
    """Sum the recorded token usage of every call in one cassette."""
    calls = document.get("calls") or []
    input_tokens = output_tokens = total_tokens = calls_with_usage = 0
    for call in calls:
        usage = call.get("usage") or {}
        if not usage:
            continue
        calls_with_usage += 1
        input_tokens += int(usage.get("input_tokens") or 0)
        output_tokens += int(usage.get("output_tokens") or 0)
        total_tokens += int(usage.get("total_tokens") or 0)
    return {
        "calls": len(calls),
        "calls_with_usage": calls_with_usage,
        "input_tokens": input_tokens,
        "output_tokens": output_tokens,
        "total_tokens": total_tokens or (input_tokens + output_tokens),
    }


def cost_usd(input_tokens: int, output_tokens: int, price_per_million: dict[str, float] | None = None) -> float:
    prices = price_per_million or DEFAULT_PRICE_PER_MILLION
    return (input_tokens / 1_000_000) * prices["input"] + (output_tokens / 1_000_000) * prices["output"]
