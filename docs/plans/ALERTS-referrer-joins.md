# Packet ALERTS-referrer-joins: daily referrer-arrival and matching-job digest (D-426, D-455, D-456, D-475)

> Read `docs/BRIEF.md`, `docs/PSYCHOLOGY.md` and `docs/DECISIONS.md` (D-060, D-426, D-455, D-456, D-475) first. Each child row below is claimed through `node scripts/next-task.mjs --claim` and ships behind `ALERTS_DIGEST_ENABLED = false` until `ALERTS-referrer-joins` releases it.

## 1. Human moment & 10/10 precheck (D-437, D-442, D-454)

- **Human:**
  1. **Who and when:** a job seeker who searched a company with no verified referrer yet, or searched a role + city ("Senior Backend Engineer · Bengaluru"), and wants to come back only when something real opens up.
  2. **Want, fear, expect:** wants to be first to know when a verified insider joins or a matching careers-site job appears; fears inbox spam, empty "we miss you" nudges, or exposing their search to their own employer; expects one concise note when there is real news and one-tap silence whenever they want.
  3. **Principle:** the hook loop built on real value (`docs/PSYCHOLOGY.md`, Eyal 2014; Duhigg 2012) and uncertainty reduction (Hirsh, Mar & Peterson 2012) — external triggers fire strictly on real supply or real new postings, capped at one email per canonical person per UTC day (D-060).
  4. **Would they thank us?** Yes: zero fake activity, zero notifications when nothing changed, instant signed-token one-click unsubscribe (`List-Unsubscribe: <https://skipwait.me/api/seeker-alerts/unsubscribe?token=...>` + `List-Unsubscribe-Post: List-Unsubscribe=One-Click`, RFC 8058).
- **10/10 precheck:** works on desktop (1280) and phone (390/320) with 44px tap targets, keyboard and screen-reader labels, reviewed-language fallback, slow/offline retry states, and agent API parity (D-443). Free tier keeps `FREE_ALERT_LIMIT = 3` watched companies (`shared/alerts.ts`) and adds up to 3 saved job searches (`title` + optional `location` / `remote`), never exposing employee names or counts below k = 3.

## 2. Architecture & contracts (`ALERTS-contracts`)

`shared/seekerJobAlerts.ts` defines strict Zod schemas and `ALERTS_DIGEST_ENABLED = false`:
- `savedJobAlertInputSchema`: `{ query: trimmed 2..120 chars, location: trimmed 1..120 chars | null, workMode: "remote" | "hybrid" | "onsite" | null, companySlug: COMPANY_SLUG | null, idempotencyKey: UUID }`.
- `savedJobAlertSchema`: `{ id, query, location, workMode, companySlug, paused, lastMatchedJobId, lastSentAt, createdAt }`.
- `unsubscribeTokenPayloadSchema`: strict `{ canonicalPersonId: positive safe integer, scope: "all" | { alertKind: "company" | "job", id: positive safe integer }, issuedAt: UTC ISO timestamp }`. `signSeekerAlertUnsubscribeToken(secret, payload)` signs `seeker-alert-unsub-v1:<base64url JSON>` with HMAC-SHA256 using the caller-supplied `JWT_SECRET`; the wire token is `<base64url JSON>.<64 lowercase hex signature>`. `verifySeekerAlertUnsubscribeToken(secret, token, nowMs)` uses WebCrypto HMAC verification, accepts only canonical encoding up to 1,024 characters, and returns the exact parsed scope or `null`. Future timestamps, unknown fields, malformed UTF-8/JSON, wrong secrets and wrong domains fail closed. Old unsubscribe links deliberately remain valid; rotation of the existing signing secret invalidates them. The bearer token authorizes only idempotent opt-out, never login or another account action. `seekerAlertUnsubscribeHeaders(token)` fixes the canonical origin and RFC 8058 headers. Backend owns unauthenticated POST/GET handling and durable scope application.
- **Cadence rule (D-060, D-455):** at most **1 digest email per canonical person per UTC calendar day**, combining (a) watched companies where a verified referrer became reachable since `notifiedAt` (excluding the seeker's own verified employer domains across all aliases, D-414) and (b) up to 10 newly indexed open `catalogJobs` (`id > lastMatchedJobId`) matching unpaused saved job alerts. When zero items match, zero emails and zero push events fire.

## 3. Additive storage (`ALERTS-migration`)

Next free deploy SQL in `drizzle/deploy/*_seeker_job_alerts.sql` (verified apply-twice on MySQL 8 before runtime models land), mirrored in `drizzle/schema.ts` and `server/schemaReconcile.ts`:
- `seekerJobAlerts`: `id INT AI PK`, `canonicalPersonId INT NOT NULL FK canonicalPeople(id) ON DELETE RESTRICT`, `userId INT NOT NULL FK users(id) ON DELETE CASCADE`, `query VARCHAR(120) NOT NULL`, `location VARCHAR(120) NULL`, `workMode ENUM('remote','hybrid','onsite') NULL`, `companySlug VARCHAR(64) NULL`, `paused BOOLEAN NOT NULL DEFAULT FALSE`, `lastMatchedJobId INT NOT NULL DEFAULT 0`, `lastDigestAt DATETIME(3) NULL`, `createdAt DATETIME(3) NOT NULL`, `updatedAt DATETIME(3) NOT NULL`. Indexes: `(canonicalPersonId, paused)`, `(userId)`.
- `seekerAlertDigestReceipts`: `id INT AI PK`, `canonicalPersonId INT NOT NULL`, `utcDay CHAR(10) NOT NULL`, `itemCount INT NOT NULL`, `status ENUM('leased','sent','failed') NOT NULL`, `leaseOwner CHAR(36) NULL`, `leaseExpiresAt DATETIME(3) NULL`, `createdAt DATETIME(3) NOT NULL`, `UNIQUE (canonicalPersonId, utcDay)`.

Account erasure (`server/privacyErasureSteps.ts`) deletes `seekerJobAlerts` and `seekerAlertDigestReceipts` for the subject's `canonicalPersonId` / `accountIds`.

## 4. Five file-owned rows

1. **`ALERTS-contracts` (Tier 2, `done`, dependsOn: `[]`)**
   - Owns: `shared/seekerJobAlerts.ts`, `shared/seekerJobAlerts.test.ts`, `docs/plans/ALERTS-referrer-joins.md`, `docs/plans/assignments.json`.
2. **`ALERTS-migration` (Tier 1, `todo`, dependsOn: `["ALERTS-contracts"]`)**
   - Owns: `drizzle/deploy/*_seeker_job_alerts.sql`, `e2e/seeker-job-alerts-migration.e2e.ts`, `docs/plans/ALERTS-referrer-joins.md`, `docs/plans/assignments.json`.
3. **`ALERTS-backend` (Tier 1, `todo`, dependsOn: `["ALERTS-contracts", "ALERTS-migration", "SEARCH-jobs-index"]`)**
   - Owns: `drizzle/schema.ts`, `server/schemaReconcile.ts`, `server/seekerJobAlertsStore.ts`, `server/seekerJobAlertsRoutes.ts`, `server/seekerJobAlertsSweep.ts`, `server/seekerJobAlerts.test.ts`, `server/privacyErasureSteps.ts`, `server/privacyErasureSteps.test.ts`, `server/_core/index.ts`, `server/scheduledJobRegistry.ts`, `shared/scheduledJobs.ts`, `server/scheduledJobsContract.test.ts`, `AGENTS.md`, `docs/plans/ALERTS-referrer-joins.md`, `docs/plans/assignments.json`.
   - Delivers CRUD (`GET/POST/PATCH/DELETE /api/seeker-job-alerts`), RFC 8058 one-click unsubscribe (`GET/POST /api/seeker-alerts/unsubscribe`), and hourly `seeker-alerts-digest` sweep gated by `ALERTS_DIGEST_ENABLED` and `(canonicalPersonId, utcDay)` unique receipt.
4. **`ALERTS-ui` (Tier 2, `todo`, dependsOn: `["ALERTS-contracts", "D-048-K-kit-saved-alerts"]`)**
   - Owns: `client/src/components/alerts/SavedJobAlerts.tsx`, `client/src/components/alerts/savedJobAlerts.test.tsx`, `client/src/pages/goal/alerts/GoalAlerts.tsx`, `client/src/pages/explore/SaveSearchAlertButton.tsx`, `client/src/pages/explore/saveSearchAlertButton.test.tsx`, `client/src/pages/explore/UniversalSearchResults.tsx`, `client/src/pages/Explore.tsx`, `client/src/pages/jobs/JobsResultsPage.tsx`, `client/src/pages/jobs/JobsResultsPage.test.tsx`, `client/src/pages/alertsGoal.test.tsx`, `docs/plans/GOAL_UI_COVERAGE.md`, `docs/plans/ALERTS-referrer-joins.md`, `docs/plans/assignments.json`.
   - Delivers goal-native Saved Searches & Watched Companies management on `/alerts` plus one-tap "Alert me to new matching jobs" on `/explore` / `/jobs` search results; 44px phone targets, 0px overflow at 320/390/1280.
5. **`ALERTS-referrer-joins` (retained parent -> Tier 2 release row, `todo`, dependsOn: `["ALERTS-backend", "ALERTS-ui"]`)**
   - Owns: `shared/seekerJobAlerts.ts`, `shared/seekerJobAlerts.test.ts`, `design/goal-ui/captures/alerts-digest/**`, `docs/plans/ROADMAP-versions.md`, `docs/plans/ALERTS-referrer-joins.md`, `docs/plans/assignments.json`.
   - Flips `ALERTS_DIGEST_ENABLED = true` after composed MySQL digest + one-click unsubscribe proof, 1280/390/320 captures and 24 h Sentry watch. Rollback: `ALERTS_DIGEST_ENABLED = false`.

## Status

- Packet written and 4 build children + retained release row registered (D-475) — Claude Code — 2026-12-05. Switch `ALERTS_DIGEST_ENABLED` starts `false`.
- ALERTS-contracts: done — implementation: Codex GPT-6 Cline2 · 04db; reconciliation: GPT-6.1 Sol · 00cf, continued by GPT-6.1 Sol · 934d — 2026-12-07 — [PR #2250](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2250), head `aab83bafb`, merged `ee3e57321`; [implementation CI 47671744176](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/47671744176) passed; [registry follow-up #2274](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2274) retains the original 55-test proof, with current-head verification pending. Migration, backend/UI and release/activation remain unverified.

## Contract integration notes

- `savedJobAlertSchema.lastSentAt` projects storage `lastDigestAt`; storage column names and SQL remain the migration/backend rows' responsibility. All wire timestamps are UTC ISO strings, IDs are safe integers, nullable filters must be explicit, and extra keys are refused.
- Shared constants preserve three free saved job searches, ten jobs per digest, one digest per canonical person per UTC day, and the default-off release switch. `digestUtcDay(nowMs)` supplies the UTC receipt key only; it does not enforce durable delivery admission. Backend must apply the unique receipt, opt-in/paused/own-employer filters, real-item requirement and uncertain-send recovery before any email.
- Reconciliation receipt: official takeover `7dde5eb1e` preserves #2250 and #2274; current main `99fee5b006` integrated without a contract delta. BRIEF/PRD/AGENTS, continuity/collaboration/delegation/gate, board/roadmap, this packet, psychology and D-060/D-426/D-455/D-456/D-475 through D-478 were read. The earlier claim that no implementation or PR existed is superseded by merged #2250, not authority to rebuild it. Only the completed contract row is reconciled to `done`/D-478; the existing migration/backend/UI/release rows retain their scope and acceptance. No schema, environment, dependency, route or switch change; loops L1/L6.

## December 9 execution recovery (D-200/D-202/D-373 (6))

Official takeover `165d16ed6`, `Cline GPT-6 · fef1`, inspected main
`54d052591649063f443dbccb365dc81df33d5589`, current entry docs and decisions
through D-480, this packet, shared contracts, Goal design, and the actual source
and file list of [merged #2223](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2223)
(head `148f5b6c2`, merge `988985cf2`). No alerts UI implementation exists on
this carrier. Saved Alerts retirement merged only captures/QA/plan work, and
its PR body explicitly leaves runtime and acceptance unfinished. Current
`SavedAlerts.tsx` still imports Kit Button/Panel/field. The picker considered
that output dependency complete because its old carrier had merged.

Apply D-373 (6): restore the existing retirement row to checked-absent
`agent/queue/d048-k-kit-saved-alerts-runtime-20261209-fef1`; retain its ID,
FIFO position, tier, lane, `todo`, dependency list and published evidence. Its
packet already requires exact Goal boundary registration, so add only
`client/src/components/goal/goalBoundary.test.ts` to its owned targets. No
retirement source is edited or claimed by this downstream recovery.

`ALERTS-ui` keeps both existing dependencies and gets checked-absent
`agent/queue/alerts-ui-runtime-20261209-fef1` so merging this docs checkpoint
cannot mark its missing runtime done. Keep its ID, order, lane, tier and `todo`;
check both rows through D-480. Add the exact existing `/explore` and `/jobs`
mounts/tests in §4 to `owns`; a component file alone never mounts a working
control. `Explore.tsx` supplies the confirmed query/location to
`UniversalSearchResults`; `JobsResultsPage.tsx` supplies its actual parsed
filters. Overlong/unsupported filters require explicit review, never silent
truncation or a misleading saved search. GoalAlerts notification/read/step-up
behavior and existing company watches remain intact. Off means no new UI or
fetch. Backend CRUD responses/mutation contracts still need agreement with
`ALERTS-backend` before networking; shared input/row types alone do not prove
an endpoint envelope, pause/delete semantics or replay behavior.

Human and 10/10 acceptance remain §1: seekers want useful new-job updates and
control without spam, hidden filter changes or false success. Effort reduction,
autonomy and uncertainty reduction (`docs/PSYCHOLOGY.md`) support explicit
filters, server-confirmed writes, retained retries and account-scoped caches.
Every audience/entry/country/language, keyboard/screen-reader and 320/390/1280,
slow/offline/loading/empty/error path still needs actual proof. This correction
changes only execution docs; no new component, public copy, route, endpoint,
model, provider, money, switch or activation is supplied. Shared dependencies
are symlinked without install; local Vitest is unreadable under macOS EPERM,
which is a host limitation, not the dependency's missing-runtime evidence.
Verification: an executed Node check using the actual `statusBoard` and
`pickNextTask` reproduces the old merged-carrier `done`, then proves the restored
retirement is `todo`, alerts UI is `waiting`, and the next build is the actual
retirement. All 782 rows validate; 780 unrelated objects, every row ID/order and
both existing dependency lists are unchanged. `git diff --check` passes. These
are execution/registry checks, not runtime, viewport or delivery acceptance.



ALERTS-ui: prerequisite recovery — Cline GPT-6 · fef1 — 2026-12-09 — takeover `165d16ed6`, main `54d052591`; restores unfinished #2223 runtime and exact search mounts on fresh carriers, with existing dependencies retained. UI/backend integration, viewport/CI/canonical acceptance unverified; digest off.
