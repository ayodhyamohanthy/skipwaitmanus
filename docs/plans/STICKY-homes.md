# STICKY-homes: a reason to come back every week, for both sides (D-552)

Owner, Dec 17 2026: "LinkedIn solved it by making the profile the sticky asset ... A pure referral marketplace has no such recurring reason to visit. Without a sticky asset, retention collapses and the network never compounds ... we should have something like this so people use skipwait.me recurringly", then "build these".

## Why not a profile

LinkedIn already owns the professional identity page, and nobody maintains a second one. The sticky asset is what gains value each week the person leaves it running. Most of the parts are already built and scattered:
- seeker: saved-search alerts and the daily digest (`ALERTS_DIGEST_ENABLED` on), Warm Path Finder (on), Open to referrals (built, off), Trusted Referral Circles (built, off);
- referrer: the impact page (`/referrer/impact`), sourced employer referral-bonus facts (`BONUS_PAGES_ENABLED` on), private outcome records (built, off), continuity across employers (built, not routed).

## Rows (order: supply first, D-429)

### RECORD-referrer-home (Tier 2, P1): "My referral record"

The referrer's private, verified home grows from `/referrer/impact`, built from data that already exists (no new schema):
1. **People I referred.** Every request they accepted and marked Referred (D-038), newest first, with its state. When the outcome switch is on, each person's private outcome (hired or not) shows beside it, only as the outcome rows already allow.
2. **Employer bonus tracker.** For each Referred person at a company with a sourced referral-bonus fact (D-099 data), it shows the employer's own programme line, the date it was referred, and, only when the sourced fact states a payout period, the date the bonus usually becomes payable. Without a stated period it shows "Check your employer's referral programme" and links to it. SkipWait never pays referrers (D-055); this tracks the employer's programme only, labelled as such, and makes no promise.
3. **Waiting at my company.** How many seekers are waiting for a referral at the referrer's verified company, banded and only at 3 or more (D-086 floor).

Requirements:
- Private to the signed-in referrer, through a work-email session step-up where the impact page already asks for one (D-057, D-245).
- Agent-readable through the same read endpoint under the person's grant (D-443).
- Empty, loading, error and offline states.
- Captures at 1280 and 390, then a live check (D-547).

Owns:
- `client/src/pages/goal/referrer/GoalReferrerImpact.tsx`
- `client/src/components/referrer-record/**`
- `shared/referrerRecord.ts` and `shared/referrerRecord.test.ts`
- `server/referrerRecordRoutes.ts` and `server/referrerRecordRoutes.test.ts`
- `server/_core/index.ts` (mount only)
- this packet and `docs/plans/assignments.json`

### RADAR-seeker-home (Tier 2, P1): "My radar"

A signed-in seeker home at `/radar`, linked from the shell nav, built from data that already exists:
1. **Target companies:** the union of the seeker's saved alerts, Open to referrals companies and companies they have requested at, editable in place.
2. **Per company:**
   - new matching roles since the last visit (jobs index);
   - insider coverage ("verified insider can refer you", or "Request now · goes to <Company> employees as they join", D-439);
   - circle coverage when circles are on;
   - the state of the seeker's own requests there.
3. **"People you already know":** a link to Warm Path Finder, which stays on the device (zero upload, D-475); nothing is uploaded to build Radar.
4. The daily digest (ALERTS) links to Radar as its home.

Requirements:
- Every number is real and dated: no invented counts, no badges, no rankings (D-086, D-176).
- Empty, loading, error and offline states.
- Agent read endpoint under the person's grant (D-443).
- Captures at 1280 and 390, then a live check (D-547).

Owns:
- `client/src/pages/goal/radar/**`
- `shared/seekerRadar.ts` and `shared/seekerRadar.test.ts`
- `server/seekerRadarRoutes.ts` and `server/seekerRadarRoutes.test.ts`
- `server/_core/index.ts` (mount only)
- `client/src/App.tsx` (one route)
- the shell nav entry file
- this packet and `docs/plans/assignments.json`

### CIRCLE-release (existing row, raised to P1)

Switch Trusted Referral Circles on once its own proof passes (D-476, D-497). Circles add coverage for every member, so the network compounds.

## How it is judged

On the Monday report (GROWTH_STRATEGY), reviewed after 4 weeks against the Dec 17 baseline:
- 4-week retention and weekly returning users for seekers and referrers;
- the weekly reach number (D-429).

A home that does not move its side's return rate gets rethought.

## Status

- RECORD-referrer-home: built — DeepSeek V4.1 Flash 1214 · 64b9 — 2026-12-17 — branch `agent/queue/record-referrer-home` — `shared/referrerRecord.ts` + tests (strict contract, state/outcome labels, payable date only with a stated period, D-086 waiting line), `server/referrerRecordRoutes.ts` (`GET /api/referrer/record`, session-gated, composes referred requests in the current acceptance epoch, outcome rows only when `REFERRAL_OUTCOMES_ENABLED`, sourced bonus facts only when `BONUS_PAGES_ENABLED`, banded demand at the verified company) + tests, `client/src/components/referrer-record/ReferrerRecordSections.tsx` + tests (loading, empty, error, offline, data), `GoalReferrerImpact.tsx` renders the record sections. Captures at 1280/390 in `design/goal-ui/captures/referrer-record/`; required CI and the live check remain pending.
- RADAR-seeker-home: in progress — new-provider-13/deepseek/deepseek-v4.1-flash-1214-fre · a3bd (takeover) — 2026-12-18 — branch agent/queue/radar-seeker-home. Contract from b32f (`shared/seekerRadar.ts` + tests 12/12) plus: `server/seekerRadarRoutes.ts` (`GET /api/seeker/radar`, strict query/schema, private no-store, union targets from saved alerts/Open to referrals/requests, new open roles since window, D-439 insider coverage, circle coverage while on, latest request state, fixed 401/400/503 errors) + `server/seekerRadarRoutes.test.ts`; mounted in `server/_core/index.ts`; `client/src/pages/goal/radar/GoalRadar.tsx` + `radar.test.tsx` (goal page contract, last-visit since, loading/empty/error/offline/signed-out states, Warm Path Finder link); `/radar` route in `App.tsx`; shell nav and More menu link; page title; `/radar` in middleware; daily digest footer links to `/radar`. Focused 94/94 pass. Build, full gate, 1280/390 captures and canonical live check remain unverified.
