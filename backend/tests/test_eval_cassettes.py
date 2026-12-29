"""Phase 1b-i cassette replay tests. No Gemini call and no API key is used."""
import json
from types import SimpleNamespace

import pytest

from app.agents import llm, prompts, schemas
from app.core import clock
from tests.conftest import done_event, read_sse


@pytest.fixture(autouse=True)
def _reset_cassette_state():
    llm.set_eval_scenario(None)
    yield
    llm.set_eval_scenario(None)


def _chat_scenario(client, headers, message: str, scenario: str):
    r = client.post("/api/ai/chat", headers={**headers, "X-Eval-Scenario": scenario}, json={"message": message})
    assert r.status_code == 200, r.text
    return read_sse(r)


def _write_cassette(directory, scenario: str, calls: list[dict]) -> str:
    path = directory / f"{scenario}.json"
    path.write_text(
        json.dumps(
            {"scenario": scenario, "prompt_version": prompts.PROMPT_VERSION, "model": "cassette-test", "calls": calls},
            indent=2,
        )
        + "\n",
        encoding="utf-8",
    )
    return path.read_text(encoding="utf-8")


# ------------------------------------------------------------------ (a) replay, zero model calls, no API key
def test_replay_scenario_needs_no_api_key_and_no_model_call(client, demo, monkeypatch, tmp_path):
    monkeypatch.setenv("EVAL_CASSETTE_MODE", "replay")
    monkeypatch.setenv("EVAL_CASSETTE_DIR", str(tmp_path))
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)

    def _fail_build():  # the real model must never be built in replay
        raise AssertionError("replay must not build or call the Gemini model")

    monkeypatch.setattr(llm, "_build_model", _fail_build)
    assert llm.cassette_mode() == "replay"
    assert llm.llm_enabled() is True  # replay works without a key

    answer = "Here are the overdue tasks in **Website Redesign**. Open a task to see who owns it and when it is due."
    before_file = _write_cassette(
        tmp_path,
        "replay-info",
        [
            {
                "index": 0,
                "kind": "structured",
                "schema": "IntentDecision",
                "request": {"system": "s", "user": "u"},
                "response": {"intent": "information", "reasoning": "asks about overdue tasks"},
                "usage": {"input_tokens": 10, "output_tokens": 5, "total_tokens": 15},
            },
            {
                "index": 1,
                "kind": "structured",
                "schema": "ExecutionPlan",
                "request": {"system": "s", "user": "u"},
                "response": {"tools": ["get_overdue_tasks"], "needs_risk_analysis": False},
                "usage": {"input_tokens": 12, "output_tokens": 6, "total_tokens": 18},
            },
            {
                "index": 2,
                "kind": "stream",
                "request": {"system": "s", "user": "u"},
                "response": answer,
                "usage": {"input_tokens": 30, "output_tokens": 12, "total_tokens": 42},
            },
        ],
    )

    events = _chat_scenario(client, demo["headers"], "Which tasks are overdue?", "replay-info")
    done = done_event(events)

    assert done["status"] == "completed"
    assert done["text"] == answer  # grounded prose is kept verbatim
    run = client.get(f"/api/ai/runs/{done['run_id']}", headers=demo["headers"]).json()
    assert run["mode"] == "llm"
    assert run["intent"] == "information"
    assert (run.get("plan") or {}).get("tools") == ["get_overdue_tasks"]
    assert run["grounding"] == "passed"
    assert run["prompt_version"] == prompts.PROMPT_VERSION
    assert (tmp_path / "replay-info.json").read_text(encoding="utf-8") == before_file  # replay never writes


# ------------------------------------------------------------------ (b) call order, exhaustion, mismatch
def test_replay_returns_calls_in_recorded_order_and_fails_when_exhausted(monkeypatch, tmp_path):
    monkeypatch.setenv("EVAL_CASSETTE_MODE", "replay")
    monkeypatch.setenv("EVAL_CASSETTE_DIR", str(tmp_path))
    _write_cassette(
        tmp_path,
        "order-test",
        [
            {"index": 0, "kind": "text", "request": {"system": "s", "user": "u"}, "response": "first", "usage": None},
            {"index": 1, "kind": "text", "request": {"system": "s", "user": "u"}, "response": "second", "usage": None},
        ],
    )
    llm.set_eval_scenario("order-test")

    assert llm.text_call("sys", "one") == "first"
    assert llm.text_call("sys", "two") == "second"
    with pytest.raises(llm.CassetteError, match="ran out of calls"):
        llm.text_call("sys", "three")

    # Setting the scenario again restarts the call index.
    llm.set_eval_scenario("order-test")
    assert llm.text_call("sys", "one again") == "first"


def test_replay_raises_on_missing_cassette_and_kind_mismatch(monkeypatch, tmp_path):
    monkeypatch.setenv("EVAL_CASSETTE_MODE", "replay")
    monkeypatch.setenv("EVAL_CASSETTE_DIR", str(tmp_path))
    _write_cassette(
        tmp_path,
        "shape-test",
        [{"index": 0, "kind": "text", "request": {"system": "s", "user": "u"}, "response": "only text", "usage": None}],
    )
    llm.set_eval_scenario("missing-scenario")
    with pytest.raises(llm.CassetteError, match="No cassette for scenario 'missing-scenario'"):
        llm.text_call("sys", "hi")

    llm.set_eval_scenario("shape-test")
    with pytest.raises(llm.CassetteError, match="does not match"):
        llm.structured_call(schemas.IntentDecision, "sys", "hi")


def test_replay_rejects_cassette_recorded_with_a_different_prompt_version(monkeypatch, tmp_path):
    monkeypatch.setenv("EVAL_CASSETTE_MODE", "replay")
    monkeypatch.setenv("EVAL_CASSETTE_DIR", str(tmp_path))
    path = tmp_path / "old-prompt.json"
    path.write_text(
        json.dumps(
            {
                "scenario": "old-prompt",
                "prompt_version": "1999-01-01.1",
                "model": "cassette-test",
                "calls": [{"index": 0, "kind": "text", "request": {"system": "s", "user": "u"}, "response": "old", "usage": None}],
            }
        ),
        encoding="utf-8",
    )
    llm.set_eval_scenario("old-prompt")
    with pytest.raises(llm.CassetteError, match="prompt_version"):
        llm.text_call("sys", "hi")


# ------------------------------------------------------------------ record path (no Gemini)
class _RecordFakeModel:
    """Fake chat model that supports the include_raw structured seam."""

    def with_structured_output(self, schema, include_raw=False):
        def invoke(messages):
            if schema is schemas.IntentDecision:
                parsed = schemas.IntentDecision(intent="information", reasoning="fake")
            elif schema is schemas.ExecutionPlan:
                parsed = schemas.ExecutionPlan(tools=["get_overdue_tasks"], needs_risk_analysis=False)
            else:  # pragma: no cover - not used in this test
                raise AssertionError(f"Unexpected schema {schema}")
            if not include_raw:
                return parsed
            raw = SimpleNamespace(usage_metadata={"input_tokens": 11, "output_tokens": 4, "total_tokens": 15})
            return {"raw": raw, "parsed": parsed, "parsing_error": None}

        return SimpleNamespace(invoke=invoke)

    def invoke(self, messages):  # pragma: no cover - not used in this test
        return SimpleNamespace(content="risk", usage_metadata={})

    def stream(self, messages):
        # Gemini streams usage as per-chunk increments and ends with an all-zero chunk.
        yield SimpleNamespace(content="Here are the overdue tasks. ", usage_metadata={"input_tokens": 20, "output_tokens": 3, "total_tokens": 23})
        yield SimpleNamespace(content="Open one to see its owner.", usage_metadata={"input_tokens": 0, "output_tokens": 5, "total_tokens": 5})
        yield SimpleNamespace(content="", usage_metadata={"input_tokens": 0, "output_tokens": 0, "total_tokens": 0})


def test_record_mode_writes_calls_in_order_with_usage(client, demo, monkeypatch, tmp_path):
    monkeypatch.setenv("EVAL_CASSETTE_MODE", "record")
    monkeypatch.setenv("EVAL_CASSETTE_DIR", str(tmp_path))
    llm.set_chat_model(_RecordFakeModel())
    try:
        events = _chat_scenario(client, demo["headers"], "Which tasks are overdue?", "record-info")
    finally:
        llm.reset_chat_model()
    assert done_event(events)["status"] == "completed"

    document = json.loads((tmp_path / "record-info.json").read_text(encoding="utf-8"))
    assert document["scenario"] == "record-info"
    assert document["prompt_version"] == prompts.PROMPT_VERSION
    assert document["recorded_on"] == clock.today().isoformat()
    calls = document["calls"]
    assert [c["index"] for c in calls] == [0, 1, 2]
    assert [(c["kind"], c.get("schema")) for c in calls] == [
        ("structured", "IntentDecision"),
        ("structured", "ExecutionPlan"),
        ("stream", None),
    ]
    assert calls[0]["response"] == {"intent": "information", "reasoning": "fake"}
    assert calls[0]["usage"] == {"input_tokens": 11, "output_tokens": 4, "total_tokens": 15}
    assert calls[2]["response"] == "Here are the overdue tasks. Open one to see its owner."
    assert calls[2]["usage"] == {"input_tokens": 20, "output_tokens": 8, "total_tokens": 28}
    assert calls[0]["request"]["system"]  # request is stored for review


# ------------------------------------------------------------------ (f) off by default
def test_cassette_mode_is_off_by_default_and_normal_runs_touch_no_files(client, demo, monkeypatch, tmp_path):
    monkeypatch.delenv("EVAL_CASSETTE_MODE", raising=False)
    monkeypatch.delenv("EVAL_SCENARIO", raising=False)
    monkeypatch.setenv("EVAL_CASSETTE_DIR", str(tmp_path))
    assert llm.cassette_mode() == "off"
    assert llm.llm_enabled() is False  # test env has LLM_MODE=offline and no key

    events = _chat_scenario(client, demo["headers"], "Which tasks are overdue?", "anything")
    assert done_event(events)["status"] == "completed"
    assert list(tmp_path.iterdir()) == []
