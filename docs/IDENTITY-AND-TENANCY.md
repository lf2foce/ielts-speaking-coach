# Identity & tenancy

**Status: Phase 1 built — all three views live; hardening deferred.** Clerk login
+ guest accounts, the three tables (`principals`, `tenants`, `memberships`), the
`tenant_id`/`principal_id` stamps on `sessions`, JWKS JWT verification, guest→account
claim, and the endpoint auth checks are all in — as are the **student**, **teacher**
(tenant review queue + release), and **manager** (assign roles) views. What is
**not** yet built: personal-tenant-per-user (one default centre tenant for now),
DB-level `uuid`/FK/`NOT NULL` hardening (the columns are `text`, app-enforced — see
§4), and a second centre. What actually shipped, and the deliberate departures from
the design below, are recorded in **§10**.

This document is the model designed once, up front — because identity is the thing
that rots quietly if the seams go in wrong, and it is agonising to retrofit once
there's real data under it. The design still stands; §10 is the delta.

It has to hold three shapes at once:

- **B2B, one centre** — students, teachers, and a manager, all at one school.
- **B2B, many centres** (later) — each centre sees only its own people and data.
- **B2C, iOS** (later) — an individual downloads the app and practises, belonging
  to no centre at all.

The temptation is to build for shape 1 now and bolt the rest on later. Don't. The
same project this repo lives next to — `phenau_v3` — learned every one of the
lessons below the hard way, over many rounds of patching. This document is those
lessons applied *before* the first line of auth code, not after.

---

## 1. The one model that covers all three

Three entities. Getting these three right is the whole game.

- **Principal** — a person. One per human, global, forever. Backed by their
  Clerk user id, which is the durable bridge to their real-world identity. A
  principal is *who you are* — it never changes and is never scoped to anything.

- **Tenant** — a space that owns data. A centre is a tenant. A B2C user's
  personal space is *also* a tenant (§2). Every test, recording, and score
  belongs to exactly one tenant.

- **Membership** — a principal's role *within* a tenant: `student`, `teacher`,
  `manager`. This is *what you can do here*. It is not part of identity — the
  same person can be a teacher at one centre and a student's parent at another,
  or a teacher at a centre and a B2C practiser on their phone.

> **The cardinal split: `Principal` (who you are) ≠ `Membership` (what you can do
> here).** This is `phenau_v3`'s hardest-won lesson — `phechat_users` (global
> principal) kept separate from `users` (tenant membership), never merged. Merge
> them and you can never represent a person who belongs to two places, and you
> spend the next year unpicking it.

How the three shapes fall out of this one model:

| Shape | Principal | Tenant | Membership |
|---|---|---|---|
| One centre | the person | the centre | student / teacher / manager |
| Many centres | the person | each centre | one membership per centre they're in |
| B2C iOS | the person | their **personal tenant** (§2) | `owner` of their own space |

Nothing special-cases the B2C user. They're a principal with a membership in a
tenant — the tenant just happens to be theirs alone.

---

## 2. The personal tenant is first-class, from day one

A B2C iOS user "belongs to no centre." The wrong way to model that is
`tenant_id = NULL` and a pile of `if centre is None` branches everywhere. That
path is a documented debt in `phenau_v3` (the "home tenant" was *not* made
first-class, and it became a running sore — every delete, every query had to
remember the null case).

The right way: **a B2C user gets a personal tenant of their own** when they sign
up — a real row, marked `kind = 'personal'`. Their practice sessions belong to it
exactly as a student's belong to a centre. No null, no special branch. The day
they join a real centre, that's simply a *second* membership; their personal
history stays where it is.

Cost of doing this now: one `kind` column and one row per B2C signup. Cost of not:
the `phenau_v3` sore.

---

## 3. Clerk's job, and our job

Draw this line sharply, because blurring it is another `phenau_v3` scar (roles
that lived half in the auth provider and half in the DB, disagreeing).

- **Clerk = authentication.** *Who are you?* It owns login, the user record, the
  session JWT. `clerk_user_id` is the only thing we store from it — the bridge.

- **Our database = authorization.** *What may you do, and where?* Tenants,
  memberships, and roles live in **our** tables, never in Clerk metadata. A role
  is a fact about a person's relationship to a tenant; it belongs with the tenant
  data, not with the login provider.

The web and the iOS app both authenticate with Clerk (Clerk has SDKs for both),
send the JWT in the `Authorization` header, and the API verifies it against
Clerk's JWKS. That works cross-origin and cross-platform — no rewrite, no
platform-specific path. The API needs **no** Clerk secret for this — JWKS is
public; only the web (Clerk's Next SDK) holds `CLERK_SECRET_KEY`.

### Clerk Organizations is left OFF — and that's the decision, not an oversight

Clerk offers **Organizations**: a built-in multi-tenancy primitive with orgs, org
membership, org roles, and an org-switcher UI. It is tempting — tenancy "for
free." We do **not** use it. Tenancy and roles live in our DB.

The deciding factor is the one worry that makes people reach for it: *center roles
will be complex.* That is the argument **against** Organizations, not for it:

- **Its role model is generic and flat** (admin/member + a few custom roles). The
  rules a centre actually needs — a teacher who sees only their assigned classes, a
  manager who can release a held result but not touch a rubric, access scoped to a
  class or a term — don't fit it. Force them in and you end up with authz half in
  Clerk and half in the DB: exactly the `phenau_v3` scar this section opens with.
- **The DB still carries tenancy regardless.** Every `sessions`/`results` row needs
  `tenant_id` and every query still filters by it. Organizations wouldn't remove
  that — it would add a *second* place tenancy lives, to be kept in sync.
- **It couples tenancy to the auth vendor.** Swapping auth later would mean
  migrating the whole tenant structure, not just the login.
- **B2C doesn't fit.** Orgs are B2B; an iOS user in no org is the `NULL`-tenant
  special case §2 exists to avoid. Our personal-tenant model covers B2B and B2C
  uniformly.

Clerk authenticates. Our DB owns tenancy and authorization. One line, held sharp.

---

## 4. The data model

New tables (Postgres — this is also why the Neon migration stops being optional:
user history *must* be durable, and SQLite on an ephemeral disk isn't):

```sql
principals (
    id            uuid PRIMARY KEY,
    clerk_user_id text UNIQUE NOT NULL,   -- the durable bridge to Clerk
    created_at    timestamptz NOT NULL
)

tenants (
    id         uuid PRIMARY KEY,
    kind       text NOT NULL,             -- 'centre' | 'personal'
    name       text NOT NULL,
    created_at timestamptz NOT NULL
)

memberships (
    principal_id uuid NOT NULL REFERENCES principals(id),
    tenant_id    uuid NOT NULL REFERENCES tenants(id),
    role         text NOT NULL,           -- 'student' | 'teacher' | 'manager' | 'owner'
    created_at   timestamptz NOT NULL,
    PRIMARY KEY (principal_id, tenant_id)  -- one role per person per tenant
)
```

Existing tables gain a tenant and a principal:

```sql
sessions
    + tenant_id    uuid NOT NULL   -- which space owns this test
    + principal_id uuid NOT NULL   -- WHOSE test this is — stamped at create (§5)
    -- candidate_json stays for the typed name/email, but it is DISPLAY data,
    -- never identity. Identity is principal_id.
```

`results` and `reviews` inherit the session's tenant via the `session_id` join —
no need to duplicate `tenant_id` on them, but every query that reads them must go
through a session the caller's tenant owns (§6).

**History becomes a query:** a student's score history is
`sessions WHERE principal_id = :me ORDER BY created_at`. A teacher's review queue
is `results WHERE held AND session.tenant_id = :my_centre`. Both fall straight out
of the model.

---

## 5. Resolve identity once — at write

The first line of `phenau_v3`'s engineering-mindset doc, and the one that matters
most here:

> **Stamp `principal_id` and `tenant_id` onto the session at the moment it is
> created. Never infer "whose test is this" later.**

Today `create_session` takes a typed-in name and email and stores them in
`candidate_json`. That is display text, and display text is not identity — two
students named "Nguyen Van A" would collide the instant you tried to build history
from it. When auth lands, `create_session` reads the principal from the verified
JWT and the tenant from the caller's active membership, and writes both onto the
row. From then on, "whose test" is a column, not a guess.

Get this wrong — infer identity at read time from name/email — and you get
`phenau_v3`'s canonical bug: two screens showing two different numbers for the
same person.

---

## 6. RBAC: start flat, but leave a runway for complexity

Roles are **flat** (`student` / `teacher` / `manager` / `owner`), not a hierarchy
— flat workspace-roles are what `phenau_v3`'s RBAC settled on after trying more.
Each endpoint checks two things, always in this order:

1. **Tenant scope** — does the caller have a membership in the tenant that owns
   this data? (A teacher at centre A must not read centre B's review queue, even
   with a valid login.) *Every* data query is filtered by the caller's tenant —
   there is no unscoped read. This is the multi-tenant isolation rule, and it is
   the thing you cannot add cheaply later.
2. **Role** — within that tenant, does their role allow this action? (Students
   read only their own sessions; teachers read the tenant's review queue;
   managers administer.)

**Start flat, but own the model — because centre roles will get complex.** Ship
Phase 1 with role *strings* and the two checks above; that's enough for
student/teacher/manager. But the moment real rules arrive — a teacher scoped to
their assigned classes, a manager who can release results but not edit rubrics,
term-bound access — a flat string won't express them. Owning RBAC in the DB is
precisely what gives room to grow into:

- **role → permissions.** A `permissions` table (or a role→permission map) so a
  check asks "does this membership have `results.release`?", not "is this person a
  manager?". Roles become bundles of permissions, editable without code.
- **resource-scoped access.** A teacher linked to specific classes/cohorts, so
  "their students" is a join, not a role. This is the shape a generic auth-provider
  role model (Clerk Organizations, §3) fundamentally cannot hold — and the reason
  authorization lives here, not there.

Don't build these in Phase 1. Build the flat version, and know the seam: because
memberships and their roles are our rows, adding a permissions table later is a
migration, not a re-architecture.

> **Revised by [`MULTI-CENTRE-AND-ROLES.md`](./MULTI-CENTRE-AND-ROLES.md)** after
> reviewing phenau_v3's multi-tenant experience: the growth path is **not** a
> permissions table (they tried finer-grained authz and dropped it) but a
> three-axis model — keep the ladder flat, add *data scope* (classes) as an
> orthogonal table, and keep the *platform tier* (super-admin) outside the ladder
> entirely. The permissions table stays a last resort with an explicit trigger.
> Doc 5 is the operating plan for many centres; this section stands as the
> original reasoning.

The current open endpoints map onto this:

| Endpoint | After auth |
|---|---|
| `POST /voice-token` | any authenticated principal (closes the money-drain hole) |
| `POST /sessions`, `/parts`, `/score` | student, writing into their own tenant |
| `GET /sessions/{id}/result` | the owning student, or a teacher/manager of that tenant |
| `GET /review-queue` | teacher/manager, scoped to their tenant |
| practice endpoints | any authenticated principal, in their own tenant |

---

## 7. One backend for web and iOS — don't fork it

When iOS comes, resist building `/mobile/*` endpoints. `phenau_v3`'s lesson:
**the same entity gets the same endpoint, whatever the client.** A session is a
session whether created from the web or the phone; both hit `POST /sessions` with
a Clerk JWT. Forking the API per platform doubles the surface and guarantees the
two drift. The identity model above is already platform-agnostic — a principal is
a principal, a JWT is a JWT.

---

## 8. Build now, or defer

The balance that avoids both traps (retrofitting later / over-building now):

**Put the structural seams in now — they're cheap now and agonising later:**
- the three tables (`principals`, `tenants`, `memberships`)
- `tenant_id` + `principal_id` on `sessions`, stamped at create
- every data query filtered by tenant
- the personal-tenant `kind`, even if only `centre` tenants exist at first

**Defer the machinery until a second tenant actually exists:**
- a centre-switching UI, tenant admin screens
- Postgres row-level security (app-level tenant filters are enough at first —
  add RLS as defence-in-depth when the stakes rise)
- inviting/managing teachers, seat management

The rule: **model for multi-tenant, enforce minimally.** A single default centre
tenant on day one, but every row already knows its tenant — so the second centre
is a row, not a migration.

---

## 9. Order of work

1. ✅ **Neon + Blob** ([`STORAGE-MIGRATION.md`](./STORAGE-MIGRATION.md)) — done.
   User history is durable.
2. ✅ **The three tables + the session columns** — done (via idempotent DDL in
   `storage.init()`, not a migration tool yet; see §10).
3. ✅ **Clerk** on web (login) and the API (JWKS JWT verification), and
   `create_session` stamping `principal_id` / `tenant_id` — done, plus a guest
   path the original design didn't consider (§10).
4. ✅ **Endpoint auth checks** — done: identity required, owner-only reads,
   `/voice-token` gated + rate-limited, and role-scoped teacher/manager checks
   (`require_teacher` / `require_manager`).
5. ✅ **The three views** — all live. Student (own history), teacher (tenant
   review queue + release a held result), manager (list members, assign roles).
   The first manager is seeded by hand; from there roles are assigned in-app.
6. ⬜ **Later:** second centre, iOS, personal tenants for B2C, RLS, a real
   migration tool.

---

## 10. What actually shipped (and where it departs from the design)

Phase 1 follows this document, with **two deliberate departures** — both made to
support guests, which §1–§9 didn't consider — and one **deferral**.

**Departure 1 — guests are not principals.** The design has `principals` hold
every person. In practice a guest has no Clerk id, so putting them in `principals`
would force `clerk_user_id` nullable and lose the honest `UNIQUE NOT NULL` bridge.
Instead a **guest is an opaque `guest_<uuid>`** stamped straight onto
`sessions.principal_id`; `principals` holds only signed-in users. Signing in
**claims** the guest's sessions into the account (`POST /claim`, `guest_`-prefixed
ids only). This keeps the §1 model clean for real users and adds a lightweight
anonymous tier alongside it.

**Departure 2 — `principal_id`/`tenant_id` are `text`, not `uuid` FKs.** §4 wants
`uuid NOT NULL REFERENCES …`. Because one column now holds *either* a guest id *or*
a `principals.id`, and because there is no migration tool yet (only idempotent DDL
in `storage.init()`), the columns are `text` and the references are **app-enforced,
not DB-enforced**. This matches §8's "enforce minimally; app-level filters are
enough at first." DB-level uuid/FK/`NOT NULL` hardening waits for a real migration
tool — exactly the point §4 anticipated.

**Deferral — one default centre tenant, no personal tenants yet.** Every session
(guest or signed-in) belongs to a single fixed `centre` tenant. Personal-tenant-
per-user (§2) is deferred; the `kind` column exists so it's a row later, not a
migration.

**Addition — a display `email` on `principals`.** §5 keeps identity to
`clerk_user_id`, and graders still see none of it. But a manager picking who to
promote can't read opaque `user_…` ids, so `principals` gained an `email` — a
label captured at sign-in (the token's `email` claim if the instance sets one, else
an `X-User-Email` header from the client). It is display metadata, never identity
and never in a grader prompt.

**Bootstrapping roles.** New sign-ins default to `student`. The first `manager` is
set by hand (one SQL update); from there a manager assigns `teacher`/`manager` in
the `/manage` view. A manager can't change their *own* role (no self-lockout, and a
sole manager can't strand the tenant). The manager-editable roles are flat
(`student`/`teacher`/`manager`); the permissions runway in §6 is still the plan for
when centre rules get real.

The seams that were expensive-later and cheap-now all went in: the three tables,
the two stamped columns, tenant-scoped reads, and the personal-tenant `kind`. The
things deferred are all "a row, not a re-architecture" away.
