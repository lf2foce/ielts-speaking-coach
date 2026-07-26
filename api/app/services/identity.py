"""Identity: verify Clerk's JWT (public JWKS, no secret) and resolve a caller.

Clerk authenticates; our DB authorizes (IDENTITY doc §3). This module is the
verify-and-resolve seam that sits in front of the endpoints:

- A **signed-in** caller sends ``Authorization: Bearer <clerk session jwt>``. We
  verify it against Clerk's PUBLIC JWKS (RS256) — pinning the issuer we trust and
  checking the token's ``azp`` against our allow-list — then map its ``sub`` to a
  ``principals`` row (created on first sight) and ensure a membership.
- A **guest** sends ``X-Guest-Id: guest_<uuid>``. No token, no row; the id is
  stamped straight onto their sessions and *is* their identity.
- Neither → **anonymous** (``None``), which the required-identity endpoints 401.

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

from app.config import CLERK_AUTHORIZED_PARTIES, CLERK_ISSUER
from app.services import storage

logger = logging.getLogger(__name__)


@dataclass(frozen=True)
class Identity:
    # A principals.id uuid (signed-in) or a 'guest_<uuid>' (guest) — either way,
    # the value stamped onto sessions.principal_id.
    principal_id: str
    tenant_id: str
    is_guest: bool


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


async def resolve_identity(
    authorization: Annotated[str | None, Header()] = None,
    x_guest_id: Annotated[str | None, Header(alias="X-Guest-Id")] = None,
    x_user_email: Annotated[str | None, Header(alias="X-User-Email")] = None,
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
            # Email is a display label for the manager screen — prefer the token's
            # own claim (authoritative, if the instance is configured to include it),
            # else the client-sent header. Identity is `sub`, never the email.
            email = claims.get("email") or x_user_email
            principal_id = await storage.find_or_create_principal(claims["sub"], email)
            await storage.ensure_membership(principal_id, storage.DEFAULT_TENANT_ID, "student")
            return Identity(principal_id, storage.DEFAULT_TENANT_ID, is_guest=False)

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


# Roles that may review and release held results. Flat, per IDENTITY doc §6 — a
# 'manager' is a superset of a 'teacher' for now; the split matters when the
# manager-only actions (rubrics, seats) arrive.
_REVIEWER_ROLES = ("teacher", "manager")


async def require_teacher(
    identity: Annotated[Identity, Depends(require_signed_in)],
) -> Identity:
    """The two-step check (IDENTITY doc §6): a signed-in principal (tenant scope is
    implicit — they act in their own tenant), then a reviewer role within it."""
    role = await storage.membership_role(identity.principal_id, identity.tenant_id)
    if role not in _REVIEWER_ROLES:
        raise HTTPException(403, "Reviewer access only.")
    return identity


async def require_manager(
    identity: Annotated[Identity, Depends(require_signed_in)],
) -> Identity:
    """Manages the tenant's members and roles — 'manager' or 'owner' only."""
    role = await storage.membership_role(identity.principal_id, identity.tenant_id)
    if role not in ("manager", "owner"):
        raise HTTPException(403, "Manager access only.")
    return identity


# Annotated aliases the routes read as parameter types (mirrors main.py's style).
OptionalIdentity = Annotated[Identity | None, Depends(resolve_identity)]
RequiredIdentity = Annotated[Identity, Depends(identity_required)]
SignedInIdentity = Annotated[Identity, Depends(require_signed_in)]
TeacherIdentity = Annotated[Identity, Depends(require_teacher)]
ManagerIdentity = Annotated[Identity, Depends(require_manager)]
