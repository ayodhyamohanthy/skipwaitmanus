# SEEKER-wait-expectation: an honest company answer-time estimate (D-438)

> Read `docs/BRIEF.md` first. This packet registers default-off work; it does not implement or release a metric. Claim each child through the official picker.

| Field | Value |
|---|---|
| Parent / status | `SEEKER-wait-expectation`, shared §3b `ROADMAP`; each row writes one Status line here |
| Audit / claim | Main `b60f64b55e19a1d616b8da6957a017fa45733a5f`; architect claim `f0e553d75987ba659ff4ba1e47020a78cd1d48e0`, Cline GPT-6 · 33d0, December 2, 2026 |
| Decisions checked | Through D-438; D-104/D-176, D-200/D-223, D-426/D-430, D-434/D-437 apply |
| Prior outcome | D-438 and `QUALITY-ten-gaps.md` registered this architect row; no child implementation or prior parent PR existed at claim |
| Goal / loop | L6 saved progress: help a seeker understand waiting without watching or pressuring an employee |
| Risk / scope | Contracts/backend Tier 1; UI/release Tier 2; architect delivery changes docs/registry only |
| Dependencies | Children below; no dependency solely for a shared filename; preserve concurrent claims and integration changes |

## 1. User moment and 10/10 precheck

A seeker preparing a request, or returning after three days, wants to know whether waiting is normal. They fear that their request disappeared or that they bought an answer. They need truthful historical context, clear limits and the same next step they already have. A referrer expects their individual reading, speed and decision to stay private and voluntary.

Before implementation, check: keyboard and screen-reader users understand the unit, clock and limitation; 320/390 phones and 1280 desktop have no clipping or competing primary action; direct `/ask`, company/search/job entry, restored drafts and every supported sign-in method use the same read and copy. Every selectable language has complete new keys; hidden/unreviewed catalogues stay hidden. Offline, slow, empty, failed, stale and account-change states cannot remove a note, block Send or invent an estimate. Long company names and plural/unit expansion remain readable. Trust requires saying what was measured and that an answer can be a decline, never implying a deadline or guaranteed referral. Release proof exercises these states and signed-in audiences, rather than calling layout alone 10/10.

## 2. Binding rules

- D-438 (3): “the median time from first visibility to the first referrer decision over 90 days”; “at ≥3 answered requests and ≥3 distinct deciding referrers”; “Nothing per referrer and no seen/viewed signal”.
- D-104: “Never per person, never ranked, sortable, filterable or for sale.” D-438 supplies this metric's window and deciding-referrer floor; it does not change the separate D-104 monthly company-page signal.
- D-176: “availability is backend routing, never a browse gate or a visible status”; “coverage data is not exposed through the directory.” Add no directory presence/count/availability field; do not order results by this estimate.
- D-437: “any user (every audience, screen-reader and keyboard users, every supported language), any device and entry path” and “empty, error and offline states”. D-430 requires signed-in desktop/phone journeys and exact live screenshots before acceptance.
- D-034/D-147: charge only at first visibility; declines keep the charge. D-038 timers, no-expiry/reconfirmation, cost lines, document access and blocking remain unchanged.
- D-370: exact required CI and protected merge-commit auto-merge; no independent-review/model gate. D-434 reserves spending, real payments, prices, legal text and founder-locked rules. This work needs none of those decisions.

## 3. Current source audit

Find symbols again before editing; these locations refer to the audited main.

| Source | Verified behavior / consequence |
|---|---|
| `drizzle/schema.ts:743-785`, `referralRequests` / `referralTransitionEvents` | Durable visibility clock, event id, actor, action, revision and timestamps exist. No new event writer or retention table is needed. |
| `server/db.ts:2623-2644`, `passReferralRequestTx` | Accept writes `approve` (one-click review) or `review` (claimed review, `reviewReferralRequest`); voluntary decline writes `pass` while reopening the request as pending. Status alone cannot identify the first decision. Claim/automated lapse/expiry are not answers. |
| `server/companyResponseSignal.ts:12-25`, `loadCompanyResponseSignal` | UTC-month decisions, current profile count and `visibleAt ?? createdAt`; `shared/companyResponseSignal.ts:16-25` clamps negative intervals and rounds to at least one day. Preserve this separate signal; its result cannot supply D-438. |
| `server/flowBaseline.ts:100-118`, `buildFlowBaseline` | Existing 28-day latency subtracts creation time. `server/flowBaselineSource.ts:35-48` loads requests/events separately. Do not relabel it as the new metric. |
| `client/src/pages/goal/admin-ops/GoalFlowBaselinePanel.tsx:44` | Existing median reads `baseline.decisionLatency`; add a separately labelled 90-day section. |
| `client/src/pages/explore/AskDrawer.tsx:42-90`, `AskDrawerProps` | Shared drawer owns cost/send controls; `useAskComposer.tsx` owns draft/send. Estimate is optional secondary context. |
| `client/src/pages/MyRequests.tsx:92-94`, request card | Server-derived waiting state selects next steps. `client/src/lib/threadApi.ts:27-46` parses the own row. Preserve these; fetch the estimate independently. |
| `server/privateReferralRoutes.ts:1957`, flow-health handler | Existing admin role authorization is the precedent; never create another allowlist. |
| `shared/i18n/catalog.ts:15` / `client/src/lib/i18n.ts`, `useT` | English comes from `design/goal-ui/content.json`; add keys there, not English literals in JSX. |

No fresh production sample, answer-time figure or conversion improvement was measured here.

## 4. Executable metric and read contracts (D-200 choices)

### 4.1 One answer and one clock

Capture one app `nowMs`; all cutoffs are UTC app timestamps, never DB `NOW()`. For each request, find its earliest durable voluntary `approve`, `review` or `pass` over its whole event history, ordered by `(createdAt,id)`, before applying the reporting window. A later answer never brings an old first answer back into the sample. Event replay, claim, automatic release/lapse, expiry, seeker confirmation, mark-referred and status alone contribute nothing. Existing authenticated transition records are the decision provenance; never infer an employee's historical company from their current employer.

A valid sample requires non-null finite `coverageVisibleAt`, finite decision time `visibleAt <= firstDecisionAt <= nowMs`, a known company and an unambiguous canonical deciding person. No creation-time fallback, negative clamp, fabricated timestamp or request deduplication by current status. Resolve user aliases to canonical people before distinct-referrer counting; three accounts belonging to one person count as one. Unresolvable/erased/ambiguous actors or clocks are excluded with count-only admin quality totals. Exclude sandbox requests/actors and operator/test companies through the existing sandbox/operator helpers, not a new email list. Referrer departure never resets a valid historical decision; all current routing permissions remain separate.

For the **answered cohort**, retain valid first decisions in `[nowMs - 90 days, nowMs]`. Group all directory domain aliases by stable company id; one request contributes once. Median is the sorted middle duration (average two middle durations for even N), computed in integer milliseconds before formatting. Public eligibility requires at least three answered requests AND three distinct canonical first-deciding referrers in that company cohort. Current profile counts cannot meet the second floor. No numerator, denominator, identity, per-request duration, action reason or exact event timestamp is returned publicly.

Company display returns only `medianHoursRoundedUp = max(1, ceil(medianMs / hour))`; below 48 hours render locale-aware whole hours, otherwise `ceil(hours/24)` whole days. Explain: “Over the last 90 days, the median first answer at {company} was {duration} after a request reached verified employees. An answer may be an acceptance or a decline; this is not a deadline.” Do not say “within” or “usually” as a promise about unanswered requests. Waiting for a first employee or reconfirmation is outside this clock.

### 4.2 Reads and unknown states

Create strict Zod schemas in `shared/companyResponseTime.ts` and `COMPANY_RESPONSE_TIME_ENABLED = false` shared by server/client. Off means both routes return 404 before auth/store work and no client query/UI; do not reuse or flip `COMPANY_RESPONSE_SIGNAL_ENABLED`.

- `GET /api/company-response-time` accepts exactly one of `{companySlug}` (existing bounded slug) or `{requestId}` (positive safe integer), never both or arbitrary identifiers. Sign-in is required for either. `requestId` uses the existing canonical owner's authenticated ownership predicate before any aggregate read; a foreign/missing request returns the same 404. The slug path reads an existing directory company; no discovery provider, directory insertion, request creation or company enumeration service. An unlisted/discovered composer uses the neutral fallback without a network request.
- Successful response is `{version:1, windowDays:90, state:'insufficient'}` or `{version:1, windowDays:90, state:'shown', medianHoursRoundedUp:positiveSafeInteger}`. Strict objects reject extra fields and impossible combinations. No counts, availability, samples, referrer ids, clocks, names, reasons, user fields or per-request activity. Input company identity stays outside the output. Company-page URLs never gain an estimate field.
- `GET /api/admin/company-response-time` uses the existing resolved admin role (both existing seats), no caller-selected person/company and `private, no-store`. Return strict `{version:1, generatedAt, windowDays:90, answered:{sampleSize,medianHours:number|null}, matured:{visibleRequests,answeredWithin72Hours,shareWithin72Hours:number|null}, excluded:{missingVisibility,invalidClock,unresolvedActor}}`. Counts are nonnegative safe integers, ratios 0..1, zero samples imply null median, zero denominator implies null share; reject contradictions.
- Admin `answered` uses the same valid global answered cohort. `matured` uses requests first visible in `[now-90 days,now-72 hours]`; include unanswered requests in its denominator and count only a proven first decision within 72 hours of visibility. Exclude demo/operator requests and invalid clocks; a valid unanswered request needs no actor. Label these distinct cohorts explicitly. This avoids presenting “share answered within 72 h” over answered requests alone. No ratio or counts are exposed to seekers; do not overwrite the existing 28-day baseline.
- Set `private, no-store` before auth/validation on every response. Signed-out 401, authenticated non-admin admin read 403, invalid query 400, missing/foreign owner target 404; missing DB/directory/canonical mapping infrastructure, failed read, unsafe row or incomplete source gives sanitized 503, never successful zero/insufficient. Read snapshots consistently in a bounded read-only transaction; capture `nowMs` once and parameterize company/cutoffs. No arbitrary historical date API, per-person drilldown/export or persistent aggregate cache. Query plan/load proof must show a bounded reporting query; if indexes are needed, add a separately reviewed migration child before backend landing rather than silent full scans.

## 5. File-owned build rows and scope

Insert these three children immediately before the retained parent at its existing v1 position. Each is initially `todo`, `syncedTo:D-438`, §3b `ROADMAP`, epic `ROADMAP`, with this packet. Keep the parent's id/branch/lane and every unrelated row's complete contents and relative order. Do not create child branches/claims. Parent becomes release, never planning-only `done`.

| Row / branch / tier | Output dependencies | Exact owned implementation paths |
|---|---|---|
| `SEEKER-wait-contracts` / `agent/queue/seeker-wait-contracts` / 1 | none | `shared/companyResponseTime.ts`, `shared/companyResponseTime.test.ts`; switch, strict query/company/admin schemas, output invariants and coarse formatting contract |
| `SEEKER-wait-index-migration` / `agent/queue/seeker-wait-index-migration` / 1 | none | `drizzle/deploy/*_company_response_time_indexes.sql`, `drizzle/schema.ts`, `server/schemaReconcile.ts`, `server/companyResponseTimeIndexes.test.ts`, `e2e/company-response-time-migration.e2e.ts`; additive visibility-leading request index and action/time-leading event index with Drizzle mirrors, apply-twice and bounded-query proof (§10.1) |
| `SEEKER-wait-backend` / `agent/queue/seeker-wait-backend` / 1 | SEEKER-wait-contracts, SEEKER-wait-index-migration | `server/companyResponseTime.ts`, `server/companyResponseTimeSource.ts`, `server/companyResponseTimeRoutes.ts`, `server/companyResponseTime.test.ts`, `server/companyResponseTimeSource.test.ts`, `server/companyResponseTimeRoutes.test.ts`, `server/_core/index.ts`, `e2e/company-response-time.e2e.ts`, `AGENTS.md`, `docs/PRD.md`, `docs/DECISIONS.md`; read model, ownership/admin routes and mount, no mutation |
| `SEEKER-wait-ui` / `agent/queue/seeker-wait-ui` / 2 | SEEKER-wait-backend | `client/src/components/requests/CompanyResponseTime.tsx`, `client/src/components/requests/companyResponseTime.test.tsx`, `client/src/lib/companyResponseTimeApi.ts`, `client/src/lib/companyResponseTimeApi.test.ts`, `client/src/pages/Ask.tsx`, `client/src/pages/ask.test.tsx`, `client/src/pages/explore/AskDrawer.tsx`, `client/src/pages/exploreDrawer.test.tsx`, `client/src/pages/MyRequests.tsx`, `client/src/pages/myRequests.goal.test.tsx`, `client/src/pages/goal/admin-ops/GoalResponseTimePanel.tsx`, `client/src/pages/goal/admin-ops/GoalResponseTimePanel.test.tsx`, `client/src/pages/goal/admin-ops/GoalAdminFlowHealth.tsx`, `client/src/pages/goal/admin-ops/flowHealth.goal.test.tsx`, `design/goal-ui/content.json`, `shared/i18n/locales/es.json`, `shared/i18n/locales/pt.json`, `shared/i18n/locales/hi.json`, `shared/i18n/hi.test.ts`, `design/goal-ui/captures/seeker-wait/**`; independent React Query state, existing goal components and i18n |
| Retained `SEEKER-wait-expectation` / `agent/queue/seeker-wait-expectation` / 2 | SEEKER-wait-backend, SEEKER-wait-ui | `shared/companyResponseTime.ts` (switch only), `shared/companyResponseTime.test.ts` (release assertions only), `e2e/company-response-time.e2e.ts`, `design/goal-ui/captures/seeker-wait/**`, `docs/qa/seeker-wait-expectation.md`, `docs/plans/ROADMAP-versions.md`, `docs/plans/QUALITY-ten-gaps.md`, `docs/BUGFREE_GATE.md`, `docs/PRD.md`, `AGENTS.md`, `docs/DECISIONS.md`; composed acceptance, activation and recovery proof |

Common status docs: this packet and `docs/plans/assignments.json`. No schema change is currently needed: existing events and visibility clocks are read-only. No SQL number is reserved; performance evidence decides whether an index/migration child is required. No new dependency, environment variable, vendor, cron, persistent aggregate, notification or analytics identifier. Read-only references: existing signal/baseline, canonical ownership, directory/domain normalization, sandbox/operator helpers, auth, routing, i18n and design contracts.

Out of scope: `server/db.ts`, referral event writers, payments/wallets/refunds, directory/search response contracts, D-104 signal, legacy baseline math, employer access, sign-in, legal pages and notification delivery. Shared-file integrations preserve both changes and validate the composed result. No unrelated cleanup or redesign.

## 6. User interface and recovery

One quiet text block near the existing cost line before Send, and on pending/waiting own-request cards; no new primary button, chip, countdown or employee activity signal. Keep reconfirmation, cost/held and invite/withdraw instructions first. Historical answer time does not predict first-coverage delivery. For an owner row waiting for coverage, retain its existing explanation and add “An answer-time estimate starts only after a request reaches verified employees.” Do not display a number there, even if historical company data qualifies. Reconfirmation/held states likewise keep their existing action and clock explanation.

For `insufficient`, a discovered/unlisted company or signed-out draft: “There is not enough answer-time data for this company yet. A request may wait until a verified employee can review it.” This gives context without a new availability oracle. Actual no-referrer copy comes only from the existing authorized queue state. Failed/offline read: “Answer-time information is unavailable. Your request details are still here.” Loading reserves text space without trapping focus; avoid repeated live announcements. One polite status announcement on meaningful error/refresh, full visible words and semantic paragraphs.

React Query keys include account scope and slug/request id. No query while off, signed out or lacking a known slug/owned id. Validate at the API boundary; abort/ignore old-company replies. No stale number after error, company/account change or sign-out; clear optional query state and do not persist it. Deduplicate composer reads; cards use requestId ownership. Bound in-flight card reads to four and fetch only visible cards, never a per-render fanout. Failure/retry never joins the send transaction, changes idempotency keys, loses uploads/reasons, changes cost/validation or adds provider calls.

Admin `/admin/flow-health` gets a flat “First answers after delivery — last 90 days” section using existing goal ops components and the same Re-check action, explicit answered/matured captions and empty/error/retry states. Preserve the baseline. Use DESIGN/doctrine, `useT`, locale-aware Intl units/numbers/plurals, ink focus and text contrast. Every selectable catalogue covers new strings before release. No new component library or design system.

## 7. Red-first tests and bounded build steps

Each child adds its tests first, observes the missing/incorrect behavior, then implements only its owned files in one coherent validated commit. No source-text pins standing in for behavior.

1. **Contracts:** `shared/companyResponseTime.test.ts` round-trips both company states and empty/nonempty admin results; rejects extra fields, both/neither selectors, invalid ids/slugs, counts/ids in company output, NaN/negative/unsafe durations, impossible ratios and zero-sample numeric medians. Prove the shared switch off and exact rounding/plural boundaries. Commit `feat(wait-time): lock private answer-time contracts`.
2. **Backend:** fixture and real-MySQL tests prove 2/3/4-request and 2/3-referrer floors independently; three account aliases are one person; domain aliases are one company; even/odd medians; same-time event id tie; reopened requests and replay counted once; first answer outside the window cannot re-enter through a later pass. Cover exactly 90 days, future/null/negative clocks, pre-visibility decisions, departure, ambiguous/erased actor, demo/operator exclusions and no creation fallback. SQL join fanout must not multiply samples. `matured` includes unanswered requests and excludes under-72-hour observations, with exact boundary and nullable denominator tests. Request owner B, signed-out, non-admin and founder/delegable admin controls; denied reads do not hit aggregate SQL; all outcomes have no-store. Off performs no identity/SQL work. Missing/failed/partial source is 503. Capture structured SELECT/transaction calls and prove zero writes, wallet calls, provider calls or notifications; sanitize SQL/identity errors into closed codes before Sentry. Commit `feat(wait-time): read first-visibility answer cohorts`.
3. **UI:** API/component tests cover loading, shown, sparse, discovered, offline, schema error, retry, old-company response, sign-out/account change, held/reconfirm/waiting-for-coverage and suppressed numeric states. Exact send arguments, note, uploads and idempotency stay unchanged on estimate failure. Prove off means zero optional calls/UI, same-company deduplication and four-read cap. Test screen-reader text, keyboard flow, every selectable language, plural/long-name expansion and shared drawer entry paths. Admin tests distinguish empty/unknown and both cohorts; one Re-check refreshes reports without replacing the baseline. Commit `feat(wait-time): add optional seeker and admin context`.
4. **Release:** composed `e2e/company-response-time.e2e.ts` on real MySQL with >=25 deterministic fictional requests covering success/edge cases and separate canonical actors; verify no counts/identities in seeker payloads, owner denial and zero money/lifecycle delta. Fixture data stays local/QA, never grants production identity or reaches real employees. Commit `feat(wait-time): release verified answer-time context` only after §9 passes.

Each runtime child runs `pnpm check`, its focused `pnpm vitest run <owned test files>`, `pnpm build` and the BRIEF gate on the integrated candidate. Real MySQL follows `docs/LOCAL_E2E_DATABASE.md` and the existing `pnpm exec playwright test -c e2e/playwright.config.ts e2e/company-response-time.e2e.ts` harness. UI also runs `node scripts/design-token-audit.mjs` and inspects actual 1280/390/320 images. Existing baseline, signal, drawer, requests, auth/ownership and referral transition suites remain green. No new env key or raw production SQL.

## 8. Races, observability and failure recovery

A coherent read-only snapshot prevents an answer arriving mid-query from meeting a count floor without entering the median. Deterministic first-event selection and canonical identity resolution precede company aggregation. Missing infrastructure is unknown; a valid individual legacy row missing provenance is an explicit excluded count. A company alias, account departure or deletion cannot turn three aliases into three people. No process-memory fact authorizes identity, ownership or a privacy floor.

Read failures use existing Sentry/alerts with release/environment and closed boundary codes only; never raw SQL, query strings, ids, tokens, request text, company-specific sparse observations or email. Client telemetry uses consent-respecting existing rails only. Before rollout record a measured optional-read error/latency baseline and label absent data unknown. After rollout report actual query p95/error rate and request-completion/return measures only if existing consented events support them; otherwise state unmeasured. No new tracked identity, claimed conversion uplift or analytics dependency is authorized.

Rollback sets only `COMPANY_RESPONSE_TIME_ENABLED=false`: routes refuse and client context disappears together; original send/waiting/admin behavior continues. No data write exists to undo, no event deletion/backfill/reset, and no need to alter the old response-signal flag. Performance/privacy regression means switch off, preserve sanitized evidence and repair through normal PR/CI. A late old-client read must receive off/404, not legacy cached numbers.

## 9. Release definition of done and review checklist

- All three children have exact source/required-CI proof; contracts alone are not feature completion. Source/SQL plan shows a bounded read; any necessary additive migration has its own reserved/verified child before schema-dependent landing.
- Real server/MySQL composed fixtures prove both independent privacy floors, canonical alias handling, full-history first answer, both 90-day cohorts, off/denial/unavailable behavior and no lifecycle/money/document/notification changes. No test silently substitutes the legacy company signal or creation-time baseline.
- Signed-in seeker journeys exercise search/company/direct `/ask`, draft restore, Send and My requests at 1280/390/320, plus keyboard/screen-reader names, every selectable language and slow/offline/retry. Referrer decides in the existing work-code session with no new activity disclosure; employer/admin access is unchanged. Administrator panel proof uses the QA sandbox admin only (`REVIEWER_ALLOW_ADMIN=true` there, never production); any actual production admin capture remains the existing authorized administrator's step, last with evidence.
- Locally force the switch on only for fictional shown/sparse/error states. Capture and inspect real pixels, long names and unit expansion. Canonical low data remains honestly insufficient; do not seed production or relax floors to obtain a screenshot. Separate local fixtures from live facts in `docs/qa/seeker-wait-expectation.md`.
- Before flipping, verify shared dark-source default, required green exact-head CI, current decisions and child readiness. Protected PR activates only this switch. Verify canonical web/API identities independently, readiness/active revision and original off-compatible clients, live signed-in seeker/referrer journeys and safe no-store/denial behavior. Preserve both two-minute D-430 core-journey goals, existing basics and seven-light gates.
- Observe a scoped 24-hour Sentry/error/latency window after exact release, recording actual sample/missingness and capture/run links. No owner-only task is represented as agent proof. If the metric is sparse, it can ship the honest fallback but cannot prove a faster answer or satisfy D-426's median exit gate from absent data.
- Re-check: no per-person signals, before-send availability state or numeric sparse payload; no extra send dependency; legacy baseline/signal remain byte-compatible; all public figures have window/source context. Exact CI, rollback and explicit remaining evidence are mandatory. No independent review/model gate is added.

## 10. Stop/report and owner questions

Report a newer conflicting decision, unavailable authoritative identity/event provenance, unsafe query plan requiring an unregistered migration, needed dependency/env key, changed protected behavior, or a necessary out-of-scope path before editing that boundary. Update only the affected row through the picker; do not hold independent default-off work for missing local packages/database/browser or unfinished release proof. Follow D-235 after a bounded handoff with the exact session identity.

Architecture rating **9/10**: explicit clock/cohorts, canonical-person floors and optional context reduce misleading expectations without watching employees. Strongest counterargument: a median of answered requests omits those never answered and says nothing about coverage wait. The text states that limit; the separate matured admin fraction includes unanswered requests. Missing for 10/10 are real consumer/SQL/load proof, accessible journeys and actual return/completion results. No owner-reserved decision is requested and no product, money, legal or login policy is reopened.

### 10.1 Backend query-plan prerequisite measured December 5, 2026

Cline GPT-6 · 557c preserved source `3889ec0d0` and integrated main
`27d24e590` in `b948a65e2`. Read receipt: `instructions.md`, BRIEF/PRD,
AGENTS, BUILD_CONTINUITY, COLLABORATION, DELEGATION, build-plan §§3–6,
the prior backend packet/source and current D-438/D-470–D-477 were checked;
none changes this metric's clock, privacy floors or default-off contract.
There was no backend PR at takeover. The current `referralRequests` indexes cover
seeker/referrer/status/saved/queue/first-look/held/idempotency and the job FK,
not `coverageVisibleAt`. `referralTransitionEvents` has request-key/revision
uniqueness and its actor FK index, not an answer-time/action reporting index.
`drizzle/deploy/0095_ask_coverage_delivery.sql` adds the held index only.

A disposable, loopback-only MySQL **8.0.46** database reproduced those index
sets with **27,000 fictional historical rows in each table**, all outside the
reporting window. Both queries below were actually run with
`EXPLAIN FORMAT=JSON` and `EXPLAIN ANALYZE`:

```sql
SELECT id, coverageVisibleAt FROM referralRequests
WHERE coverageVisibleAt >= '2026-09-06 00:00:00'
  AND coverageVisibleAt <= '2026-12-02 00:00:00';

SELECT referralRequestId FROM referralTransitionEvents
WHERE action IN ('approve', 'review', 'pass')
  AND createdAt >= '2026-09-06 00:00:00'
  AND createdAt <= '2026-12-05 00:00:00';
```

| Predicate | Access / usable keys | Estimated examined rows | Actual table scan / returned |
|---|---|---|---|
| Matured visibility | `ALL` / none | 27,168 | 27,000 / 0 |
| Recent voluntary answers | `ALL` / none | 27,302 | 27,000 / 0 |

These are local structural query-plan observations, **not production latency or
p95 evidence**; the heavily loaded host makes elapsed times unrepresentative.
Even an empty 90-day result reads all historical rows. An application row limit,
process cache or current-status filter would not repair the missing access path
and could silently discard cohort members. No scan-heavy read or route was
mounted, and `COMPANY_RESPONSE_TIME_ENABLED` remains false.

**Release condition:** register a separately owned additive migration prerequisite
under the normal D-200/D-223 route, reserve its next free number, and verify
apply-twice/compatibility before schema-dependent backend landing.

**Registered 17 December 2026 (takeover DeepSeek V4.1 Flash · bbf5):**
`SEEKER-wait-index-migration` (Tier 1, `todo`, no dependencies, branch
`agent/queue/seeker-wait-index-migration`) owns the additive migration, its
Drizzle schema/reconcile mirrors, its tests and the real-MySQL apply-twice and
EXPLAIN proof. `SEEKER-wait-backend` now lists it as an output dependency so no
schema-dependent backend lands before it. The number is reserved at build time
across main and open branches (0161 unless taken). No route, switch flip or
production change is made by this registration. Evaluate a
visibility-leading request index and an action/time-leading event index against
the final snapshot query, preserving the whole-history earliest-answer check.
Prove range/index access with a large historical tail and recent/unanswered
fixtures, then finish the canonical identity/exclusion source, authorized routes,
consistent snapshot and real-MySQL acceptance. No SQL number, schema edit or new
row is allocated by this evidence receipt; the original backend stays unfinished.

Architecture rating remains **9/10**, not 10/10: honest coarse context supports
L6 and reduces uncertainty without exposing employee activity, but bounded SQL,
protected routes and actual audience/live proof remain necessary. No founder-only
price, legal, sign-in or spending decision is requested.

## Status

- SEEKER-wait-expectation: packet/registry verified — Cline GPT-6 · 33d0 — 2026-12-02 — claim `f0e553d75`; 210 picker/architect/common-lock tests, 587-row validation, 583-unrelated-row preservation and next-build simulation pass; runtime, query-plan, screenshots, activation and live acceptance remain unimplemented/unverified.
- SEEKER-wait-expectation: in progress — DeepSeek V4.1 Flash · bbf5 — 2026-12-17 — takeover after a quiet claim; registered the §10.1 additive index migration prerequisite row `SEEKER-wait-index-migration` (Tier 1) and added it to `SEEKER-wait-backend`'s dependencies; no switch flip, no runtime or schema change; backend, index migration, UI, real-MySQL/query-plan proof, 1280/390/320 captures, activation and live acceptance remain unverified.
- SEEKER-wait-expectation: re-carriered for release — DeepSeek V4.1 Flash · 098b (CEO review, D-596) — 2026-12-18 — PR #2746 merged docs-only from the old branch and the picker counted this release row done while `COMPANY_RESPONSE_TIME_ENABLED = false`; all four children are merged (PRs #2146, #3008, #2165, #2352). Row moved to fresh branch `agent/queue/seeker-wait-expectation-release-20261218` at `todo` (D-373 (6)): run the §9 composed real-MySQL e2e, both privacy floors and canonical alias handling, signed-in 1280/390/320 journeys and captures, exact required CI/seven lights and live readback, then flip only `COMPANY_RESPONSE_TIME_ENABLED = true` after proof (`false` rollback) and record the 24 h Sentry watch as monitoring (D-497). No switch, runtime, schema, privacy, price, login or legal-text change.
- SEEKER-wait-expectation: blocked on the unfinished `SEEKER-wait-backend` dependency — DeepSeek V4.1 Flash · 098b — 2026-12-18 — the board counts `SEEKER-wait-backend` done from PR #2165 (merge `b6762a744`), but that merge contains only `server/companyResponseTime.test.ts` and the pure builder `server/companyResponseTime.ts`; its required `server/companyResponseTimeSource.ts`, `server/companyResponseTimeRoutes.ts`, the route mount in `server/_core/index.ts` and `e2e/company-response-time.e2e.ts` do not exist on main `e22f90784`, in any remote ref or in GitHub code search. Neither `GET /api/company-response-time` nor `GET /api/admin/company-response-time` is served, so the §9 proof and switch flip cannot run. `SEEKER-wait-backend` is re-carriered to `agent/queue/seeker-wait-backend-complete-20261218` for the missing routes/source/mount/tests; `COMPANY_RESPONSE_TIME_ENABLED` remains false; no runtime, schema or privacy change.
- SEEKER-wait-contracts: implemented and locally verified — takeover GPT-6.1 Sol · fee2 — 2026-12-05 — strict private query/company/admin contracts, cohort invariants and locale-aware coarse durations; red-first missing-module/unsafe-median failures observed, 199 focused tests (including the unchanged legacy signal), `pnpm check --incremental false` and `pnpm build` pass; `COMPANY_RESPONSE_TIME_ENABLED=false`; required CI, protected landing, backend/UI and live acceptance remain unverified.
- SEEKER-wait-backend: blocked on the measured index prerequisite in §10.1 — takeover Cline GPT-6 · 557c — 2026-12-05 — retained `3889ec0d0`, integrated `b948a65e2`; 247 focused tests (including the unchanged legacy signal), production build, typecheck and token/migration/trigger checks pass; SQL source/routes, required CI, bounded query plan and live acceptance remain unverified; switch off.
- SEEKER-wait-ui: built, switch off — Claude Fable 5.2 · c904 — 2026-12-09 — took over [PR #2352](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2352) (it held notes only): read boundary, context block, drawer, `/ask`, My referrals and the flow-health section in `43d7e73ab` and `eca68a18e`, en/es/pt/hi copy; 473 tests in the 25 affected files, typecheck and token/migration/trigger checks pass locally; fictional-fixture captures at 1280/390/320 in `design/goal-ui/captures/seeker-wait/`. Unverified: the routes are not mounted on main (`server/companyResponseTimeRoutes.ts` is absent), so nothing ran against a real server; es/pt strings are not native-reviewed; signed-in live journeys and activation belong to the release row.
- SEEKER-wait-index-migration: in progress — Claude Opus 5.5 · 6381 — 2026-12-17 — branch agent/queue/seeker-wait-index-migration — added `drizzle/deploy/0166_company_response_time_indexes.sql` (next free number; two information_schema-guarded ALTER ADD INDEX statements): `referral_requests_coverage_visible_idx` (`coverageVisibleAt`,`id`) and `referral_transition_action_created_idx` (`action`,`createdAt`,`referralRequestId`), with exact mirrors in `drizzle/schema.ts` and `server/schemaReconcile.ts` `DESIRED_INDEXES`; no columns, rows, backfill, route or switch change. Real MySQL 8.0.46 proof: `e2e/company-response-time-migration.e2e.ts` 2/2 passed (apply-twice, existing rows preserved, exact index column order, 3,000-row historical tail with recent/unanswered fixtures, EXPLAIN range on the visibility index and action/time index, whole-history earliest answers preserved); `server/companyResponseTimeIndexes.test.ts` 3/3 passed; migration lint, deploy triggers, neighboring schema tests and `pnpm check` clean. Required CI, deploy, backend/UI and live acceptance remain unverified.
- SEEKER-wait-backend: implemented behind the off switch — DeepSeek V4.1 Flash · 098b — 2026-12-19 — added the missing `server/companyResponseTimeSource.ts` (read-only snapshot, domain aliases, canonical-person decisions, shared sandbox/operator/admin/suspended exclusions), `server/companyResponseTimeRoutes.ts` (strict private no-store slug/request and admin reads, owner/admin checks before aggregate SQL, sanitized 503s) and the early gate/mount in `server/_core/index.ts`; `pnpm check`, 86 focused Vitest tests (`server/companyResponseTime.test.ts`, `server/companyResponseTimeSource.test.ts`, `server/companyResponseTimeRoutes.test.ts`) and the real-MySQL `e2e/company-response-time.e2e.ts` (34 deterministic fictional requests; floors, aliases, exact 90-day/72-hour/now boundaries, exclusions, owner denial, both admin seats, off=404/no identity, and zero lifecycle/money/document/notification delta) pass. `COMPANY_RESPONSE_TIME_ENABLED` remains false; full gate/required CI, release-row signed-in 1280/390/320 journeys, captures, switch flip and live proof remain.
- SEEKER-wait-expectation: takeover — DeepSeek V4.1 Flash 1214 · 9cec — 2026-12-19 — merged current `origin/main` (`54694b769`) into the release branch; the backend dependency landed as PR #3371 (`8ae932c01`) with `server/companyResponseTimeSource.ts`, `server/companyResponseTimeRoutes.ts` and `e2e/company-response-time.e2e.ts`, and the UI PR #2352 is on main; the 098b block on the missing backend is cleared by that merge. Release work (switch flip, release assertions, composed e2e, captures, docs) in progress; no activation yet.
- SEEKER-wait-expectation: build-ahead release — DeepSeek V4.1 Flash 1214 · 9cec — 2026-12-19 — branch `agent/queue/seeker-wait-expectation-release-20261218`, merged main `0abae4677`; flipped `COMPANY_RESPONSE_TIME_ENABLED = true` (false rollback) and updated the release assertions in `shared/companyResponseTime.test.ts` and `e2e/company-response-time.e2e.ts`; composed real-MySQL e2e passed with the switch on (34 fictional requests, both privacy floors, canonical aliases, 90-day/72-hour boundaries, owner/admin isolation, zero lifecycle/money/notification delta; 31.5s), 9 focused suites / 370 tests passed, 21 fictional 1280/390/320 captures refreshed in `design/goal-ui/captures/seeker-wait/` (0 overflow, 0 clipped, 0 serious axe, 0 page errors), `docs/qa/seeker-wait-expectation.md` written, PRD/AGENTS/ROADMAP-versions/QUALITY-ten-gaps/BUGFREE_GATE updated, D-700 recorded. Blocked before landing: two tests outside this row's owns still pin the switch false (`server/companyResponseTimeIndexes.test.ts:43`, `client/src/components/requests/companyResponseTime.test.tsx:63`), so required CI cannot be green until those pins are updated or the owns widened; live signed-in journeys, canonical exact-release verification and the 24-hour watch remain unverified; no landing.
- SEEKER-wait-expectation: done — f214d7315 — Claude Code · ec9f — 2026-12-19 — branch `agent/queue/seeker-wait-expectation-release-20261218` — takeover after the build-ahead report (D-621); merged current `origin/main` (resolved the `docs/DECISIONS.md` row-number conflict by recording the release ruling as D-700 just below the decision table’s receipt paragraph, clear of the rows still landing at the table’s tail on main (D-162) and updated the two stale switch pins outside this row's `owns` to expect the release (D-359 full edit rights for Claude Code): `server/companyResponseTimeIndexes.test.ts` now pins `COMPANY_RESPONSE_TIME_ENABLED` true and `client/src/components/requests/companyResponseTime.test.tsx` moved its release assertion to a 'release switch' block expecting true; 13 affected suites / 423 tests pass with the switch on (including the 9 focused suites, 370 tests); also isolated four older composer suites from the optional read by mocking the shared switch off like the existing SEO rollback mocks (`ask.reasonsCoach`, `ask.costQuote`, `jobAsk`, `askDrawer.refundCollapse`, 67726a79d); merged main `4809b0697`; `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass; full local vitest on the merged head 24,256 passed / 59 skipped with 10 environment-only or parallel-load files (8 known path/hook script files plus 2 server suites that pass alone); live readback follows after landing.
- SEEKER-wait-ui: todo — verification re-sync (D-986) — Claude Code · db76 — 2026-12-24 — against main `69275bc2b` and live web/API `ec068da84`, which contain the UI merge `218e43450` (PR #2352) and the release `f214d7315` (`COMPANY_RESPONSE_TIME_ENABLED = true`). Passed signed out: live `GET /api/company-response-time?slug=google` and `GET /api/admin/company-response-time` answer 401 "Sign in to continue." with `Cache-Control: private, no-store` (the switch is on, so not 404, and no aggregate is read before identity). Still unverified, so the row stays `todo`: the signed-in seeker journeys on canonical at 1280/390/320 (search/company/direct `/ask`, the drawer block, My referrals, every selectable language, slow/offline/retry) and the admin flow-health panel with the QA sandbox admin, as listed under "Not yet proven" in `docs/qa/seeker-wait-expectation.md`. They need the signed-in Live QA runner (`OPS-live-qa-runner`), which this session did not dispatch.
