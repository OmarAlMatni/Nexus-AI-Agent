"""LLM provider wrapper.

Google Gemini is the provider. If no API key is configured (or LLM_MODE=offline),
`get_chat_model()` returns None and the agent nodes use their documented
deterministic fallbacks.

Eval cassettes (read from the environment at call time, so they work in a separate
server process where `set_chat_model()` cannot reach):
- EVAL_CASSETTE_MODE=off (default): normal calls. No cassette file is read or written.
- record: call Gemini and write every call (request, response, token usage) to
  <EVAL_CASSETTE_DIR>/<scenario>.json in call order. Only the eval harness with
  --record turns this on.
- replay: return the recorded response for call N of the scenario. Never calls
  Gemini, so no API key is needed. A missing cassette, a call-order mismatch or an
  exhausted cassette raises CassetteError.

EVAL_CASSETTE_DIR defaults to backend/evals/cassettes.
The scenario key comes from `set_eval_scenario()` (the HTTP middleware sets it from
the X-Eval-Scenario header) or the EVAL_SCENARIO env var.
"""
import json
import logging
import os
import threading
from collections.abc import Iterator
from functools import lru_cache
from pathlib import Path
from typing import Any, TypeVar

from pydantic import BaseModel

from app.core import clock
from app.core.config import settings

logger = logging.getLogger("nexus.llm")

T = TypeVar("T", bound=BaseModel)

BACKEND_DIR = Path(__file__).resolve().parents[2]
DEFAULT_CASSETTE_DIR = BACKEND_DIR / "evals" / "cassettes"
CASSETTE_MODES = ("off", "record", "replay")

# Test seam: an injected model bypasses GEMINI_API_KEY and LLM_MODE.
_model_override: Any = None
_override_active = False


class LLMUnavailableError(RuntimeError):
    pass


class CassetteError(RuntimeError):
    """A recorded eval cassette cannot serve a replay call."""


class _CassetteState:
    def __init__(self) -> None:
        self.lock = threading.Lock()
        self.scenario: str | None = None
        self.loaded_for: str | None = None
        self.calls: list[dict[str, Any]] = []
        self.index = 0
        self.recorded_for: str | None = None
        self.recorded: list[dict[str, Any]] = []


_state = _CassetteState()


def set_chat_model(model: Any) -> None:
    """Inject a chat model for tests (no API key needed)."""
    global _model_override, _override_active
    _model_override = model
    _override_active = True


def reset_chat_model() -> None:
    """Remove the injected model and return to the normal provider selection."""
    global _model_override, _override_active
    _model_override = None
    _override_active = False


# ------------------------------------------------------------------ cassette mode
def cassette_mode() -> str:
    mode = (os.environ.get("EVAL_CASSETTE_MODE") or "off").strip().lower()
    return mode if mode in CASSETTE_MODES else "off"


def cassette_dir() -> Path:
    configured = os.environ.get("EVAL_CASSETTE_DIR")
    return Path(configured) if configured else DEFAULT_CASSETTE_DIR


def cassette_path(scenario: str) -> Path:
    safe = "".join(ch if ch.isalnum() or ch in "-_." else "_" for ch in scenario)
    return cassette_dir() / f"{safe}.json"


def set_eval_scenario(scenario: str | None) -> None:
    """Set the cassette scenario for this process and reset its call index."""
    with _state.lock:
        _state.scenario = scenario or None
        _state.loaded_for = None
        _state.recorded_for = None


def _current_scenario() -> str:
    with _state.lock:
        configured = _state.scenario
    return configured or os.environ.get("EVAL_SCENARIO") or "default"


def _prompt_version() -> str:
    from app.agents import prompts

    return prompts.PROMPT_VERSION


def _replay_entry(kind: str, schema_name: str | None) -> dict[str, Any]:
    """Return the next recorded call for the current scenario. Never calls a model."""
    scenario = _current_scenario()
    with _state.lock:
        if _state.loaded_for != scenario:
            path = cassette_path(scenario)
            if not path.exists():
                raise CassetteError(
                    f"No cassette for scenario '{scenario}' at {path}. "
                    "Replay never records; record it first with the eval harness --record flag."
                )
            data = json.loads(path.read_text(encoding="utf-8"))
            recorded_version = data.get("prompt_version")
            current_version = _prompt_version()
            if recorded_version != current_version:
                raise CassetteError(
                    f"Cassette '{scenario}' was recorded with prompt_version {recorded_version!r}, "
                    f"but the current PROMPT_VERSION is {current_version!r}. "
                    "The prompt changed; re-record the scenario with the eval harness --record flag."
                )
            _state.calls = list(data.get("calls") or [])
            _state.index = 0
            _state.loaded_for = scenario
        index = _state.index
        if index >= len(_state.calls):
            raise CassetteError(
                f"Cassette '{scenario}' ran out of calls: the agent asked for model call {index + 1}, "
                f"but only {len(_state.calls)} were recorded. Re-record the scenario with --record."
            )
        entry = _state.calls[index]
        _state.index += 1
    expected = f"{kind}" + (f"/{schema_name}" if schema_name else "")
    actual = f"{entry.get('kind')}" + (f"/{entry.get('schema')}" if entry.get("schema") else "")
    if actual != expected:
        raise CassetteError(
            f"Cassette '{scenario}' call {index + 1} is {actual}, but the agent asked for {expected}. "
            "The cassette does not match the current code; re-record the scenario with --record."
        )
    return entry


def _record_call(kind: str, schema_name: str | None, system: str, user: str, response: Any, usage: dict[str, Any] | None) -> None:
    """Append one model call to the scenario cassette. Only called in record mode."""
    scenario = _current_scenario()
    with _state.lock:
        if _state.recorded_for != scenario:
            _state.recorded = []
            _state.recorded_for = scenario
        entry: dict[str, Any] = {"index": len(_state.recorded), "kind": kind}
        if schema_name:
            entry["schema"] = schema_name
        entry.update({"request": {"system": system, "user": user}, "response": response, "usage": usage})
        _state.recorded.append(entry)
        path = cassette_path(scenario)
        path.parent.mkdir(parents=True, exist_ok=True)
        document = {
            "scenario": scenario,
            "prompt_version": _prompt_version(),
            "model": settings.gemini_model,
            "recorded_on": clock.today().isoformat(),
            "calls": _state.recorded,
        }
        path.write_text(json.dumps(document, indent=2, ensure_ascii=False, default=str) + "\n", encoding="utf-8")


# ------------------------------------------------------------------ provider
@lru_cache(maxsize=1)
def _build_model():
    if not settings.llm_enabled:
        return None
    try:
        from langchain_google_genai import ChatGoogleGenerativeAI

        return ChatGoogleGenerativeAI(
            model=settings.gemini_model,
            google_api_key=settings.gemini_api_key,
            timeout=90,
            max_retries=1,
        )
    except Exception as exc:  # pragma: no cover - configuration error
        logger.error("Could not initialize Gemini model: %s", exc)
        return None


def get_chat_model():
    if _override_active:
        return _model_override
    return _build_model()


def llm_enabled() -> bool:
    # Replay answers every call from the cassette, so it needs no model or API key.
    if cassette_mode() == "replay":
        return True
    return get_chat_model() is not None


def _content_text(content: Any) -> str:
    if isinstance(content, list):
        return "".join(part.get("text", "") if isinstance(part, dict) else str(part) for part in content)
    return str(content or "")


def _messages(system: str, user: str) -> list[tuple[str, str]]:
    return [("system", system), ("human", user)]


def _usage(message: Any) -> dict[str, Any] | None:
    """Token usage on one message or stream chunk. Returns None for all-zero usage."""
    usage = getattr(message, "usage_metadata", None)
    if not isinstance(usage, dict) or not usage:
        return None
    counts = {
        "input_tokens": usage.get("input_tokens") or 0,
        "output_tokens": usage.get("output_tokens") or 0,
        "total_tokens": usage.get("total_tokens") or 0,
    }
    return counts if any(counts.values()) else None


def _sum_usage(first: dict[str, Any] | None, second: dict[str, Any]) -> dict[str, Any]:
    if first is None:
        return second
    return {key: first[key] + second[key] for key in second}


def structured_call(schema: type[T], system: str, user: str) -> T:
    mode = cassette_mode()
    if mode == "replay":
        entry = _replay_entry("structured", schema.__name__)
        return schema.model_validate(entry.get("response"))
    model = get_chat_model()
    if model is None:
        raise LLMUnavailableError("No LLM configured")
    messages = _messages(system, user)
    if mode != "record":
        return model.with_structured_output(schema).invoke(messages)
    result = model.with_structured_output(schema, include_raw=True).invoke(messages)
    parsed = result.get("parsed") if isinstance(result, dict) else result
    raw = result.get("raw") if isinstance(result, dict) else None
    if parsed is None:
        detail = result.get("parsing_error") if isinstance(result, dict) else None
        raise LLMUnavailableError(f"Model returned no structured output: {detail}")
    payload = parsed.model_dump(mode="json") if isinstance(parsed, BaseModel) else parsed
    _record_call("structured", schema.__name__, system, user, payload, _usage(raw))
    return parsed


def text_call(system: str, user: str) -> str:
    mode = cassette_mode()
    if mode == "replay":
        return str(_replay_entry("text", None).get("response") or "")
    model = get_chat_model()
    if model is None:
        raise LLMUnavailableError("No LLM configured")
    response = model.invoke(_messages(system, user))
    text = _content_text(response.content)
    if mode == "record":
        _record_call("text", None, system, user, text, _usage(response))
    return text


def stream_text(system: str, user: str) -> Iterator[str]:
    mode = cassette_mode()
    if mode == "replay":
        text = str(_replay_entry("stream", None).get("response") or "")
        if text:
            yield text
        return
    model = get_chat_model()
    if model is None:
        raise LLMUnavailableError("No LLM configured")
    pieces: list[str] = []
    usage: dict[str, Any] | None = None
    for chunk in model.stream(_messages(system, user)):
        text = _content_text(chunk.content)
        if text:
            pieces.append(text)
            yield text
        # Streaming usage arrives as per-chunk increments, and the last chunk is
        # often all zeros, so keep the sum of every non-zero chunk.
        chunk_usage = _usage(chunk)
        if chunk_usage:
            usage = _sum_usage(usage, chunk_usage)
    if mode == "record":
        _record_call("stream", None, system, user, "".join(pieces), usage)
