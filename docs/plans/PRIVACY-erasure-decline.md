# Account-deletion decline and the admin QA path for `QA-final-privacy` (D-534)

Found while building the Live QA `privacy` mode (packet `docs/plans/FINAL-open-all.md` §2.1) on main
`6f98bdc8b`. The mode acts as the fixed D-393 demo seeker only and never completes erasure. It found two
missing prerequisites outside that row's `owns`, so they are registered here under D-200 with their
failing-test specs. Both rows carry `syncedTo: D-534`.

## 1. `PRIVACY-erasure-decline` (Tier 1, todo)

**Defect.** The account-deletion review endpoint cannot reject a request.

- `POST /api/admin/privacy-requests/:requestId/review` accepts only `status: "in_review"`; every other
  status, including `"declined"`, answers `409` ("Completion is blocked... This endpoint can only start
  review"), and `"completed"` is refused while `ERASURE_COMPLETION_ENABLED` is false
  (`server/privateReferralRoutes.ts:2117-2129`).
- `reviewPrivacyRequest` in `server/db.ts:1371-1378` writes only `status: "in_review"` with an
  `activeKey`; there is no transition to `declined`.
- The schema and UI already expect the state: `privacyRequests.status` includes `declined`
  (`drizzle/schema.ts:1789`), the admin queue maps `declined` to "Declined"
  (`client/src/pages/goal/admin-people/adminPeopleData.ts:124`), and the seeker list already renders it.
- A seeker also has no way to withdraw the request (`/api/privacy/requests` is read-only). Once the demo
  seeker requests deletion, the only permitted resolutions are an admin decline or forbidden completion
  on a demo account. The Live QA `privacy` mode therefore refuses to submit the deletion request until
  this row plus `QA-admin-demo-access` are done; it still captures the read-only confirm dialog.

**What to build.**

- `reviewPrivacyRequest` accepts `{ status: "declined"; resolution?: string }` for `requested` or
  `in_review` requests, records `status: "declined"`, clears `activeKey` (so the person may submit a new
  request later), stamps `reviewedByUserId` and `reviewedAt`, stores a required plain resolution note
  (max 500) and leaves terminal requests (`completed`/`declined`) unchanged with a `409`. It never
  deletes or changes identity, credits or documents.
- The admin route passes `declined` through to that function with the same admin-role check and
  `admin.privacy_request_reviewed` audit event (`metadata.status: "declined"`). A missing request is
  `404`; a terminal request is `409`. The existing `in_review` and disabled-`completed` behavior is
  unchanged.
- The goal admin page `/admin/privacy-requests` offers a deliberate "Decline request" action beside
  "Start review": plain consequence copy (the account stays; the request is closed), optional note
  carried in the existing button, loading/error/retry and the existing re-read reconciliation. No
  "Complete erasure" control changes; `ERASURE_COMPLETION_ENABLED` stays false.
- Strict Zod contracts for the decline request/response live in `shared/privacyErasure.ts`, consumed by
  the route, the db function and the client.

**Failing tests first (red before implementation).**

- `server/privacyRoutes.test.ts`: `POST /api/admin/privacy-requests/7/review` as admin with
  `{ status: "declined", resolution: "Demo account must survive" }` currently answers `409`; after the
  fix it answers `200` with `request.status === "declined"`, the audit event records `status: declined`,
  a second decline answers `409`, a non-admin answers `403`, and an unknown id answers `404`.
- `server/db.ts` / MySQL parity test: `declined` clears `activeKey`, so `createPrivacyErasureRequest`
  creates a fresh row afterwards, and concurrent review/decline stays single-winner.
- `client/src/pages/goal/admin-people/adminPrivacyRequests.goal.test.tsx`: the decline action is
  disabled without a resolution note, posts `{ status: "declined", resolution }`, shows loading/error,
  and re-reads the server row before claiming success; existing "Start review" and completion-off
  behavior stay pinned.

**Unchanged.** Prices, legal text, login rule, identity, wallet, documents, notifications, schema
(no migration; `status` and `resolution` already exist), `ERASURE_COMPLETION_ENABLED = false`.

## 2. `QA-admin-demo-access` (Tier 1, owner)

**Defect.** The packet's "As the administrator demo" step cannot sign in on production.

- `server/_core/reviewerLogin.ts` defines `admin@reviewer.skipwait.me` but admits it only when
  `REVIEWER_ALLOW_ADMIN=true` and `REVIEWER_ADMIN_PASSWORD_HASH` is set; the admin role is gated to
  "QA, never prod" and `docs/plans/OPS-live-qa-runner.md:21` also records that production never uses it.
- The repository has no `REVIEWER_ADMIN_PASSWORD` secret and the reviewer password reset/deploy path
  (`scripts/build-deploy-secrets.mjs`, `.github/workflows/reviewer-qa-passwords.yml`,
  `.github/workflows/deploy-api.yml`) derives hashes only for seeker, referrer and employer. Neither
  `REVIEWER_ALLOW_ADMIN` nor `REVIEWER_ADMIN_PASSWORD_HASH` is provisioned by the release path.
- `QA-final-privacy` already fails closed: it reads the optional `REVIEWER_ADMIN_PASSWORD` secret, signs
  in as `admin@reviewer.skipwait.me`, verifies the admin role, reads `/api/admin/privacy-requests`, and
  probes the decline route with a nonexistent id (`409` = decline unsupported today, `404` = supported).
  Missing admin access yields `admin_credentials_missing` / `admin_sign_in_unavailable` with no seeker
  mutation.

**Owner decision / action (this row stays at `owner`).** Enabling a production administrator demo is a
security and repository-secret change (D-434 reserved). Choose one:

1. Approve a production admin QA account limited to the fixed `admin@reviewer.skipwait.me` identity:
   add the repository secret `REVIEWER_ADMIN_PASSWORD`, derive `REVIEWER_ADMIN_PASSWORD_HASH` in the
   protected reset path, and set `REVIEWER_ALLOW_ADMIN=true` for production through the reviewed release
   configuration; or
2. Rule that an administrator decline is performed manually by the founder/administrator during the
   Live QA run instead of a signed-in admin demo; the Live QA row then records the manual evidence.

**Failing test / acceptance.** With option 1, config-contract and `reviewerLogin` tests prove the admin
demo still refuses without the gated hash/flag, the reset path derives the hash, the plaintext secret
never reaches the Worker/container or logs, and a signed-in `admin@reviewer.skipwait.me` session alone
reaches `/api/admin/privacy-requests`. Then dispatch Live QA `mode=privacy` on main: the demo seeker
requests deletion, the admin demo finds the request in `/admin/privacy-requests` at 1280 and 390 and
declines it, the seeker sees `Deletion request · declined`, still signs in, and no erasure completes.

**Unchanged.** No admin role, login method, founder protection, session or identity rule changes; the
admin demo remains the fixed reviewer identity and never gets company authority.

## Status

- PRIVACY-erasure-decline: done — 2bff99558 — DeepSeek V4.1 Flash · 2308 — 2026-12-16 — decline transition clears activeKey, admin route audits status declined, admin page offers Decline request; 54 focused tests and build pass (3 script-test env failures reproduce on main); PR CI and post-merge live check pending.
- QA-admin-demo-access: in progress — Claude Opus 5.5 · 6381 — 2026-12-17 — branch agent/queue/qa-admin-demo-access — D-542 option 1: a protected reset now derives REVIEWER_ADMIN_PASSWORD_HASH from REVIEWER_ADMIN_PASSWORD in scripts/build-deploy-secrets.mjs (never printed; invalid material refuses before a file), deploy-api.yml forwards the secret only on a reset, wrangler.jsonc ships REVIEWER_ALLOW_ADMIN=true, and reviewerLogin/config-contract/reset tests pin it (96 focused pass; 5 new derivation tests red without the script change). Still refuses without flag or hash. Unverified: the owner's secret, a reset run, exact-head CI and the Live QA privacy admin decline at 1280/390.
