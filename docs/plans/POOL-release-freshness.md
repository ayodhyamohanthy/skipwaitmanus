# POOL-release-freshness: the waiting-pool release notice and referrer push still admit a stale or bounced colleague

**Registration only · 31 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-15600000000.md) · `agent/queue/pool-release-freshness` · no dependencies. Implementation needs a separate assignment.

**Human:** when a claimed or allocated request is released back to a company, its other "verified colleagues" get an in-app notice and a push: "A referral request at `<company>` is open again — A verified employee at `<company>` couldn't take it on, so it's open to you and your colleagues. Open your inbox to review it." The query behind that notice and the push enqueue both treat any non-null `workEmailVerifiedAt` as a currently verified colleague, so a stale or bounced work email still receives the notice and push for a request routing will never allocate to them.

## Evidence (31 Dec 2026; origin/main `de5b957a8e780e4c6b82a9af500854f21af18066`; code read)

- **The live freshness rule.** `shared/reverify.ts:4,35-53` (`REVERIFY_DAYS = 30`, `isReferrerWorkEmailFresh`, `isReferrerReverifyCurrent`); production sets `"REVERIFY_ENFORCE": "true"` (`wrangler.jsonc:145`, forwarded by `src/worker.ts:44`, pinned in `server/configContract.test.ts:582-583`).
- **Siblings apply it.** `server/referrerAvailability.ts:81-86`; `server/companyDirectory.ts:40-43`; `server/flowBaseline.ts:97-99`; `RSEARCH-viewer-freshness` (D-173000000, PR #7384) and `RSEARCH-weekly-note-freshness` (D-2340000000, PR #7416); `ALERTS-insider-freshness` (D-90000000).
- **The pool release notice does not.** `notifyColleaguesOfReleasedRequest` (`server/poolNudges.ts:131-177`) selects colleagues at `:141-155` with `isNotNull(profiles.workEmailVerifiedAt)` at `:146`, no `workEmailBouncedAt` column and no `isReferrerReverifyCurrent`; it builds the title at `:158`, the body at `:159`, inserts the in-app notice (`:162`) and enqueues the push (`:163-167`) for every selected colleague. `POOL_NUDGES_ENABLED` is true (`shared/poolNudges.ts:11`, D-421); callers run on claim lapse and pass releases (`server/db.ts:3877,5305,5330,5450,5486`).
- **The push enqueue repeats the gap.** `enqueueReferrerNotificationPushTx` (`server/poolNudges.ts:62-100`) is documented "Only a currently verified, unpaused, under-capacity employee ... is admitted" (`:56-58`), selects `workEmailVerifiedAt` at `:68-72` without `workEmailBouncedAt`, and checks truthy presence at `:72`; callers include `server/db.ts:3580,4447,4804` and the pool release loop (`server/poolNudges.ts:163-167`).
- **Harm.** A stale (>30 days) or bounced work email is not a current verified employee for routing, presence or coverage (`isOpenReferrer` refuses allocation; company presence shows none), yet receives "Open your inbox to review it" in-app and as a push (D-153, D-494).
- **Tests today.** `server/poolNudges.test.ts:49-54` seeds all profiles with `workEmailVerifiedAt: NOW` (fresh) and never a stale or bounced colleague; `:186-208` pin suspended, paused, passed, blocked and other-company exclusions only.
- **Not covered** (31 Dec 2026; `docs/plans/rows/`, `docs/decisions/` and every open pull request's changed files checked): no row, packet or decision names freshness or bounce for `notifyColleaguesOfReleasedRequest` or `enqueueReferrerNotificationPushTx`; `D-2340000000` owns the weekly note, `D-173000000` the viewer gate, `D-90000000` two seeker-digest readers, `D-174`/`D-421` the pool nudges; no open PR touches `server/poolNudges.ts`.

## What to build (`owns`)

`server/poolNudges.ts`, `server/poolNudges.test.ts`, this packet and its row file.

- **`server/poolNudges.ts`** — read `workEmailBouncedAt` wherever the profile is selected (`enqueueReferrerNotificationPushTx` `:62-100`; `notifyColleaguesOfReleasedRequest` candidates `:141-155` by selecting the columns and filtering in JS or with the shared predicate) and require `isReferrerReverifyCurrent(verifiedAt, nowMs, bouncedAt)` (import from `../shared/reverify`) in both paths, with an optional `nowMs` (default `Date.now()`) so tests pin the clock and existing call sites stay unchanged. A stale (>30 days, grandfathered epoch) or bounced colleague receives no release notification and no push; fresh colleagues are unchanged.
- **`server/poolNudges.test.ts`** — red-first tests with `REVERIFY_ENFORCE=true` and the fixed `NOW`: a colleague whose `workEmailVerifiedAt` is older than 30 days and one with `workEmailBouncedAt` set receive no notice and no push; the existing fresh colleague is still notified; existing pool-nudge tests stay green.
- **This packet** and its row file.

**Not in scope:** `waitingCount`/pool delivery/review-email jobs, the push store, notification kind/title/body copy for fresh colleagues, `server/db.ts` callers, routing/availability/coverage, `loadReferrerViewer`, weekly-note or digest readers, schema, migration, switch, environment key, dependency, price, money rule, login, identity, privacy text, legal text or ranking order.

## Red-first test (fails before the change)

New cases in `server/poolNudges.test.ts` fail on main `de5b957a8e` (with `REVERIFY_ENFORCE=true` a stale or bounced colleague is still selected by the release query and admitted by `enqueueReferrerNotificationPushTx`; the fresh colleague stays green) and pass after.

## 10/10 precheck (D-437)

- **Any colleague:** a stale or bounced work email gets no pool release notice and no push until the day-25 confirm or re-verify step makes it fresh; a fresh verified colleague gets exactly the same notice and push as today.
- **Truth (D-153):** no notice tells a stale/bounced recipient a request is open to them; no copy is invented.
- **Privacy:** no notification body or recipient shape changes; both reads gain one column comparison on the profile row they already load.
- **No new cost or risk:** no table, route, switch or dependency; one pure shared predicate in two existing readers.

## Acceptance

- Red-first pins fail before and pass after; `server/poolNudges.test.ts` is green and `pnpm check` and required CI on the exact head pass (D-082).
- A stale (>30 days) or bounced colleague receives no pool release notice and no push; a fresh colleague is unchanged; waiting-pool counts/delivery, the review-email job, push store, copy, switch and D-421 behaviour are unchanged.
- No change to `server/db.ts` callers, routing/availability/coverage, `loadReferrerViewer`, the weekly note, the seeker digests, or any schema, migration, switch, environment key, dependency, price, money, login, identity, privacy text, legal text or ranking order.

## Sources

- Code on origin/main `de5b957a8e780e4c6b82a9af500854f21af18066`: `server/poolNudges.ts:56-58,62-100,131-177,141-155,146,158-159,163-167`; `shared/poolNudges.ts:11`; `shared/reverify.ts:4-53`; `wrangler.jsonc:145`; `src/worker.ts:44`; `server/configContract.test.ts:582-583`; `server/referrerAvailability.ts:81-86`; `server/companyDirectory.ts:40-43`; `server/flowBaseline.ts:97-99`; `server/db.ts:3580,3877,4447,4804,5305,5330,5450,5486`; `server/poolNudges.test.ts:49-54,186-208`.
- D-15600000000, D-494, D-724, D-421, D-2340000000, D-173000000, D-90000000, D-174, D-153, D-437, D-434, D-200, D-085, D-515.

## Status

- POOL-release-freshness: todo — registered by CEO review (D-085, D-515 stand-in — waiting-pool release nudges, referrer push and the D-494 work-email freshness rule), 31 Dec 2026, origin/main `de5b957a8e780e4c6b82a9af500854f21af18066`.
