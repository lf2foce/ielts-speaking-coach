"""Identity: verify Clerk's JWT (public JWKS, no secret) and resolve a caller.

Clerk authenticates; our DB authorizes (IDENTITY doc §3). This module is the
verify-and-resolve seam that sits in front of the endpoints:

- A **signed-in** caller sends ``Authorization: Bearer <clerk session jwt>``. We
  verify it against Clerk's PUBLIC JWKS (RS256) — pinning the issuer we trust and
  checking the token's ``azp`` against our allow-list — then map its ``sub`` to a
  ``principals`` row (created on first sight), redeem any invites addressed to the
  token's verified email, and resolve which tenant they are acting in (below).
- A **guest** sends ``X-Guest-Id: guest_<uuid>``. No token, no row; the id is
  stamped straight onto their sessions and *is* their identity. Guests always act
  in the default centre.
- Neither → **anonymous** (``None``), which the required-identity endpoints 401.

**Tenant resolution (MULTI-CENTRE doc §4):** the caller's tenant comes from their
memberships, not a constant. ``X-Tenant-Id`` picks the active tenant when they
belong to several — it must name a tenant they are actually a member of
(fail-closed 403 otherwise, so a stale switcher never silently reads the wrong
centre's data). Without the header they act in their first (oldest) membership;
with no membership at all they are enrolled into the default centre as a student,
exactly as before multi-centre existed — so old clients (the mobile app sends no
tenant header) keep working unchanged.

The caller's **role rides on the Identity**, read fresh from the DB on every
request — there is no cached claim to go stale when a manager changes someone's
role (MULTI-CENTRE doc §5 rule 2).

A malformed or expired bearer token is treated as anonymous, not an error: a stale
token then falls back to whatever ``X-Guest-Id`` is present rather than hard-failing
a call, and the browser will refresh the ~60s token and retry.
"""

from __future__ import annotations

import asyncio
import logging
from dataclasses import dataclass
from typing import Annotated

import jwt
from fastapi import Depends, Header, HTTPException
from jwt import PyJWKClient

from app.config import CLERK_AUTHORIZED_PARTIES, CLERK_ISSUER, PLATFORM_ADMIN_CLERK_IDS
from app.services import storage
from app.services.roles import ROLE_HIERARCHY, role_rank

logger = logging.getLogger(__name__)


@dataclass(frozen=True)
class Identity:
    # A principals.id uuid (signed-in) or a 'guest_<uuid>' (guest) — either way,
    # the value stamped onto sessions.principal_id.
    principal_id: str
    tenant_id: str
    is_guest: bool
    # The caller's role in tenant_id, fresh from memberships this request.
    # None for a guest (a guest is only ever an owner of their own sessions).
    role: str | None = None
    # Platform tier (MULTI-CENTRE doc §4): the SaaS operator, allowlisted by
    # clerk_user_id in config — NOT a rung on any tenant's ladder.
    is_platform_admin: bool = False


class _ClerkVerifier:
    """Verifies Clerk session JWTs against the instance's public JWKS.

    Built lazily so importing this module never requires config: with no
    CLERK_ISSUER set, verification simply never runs and every caller is a guest —
    the correct pre-configuration behaviour, not a crash.
    """

    def __init__(self) -> None:
        self._client: PyJWKClient | None = None

    def _jwks(self) -> PyJWKClient:
        if self._client is None:
            # PyJWKClient caches the fetched keys and picks the right one per the
            # token's `kid`, so this is one network fetch amortised across requests.
            self._client = PyJWKClient(f"{CLERK_ISSUER}/.well-known/jwks.json")
        return self._client

    def verify(self, token: str) -> dict:
        """Return the token's validated claims (its `sub` is the Clerk user id).
        Raises on any verification failure."""
        signing_key = self._jwks().get_signing_key_from_jwt(token)
        claims = jwt.decode(
            token,
            signing_key.key,
            algorithms=["RS256"],
            issuer=CLERK_ISSUER,  # pinned to what WE trust, never read from the token
            options={"require": ["exp", "iat", "sub"]},
        )
        # `azp` is the calling origin. Checking it against our allow-list is Clerk's
        # CSRF / leaked-token defence — a token minted for our site can't be replayed
        # from someone else's. Only enforced when an allow-list is configured.
        azp = claims.get("azp")
        if CLERK_AUTHORIZED_PARTIES and azp not in CLERK_AUTHORIZED_PARTIES:
            raise jwt.InvalidTokenError(f"azp {azp!r} is not an authorized party")
        return claims


_verifier = _ClerkVerifier()


def _bearer_token(authorization: str | None) -> str | None:
    if authorization and authorization.lower().startswith("bearer "):
        return authorization[7:].strip() or None
    return None


async def _resolve_signed_in(
    claims: dict, x_user_email: str | None, x_tenant_id: str | None
) -> Identity:
    """A verified caller → their principal, active tenant, and role there."""
    # Email is a display label for the manager screen — prefer the token's own
    # claim (authoritative, if the instance is configured to include it), else
    # the client-sent header. Identity is `sub`, never the email.
    email = claims.get("email") or x_user_email
    principal_id = await storage.find_or_create_principal(claims["sub"], email)

    # Invites redeem ONLY against the JWT's own email claim — X-User-Email is
    # client-controlled, and honouring it would let any signed-in user claim
    # someone else's teacher/owner invite by spoofing a header. If the Clerk
    # instance doesn't put `email` in the session token, invites simply stay
    # pending (see DEPLOYMENT doc for the one-toggle fix).
    if claims.get("email"):
        redeemed = await storage.redeem_invites(principal_id, claims["email"])
        if redeemed:
            logger.info("Redeemed %d invite(s) for principal %s", redeemed, principal_id)

    memberships = await storage.list_memberships(principal_id)

    if x_tenant_id:
        # An explicit active tenant must be one of THEIR tenants — fail closed.
        # A stale header (e.g. removed from a centre) is a 403 the client heals
        # by clearing its stored choice, never a silent read of the wrong centre.
        for membership in memberships:
            if membership["tenant_id"] == x_tenant_id:
                active = membership
                break
        else:
            raise HTTPException(403, "You are not a member of that centre.")
    elif memberships:
        active = memberships[0]  # oldest membership — their first centre
    else:
        # Centreless sign-up: enrol into the default centre as a student, as
        # before multi-centre. (Personal tenants are the later B2C shape.)
        await storage.ensure_membership(principal_id, storage.DEFAULT_TENANT_ID, "student")
        active = {"tenant_id": storage.DEFAULT_TENANT_ID, "role": "student"}

    return Identity(
        principal_id,
        active["tenant_id"],
        is_guest=False,
        role=active["role"],
        is_platform_admin=claims["sub"] in PLATFORM_ADMIN_CLERK_IDS,
    )


async def resolve_identity(
    authorization: Annotated[str | None, Header()] = None,
    x_guest_id: Annotated[str | None, Header(alias="X-Guest-Id")] = None,
    x_user_email: Annotated[str | None, Header(alias="X-User-Email")] = None,
    x_tenant_id: Annotated[str | None, Header(alias="X-Tenant-Id")] = None,
) -> Identity | None:
    """The base dependency: resolve the caller to an Identity, or None if anonymous."""
    token = _bearer_token(authorization)
    if token and CLERK_ISSUER:
        try:
            # PyJWKClient may fetch the JWKS over the network and the RSA check is
            # CPU work — both sync, so they run in a thread, not on the loop.
            claims = await asyncio.to_thread(_verifier.verify, token)
        except Exception as exc:  # noqa: BLE001 — any verify failure means "not signed in"
            logger.info("Rejected a bearer token, treating caller as anonymous: %s", exc)
        else:
            return await _resolve_signed_in(claims, x_user_email, x_tenant_id)

    if x_guest_id:
        return Identity(x_guest_id, storage.DEFAULT_TENANT_ID, is_guest=True)

    return None


def identity_required(
    identity: Annotated[Identity | None, Depends(resolve_identity)],
) -> Identity:
    if identity is None:
        raise HTTPException(401, "Sign in or continue as a guest to do this.")
    return identity


def require_signed_in(
    identity: Annotated[Identity, Depends(identity_required)],
) -> Identity:
    if identity.is_guest:
        raise HTTPException(403, "This needs a signed-in account.")
    return identity


def require_min_role(min_role: str):
    """Guard factory for the ONE role ladder (MULTI-CENTRE doc §2): a signed-in
    caller whose role in their active tenant ranks at or above `min_role`.

    The ladder is ranked, so `require_min_role("teacher")` admits teachers,
    managers, and owners alike — no scattered role tuples to keep in sync.
    """
    min_rank = ROLE_HIERARCHY[min_role]  # KeyError at import time = a typo, not a 500

    def guard(identity: Annotated[Identity, Depends(require_signed_in)]) -> Identity:
        if role_rank(identity.role) < min_rank:
            raise HTTPException(403, f"This needs {min_role} access at your centre.")
        return identity

    return guard


def require_platform_admin(
    identity: Annotated[Identity, Depends(require_signed_in)],
) -> Identity:
    """The SaaS operator — entirely outside the tenant ladder. Allowlisted by
    clerk_user_id in config; nobody else, whatever their tenant role."""
    if not identity.is_platform_admin:
        raise HTTPException(403, "Platform operator access only.")
    return identity


# Annotated aliases the routes read as parameter types (mirrors main.py's style).
OptionalIdentity = Annotated[Identity | None, Depends(resolve_identity)]
RequiredIdentity = Annotated[Identity, Depends(identity_required)]
SignedInIdentity = Annotated[Identity, Depends(require_signed_in)]
TeacherIdentity = Annotated[Identity, Depends(require_min_role("teacher"))]
ManagerIdentity = Annotated[Identity, Depends(require_min_role("manager"))]
PlatformAdminIdentity = Annotated[Identity, Depends(require_platform_admin)]
