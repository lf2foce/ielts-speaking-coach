# Docs

Read in this order. The first two describe what exists; the rest are plans, in
the order they depend on each other.

| # | Doc | What it is | Status |
|---|---|---|---|
| 0 | [`TOTAL_Speaking_Marking_Guidelines_Spec_v1.md`](./TOTAL_Speaking_Marking_Guidelines_Spec_v1.md) | The marking spec — the product's authority. Everything else serves this. | reference |
| 1 | [`ARCHITECTURE.md`](./ARCHITECTURE.md) | How the app is built **today**: measure → judge → gate, browser-direct audio, the two modes. | **built** |
| 2 | [`STORAGE-MIGRATION.md`](./STORAGE-MIGRATION.md) | SQLite + local files → Neon + Vercel Blob. The durable foundation everything else needs. | planned |
| 3 | [`IDENTITY-AND-TENANCY.md`](./IDENTITY-AND-TENANCY.md) | principal / tenant / membership. Accounts, roles, history, and the multi-centre + B2C future. | planned |
| 4 | [`DEPLOYMENT.md`](./DEPLOYMENT.md) | Where it runs: Vercel one-project, PyAV instead of ffmpeg, no Docker. | planned |

(Numbered here rather than as filename prefixes, so the cross-links between docs
don't break. This table is the canonical order.)

---

## Where the code lives

Two layers, not two homes for the same thing.

- **`web/` — Next.js. The frontend.** UI, the live-audio client, and **Clerk
  login**. Clerk's login flow belongs here; it has a first-class Next.js SDK.

- **`api/` — Python (FastAPI). The backend.** Scoring, audio decoding, feature
  extraction, the graders, coaching — the heavy, numerical, ML-adjacent work.
  This stays Python: rewriting numpy / PyAV / the grading pipeline in TypeScript
  would be a real downgrade, and the code is written and tested. Python
  **verifies** the Clerk JWT; it doesn't run the login.

On Vercel both live in one project — the Python is deployed as functions
alongside Next.js. "Backend or frontend" isn't a choice between them: the compute
backend is Python, auth is a frontend concern, and they meet at a verified JWT.

---

## Roadmap — ship with good bones, grow into the rest

The plan is **not** "single-user now, rebuild for scale later." It's **ship the
single-user experience on infrastructure that already has the seams** — so login
and durable history are real from day one, and multi-centre is a row away, not a
rewrite away. This is the identity doc's rule made concrete: *model for
multi-tenant, enforce minimally.*

### Phase 1 — ship (single centre, everyone a student)

The smallest thing that's real and doesn't have to be undone.

- **Neon + Blob** (doc 2) — durable storage. A prerequisite now, because history
  must survive a deploy.
- **Clerk login** (doc 3, §3) — test the auth flow for real, on web.
- **The three identity tables** (`principals`, `tenants`, `memberships`) with
  **one default centre tenant**, and `principal_id` + `tenant_id` stamped onto
  each session at create.
- Students log in, take tests and practise, and **see their own history**.
- **No** teacher/manager views yet. **No** centre-switching. One tenant, one role.

At the end of Phase 1: a working, single-centre product with real accounts and
real history — and every row already knowing its tenant.

### Phase 2 — the three views (still one centre, or the second one arrives)

- **Teacher view** — the review queue, scoped to the tenant.
- **Manager view** — tenant administration.
- The **role checks** on every endpoint (doc 3, §6) start mattering, because now
  there's more than one role.
- The **second centre** is created — and because every row already carries its
  tenant, this is a data change, not a migration.

### Phase 3 — B2C and iOS

- **iOS app** on the same Clerk + same Python API — no `/mobile/*` fork (doc 3,
  §7).
- **Personal tenants** for B2C users who belong to no centre (doc 3, §2) — a
  first-class tenant, not a null-centre special case.
- Row-level security as defence-in-depth, once the stakes and the tenant count
  justify it.

---

## The one thing that changed from "someday" to "now"

Adding accounts made **doc 2 (Neon + Blob) a prerequisite, not an option.** A
student's score history has to survive every deploy; SQLite on an ephemeral disk
can't hold it. So Phase 1 starts there.
