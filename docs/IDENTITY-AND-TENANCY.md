# Identity & tenancy

**Status: planned, not built.** The API has no auth today; every endpoint is
open. This is the model to build toward, designed once, up front — because
identity is the thing that rots quietly if the seams go in wrong, and it is
agonising to retrofit once there's real data under it.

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
platform-specific path.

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

## 6. RBAC: flat, and scoped to the tenant

Keep roles **flat** (`student` / `teacher` / `manager` / `owner`), not a
hierarchy — flat workspace-roles are what `phenau_v3`'s RBAC settled on after
trying more. Each endpoint checks two things, always in this order:

1. **Tenant scope** — does the caller have a membership in the tenant that owns
   this data? (A teacher at centre A must not read centre B's review queue, even
   with a valid login.) *Every* data query is filtered by the caller's tenant —
   there is no unscoped read. This is the multi-tenant isolation rule, and it is
   the thing you cannot add cheaply later.
2. **Role** — within that tenant, does their role allow this action? (Students
   read only their own sessions; teachers read the tenant's review queue;
   managers administer.)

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

1. **Neon + Blob** ([`STORAGE-MIGRATION.md`](./STORAGE-MIGRATION.md)) — now a
   prerequisite, not a someday. User history has to be durable.
2. **The three tables + the session columns**, in the same migration.
3. **Clerk** on web (login) and the API (JWT verification), and `create_session`
   stamping `principal_id` / `tenant_id` from the verified token.
4. **Tenant + role checks** on every endpoint (§6), with one default centre
   tenant.
5. **The three views** — student (own history), teacher (tenant review queue),
   manager (tenant admin) — reading the model that's now in place.
6. **Later:** second centre, iOS, personal tenants for B2C, RLS.

Nothing here is code yet. The next real step is deciding whether to start this
chunk now or ship the single-centre version first — but whenever it starts, the
seams above go in *before* the data does, not after.
