# REFER-first-look-24h: the poster's first look is still 48 hours, not the owner's 24 hours

| Field | Value |
|---|---|
| Task / tier | `REFER-first-look-24h` / Tier 2 |
| Lane / branch | `refer-first-look-24h` / `agent/queue/refer-first-look-24h` |
| Packet | `docs/plans/REFER-first-look-24h.md` |
| Checked | main `783c70885`, D-1014 |
| Depends on | none |

## Why

D-220 (owner, Oct 25 2026 ~17:48 IST) superseded D-022's 48-hour first-look window
with 24 hours: a referral request that matches a posted internal job goes first to
whoever posted it, and "if the poster does not accept within 24 hours, it moves to
the next eligible referrers". The register's Superseded section repeats it
("D-022's 48 h poster first look → D-220 ... 24 h first match"), and D-220's Sync
cell says "adopted; code in PR #672".

PR #672 ("First look 48h -> 24h (founder rule Oct 25)", branch
`agent/queue/first-look-24h-oct25`) was closed unmerged on 2026-11-20T14:43:01Z
(`gh pr view 672`), and no later row or pull request carries the change. The code
on main `783c70885` still implements 48 hours everywhere:

- `shared/companyOpportunities.ts:20` `OPPORTUNITY_FIRST_LOOK_HOURS = 48`
  (comments at `:9,19`); `firstLookUntilFrom` (`:31-33`) and the client composer
  (`client/src/pages/explore/useAskComposer.tsx:224-225`) both follow this constant.
- `server/db.ts:3345` in-app notification: "You have the first look for 48 hours";
  `:4158` release notice: "The poster's 48-hour head start on this request lapsed.";
  comments at `:2589,2628,3269,3332,3494,3815,4128,4880`.
- `server/firstLookRelease.ts:1,4` comments; `server/scheduledJobRegistry.ts:77`
  job description "the poster's 48-hour first look".
- `client/src/pages/Ask.tsx:260` "The employee who posted this role sees your
  referral request first, for 48 hours."
- Tests pin 48 hours: `server/companyOpportunities.contract.test.ts:119,123`
  (`OPPORTUNITY_FIRST_LOOK_MS` is `48 * 60 * 60 * 1000`),
  `server/db.opportunityFirstLook.test.ts:359,366,369,555` (notification body
  "first look for 48 hours"), `client/src/pages/ask.test.tsx:261`.
- Live 21 Dec 2026: web `528555206` bundle `assets/Ask-DubVeAx0.js` carries
  "for 48 hours" and `assets/companyOpportunities-66Xbb-QN.js` carries `k=48`;
  API `379cf475d`.

The preference-routing release evidence (`docs/plans/FIRSTVISIT-fixes.md:243`)
claims the flag-on proof covers "the poster's 24 h first look", but
`server/db.preferenceRouting.test.ts:146-150` only asserts `result.firstLook === true`,
never the window length.

So the owner's rule is recorded as active and the product still gives the poster
48 hours before other eligible referrers can see the request — 24 extra hours of
delay on the path the owner explicitly shortened to get people referred faster
(D-010, D-026, D-220).

## What to build (`owns`)

- **`shared/companyOpportunities.ts`**: set `OPPORTUNITY_FIRST_LOOK_HOURS = 24`
  and update the two comments (`:9,19`) to name D-220's 24-hour window. Keep
  `OPPORTUNITY_TTL_DAYS = 30`, `OPPORTUNITY_TTL_MS`, `firstLookUntilFrom` and
  `isOpportunityExpired` unchanged.
- **`server/db.ts`**: update the user-facing copy that hardcodes 48 hours —
  the `ask_new` notification body at `:3345` ("first look for 24 hours") and the
  first-look release notice at `:4158` ("The poster's 24-hour head start on this
  request lapsed.") — and the comments at `:2589,2628,3269,3332,3494,3815,4128,4880`.
  Do not change the D-038 48-hour claim/allocation lapse, the D-517 (4)
  rules-poster-only rule, or any transition logic: the window is already read from
  `firstLookUntilFrom`.
- **`server/firstLookRelease.ts`**: update the comments (`:1,4`) to 24 hours.
- **`server/scheduledJobRegistry.ts`**: update the `first-look-release` description
  (`:77`) to "24-hour first look". Leave the D-038 `referral-timers` description
  (`:136`, 48-hour hold) unchanged.
- **`client/src/pages/Ask.tsx`**: change the post-ask line at `:260` to "for 24
  hours" (or interpolate `OPPORTUNITY_FIRST_LOOK_HOURS` from
  `@shared/companyOpportunities` so the copy follows the one constant).
- **Tests (red first)**:
  - `server/companyOpportunities.contract.test.ts`: the first look is 24 hours
    (`OPPORTUNITY_FIRST_LOOK_MS === 24 * 60 * 60 * 1000`, `firstLookUntilFrom(now)`
    is `now + 24 h`); rename the test at `:119`.
  - `server/db.opportunityFirstLook.test.ts`: the poster's first look ends at
    `NOW + 24 h` (not 48 h); a colleague is excluded at `NOW + 24 h - 1 ms` and
    allowed at `NOW + 24 h + 1 ms`; the notification body says "first look for 24
    hours"; update the test names/comments at `:34,359,366,555`.
  - `client/src/pages/ask.test.tsx`: the post-ask line says "for 24 hours".
  - `server/postRulesDecision.test.ts:149`: comment only (rules requests stay with
    the poster regardless of the window).
- **This packet**: Status line and evidence.
- **`docs/plans/tasks/1341-REFER-first-look-24h.json`** and
  **`docs/plans/assignments.json`**: row state only.

No schema, migration, route, switch, environment key, dependency, price, money,
login method, identity, privacy, legal-text or ranking-order change. The D-038
48-hour claim/allocation lapse, the 30-day post lifetime, the D-517 (4)
rules-poster-only rule and the D-220 first-look semantics (poster first, then the
next eligible referrers; not an expiry) stay unchanged.

## 10/10 precheck (D-437)

- **Any poster or seeker on desktop or phone:** a request written from a post
  reaches the poster first for 24 hours, then opens to other eligible verified
  referrers; the seeker's composer copy, the poster's notification and the
  colleague's release notice all say 24 hours.
- **Truth:** the copy, the notification, the job description and the constant
  agree on 24 hours; no surface still says 48 hours for the first look.
- **Known states unchanged:** rules requests stay with the poster; the D-038
  claim/allocation lapse stays 48 hours; the 30-day post TTL is unchanged.
- **No new cost or risk:** one constant, copy and tests; no money, data or
  privacy change.

## Acceptance

- Red-first `server/companyOpportunities.contract.test.ts`,
  `server/db.opportunityFirstLook.test.ts` and `client/src/pages/ask.test.tsx`;
  affected first-look, post-rules, preference-routing and ask suites pass;
  `pnpm check`, design-token audit, migration lint, deploy-trigger check and
  `pnpm build` pass; required CI green on the exact head (D-082).
- After deploy, a request written from a post has `firstLookUntil` 24 hours after
  creation; a colleague is excluded before 24 hours and can claim after 24 hours;
  the live `/ask` bundle and the in-app notification say 24 hours.
- No schema, migration, switch, environment key, dependency, price, money, login
  method, identity, privacy, legal or ranking-order change.

## Sources

- Code read 21 Dec 2026 (main `783c70885`): `shared/companyOpportunities.ts:9,19-23,31-33`;
  `server/db.ts:2589,2628,3269,3332,3345,3494,3815,4128,4158,4880`;
  `server/firstLookRelease.ts:1,4`; `server/scheduledJobRegistry.ts:77,136`;
  `client/src/pages/Ask.tsx:260`; `client/src/pages/explore/useAskComposer.tsx:224-225`;
  `server/companyOpportunities.contract.test.ts:119,123`;
  `server/db.opportunityFirstLook.test.ts:34,359,366,369,555`;
  `client/src/pages/ask.test.tsx:261`; `server/db.preferenceRouting.test.ts:146-150`;
  `server/postRulesDecision.test.ts:149`; `docs/plans/FIRSTVISIT-fixes.md:243`.
- Live 21 Dec 2026: web `528555206` (`assets/Ask-DubVeAx0.js` "for 48 hours",
  `assets/companyOpportunities-66Xbb-QN.js` `k=48`), API `379cf475d`.
- PR #672 closed unmerged 2026-11-20T14:43:01Z; PR #757 closed.
- D-022, D-220, D-517 (4), D-038, D-010, D-026, D-153, D-437, D-434, D-200, D-085.

## Status

- REFER-first-look-24h: done — 80bb8c64b — Claude Sonnet 4.5 · b607 — 2026-12-21. `OPPORTUNITY_FIRST_LOOK_HOURS = 24` (D-220); the `ask_new` notice, the lapsed-release notice, the `first-look-release` job description and the `/ask` post line all say 24 hours (the line reads the constant). Red first: `OPPORTUNITY_FIRST_LOOK_MS` and a created ask's `firstLookUntil` were 48 h; the new boundary test holds a colleague out a millisecond before 24 h and lets them claim a millisecond after. 103 tests across the five affected suites pass, `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass on the branch merged with main. The D-038 48-hour claim lapse, the 30-day post TTL and the D-517 (4) rules-poster-only rule are unchanged. Live readback after deploy still owed.
