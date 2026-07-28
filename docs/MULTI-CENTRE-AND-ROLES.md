# Multi-centre & roles — the operating model for many English centres

**Status: built (§6 steps 1–4), except personal tenants.** The ladder is
consolidated (`app/services/roles.py` — the ONE source of truth; the DB CHECK is
*generated from it* in `storage.init()`), tenant resolution runs off memberships
with an `X-Tenant-Id` active-tenant header (fail-closed, web self-heals a stale
choice), the platform tier exists (`PLATFORM_ADMIN_CLERK_IDS` allowlist by
clerk_user_id + `POST /platform/tenants` creating centre + owner-invite in one
call, `/platform` page on web), and invites live in `pending_invites` — redeemed
at sign-in **only against the JWT's email claim** (a client header would be
spoofable; see `.env.example` for the one Clerk toggle this needs). Centreless
sign-ups still land in the default centre; personal tenants remain deferred to
B2C. Guards: `require_min_role()` + a `/me` endpoint the UI gates from,
independently of page data. Tests: `api/tests/test_authz.py`.

This is the plan for turning the single-centre
app into a SaaS that **onboards many English centres**, and the role model that
should carry it. It builds on [`IDENTITY-AND-TENANCY.md`](./IDENTITY-AND-TENANCY.md)
(the principal / tenant / membership foundation — built) and **revises its §6
runway** in light of evidence from `phenau_v3`, a sibling multi-tenant SaaS that
has already walked this exact road and documented the scars.

The headline, before the detail:

> **Roles stay flat. The flexibility a centre actually needs comes from three
> orthogonal axes, not from a bigger role system.** phenau_v3 didn't just choose
> flat RBAC — it *built* per-resource permissions (an `agent_collaborators`
> table), never shipped it, and dropped it two migrations later. Its design doc
> closes with: *"Đừng ai tưởng flat RBAC là 'thiếu sót' mà đi vá lẻ"* — don't
> mistake flat RBAC for a deficiency and patch around it.

---

## 1. The question this doc answers

Three questions arrived together, and they have one answer:

- Is the system ready for more roles (admin, editor, …)?
- What's the most flexible role model for an English centre?
- What happens when a centre wants many *middle* roles (trợ giảng, giáo vụ, tổ
  trưởng bộ môn…)?

The answer is the **three-axis model**. Every "we need a new role" request
decomposes into one of these, and forcing all three into one role ladder is the
classic mistake:

| Axis | Question it answers | Mechanism |
|---|---|---|
| **Role ladder** | What may you *do*? | One flat ranked ladder per membership |
| **Data scope** | *Whose* data do you see? | Class/cohort membership — a join, not a role |
| **Platform tier** | Who operates the SaaS itself? | Super-admin allowlist, entirely outside the ladder |

phenau_v3's doc 86 states the separation crisply (their "manager/leader"
problem): *"KHÔNG thêm role. Role trả lời 'được làm gì'. Team trả lời 'thấy dữ
liệu của ai'. Hai trục vuông góc — nhét manager vào ladder rank-số là sai."* A
head teacher usually *is* a teacher (role) who additionally leads a group (data
scope + a derived capability). Modelling them as a new rung breaks the ladder's
ordering for everyone.

---

## 2. Axis 1 — the role ladder

**One flat, ranked ladder of plain strings per membership:**

```
student (1)  <  teacher (2)  <  manager (3)  <  owner (4)
```

Implementation rules, all learned the hard way in phenau_v3:

- **One source of truth in code**: a single `ROLE_HIERARCHY` dict + one
  `require_min_role(min_role)` dependency factory. Today's scattered tuples
  (`_REVIEWER_ROLES`, `require_manager`'s inline tuple, `ASSIGNABLE_ROLES`)
  consolidate into it. Guards read as `require_min_role("teacher")`.
- **A DB CHECK constraint** on `memberships.role` mirroring the ladder — and the
  iron sequencing rule: when a rung is added, **the CHECK, the code ladder, and
  the role validators open in the same commit**. phenau's postmortem: an unknown
  role hits `.get(role, 0)` → rank 0 → the user is silently locked out of
  everything.
- **Future-shaped guard signatures.** phenau kept `require_agent_access(tenant,
  agent_id, role, action)` taking an `agent_id` the body ignored for months — so
  when per-resource grants were finally justified, the upgrade was a swapped
  implementation, not a call-site migration. Our read-guard
  (`_require_can_read(session_id, identity)`) already has this shape; keep it.
- **Adding a rung is the cheap path.** The one time phenau extended the ladder
  (inserting `operator`), they explicitly weighed a parallel JSONB
  capability-flag system and rejected it: one more rung on one ladder is cheaper
  than a second permission system to keep in sync. Expect us to add at most one
  or two rungs (e.g. `assistant` between student and teacher) — ever.

**What we deliberately do NOT build now** (this revises IDENTITY doc §6, which
sketched a role→permissions table as the growth path):

- ❌ A `permissions` / `role_permissions` table. phenau's verdict after actually
  trying finer-grained authz: it expresses no real current need and only adds bug
  surface. **Trigger to revisit**: two real centres demand *different meanings
  for the same role name*, or a centre asks for a role that is genuinely not a
  rung + a data scope. Until then it's YAGNI with receipts.
- ❌ Per-resource grants (per-class permissions on a membership). Same trigger
  discipline: build it inside the existing guard when a real customer forces it.

---

## 3. Axis 2 — data scope (classes, later)

"A teacher sees only their own classes" is the first real middle-role request
every centre makes, and it is **not a role** — it's a scope. The plan, mirroring
phenau's `work_teams`:

- A `classes` table (`id, tenant_id, name, teacher/lead ids`) + `class_members`
  (class ↔ principal). "Trợ giảng của lớp A" is a class membership; "tổ trưởng"
  is a lead pointer on the class — both derived capabilities, zero new rungs.
- Scoping is **opt-in per tenant** behind an explicit setting (phenau:
  `team_scoped_tickets_enabled`), **fail-closed when on**, off by default — so
  small centres keep the simple "every teacher sees the whole centre" model and
  nothing changes silently.
- **Not built until a centre with real classes exists.** The seam it needs
  (tenant-scoped queries everywhere) is already in.

---

## 4. Axis 3 — the platform tier (what multi-centre actually blocks on)

The honest finding from reviewing our own code: **roles are not the blocker —
tenant plumbing is.** `resolve_identity` currently stamps the hardcoded
`DEFAULT_TENANT_ID` onto every caller; a second centre cannot exist. Multi-centre
needs, in order:

1. **Tenant resolution by membership.** Identity resolves the caller's tenant
   from their `memberships` row(s), not a constant. A principal with several
   memberships picks an **active tenant** (header the client sends, mirrored in a
   cookie for SSR — phenau learned that browser `EventSource` can't set custom
   headers, so the cookie fallback is not optional).
2. **The platform super-admin** — the SaaS operator who onboards centres:
   - Allowlist by **`clerk_user_id`**, NOT email. phenau gates super-admin by
     email and has it flagged as an unfixed defect (emails change and alias; a
     privilege check must anchor on the durable key).
   - Lives entirely **outside** the tenant ladder. Impersonating into a tenant is
     an explicit, logged act — and phenau's SSR/XHR asymmetry trap applies: if
     impersonation rides a header, the SSR path (cookie-only) will disagree with
     the XHR path. Design both paths from day one.
3. **Centre provisioning** — `POST /platform/tenants`: creates the tenant **and
   its first owner membership in the same call**. phenau's platform-create makes
   a *memberless* tenant and documents it as a footgun; we skip the footgun.
4. **Invites** — a manager invites teachers/students by email:
   `pending_invites(tenant_id, email, role)`, redeemed on first sign-in by email
   match, then anchored to `clerk_user_id` forever (email = bootstrap/alias only
   — the phenau identity rule). Note their operational lesson: the invite table
   must be readable cross-tenant (webhooks/sign-in have no tenant context yet).
5. **Where do centreless sign-ups land?** Today: the default centre. With
   multi-centre: a **personal tenant** per B2C sign-up (IDENTITY doc §2 —
   first-class, `kind='personal'`, no null-tenant branch). This is also phenau's
   auto-provision-on-first-login pattern — with their scar attached: **dedupe by
   email at onboarding**, or one human signing in twice becomes two accounts and
   two auto-created tenants (they have a manual-merge runbook to prove it).

---

## 5. Day-one rules (phenau's scars, adopted as law)

1. **Ladder + DB CHECK + validators change in one commit.** Unknown role = rank
   0 = silent lockout.
2. **Membership mutations invalidate any cached role** — and privileged guards
   (owner-delete, member-remove) re-read the membership fresh rather than trust
   a cached claim.
3. **UI role-gates fetch the role independently of page data** (`allSettled`) —
   a 4xx on data must never hide a permission the user has. phenau has a full
   postmortem ("Owner sees the label but not the Delete button") for this.
4. **Super-admin ≠ a role**; anchor it on `clerk_user_id`; keep platform routes
   out of any tenant-impersonation scoping.
5. **Email is bootstrap only.** Every durable link anchors on `clerk_user_id`;
   dedupe by email at sign-up.
6. **New scope features ship behind an explicit per-tenant switch, fail-closed.**
   No silent behaviour changes for existing centres.

---

## 6. Order of work (when multi-centre starts)

1. ✅ **Consolidate the ladder** — `ROLE_HIERARCHY` + `require_min_role()` replacing
   the scattered tuples; add the `memberships.role` CHECK. Pure refactor, no
   behaviour change; do it first so everything after builds on one authz spine.
2. ✅ **Tenant resolution by membership** + active-tenant header (`X-Tenant-Id`;
   localStorage on web — the cookie mirror waits for an SSR/EventSource need).
3. ✅ **Platform tier** — super-admin allowlist + centre provisioning (tenant +
   first owner-invite, one call).
4. ✅ **Invites** (manager → teachers/students; redeemed against the verified JWT
   email only). ⬜ **Personal tenants** for centreless sign-ups — still deferred;
   they land in the default centre.
5. **Later, on their triggers:** `classes` data-scoping (first centre with real
   class lists); an `assistant` rung (first real need); per-resource grants /
   permissions table (only if two centres force divergent role meanings).

Everything in 1–4 is a change to *plumbing the seams already anticipated* — the
tables, the stamps, and the tenant-scoped queries are all in place. Nothing
requires unpicking data.
