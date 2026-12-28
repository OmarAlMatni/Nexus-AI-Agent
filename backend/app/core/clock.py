"""Clock helper. `EVAL_TODAY` pins the date for date-stable cassette replay."""
from __future__ import annotations

import os
from datetime import date


def today() -> date:
    raw = (os.environ.get("EVAL_TODAY") or "").strip()
    if raw:
        try:
            return date.fromisoformat(raw)
        except ValueError:
            pass
    return date.today()
