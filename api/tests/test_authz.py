"""Authorization tests: the role ladder, tenant resolution, invites, platform tier.

These call the REAL routes through the REAL resolve_identity — only the two
outer edges are faked: the Clerk verifier (returns the claims we say) and the
storage functions (an in-memory stand-in). So what's under test is exactly the
authz plumbing: header → identity → guard → response, not a re-implementation
of it.

No database: the TestClient is used without its context manager, so the app's
lifespan (storage.init) never runs, and every storage call the routes make is
monkeypatched.
"""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.services import identity as identity_module
from app.services import storage

DEFAULT = storage.DEFAULT_TENANT_ID
CENTRE_A = "aaaaaaaa-0000-0000-0000-000000000001"
CENTRE_B = "bbbbbbbb-0000-0000-0000-000000000002"


@pytest.fixture
def client():
    # No `with`: lifespan (and so storage.init's DB work) never runs.
    return TestClient(app, raise_server_exceptions=False)


class FakeStore:
    """The storage calls identity resolution and the tested routes make,
    over a plain dict of memberships: {(principal_id, tenant_id): role}."""

    def __init__(self, memberships: dict[tuple[str, str], str]):
        self.memberships = memberships
        self.redeemed_for: list[str] = []
        self.role_sets: list[tuple[str, str, str]] = []

    async def find_or_create_principal(self, clerk_user_id, email=None):
        return f"principal_{clerk_user_id}"

    async def redeem_invites(self, principal_id, email):
        self.redeemed_for.append(email)
        return 0

    async def list_memberships(self, principal_id):
        return [
            {"tenant_id": tenant_id, "role": role, "name": f"centre {tenant_id[:8]}", "kind": "centre"}
            for (pid, tenant_id), role in self.memberships.items()
            if pid == principal_id
        ]

    async def ensure_membership(self, principal_id, tenant_id, role="student"):
        self.memberships.setdefault((principal_id, tenant_id), role)

    async def membership_role(self, principal_id, tenant_id):
        return self.memberships.get((principal_id, tenant_id))

    async def set_member_role(self, principal_id, tenant_id, role):
        if (principal_id, tenant_id) not in self.memberships:
            return False
        self.memberships[(principal_id, tenant_id)] = role
        self.role_sets.append((principal_id, tenant_id, role))
        return True

    async def list_held(self, tenant_id):
        return [{"session_id": "s1", "tenant": tenant_id}]

    async def list_tenants(self):
        return [{"tenant_id": CENTRE_A, "name": "A", "kind": "centre",
                 "created_at": "2026-01-01T00:00:00", "members": 1, "open_invites": 0}]

    async def create_tenant(self, name, kind="centre"):
        return CENTRE_B

    async def create_invite(self, tenant_id, email, role):
        return "invite_1"

    async def list_invites(self, tenant_id):
        return []

    async def delete_invite(self, invite_id, tenant_id):
        return False


def wire(monkeypatch, store: FakeStore, *, claims_by_token: dict[str, dict], admins=()):
    """Point the app at the fakes: storage functions + the Clerk verifier."""
    for name in (
        "find_or_create_principal", "redeem_invites", "list_memberships",
        "ensure_membership", "membership_role", "set_member_role", "list_held",
        "list_tenants", "create_tenant", "create_invite", "list_invites",
        "delete_invite",
    ):
        monkeypatch.setattr(storage, name, getattr(store, name))
    monkeypatch.setattr(identity_module, "CLERK_ISSUER", "https://clerk.test")
    monkeypatch.setattr(identity_module, "PLATFORM_ADMIN_CLERK_IDS", list(admins))
    monkeypatch.setattr(
        identity_module._verifier, "verify", lambda token: claims_by_token[token]
    )


def auth(token: str) -> dict:
    return {"Authorization": f"Bearer {token}"}


# --- tenant resolution ---------------------------------------------------------


def test_no_header_picks_first_membership(client, monkeypatch):
    store = FakeStore({("principal_u1", CENTRE_A): "teacher"})
    wire(monkeypatch, store, claims_by_token={"t": {"sub": "u1"}})
    body = client.get("/me", headers=auth("t")).json()
    assert body["tenant"]["tenant_id"] == CENTRE_A
    assert body["tenant"]["role"] == "teacher"


def test_tenant_header_switches_active_tenant(client, monkeypatch):
    store = FakeStore({
        ("principal_u1", CENTRE_A): "teacher",
        ("principal_u1", CENTRE_B): "student",
    })
    wire(monkeypatch, store, claims_by_token={"t": {"sub": "u1"}})
    body = client.get("/me", headers={**auth("t"), "X-Tenant-Id": CENTRE_B}).json()
    assert body["tenant"]["tenant_id"] == CENTRE_B
    assert body["tenant"]["role"] == "student"
    assert len(body["memberships"]) == 2


def test_tenant_header_for_foreign_tenant_fails_closed(client, monkeypatch):
    store = FakeStore({("principal_u1", CENTRE_A): "owner"})
    wire(monkeypatch, store, claims_by_token={"t": {"sub": "u1"}})
    res = client.get("/me", headers={**auth("t"), "X-Tenant-Id": CENTRE_B})
    assert res.status_code == 403


def test_centreless_signin_lands_in_default_centre_as_student(client, monkeypatch):
    store = FakeStore({})
    wire(monkeypatch, store, claims_by_token={"t": {"sub": "new"}})
    body = client.get("/me", headers=auth("t")).json()
    assert body["tenant"]["tenant_id"] == DEFAULT
    assert body["tenant"]["role"] == "student"
    assert store.memberships == {("principal_new", DEFAULT): "student"}


def test_guest_acts_in_default_centre_with_no_role(client, monkeypatch):
    store = FakeStore({})
    wire(monkeypatch, store, claims_by_token={})
    body = client.get("/me", headers={"X-Guest-Id": "guest_abc"}).json()
    assert body["is_guest"] is True
    assert body["tenant"]["tenant_id"] == DEFAULT
    assert body["tenant"]["role"] is None


# --- invite redemption trusts only the token's own email -----------------------


def test_invites_redeem_from_token_email_claim(client, monkeypatch):
    store = FakeStore({("principal_u1", CENTRE_A): "teacher"})
    wire(monkeypatch, store, claims_by_token={"t": {"sub": "u1", "email": "Real@x.com"}})
    client.get("/me", headers=auth("t"))
    assert store.redeemed_for == ["Real@x.com"]


def test_spoofable_email_header_never_redeems_invites(client, monkeypatch):
    store = FakeStore({("principal_u1", CENTRE_A): "teacher"})
    wire(monkeypatch, store, claims_by_token={"t": {"sub": "u1"}})
    client.get("/me", headers={**auth("t"), "X-User-Email": "victim@x.com"})
    assert store.redeemed_for == []


# --- the role ladder -----------------------------------------------------------


@pytest.mark.parametrize(
    ("role", "status"),
    [("student", 403), ("teacher", 200), ("manager", 200), ("owner", 200)],
)
def test_review_queue_admits_teacher_and_above(client, monkeypatch, role, status):
    store = FakeStore({("principal_u1", CENTRE_A): role})
    wire(monkeypatch, store, claims_by_token={"t": {"sub": "u1"}})
    assert client.get("/review-queue", headers=auth("t")).status_code == status


def test_review_queue_rejects_guests(client, monkeypatch):
    wire(monkeypatch, store := FakeStore({}), claims_by_token={})
    assert client.get("/review-queue", headers={"X-Guest-Id": "guest_a"}).status_code == 403
    assert store.memberships == {}


@pytest.mark.parametrize(("role", "status"), [("manager", 200), ("owner", 200), ("teacher", 403)])
def test_members_needs_manager_or_above(client, monkeypatch, role, status):
    store = FakeStore({("principal_u1", CENTRE_A): role})
    wire(monkeypatch, store, claims_by_token={"t": {"sub": "u1"}})
    monkeypatch.setattr(storage, "list_members", _async_return([]))
    assert client.get("/members", headers=auth("t")).status_code == status


def _async_return(value):
    async def call(*args, **kwargs):
        return value
    return call


# --- role changes: ladder-safe -------------------------------------------------


def test_manager_cannot_touch_someone_above_them(client, monkeypatch):
    store = FakeStore({
        ("principal_u1", CENTRE_A): "manager",
        ("the_owner", CENTRE_A): "owner",
    })
    wire(monkeypatch, store, claims_by_token={"t": {"sub": "u1"}})
    res = client.post("/members/the_owner/role", headers=auth("t"), json={"role": "student"})
    assert res.status_code == 403
    assert store.memberships[("the_owner", CENTRE_A)] == "owner"


def test_manager_promotes_student_to_teacher(client, monkeypatch):
    store = FakeStore({
        ("principal_u1", CENTRE_A): "manager",
        ("a_student", CENTRE_A): "student",
    })
    wire(monkeypatch, store, claims_by_token={"t": {"sub": "u1"}})
    res = client.post("/members/a_student/role", headers=auth("t"), json={"role": "teacher"})
    assert res.status_code == 200
    assert store.memberships[("a_student", CENTRE_A)] == "teacher"


def test_owner_is_never_an_assignable_role(client, monkeypatch):
    store = FakeStore({
        ("principal_u1", CENTRE_A): "owner",
        ("a_student", CENTRE_A): "student",
    })
    wire(monkeypatch, store, claims_by_token={"t": {"sub": "u1"}})
    res = client.post("/members/a_student/role", headers=auth("t"), json={"role": "owner"})
    assert res.status_code == 400


def test_own_role_is_untouchable(client, monkeypatch):
    store = FakeStore({("principal_u1", CENTRE_A): "manager"})
    wire(monkeypatch, store, claims_by_token={"t": {"sub": "u1"}})
    res = client.post("/members/principal_u1/role", headers=auth("t"), json={"role": "student"})
    assert res.status_code == 403


# --- invites endpoint ----------------------------------------------------------


def test_invite_validates_email_and_role(client, monkeypatch):
    store = FakeStore({("principal_u1", CENTRE_A): "manager"})
    wire(monkeypatch, store, claims_by_token={"t": {"sub": "u1"}})
    bad_email = client.post("/invites", headers=auth("t"), json={"email": "nope", "role": "teacher"})
    assert bad_email.status_code == 400
    bad_role = client.post("/invites", headers=auth("t"), json={"email": "a@b.c", "role": "owner"})
    assert bad_role.status_code == 400
    ok = client.post("/invites", headers=auth("t"), json={"email": "A@B.c", "role": "teacher"})
    assert ok.status_code == 200
    assert ok.json()["email"] == "a@b.c"  # normalized at the door


def test_invites_are_manager_gated(client, monkeypatch):
    store = FakeStore({("principal_u1", CENTRE_A): "teacher"})
    wire(monkeypatch, store, claims_by_token={"t": {"sub": "u1"}})
    assert client.get("/invites", headers=auth("t")).status_code == 403


# --- platform tier -------------------------------------------------------------


def test_platform_routes_need_the_allowlist_not_a_role(client, monkeypatch):
    # An OWNER who isn't allowlisted is still not the platform operator.
    store = FakeStore({("principal_u1", CENTRE_A): "owner"})
    wire(monkeypatch, store, claims_by_token={"t": {"sub": "u1"}})
    assert client.get("/platform/tenants", headers=auth("t")).status_code == 403


def test_platform_admin_creates_centre_with_owner_invite(client, monkeypatch):
    store = FakeStore({("principal_admin", CENTRE_A): "student"})
    wire(monkeypatch, store, claims_by_token={"t": {"sub": "admin"}}, admins=["admin"])
    assert client.get("/platform/tenants", headers=auth("t")).status_code == 200
    res = client.post(
        "/platform/tenants",
        headers=auth("t"),
        json={"name": "New Centre", "owner_email": "Owner@centre.vn"},
    )
    assert res.status_code == 200
    body = res.json()
    assert body["tenant_id"] == CENTRE_B
    assert body["owner_email"] == "owner@centre.vn"
