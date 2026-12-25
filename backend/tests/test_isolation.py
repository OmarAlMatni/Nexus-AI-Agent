from tests.conftest import chat, done_event, signup


def test_workspace_isolation_for_projects_tasks_comments(client, demo):
    # Second, unrelated workspace
    outsider = signup(client, "outsider@other.dev", "Outsider", "Other Co")
    oh = outsider["headers"]
    project = demo["project"]
    task = demo["tasks"]["checkout"]

    # Not listed for the outsider
    assert client.get("/api/projects", headers=oh).json() == []
    assert client.get("/api/tasks", headers=oh).json() == []

    # Direct access by id -> 404 (not 403, so ids cannot be probed)
    assert client.get(f"/api/projects/{project['id']}", headers=oh).status_code == 404
    assert client.patch(f"/api/projects/{project['id']}", headers=oh, json={"name": "Hacked"}).status_code == 404
    assert client.delete(f"/api/projects/{project['id']}", headers=oh).status_code == 404
    assert client.get(f"/api/projects/{project['id']}/tasks", headers=oh).status_code == 404
    assert client.post(f"/api/projects/{project['id']}/tasks", headers=oh, json={"title": "Injected task"}).status_code == 404
    assert client.get(f"/api/tasks/{task['id']}", headers=oh).status_code == 404
    assert client.patch(f"/api/tasks/{task['id']}", headers=oh, json={"status": "done"}).status_code == 404
    assert client.delete(f"/api/tasks/{task['id']}", headers=oh).status_code == 404
    assert client.get(f"/api/tasks/{task['id']}/comments", headers=oh).status_code == 404
    assert client.post(f"/api/tasks/{task['id']}/comments", headers=oh, json={"body": "hi"}).status_code == 404
    assert client.get(f"/api/projects/{project['id']}/health", headers=oh).status_code == 404
    assert client.post(f"/api/projects/{project['id']}/analyze", headers=oh).status_code == 404
    assert client.get(f"/api/projects/{project['id']}/risk-history", headers=oh).status_code == 404

    # Using another workspace's id in the header is refused
    spoofed = {"Authorization": oh["Authorization"], "X-Workspace-Id": demo["owner"]["workspace"]["id"]}
    r = client.get("/api/projects", headers=spoofed)
    assert r.status_code == 403
    assert r.json()["error"]["code"] == "forbidden"

    # The owner still sees the untouched data
    assert client.get(f"/api/tasks/{task['id']}", headers=demo["headers"]).json()["status"] == "in_progress"


def test_proposals_and_conversations_are_workspace_scoped(client, demo):
    h = demo["headers"]
    events = chat(client, h, "Create a task to fix the login bug and assign it to Sam.")
    assert done_event(events)["status"] == "awaiting_approval"
    proposal = client.get("/api/ai/proposals?status=pending", headers=h).json()[0]
    conv_id = done_event(events)["run_id"]
    conversations = client.get("/api/ai/conversations", headers=h).json()
    assert len(conversations) == 1

    outsider = signup(client, "outsider2@other.dev", "Outsider Two", "Other Co 2")
    oh = outsider["headers"]
    assert client.get("/api/ai/proposals", headers=oh).json() == []
    assert client.get("/api/ai/conversations", headers=oh).json() == []
    assert client.get(f"/api/ai/conversations/{conversations[0]['id']}", headers=oh).status_code == 404
    assert client.post(f"/api/ai/proposals/{proposal['id']}/approve", headers=oh).status_code == 404
    assert client.post(f"/api/ai/proposals/{proposal['id']}/reject", headers=oh).status_code == 404
    assert client.get(f"/api/ai/runs/{conv_id}", headers=oh).status_code == 404

    # Another member of the same workspace cannot read the owner's private conversation
    r = client.get(f"/api/ai/conversations/{conversations[0]['id']}", headers=demo["sam"]["headers"])
    assert r.status_code == 404


def test_agent_memory_is_workspace_scoped(client, demo, db):
    from sqlalchemy import select

    from app.models import AgentMemory, AuditLog

    h = demo["headers"]
    events = chat(client, h, "Create a task to document the release process and assign it to Sam.")
    assert done_event(events)["status"] == "awaiting_approval"
    proposal = client.get("/api/ai/proposals?status=pending", headers=h).json()[0]
    assert client.post(f"/api/ai/proposals/{proposal['id']}/approve", headers=h).status_code == 200

    from uuid import UUID

    owner_ws = UUID(demo["owner"]["workspace"]["id"])
    memories = db.scalars(select(AgentMemory)).all()
    assert any(m.workspace_id == owner_ws and m.kind == "decision" for m in memories)

    outsider = signup(client, "outsider3@other.dev", "Outsider Three", "Other Co 3")
    other_ws = UUID(outsider["workspace"]["id"])
    other_memories = db.scalars(select(AgentMemory).where(AgentMemory.workspace_id == other_ws)).all()
    assert other_memories == []

    # The outsider's agent run must not use or leak the first workspace's data
    ev2 = chat(client, outsider["headers"], "Which tasks are overdue?")
    text = done_event(ev2)["text"]
    assert "Fix checkout on mobile" not in text
    assert "Website Redesign" not in text
    audits = db.scalars(select(AuditLog).where(AuditLog.workspace_id == other_ws)).all()
    assert all("Website Redesign" not in str(a.metadata_) for a in audits)
