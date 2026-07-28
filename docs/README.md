# Docs

Read in this order. The first two describe what exists; the rest are plans, in
the order they depend on each other.

| # | Doc | What it is | Status |
|---|---|---|---|
| 0 | [`TOTAL_Speaking_Marking_Guidelines_Spec_v1.md`](./TOTAL_Speaking_Marking_Guidelines_Spec_v1.md) | The marking spec — the product's authority. Everything else serves this. | reference |
| 1 | [`ARCHITECTURE.md`](./ARCHITECTURE.md) | How the app is built **today**: measure → judge → gate, browser-direct audio, the two modes. | **built** |
| 2 | [`STORAGE-MIGRATION.md`](./STORAGE-MIGRATION.md) | SQLite + local files → Neon + Vercel Blob. The durable foundation. | **built** |
| 3 | [`IDENTITY-AND-TENANCY.md`](./IDENTITY-AND-TENANCY.md) | principal / tenant / membership. Accounts, roles, history — Phase 1 (all three views) is live; §10 records the deltas. | **built** |
| 4 | [`DEPLOYMENT.md`](./DEPLOYMENT.md) | Where it runs: web on Vercel, API on FastAPI Cloud — two deploys, both live. PyAV instead of ffmpeg, no Docker. | **built** |
| 5 | [`MULTI-CENTRE-AND-ROLES.md`](./MULTI-CENTRE-AND-ROLES.md) | The operating model for onboarding many centres: the three-axis role model (evidence from phenau_v3), the platform tier, and the order of work. | **built** (§6 1–4, minus personal tenants) |
| 6 | [`DEMO-CENTRE.md`](./DEMO-CENTRE.md) | The seeded demo centre: the sales-demo runbook, what gets seeded, the safety fences, and the five-minute walkthrough. | **built** |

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

They deploy separately — web to Vercel, the API to FastAPI Cloud (see doc 4).
"Backend or frontend" isn't a choice between them: the compute backend is
Python, auth is a frontend concern, and they meet at a verified JWT.

---

## Roadmap — ship with good bones, grow into the rest

The plan is **not** "single-user now, rebuild for scale later." It's **ship the
single-user experience on infrastructure that already has the seams** — so login
and durable history are real from day one, and multi-centre is a row away, not a
rewrite away. This is the identity doc's rule made concrete: *model for
multi-tenant, enforce minimally.*

### Phase 1 — ship (single centre) ✅ done

Neon + Blob (doc 2), Clerk login + guest accounts, the three identity tables
with one default centre tenant, `principal_id` + `tenant_id` stamped at create,
students seeing their own history. Every row already knows its tenant.

### Phase 2 — the three views ✅ done

Teacher (review queue with audio + cited evidence, release), manager (assign
roles in-app), student (history + progress), the centre dashboard, and role
checks on every endpoint. Also shipped along the way: the standalone **writing
assessment** (upload an essay → IELTS Writing bands).

### Phase 2.5 — multi-centre foundation ✅ done (doc 5; personal tenants deferred)

What onboarding a second centre actually blocked on — not roles, tenant
plumbing. Now in: tenant resolution by membership with an `X-Tenant-Id` active
tenant (fail-closed), the one role ladder (`roles.py`, DB CHECK generated from
it), `/me`, the platform super-admin + centre provisioning (`/platform`), and
invites redeemed against the JWT's verified email. Personal tenants for
centreless sign-ups remain deferred — they still land in the default centre.
Also in: the bilingual parent-facing report (`/report/[sessionId]`) and the
seeded demo centre (doc 6).

### Phase 3 — B2C and iOS

- **iOS app** on the same Clerk + same Python API — no `/mobile/*` fork (doc 3,
  §7).
- **Class/cohort data-scoping** for large centres (doc 5, axis 2), behind a
  per-tenant switch.
- Row-level security as defence-in-depth, once the stakes and the tenant count
  justify it.

---

## The one thing that changed from "someday" to "now"

Adding accounts made **doc 2 (Neon + Blob) a prerequisite, not an option.** A
student's score history has to survive every deploy; SQLite on an ephemeral disk
can't hold it. So Phase 1 starts there.
