# Packet TRUST-two-sided-scoring: Mutual Quality Rating, Scoring & Referral-to-Interview Ratio Check (D-478)

> Read `docs/BRIEF.md`, `DESIGN.md`, `docs/PSYCHOLOGY.md` and `docs/DECISIONS.md` (`D-019(e)`, `D-055`, `D-104`, `D-323`, `D-426`, `D-434`, `D-454`, `D-457`, `D-478`) first. This packet registers five file-owned v1.1 build and release rows behind `TRUST_SCORING_ENABLED = false`; registration is not runtime, migration or activation proof.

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

## Status

- Packet written and five v1.1 queue rows (`TRUST-scoring-contracts` .. `TRUST-scoring-release`) registered under `D-478` — Gemini · d477 — 2026-12-06. `TRUST_SCORING_ENABLED` starts `false`.
- `TRUST-scoring-contracts`: in progress — Gemini · d477 — 2026-12-06 — branch `agent/queue/trust-scoring-contracts`; implements `shared/twoSidedScoring.ts` (`TRUST_SCORING_ENABLED = false`, `computeReferrerQualityScore`, `computeSeekerSignalScore`, `buildPreAcceptReadinessTag`) and `shared/twoSidedScoring.test.ts`.
