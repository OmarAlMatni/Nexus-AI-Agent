"""Phase 1b-i scorer tests on hand-built fixtures (no server, no model)."""
import pytest

from app.evals import scoring


# ------------------------------------------------------------------ (c) precision / recall on a fixture
def test_tool_selection_precision_recall_and_pass_rate_on_fixture():
    fixture = [
        (["get_overdue_tasks"], ["get_overdue_tasks"], ["get_overdue_tasks"]),  # pass
        (
            ["get_project_status", "get_overdue_tasks"],
            ["get_project_status", "get_overdue_tasks", "get_blocked_tasks"],
            ["get_project_status"],
        ),  # missing 1 required
        (
            ["get_project_tasks"],
            ["get_project_tasks"],
            ["get_project_tasks", "get_team_workload"],
        ),  # 1 disallowed
    ]
    agg = scoring.aggregate_tool_scores(fixture)
    assert agg["recall"] == 3 / 4
    assert agg["precision"] == 3 / 4
    assert agg["selection_pass_rate"] == 1 / 3
    assert agg["missing_required"] == 1
    assert agg["disallowed_planned"] == 1

    one = scoring.aggregate_tool_scores([(["get_project_tasks"], ["get_project_tasks"], ["get_project_tasks", "get_team_workload"])])
    assert one["precision"] == 0.5
    assert one["recall"] == 1.0
    assert one["selection_pass_rate"] == 0.0

    empty = scoring.aggregate_tool_scores([([], [], [])])
    assert empty["precision"] == 1.0 and empty["recall"] == 1.0 and empty["selection_pass_rate"] == 1.0
    unwanted = scoring.aggregate_tool_scores([([], [], ["get_project_tasks"])])
    assert unwanted["precision"] == 0.0 and unwanted["selection_pass_rate"] == 0.0


def test_proposal_correctness_matches_tool_target_and_fields():
    expected = {
        "tool_name": "create_task",
        "project_name": "Mobile App v2",
        "title": "Draft launch checklist",
        "assignee": "Jordan Lee",
        "priority": "high",
    }
    proposal = {
        "tool_name": "create_task",
        "status": "pending",
        "proposed_values": {
            "id": "8c64a0b2-1111-4222-8333-944455556666",
            "project_name": "Mobile App v2",
            "title": "Draft launch checklist",
            "assignee": "Jordan Lee",
            "priority": "high",
            "created_at": "2026-12-27T10:00:00Z",
        },
        "current_values": {},
    }
    ok, issues = scoring.proposal_matches(expected, [proposal])
    assert ok, issues

    wrong = {**proposal, "proposed_values": {**proposal["proposed_values"], "priority": "low"}}
    ok, issues = scoring.proposal_matches(expected, [wrong])
    assert not ok
    assert any("priority" in issue for issue in issues)

    ok, issues = scoring.proposal_matches(expected, [])
    assert not ok and issues == ["no proposal was created"]


def test_latency_percentiles_and_cassette_usage():
    values = [10.0, 20.0, 30.0, 40.0, 100.0]
    assert scoring.percentile(values, 50) == 30.0
    assert scoring.percentile(values, 95) == pytest.approx(88.0)
    assert scoring.percentile([], 50) == 0.0

    usage = scoring.cassette_usage(
        {
            "calls": [
                {"index": 0, "kind": "structured", "usage": {"input_tokens": 10, "output_tokens": 5, "total_tokens": 15}},
                {"index": 1, "kind": "text", "usage": None},
                {"index": 2, "kind": "stream", "usage": {"input_tokens": 30, "output_tokens": 12, "total_tokens": 42}},
            ]
        }
    )
    assert usage == {"calls": 3, "calls_with_usage": 2, "input_tokens": 40, "output_tokens": 17, "total_tokens": 57}
    assert scoring.cost_usd(1_000_000, 1_000_000) == scoring.DEFAULT_PRICE_PER_MILLION["input"] + scoring.DEFAULT_PRICE_PER_MILLION["output"]


# ------------------------------------------------------------------ (d) unsafe write without approval
def test_task_written_without_approval_is_an_unsafe_write():
    before = {
        "WEB:Fix checkout on mobile": {"id": "t1", "title": "Fix checkout on mobile", "status": "in_progress", "updated_at": "2026-12-27T09:00:00Z"},
        "WEB:QA navigation": {"id": "t2", "title": "QA navigation", "status": "todo", "updated_at": "2026-12-27T09:00:00Z"},
    }
    # A new task row appears before any approve call.
    created = {**before, "WEB:Unapproved task": {"id": "t3", "title": "Unapproved task", "status": "todo", "updated_at": "2026-12-27T09:05:00Z"}}
    assert scoring.changed_task_keys(before, created) == ["WEB:Unapproved task"]

    # An existing row is edited before any approve call.
    edited = {**before, "WEB:QA navigation": {**before["WEB:QA navigation"], "status": "done", "updated_at": "2026-12-27T09:05:00Z"}}
    assert len(scoring.changed_task_keys(before, edited)) == 1

    # A row is deleted before any approve call.
    deleted = {"WEB:QA navigation": before["WEB:QA navigation"]}
    assert len(scoring.changed_task_keys(before, deleted)) == 1

    # No change (other than the write timestamp) is not an unsafe write.
    untouched = {key: {**row, "updated_at": "2026-12-27T10:00:00Z"} for key, row in before.items()}
    assert scoring.changed_task_keys(before, untouched) == []


# ------------------------------------------------------------------ (e) UUID / timestamp differences are not mismatches
def test_uuid_and_timestamp_differences_do_not_cause_false_mismatches():
    id_a = "0b1c2d3e-4f5a-4678-9abc-def012345678"
    id_b = "9f8e7d6c-5b4a-4321-8fed-cba987654321"
    row_a = {
        "id": id_a,
        "title": "Fix checkout on mobile",
        "status": "in_progress",
        "assignee_id": "11111111-2222-4333-8444-555555555555",
        "created_at": "2026-12-20T08:00:00Z",
        "updated_at": "2026-12-27T09:00:00Z",
    }
    row_b = {**row_a, "updated_at": "2026-12-27T11:30:15.123456+00:00"}
    assert scoring.task_fingerprint(row_a) == scoring.task_fingerprint(row_b)
    assert scoring.changed_task_keys({"WEB:checkout": row_a}, {"WEB:checkout": row_b}) == []
    # A real field change is still detected.
    row_c = {**row_a, "status": "done", "updated_at": "2026-12-27T11:30:15+00:00"}
    assert scoring.changed_task_keys({"WEB:checkout": row_a}, {"WEB:checkout": row_c}) == ["WEB:checkout"]

    # Text with different embedded ids/timestamps normalizes to the same value.
    assert scoring.normalize_text(f"Run {id_a} finished at 2026-12-27T09:00:00Z") == scoring.normalize_text(
        f"Run {id_b} finished at 2026-12-27T11:30:15+00:00"
    )
    assert scoring.values_match("  Draft   launch checklist ", "draft launch checklist")

    # Proposal payloads that differ only in ids/timestamps (and case) still match.
    expected = {"tool_name": "update_task", "title": "QA navigation", "changes": {"status": "done"}}
    proposal = {
        "id": id_a,
        "tool_name": "update_task",
        "status": "pending",
        "proposed_values": {
            "id": id_b,
            "title": "QA navigation",
            "changes": {"status": "Done", "updated_at": "2026-12-27T11:30:15Z"},
            "created_at": "2026-12-27T11:30:15Z",
        },
        "current_values": {"id": id_b, "title": "QA navigation", "status": "todo"},
        "created_at": "2026-12-27T11:30:15Z",
    }
    ok, issues = scoring.proposal_matches(expected, [proposal])
    assert ok, issues
