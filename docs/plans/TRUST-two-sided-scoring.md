# Packet TRUST-two-sided-scoring: Mutual Quality Rating, Scoring & Referral-to-Interview Ratio Check (D-478)

> Read `docs/BRIEF.md`, `DESIGN.md`, `docs/PSYCHOLOGY.md` and `docs/DECISIONS.md` (`D-019(e)`, `D-055`, `D-104`, `D-323`, `D-426`, `D-434`, `D-454`, `D-457`, `D-478`) first. This packet registers five file-owned v1.1 build and release rows. `TRUST-scoring-release` turned `TRUST_SCORING_ENABLED` on (D-478/D-497, 2026-12-17); `false` remains the rollback.

## 1. User moment and why (D-434 / D-454 / D-457)

Founder direction, December 6 2026:
> "job seekers and job referrers both have rating and scoring . for referrers: no of referrals/ landed interview . seeker ratings will be dependent on no of referral requests/ landed interviews something like this we should improve so that theres a check"

- **Human (`docs/PSYCHOLOGY.md`):**
  - **Referrer moment:** after marking referrals "Referred", a thoughtful employee wants to know whether the referrals they pass forward are actually converting into interviews, whereas a rubber-stamper has zero accountability check.
  - **Seeker moment:** a job seeker deciding how to spend monthly referral requests wants calm feedback on whether their requests convert into interviews — and early/unclaimed requests should never punish them or scare them away from requesting (`D-457`).
  - **Behavioral principles:** Competence feedback & self-determination (Ryan & Deci 2000) + honest commitment check (Cialdini), never public leaderboards (`D-104`), never shame, and never guaranteeing interview outcomes (`D-323`).

## 2. Exact two-sided formulas, ratios & checks (D-478)

Minimum corroboration floor: `TRUST_SCORING_MIN_SAMPLE = 3` (matching `IMPACT_MIN_ANSWERED = 3` in `shared/shareImpactCard.ts` and `k=3` in `OUTCOME-tracking.md`).

### 2.1 Referrer Effectiveness Rating & Accountability Check (`referrals -> landed interviews`)
- **Primary metrics computed from server-verified records:**
  - `confirmedReferrals`: referrals marked `"Referred"` (`intro_made`, `interview`, `offer`).
  - `landedInterviews`: strictly **corroborated** candidate interviews (`status === "interview" || status === "offer"` OR seeker-confirmed interview outcome — never uncorroborated referrer self-claims).
  - `interviewYieldPct`: `Math.round((landedInterviews / confirmedReferrals) * 100)` when `confirmedReferrals > 0` else `null`.
  - `referralsPerInterview`: `Number((confirmedReferrals / landedInterviews).toFixed(1))` when `landedInterviews > 0` else `null`.
  - `timelyResponsePct`: percentage of reviewed requests answered within 72 hours.
  - `completionRatePct`: percentage of accepted claims completed (`Referred` rather than timed out at 48 h / 5 d).
- **0–100 Referrer Score (`score`, shown once `confirmedReferrals >= 3`, else `null` / `"Building record"`):**
  - **55 pts — Interview Yield:** `Math.min(1, (landedInterviews / confirmedReferrals) / 0.5) * 55` (normalized at a realistic 50% referral-to-interview benchmark; capped at 55 so small-sample quirks cannot over-inflate).
  - **25 pts — Completion & Follow-Through:** `(completionRatePct / 100) * 25`.
  - **20 pts — Timely Decision Speed:** `(timelyResponsePct / 100) * 20`.
- **Bands:** `building_record` (`confirmedReferrals < 3`), `needs_check` (`score < 45` or accountability check triggered), `establishing` (`45–64`), `strong_signal` (`65–84`), `standout` (`85–100`).
- **Accountability Check Flags (`checks`):**
  - `low_interview_yield`: triggered when `confirmedReferrals >= 5 && landedInterviews === 0` — surfaces a private prompt reviewing intro quality and role fit.
  - `high_claim_lapse`: triggered when `lapsedClaims >= 2` and completion falls below 60% — reminds the employee not to hold claims past the 48 h / 5 d clock.

### 2.2 Seeker Signal Rating & Pre-Send Quality Check (`decided referral requests -> landed interviews`)
- **CRITICAL `D-457` monetization safeguard:** denominator uses `decidedRequests` (requests reviewed, declined, accepted, or referred by verified employees) and **NEVER** includes `waiting` / unclaimed requests at Open Pool companies, and `< 3` decided requests NEVER produces a low score.
- **Primary metrics:**
  - `decidedRequests`: total requests with a referrer decision (`declined`, `accepted`, `intro_made`, `interview`, `offer`).
  - `waitingRequests`: displayed separately for context, weighted `0` in score denominators.
  - `confirmedReferrals`: referrals that reached `Referred`.
  - `landedInterviews`: corroborated candidate interviews.
  - `requestsPerInterview`: `Number((decidedRequests / landedInterviews).toFixed(1))` when `landedInterviews > 0` else `null`.
  - `interviewYieldPct`: `Math.round((landedInterviews / decidedRequests) * 100)` when `decidedRequests > 0` else `null`.
  - `pitchReadinessScore`: `0..3` from `evaluatePitchReadiness` (`shared/pitchBuilder.ts`).
- **0–100 Seeker Signal Score (`score`, shown once `decidedRequests >= 3`, else `null` / `"Building record"`):**
  - **45 pts — Landed Interview Conversion:** `Math.min(1, (landedInterviews / decidedRequests) / 0.35) * 45` (benchmarked at 35% decided-request-to-interview conversion).
  - **30 pts — Employee Referral Acceptance:** `Math.min(1, (confirmedReferrals / decidedRequests) / 0.65) * 30`.
  - **25 pts — Pitch Readiness Check:** `(pitchReadinessScore / 3) * 25`.
- **Non-blocking Pre-Send Quality Check (`checks`):**
  - `low_interview_yield`: triggered when `decidedRequests >= 5 && landedInterviews === 0` — recommends running `PitchBuilder` and reviewing fit scope before spending the next request (never blocks checkout or spending allowance under `D-457`).
  - `weak_pitch_readiness`: triggered when `pitchReadinessScore < 2` on draft submission — gentle `PitchBuilder` nudge.

## 3. Privacy, fairness and 10/10 precheck invariants

1. **Private by default (`D-019(e)`):** Exact scores and per-person `referrals / landed interviews` ratios are strictly private to the signed-in account (and admin moderation/integrity review). Never published on public leaderboards (`D-104`).
2. **Pre-accept anonymity (`D-019(e)`):** Before accepting a request, a referrer may only view the anonymized readiness pill (e.g. `Strong readiness` or `3/3 pitch checks` — never seeker name, resume, email, or rejection history).
3. **Referrers remain unpaid & uncharged (`D-055`):** High/low scores never pay money or restrict free basic referring.
4. **Honest language (`D-323`):** Copy never states or implies that a score guarantees a referral, interview, or job offer.
5. **Offline / empty / sparse states (10/10 precheck):** `< 3` samples always displays calm `"Building your record (n/3)"` guidance; server failures fail closed without showing `0` as if it were a low score.

## 4. Five file-owned v1.1 queue rows (`TRUST-scoring-*`)

1. **`TRUST-scoring-contracts` (Tier 1, `todo`, v1.1, dependsOn: `[]`)**
   - **Owns:** `shared/twoSidedScoring.ts`, `shared/twoSidedScoring.test.ts`, `docs/plans/TRUST-two-sided-scoring.md`, `docs/plans/assignments.json`
   - **Delivers:** `TRUST_SCORING_ENABLED = false`, `TRUST_SCORING_MIN_SAMPLE = 3`, `TRUST_CHECK_THRESHOLD = 5`, deterministic `computeReferrerQualityScore`, `computeSeekerSignalScore`, `buildPreAcceptReadinessTag`, Zod schemas, and unit tests proving ratio checks, waiting-request exclusion (`D-457`), `< 3` floor, and anti-inflation interview provenance.
2. **`TRUST-scoring-migration` (Tier 1, `todo`, v1.1, dependsOn: `["TRUST-scoring-contracts"]`)**
   - **Owns:** `drizzle/deploy/*_two_sided_scoring.sql`, `e2e/two-sided-scoring-migration.e2e.ts`, `docs/plans/TRUST-two-sided-scoring.md`, `docs/plans/assignments.json`
   - **Delivers:** additive idempotent SQL creating `trustScoreSnapshots` (private canonical-person role snapshot + check flags, nullable ratio fields, updated strictly by server aggregation) and apply-twice MySQL proof.
3. **`TRUST-scoring-backend` (Tier 1, `todo`, v1.1, dependsOn: `["TRUST-scoring-migration"]`)**
   - **Owns:** `drizzle/schema.ts`, `server/schemaReconcile.ts`, `server/twoSidedScoringService.ts`, `server/twoSidedScoringRoutes.ts`, `server/twoSidedScoring.test.ts`, `server/_core/index.ts`, `docs/plans/TRUST-two-sided-scoring.md`, `docs/plans/assignments.json`
   - **Delivers:** `GET /api/trust/score-summary` (authenticated canonical person's private referrer/seeker score, ratios & checks gated behind `TRUST_SCORING_ENABLED`) + pre-accept anonymized tag projection for `/api/queue`.
4. **`TRUST-scoring-ui` (Tier 2, `todo`, v1.1, dependsOn: `["TRUST-scoring-backend"]`)**
   - **Owns:** `client/src/components/goal/TrustScoreCard.tsx`, `client/src/components/goal/trustScoreCard.test.tsx`, `client/src/pages/goal/referrer-home/GoalReferrerHome.tsx`, `client/src/pages/MyRequests.tsx`, `client/src/pages/Ask.tsx`, `docs/plans/GOAL_UI_COVERAGE.md`, `docs/plans/TRUST-two-sided-scoring.md`, `docs/plans/assignments.json`
   - **Delivers:** Goal-token `TrustScoreCard` showing exact `referrals / landed interviews` or `decided requests / landed interviews` ratio, 0–100 score once `>= 3`, and private check prompt on `/referrer-home`, `/requests`, and `/ask` behind `TRUST_SCORING_ENABLED = false`.
5. **`TRUST-scoring-release` (Tier 2, `todo`, v1.1, dependsOn: `["TRUST-scoring-ui"]`)**
   - **Owns:** `shared/twoSidedScoring.ts`, `shared/twoSidedScoring.test.ts`, `design/goal-ui/captures/trust-scoring/**`, `docs/plans/TRUST-two-sided-scoring.md`, `docs/plans/assignments.json`
   - **Delivers:** 1280/390/320 captures across `/referrer-home`, `/requests`, `/queue`, `/ask` (zero axe violations, zero PII leak before accept), flips `TRUST_SCORING_ENABLED = true`, and 24 h Sentry watch.

## 5. Locked `trustScoreSnapshots` blueprint (`TRUST-scoring-migration`, 0146)

One private snapshot per canonical person per role, written only by the server aggregation in `TRUST-scoring-backend`. It stores the contract's inputs and numeric results, so a read never recomputes from history and an integrity review can query checks directly. It is never a public ranking (`D-104`), and the labels (`ratioLabel`, `summary`) stay in code.

- **File:** [`drizzle/deploy/0146_two_sided_scoring.sql`](../../drizzle/deploy/0146_two_sided_scoring.sql). It is additive and empty, with no seed or backfill. An existing table must match the blueprint byte for byte, or the file refuses with a read-only JSON error before any DDL. It never ALTERs and is safe to apply twice; it follows the 0145 pattern.
- **Number:** 0146. 0141 (FLYWHEEL, #2357), 0143 (PUSH and RSEARCH #2408) and 0144 (ALERTS) are reserved on open work, and main ends at 0145. No open pull request or coordination note claimed 0146 or above on December 10.
- **Columns (28, in order):**

| Column(s) | Type | Meaning |
|---|---|---|
| `id` | `INT` auto-increment | Row key |
| `personId` | `INT NOT NULL` | `canonicalPeople.id` |
| `role` | `ENUM('referrer','seeker') NOT NULL` | Which side |
| `scoringVersion`, `revision` | `INT NOT NULL` | Formula version; compare-and-swap counter (both > 0) |
| `confirmedReferrals`, `corroboratedInterviews` | `INT NOT NULL` | Both roles |
| `offersOrHires`, `acceptedClaims`, `completedClaims`, `lapsedClaims`, `reviewedTotal`, `repliedWithin3Days` | `INT NULL` | Referrer inputs only |
| `decidedRequests`, `waitingRequests` | `INT NULL` | Seeker inputs only |
| `pitchReadinessScore` | `TINYINT NULL` | Seeker only, 0–3 |
| `interviewYieldPct`, `completionRatePct`, `timelyResponsePct`, `referralAcceptancePct` | `TINYINT NULL` | 0–100; completion and timely are referrer-only, acceptance is seeker-only |
| `perInterviewRatio` | `DECIMAL(8,1) NULL` | `referralsPerInterview` or `requestsPerInterview` |
| `score` | `TINYINT NULL` | 0–100 |
| `band` | `ENUM` of the five contract bands, `NOT NULL` | Rating band |
| `checkLowInterviewYield`, `checkHighClaimLapse`, `checkLowTimelyReply`, `checkWeakPitchReadiness` | `TINYINT(1) NOT NULL DEFAULT 0` | Check flags |
| `computedAt` | `DATETIME(3) NOT NULL` | When the snapshot was computed |

  Table settings: InnoDB, `utf8mb4_unicode_ci`.
- **Keys:**
  - Primary key `id`.
  - Unique `trust_snapshot_person_role_uq (personId, role)`: one row per side, and a person may hold both.
  - Foreign key `trust_snapshot_person_fk` to `canonicalPeople (id)` with `ON DELETE CASCADE`, so erasing a person erases their snapshots.
- **Eight enforced CHECKs:**

| Check | Enforces |
|---|---|
| `version` | `scoringVersion` and `revision` are both > 0 |
| `counts` | `0 <= corroboratedInterviews <= confirmedReferrals` |
| `referrer` | Every referrer input is present, with offers ≤ interviews, completed + lapsed ≤ accepted, and replies ≤ reviewed. No seeker field and no pitch check. |
| `seeker` | Every seeker input is present, with referrals ≤ decided requests, waiting ≥ 0 and pitch 0–3. No referrer field, completion or timely rate, and no lapse or timely check. |
| `ratio` | Percentages are 0–100. A ratio is at least 1 and exists only when there is an interview; a ratio or percentage may be left NULL (fail closed), never invented. |
| `score` | `building_record` if and only if `score` is NULL |
| `floor` | `D-457` in storage: no score below three confirmed referrals (referrer) or three decided requests (seeker). Raising `TRUST_SCORING_MIN_SAMPLE` needs no migration; lowering it needs a new one. |
| `flags` | Each check flag is 0 or 1 |

- **For `TRUST-scoring-backend`:**
  - Always bind `role` and `band`. MySQL gives an omitted `NOT NULL` ENUM its first member: an omitted `role` reads `referrer`, and an omitted `band` reads `building_record`.
  - Upsert by `(personId, role)` and bump `revision`.
  - Write `scoringVersion = 1` for the current formulas.
  - Map `checks` to the four flags.
- **Proof:** [`e2e/two-sided-scoring-migration.e2e.ts`](../../e2e/two-sided-scoring-migration.e2e.ts) runs on real MySQL 8. It covers:
  - exact metadata, written by hand;
  - a parent-untouched create and a byte-identical replay, twice, in another session time zone;
  - every contract result over a 423-input grid that reaches all five bands and all four flags;
  - defaults, the eight checks (45 invalid rows), uniqueness and the cascade;
  - refusal of 13 drifts, including a lowered floor, plus a partial table and disabled key checks.

### December 17 release (3b4b)

`TRUST_SCORING_ENABLED` flips to `true` in `shared/twoSidedScoring.ts`; `false` is the rollback (both routes answer 404 before identity or storage work and `TrustScoreCard` renders nothing). Pins in `shared/twoSidedScoring.test.ts` and `server/twoSidedScoring.test.ts` assert the released value and cover the rollback explicitly; page tests for `/requests` and `/ask` stub `/api/trust/score-summary` so their own states stay isolated.

The release proof is `design/goal-ui/captures/trust-scoring/PROOF.md` plus `capture.mjs`: 12 full-page captures at 1280/390/320 of `/referrer-home`, `/queue`, `/requests` and `/ask` against the built server and seeded local MySQL accounts, with zero axe violations (WCAG 2 A/AA + 2.1/2.2; the fixed phone bottom bar handled by the repo's `remeasureBottomBarTargets`), zero overflow, zero page errors and no seeker PII on referrer surfaces before accept. The 24-hour Sentry watch follows the deploy (D-497); no date or waiting period gates it.

## Status

- `TRUST-scoring-contracts`: done — 3293d1b08 — verified 2026-12-24 (verification re-sync, D-986) by DeepSeek V4.1 Flash 1214 · e3ce — [PR #2244](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2244) merged as `3293d1b08` (branch `agent/queue/trust-scoring-contracts`); the merge is an ancestor of `origin/main` and of live release `41c619ecf`. `shared/twoSidedScoring.ts` carries `TRUST_SCORING_MIN_SAMPLE = 3`, `computeReferrerQualityScore`, `computeSeekerSignalScore` and `buildPreAcceptReadinessTag`; `TRUST_SCORING_ENABLED` is `true` because `TRUST-scoring-release` flipped it (D-478/D-497, `false` is the rollback). `shared/twoSidedScoring.test.ts` and `server/twoSidedScoring.test.ts` 20/20 pass; live `/api/trust/score-summary` answers 401 signed out (route exists, auth checked) and the release proof is in `design/goal-ui/captures/trust-scoring/PROOF.md`. Every acceptance leg passed.
- `TRUST-scoring-release`: done — DeepSeek V4.1 Flash · 3b4b — 2026-12-17 — flipped `TRUST_SCORING_ENABLED=true` (`false` is the rollback), added 12 captures + axe/PII proof at 1280/390/320 under `design/goal-ui/captures/trust-scoring/`; 24 h Sentry watch follows the deploy; see `design/goal-ui/captures/trust-scoring/PROOF.md`.
- `TRUST-scoring-ui`: in progress — Buffy · 2a1d — 2026-12-17 — branch `agent/queue/trust-scoring-ui`: Goal-token `TrustScoreCard` (off while `TRUST_SCORING_ENABLED` is false) on `/referrer-home`, `/requests` and `/ask`, fetching `/api/trust/score-summary`.
- `TRUST-scoring-backend`: done — e39b3fb72 — DeepSeek V4.1 Flash · d7ec — 2026-12-17 — branch `agent/queue/trust-scoring-backend`: `server/twoSidedScoringService.ts` derives the referrer/seeker inputs from `referralRequests`, `referralTransitionEvents` and seeker `referralOutcomeReports`, computes the D-478 contract scores and upserts `trustScoreSnapshots` (0146, role/band bound, revision bumped); `server/twoSidedScoringRoutes.ts` mounts `GET /api/trust/score-summary` and `GET /api/company-referrals/:requestId/readiness-tag` (preview-authorized anonymized tag), both 404 while `TRUST_SCORING_ENABLED=false`; `drizzle/schema.ts` and the `schemaReconcile` `DESIRED_*` metadata match 0146. Focused scoring suites 20/20, schema/migration guards 217/217 and `pnpm check` pass; exact-head CI and live proof pending.
- Packet written and five v1.1 queue rows (`TRUST-scoring-contracts` .. `TRUST-scoring-release`) registered under `D-478` — Gemini · d477 — 2026-12-06. `TRUST_SCORING_ENABLED` starts `false`.
- `TRUST-scoring-contracts`: in progress — Gemini · d477 — 2026-12-06 — branch `agent/queue/trust-scoring-contracts`; implements `shared/twoSidedScoring.ts` (`TRUST_SCORING_ENABLED = false`, `computeReferrerQualityScore`, `computeSeekerSignalScore`, `buildPreAcceptReadinessTag`) and `shared/twoSidedScoring.test.ts`.
- `TRUST-scoring-migration`: done — `66005813a` (PR #2461) — Claude Code · db76 — 2026-12-10 — branch `agent/queue/trust-scoring-migration`.
  - Took over the quiet claim of GPT-6.1 Sol · c9dd through the picker (marker `be5e40cea`). The earlier holders pushed only claim markers.
  - Added the locked §5 blueprint, `drizzle/deploy/0146_two_sided_scoring.sql` and the real-MySQL e2e (red first at `a6faf4cf2`, 23/23 green locally on MySQL 8.0.46).
  - CI's migration gate passes locally (`node scripts/e2e-server.mjs prepare` on base `359da08db`): run 1 applied 74, run 2 applied 0.
  - `TRUST-scoring-contracts` is done, so this lands on green required CI once D-212 light 6 recovers. `TRUST_SCORING_ENABLED` stays false, and `TRUST-scoring-backend` is next.
