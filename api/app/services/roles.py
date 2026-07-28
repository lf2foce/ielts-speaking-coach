"""The role ladder — the ONE source of truth (MULTI-CENTRE doc §2).

One flat, ranked ladder of plain strings per membership. Every consumer derives
from `ROLE_HIERARCHY`: the `require_min_role` guards (identity.py), the DB CHECK
constraint (storage.init generates it from this dict), and the role validators
on the manage endpoints. Adding a rung is ONE edit here — the CHECK and the
validators follow automatically, which is what keeps the iron sequencing rule
("ladder, CHECK, and validators change in the same commit") from ever being
broken by accident.
"""

from __future__ import annotations

ROLE_HIERARCHY: dict[str, int] = {
    "student": 1,
    "teacher": 2,
    "manager": 3,
    "owner": 4,
}

# Roles a manager may hand out in-app (assign or invite). 'owner' is deliberately
# absent: the first owner comes from centre provisioning (the platform tier), so
# ownership never changes hands as a casual role edit.
ASSIGNABLE_ROLES: tuple[str, ...] = ("student", "teacher", "manager")


def role_rank(role: str | None) -> int:
    """A role's rank, 0 for unknown/None. The CHECK constraint keeps unknown
    roles out of the DB, so 0 here means "no membership", not silent lockout."""
    return ROLE_HIERARCHY.get(role or "", 0)
