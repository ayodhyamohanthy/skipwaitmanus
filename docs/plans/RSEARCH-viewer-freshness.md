# RSEARCH-viewer-freshness: referrer candidate search admits a stale or bounced work email

**Registration only · 31 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-173000000.md) · `agent/queue/rsearch-viewer-freshness` · no dependencies. Implementation needs a separate assignment.

**Human:** a person who is still signed in as a referrer after their work email bounced, or more than 30 days after they last confirmed it, opens candidate search on their referrer home (or their agent does under the same grant) and still reads other people's opt-in career profiles. The rest of the product already treats that work email as stale: routing refuses them asks, their company presence disappears, verified coverage drops them, and their own access answer carries `reverifyRequired: true` — but the candidate-search viewer gate never applies the rule.

## Evidence (31 Dec 2026; origin/main `8cdd4294319f9dc07530ae26153c635d75cd1fd3`; code read)

- **The live freshness rule.** D-494: the work email is verified within 30 days, a bounce counts as stale at once. `shared/reverify.ts:4` `REVERIFY_DAYS = 30`, `:35-43` `isReferrerWorkEmailFresh`, `:47-53` `isReferrerReverifyCurrent`; production sets `"REVERIFY_ENFORCE": "true"` (`wrangler.jsonc:145`, forwarded by `src/worker.ts:44`; `server/configContract.test.ts:582-583`).
- **Routing, presence and coverage apply it.** `server/referrerAvailability.ts:81-86` `isOpenReferrer` calls `isReferrerReverifyCurrent(candidate.workEmailVerifiedAt, nowMs, candidate.workEmailBouncedAt)`; `server/companyDirectory.ts:40-43` `isJoinedReferrer` does the same; `server/flowBaseline.ts:97-99` marks the row `reverifyCurrent`.
- **Candidate search does not.** `server/referrerSearch.ts:265-285` `loadReferrerViewer` is the one viewer gate for search, aggregate, interest send/list/withdraw and the availability verdict (`:299-310`; callers `:559,609,678,745,776,807`). At `:277` it accepts the viewer on `profile.workEmailVerifiedAt !== null` alone; neither `isReferrerReverifyCurrent` nor `workEmailBouncedAt` is checked. `ReferrerSearchProfileRecord` (`:105-108`) has no bounce field and `loadProfileRecord` (`:1154-1160`) does not select `workEmailBouncedAt`. The proof at `:397` reports `viewerVerified: true`.
- **The stale verdict is already computed and ignored.** `server/db.ts:1982-1988` `getVerifiedWorkEmailAccess` stays truthy with `reverifyRequired: !referrerReverifyCurrent(...)`. `server/privateReferralRoutes.ts:1505-1514` `referrerSearchAvailableFor` forwards `referrerSearchViewerAvailable(userId)` without it (`:1532`, `:1921-1922`), and the client mounts `FindCandidatesEntry` whenever `referrerSearchAvailable === true` (`client/src/pages/goal/referrer-home/GoalReferrerHome.tsx:505`, `client/src/pages/goal/verify/GoalVerify.tsx:201`). `server/referrerSearchRoutes.ts:169-181` `authorizeReferrer` checks only that `getAccess` is truthy plus the session gate.
- **The agent path reaches the same gate with no session check.** `GET /api/agent/v1/referrer-search/candidates` (`server/seekerAgentRoutes.ts:3927-3946`) calls `deps.referrerSearch.access(grant.userId)` (`server/seekerAgentDeps.ts:830-841`, `getVerifiedWorkEmailAccess`) then `searchReferrerCandidates`, which calls the same `loadReferrerViewer`. A stale or bounced referrer's agent grant passes `access` and reads candidate cards, aggregate and interests.
- **The bounce leaves the code session alive.** `server/db.ts:2535-2541` `recordWorkEmailBouncedByEmail` sets only `profiles.workEmailBouncedAt` (no session revocation); `server/referrerSessionGate.ts:173-190` `hasWorkEmailCodeSession` has no bounce or 30-day check, so a bounced referrer's existing code session also reaches the search routes.
- **Tests today.** `server/referrerSearch.test.ts` uses `VERIFIED_AT = 2026-12-01` with `NOW = 2026-12-16` (fresh) and never seeds an old or bounced viewer; nothing pins freshness for the viewer gate.
- **Not covered** (31 Dec 2026; `docs/plans/rows/`, `docs/decisions/` and every open pull request's changed files checked): no row, packet or decision names freshness or bounce for `loadReferrerViewer`, `referrerSearchViewerAvailable` or the candidate-search viewer gate. `REFER-find-candidates-gate` (D-901) gated the page on `useReferrerAccess`; `AGENT-ACT-referrer-access` (D-620000) exposed `reverifyRequired` to agents but did not enforce it in referrer search; `ALERTS-insider-freshness` (D-90000000) fixed two digest readers; `ADMIN-instrumentation-sandbox-exclusion` (D-80000000) owns the flow-health counts only. Open PR #4886 touches `server/referrerSearch.ts` and `server/referrerSearchRoutes.ts` and open PR #6473 touches `server/referrerSearchRoutes.ts`; neither diff adds a freshness or bounce check (searched for `reverify`, `Bounced`, `freshness`).

## What to build (`owns`)

`server/referrerSearch.ts`, `server/referrerSearch.test.ts`, this packet and its row file.

- **`server/referrerSearch.ts`** — add `workEmailBouncedAt` to `ReferrerSearchProfileRecord` and return it from `loadProfileRecord` (`:1154-1160`); in `loadReferrerViewer` (`:265-285`) resolve `now` from the service clock (`resolveOptions` `now` / `currentTime`) and require `isReferrerReverifyCurrent(profile.workEmailVerifiedAt, nowMs, profile.workEmailBouncedAt)` after the verified-employee and domain checks, so a work email older than 30 days (grandfathered to `REVERIFY_EPOCH_MS`) or bounced resolves no allowed viewer (`null`, which the existing paths already turn into denied/unavailable). Fresh viewers are unchanged; the one gate stays shared by search, aggregate, interest send/list/withdraw, the availability verdict and the agent route that calls the same service. Import the shared helper from `../shared/reverify`; keep the signature, ranking, exclusions, cards, quotas and response shapes unchanged.
- **`server/referrerSearch.test.ts`** — red-first tests: with `now` = `NOW`, a viewer whose `workEmailVerifiedAt` is older than 30 days (e.g. `NOW - 31 days`) is denied by `searchReferrerCandidates`, `referrerSearchAggregate`, `referrerSearchViewerAvailable` and `sendReferrerSearchInterest`; a viewer with `workEmailBouncedAt` set is denied even with a recent `workEmailVerifiedAt`; the existing fresh viewer stays allowed (the existing suite stays green).
- **This packet** and its row file.

**Not in scope:** `server/seekerAgentRoutes.ts`, `server/seekerAgentDeps.ts`, `server/privateReferralRoutes.ts`, the session gate or its alternatives, `getVerifiedWorkEmailAccess`, `isOpenReferrer`, `isJoinedReferrer`, the client entry or its copy, `server/db.ts`, the bounce handler, `shared/reverify.ts`, consent/visibility/policy version, ranking, exclusions, card grants, quotas, routes or response shapes, schema, migration, switch, environment key, dependency, price, money rule, login, identity, legal text or ranking order.

## Red-first test (fails before the change)

New cases in `server/referrerSearch.test.ts` fail on main `8cdd429431` (the stale and bounced viewer profiles are admitted by `loadReferrerViewer` today and receive `state: "ok"` / availability `true`) and pass after; the existing suite (fresh `VERIFIED_AT` against `NOW`) stays green.

## 10/10 precheck (D-437)

- **Any referrer:** a stale or bounced work email sees no candidate cards, aggregates or interest actions until the day-25 confirm or re-verify step makes it fresh again; a fresh referrer sees exactly what they see today.
- **Truth (D-153):** the refusal is the existing viewer-not-eligible answer, not a new message; no claim is invented.
- **Privacy:** closes an exposure of opt-in candidate profiles (role, skills, level, location, pitch) to a viewer the rest of the product already treats as stale; the gate reads the profile row the viewer request already loads plus one pure shared predicate.
- **No new cost or risk:** no table, route, switch or dependency; one boolean check on an already-loaded profile row.

## Acceptance

- Red-first pins fail before and pass after; `server/referrerSearch.test.ts` is green and `pnpm check` and required CI on the exact head pass (D-082).
- A stale (>30 days) or bounced viewer is denied across candidate search, aggregate, interest reads/writes and `referrerSearchViewerAvailable`; a fresh viewer is unchanged; ranking, exclusions, consent, cards, quotas, routes, response shapes and the client entry are unchanged.
- No change to `server/seekerAgentRoutes.ts`, `server/seekerAgentDeps.ts`, `server/privateReferralRoutes.ts`, the session gate, `getVerifiedWorkEmailAccess`, `isOpenReferrer`, `isJoinedReferrer`, `server/db.ts`, `shared/reverify.ts`, schema, migration, switch, environment key, dependency, price, money, login, identity, legal text or ranking order.

## Sources

- Code on origin/main `8cdd4294319f9dc07530ae26153c635d75cd1fd3`: `server/referrerSearch.ts:105-108,265-310,397,559,609,678,745,776,807,1154-1160`; `shared/reverify.ts:4-53`; `wrangler.jsonc:145`; `src/worker.ts:44`; `server/configContract.test.ts:582-583`; `server/referrerAvailability.ts:81-86`; `server/companyDirectory.ts:40-43`; `server/flowBaseline.ts:97-99`; `server/db.ts:1982-1988,2535-2541`; `server/privateReferralRoutes.ts:1505-1514,1532,1921-1922`; `server/referrerSearchRoutes.ts:169-181`; `server/seekerAgentRoutes.ts:3927-3946`; `server/seekerAgentDeps.ts:830-841`; `server/referrerSessionGate.ts:173-190`; `client/src/pages/goal/referrer-home/GoalReferrerHome.tsx:505`; `client/src/pages/goal/verify/GoalVerify.tsx:201`; `server/referrerSearch.test.ts` (fixture `NOW`/`VERIFIED_AT`).
- D-173000000, D-494, D-724, D-31000, D-460, D-475, D-412, D-153, D-437, D-434, D-200, D-085, D-515.

## Status

- RSEARCH-viewer-freshness: todo — registered by CEO review (D-085, D-515 stand-in — referrer candidate search and the D-494 work-email freshness rule), 31 Dec 2026, origin/main `8cdd4294319f9dc07530ae26153c635d75cd1fd3`.
- RSEARCH-viewer-freshness: in progress — DeepSeek · f456 — 2026-12-31 — branch agent/queue/rsearch-viewer-freshness
