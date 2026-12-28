"""Find the recording date of eval cassettes for date-stable replay."""
from __future__ import annotations

import json
import re
from datetime import date
from pathlib import Path
from typing import Any

_TODAY_RE = re.compile(r'"today":\s*"(\d{4}-\d{2}-\d{2})"')


def date_from_cassette(document: dict[str, Any]) -> date | None:
    """Read `recorded_on`, or infer the date from `today` in a recorded request."""
    recorded = document.get("recorded_on")
    candidates: list[Any] = [recorded] if isinstance(recorded, str) else []
    if not candidates:
        for call in document.get("calls") or []:
            if not isinstance(call, dict):
                continue
            user = ((call.get("request") or {}).get("user") or "")
            match = _TODAY_RE.search(user)
            if match:
                candidates.append(match.group(1))
                break
    for raw in candidates:
        try:
            return date.fromisoformat(raw)
        except (TypeError, ValueError):
            continue
    return None


def recording_date(cassette_dir: Path) -> date | None:
    """Most common recording date across the cassettes in a directory."""
    counts: dict[date, int] = {}
    for path in sorted(cassette_dir.glob("*.json")):
        try:
            document = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            continue
        if not isinstance(document, dict):
            continue
        found = date_from_cassette(document)
        if found is not None:
            counts[found] = counts.get(found, 0) + 1
    if not counts:
        return None
    return max(counts.items(), key=lambda item: (item[1], item[0]))[0]
