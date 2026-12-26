from tests.conftest import add_member, signup


def invite(client, headers, email):
    return client.post("/api/workspaces/members", headers=headers, json={"email": email})


def test_invitation_must_be_accepted_before_membership(client):
    owner = signup(client, "owner@test.dev", "Owner One", "Acme")
    teammate = signup(client, "teammate@test.dev", "Team Mate", "Teammate Space")

    r = invite(client, owner["headers"], "TeamMate@Test.dev")
    assert r.status_code == 201, r.text
    inv = r.json()
    assert inv["status"] == "pending"
    assert inv["email"] == "teammate@test.dev"
    assert inv["workspace_name"] == "Acme"
    assert inv["invited_by_name"] == "Owner One"

    members = client.get("/api/workspaces/members", headers=owner["headers"]).json()
    assert [m["email"] for m in members] == ["owner@test.dev"]

    pending = client.get("/api/workspaces/invitations", headers=owner["headers"]).json()
    assert [p["email"] for p in pending] == ["teammate@test.dev"]

    mine = client.get("/api/workspaces/invitations/me", headers=teammate["headers"]).json()
    assert [p["id"] for p in mine] == [inv["id"]]

    early = client.get("/api/projects", headers={**teammate["headers"], "X-Workspace-Id": owner["workspace"]["id"]})
    assert early.status_code == 403

    accepted = client.post(f"/api/workspaces/invitations/{inv['id']}/accept", headers=teammate["headers"])
    assert accepted.status_code == 200, accepted.text
    assert accepted.json()["status"] == "accepted"

    members = client.get("/api/workspaces/members", headers=owner["headers"]).json()
    assert "teammate@test.dev" in [m["email"] for m in members]
    assert client.get("/api/workspaces/invitations", headers=owner["headers"]).json() == []
    assert client.get("/api/workspaces/invitations/me", headers=teammate["headers"]).json() == []

    their_headers = {**teammate["headers"], "X-Workspace-Id": owner["workspace"]["id"]}
    listed = client.get("/api/projects", headers=their_headers)
    assert listed.status_code == 200

    project = client.post(
        "/api/projects",
        headers=owner["headers"],
        json={"name": "Website", "key": "WEB", "member_ids": [teammate["user"]["id"]]},
    )
    assert project.status_code == 201, project.text
    assert teammate["user"]["id"] in [m["user_id"] for m in project.json()["members"]]

    activity = client.get("/api/activity", headers=owner["headers"]).json()
    actions = [item["action"] for item in activity]
    assert "workspace.invite_sent" in actions
    assert "workspace.invite_accepted" in actions


def test_declining_invitation_keeps_person_out_and_allows_reinvite(client):
    owner = signup(client, "owner@test.dev", "Owner One", "Acme")
    teammate = signup(client, "teammate@test.dev", "Team Mate", "Teammate Space")

    inv = invite(client, owner["headers"], "teammate@test.dev").json()
    declined = client.post(f"/api/workspaces/invitations/{inv['id']}/decline", headers=teammate["headers"])
    assert declined.status_code == 200, declined.text
    assert declined.json()["status"] == "declined"

    members = client.get("/api/workspaces/members", headers=owner["headers"]).json()
    assert [m["email"] for m in members] == ["owner@test.dev"]
    assert client.get("/api/workspaces/invitations", headers=owner["headers"]).json() == []

    again = client.post(f"/api/workspaces/invitations/{inv['id']}/accept", headers=teammate["headers"])
    assert again.status_code == 409

    reinvite = invite(client, owner["headers"], "teammate@test.dev")
    assert reinvite.status_code == 201
    assert reinvite.json()["status"] == "pending"


def test_invitation_errors_and_permissions(client):
    owner = signup(client, "owner@test.dev", "Owner One", "Acme")
    teammate = signup(client, "teammate@test.dev", "Team Mate", "Teammate Space")
    other = signup(client, "other@test.dev", "Other Person", "Other Space")

    first = invite(client, owner["headers"], "teammate@test.dev")
    assert first.status_code == 201, first.text
    inv_id = first.json()["id"]

    duplicate = invite(client, owner["headers"], "teammate@test.dev")
    assert duplicate.status_code == 409
    assert duplicate.json()["error"]["code"] == "conflict"

    unknown = invite(client, owner["headers"], "nobody@test.dev")
    assert unknown.status_code == 404
    assert unknown.json()["error"]["code"] == "not_found"

    invalid = invite(client, owner["headers"], "not-an-email")
    assert invalid.status_code == 422
    assert invalid.json()["error"]["code"] == "validation_error"

    stolen = client.post(f"/api/workspaces/invitations/{inv_id}/accept", headers=other["headers"])
    assert stolen.status_code == 403

    member = add_member(client, owner["headers"], owner, "alex@test.dev", "Alex Rivera")
    forbidden = invite(client, member["headers"], "other@test.dev")
    assert forbidden.status_code == 403
    assert forbidden.json()["error"]["code"] == "forbidden"
    assert teammate["user"]["email"] == "teammate@test.dev"


def test_only_owner_can_promote_and_demote_members(client):
    owner = signup(client, "owner@test.dev", "Owner One", "Acme")
    alex = add_member(client, owner["headers"], owner, "alex@test.dev", "Alex Rivera")
    sam = add_member(client, owner["headers"], owner, "sam@test.dev", "Sam Chen")
    alex_role_url = f"/api/workspaces/members/{alex['user_id']}/role"
    sam_role_url = f"/api/workspaces/members/{sam['user_id']}/role"
    owner_role_url = f"/api/workspaces/members/{owner['user']['id']}/role"

    # A regular member cannot promote themselves or others.
    r = client.patch(alex_role_url, headers=alex["headers"], json={"role": "admin"})
    assert r.status_code == 403
    assert r.json()["error"]["code"] == "forbidden"

    # The owner promotes a member to admin.
    r = client.patch(alex_role_url, headers=owner["headers"], json={"role": "admin"})
    assert r.status_code == 200, r.text
    assert r.json()["role"] == "admin"
    members = {m["email"]: m["role"] for m in client.get("/api/workspaces/members", headers=owner["headers"]).json()}
    assert members["alex@test.dev"] == "admin"

    # The new admin can manage workspace settings, but cannot change roles.
    assert client.patch("/api/workspaces", headers=alex["headers"], json={"name": "Acme Team"}).status_code == 200
    r = client.patch(sam_role_url, headers=alex["headers"], json={"role": "admin"})
    assert r.status_code == 403
    r = client.patch(alex_role_url, headers=alex["headers"], json={"role": "member"})
    assert r.status_code == 403

    # The owner demotes the admin back to member, who then loses admin access.
    r = client.patch(alex_role_url, headers=owner["headers"], json={"role": "member"})
    assert r.status_code == 200, r.text
    assert r.json()["role"] == "member"
    r = client.patch("/api/workspaces", headers=alex["headers"], json={"name": "Not Allowed"})
    assert r.status_code == 403

    # Invalid roles, unknown members and owner changes are rejected.
    assert client.patch(sam_role_url, headers=owner["headers"], json={"role": "owner"}).status_code == 422
    unknown = "/api/workspaces/members/00000000-0000-0000-0000-000000000000/role"
    assert client.patch(unknown, headers=owner["headers"], json={"role": "admin"}).status_code == 404
    r = client.patch(owner_role_url, headers=owner["headers"], json={"role": "member"})
    assert r.status_code == 409
    assert r.json()["error"]["code"] == "conflict"

    activity = client.get("/api/activity", headers=owner["headers"]).json()
    assert [a for a in activity if a["action"] == "workspace.member_role_changed"]
