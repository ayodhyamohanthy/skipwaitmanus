# REVERIFY-enforce-release: turn on the work-email stale-routing stop at D-494's 30-day window

Status: registered by CEO review D-724 (D-085, D-434; focus D-481 final-version list: a switched-off
feature with no finishing row), 2026-12-19.

## Finding (main `899c764f6`, 19 Dec 2026)

- **A built feature is off in production with no finishing row.** PR #2959 merged `d407ea632` at
  04:14 UTC on 19 Dec 2026 (`FIRSTVISIT-reverify-enforce`: "enforce the 90-day work-email re-check
  behind REVERIFY_ENFORCE"), and the picker counts its row done, yet `wrangler.jsonc:92` still carries
  `"REVERIFY_ENFORCE": "false"` (`.env.example:326` false; `src/worker.ts:29` forwards it) and no row,
  packet or open pull request turns it on. The dry-run sweep is all that runs: `server/db.ts:6196`
  reads `process.env.REVERIFY_ENFORCE === "true"`, and `server/db.ts:6202-6211` `referrerReverifyCurrent`
  returns `true` for everyone while it is off.
- **Why the D-481 recount missed it.** `docs/plans/FINAL-open-all.md` §5 (Dec 9) and §5.2 (Dec 19,
  D-619) recount only `*_ENABLED = false` constants in code. `REVERIFY_ENFORCE` is an environment
  string switch in `wrangler.jsonc`, so it never appeared in the list. It is now the only product
  feature var left `"false"` in production `wrangler.jsonc` vars (`ENABLE_ADMIN_BOOTSTRAP` is a
  one-time bootstrap path, not a user feature).
- **It also conflicts with the newer owner decision D-494.** D-494 (owner, 9 Dec 2026) sets the work-email
  freshness rule at **30 days**: at day 25 the reverify job emails one one-click confirm link that renews it;
  "past 30 days the person still signs in and keeps seeker use, referrer surfaces show one 'Confirm you still
  work at <Company>' step and nothing is routed to them (`code_required`, D-034 unaffected); a bounced work
  email counts as stale at once". `PASSWORD_EVERYONE_ENABLED = true` (`shared/emailSignIn.ts:50`), the
  day-25 confirm runs first inside the sweep (`server/workEmailReverifySweep.ts:84-88`), and
  `renewVerifiedWorkEmail` (`server/db.ts:2178`) renews the window. But the built routing stop uses
  `REVERIFY_DAYS = 90` (`shared/reverify.ts:2`, grandfathered to `REVERIFY_EPOCH_MS` 2026-10-16) and is off;
  routing eligibility calls `referrerReverifyCurrent` at `server/db.ts:2498,2820,3076,3353,3998,4200,4281,4396`.
  So today a referrer verified 45 days ago still counts as coverage, is allocated new requests and is emailed
  them, while `server/referrerSessionGate.ts` refuses their surfaces with `work_email_code_required`. The built
  check also reads only `workEmailVerifiedAt`, never `workEmailBouncedAt`, so a bounced work address would keep
  being routed even with the switch on.
- **Coverage counts ignore staleness too.** `shared/flowBaseline.ts` `isVerifiedReferrerProfile` and
  `server/companyDirectory.ts` `isOpenReferrer` use `workEmailVerifiedAt` as a boolean and never call
  `referrerReverifyCurrent`, so the D-064 corridor list and company availability count 45-day-stale referrers
  as available supply until the routing check is enforced.

## Ruling

Register Tier 1 row `REVERIFY-enforce-release` (lane `reverify-enforce-release`, branch
`agent/queue/reverify-enforce-release`, packet `docs/plans/REVERIFY-enforce-release.md`, `syncedTo: D-724`).
The row finishes the built feature under the newer owner rule (D-494 wins over the older 90-day queue task 6):

1. **Align the routing freshness window to D-494's 30 days.** Use one shared constant (`shared/reverify.ts`
   `REVERIFY_DAYS = 30`, plus the D-408 `REFERRER_PASSKEY_WORK_EMAIL_MAX_AGE_MS` 30-day value already used by
   password/passkey sessions) for `referrerReverifyCurrent`, the sweep due cutoff and `reverifyDaysLeft` copy.
   Keep the grandfathering epoch honest: nobody is due before `REVERIFY_EPOCH_MS + 30 days`, and the day-25
   confirm email is the renewal path (already live and renewed by `renewVerifiedWorkEmail`).
2. **A bounced work email is stale at once.** `referrerReverifyCurrent` (or its callers' profile rows) must
   treat `workEmailBouncedAt != null` as stale, matching D-494 and `isFreshReferrerPasswordAccount`.
3. **Coverage agrees with routing.** Use the same freshness test in `isOpenReferrer` /
   `isVerifiedReferrerProfile` (or feed them the same predicate) so a stale referrer is not counted as
   available coverage or routed by waiting-request delivery while unable to review.
4. **Flip the switch after proof.** `wrangler.jsonc` vars `"REVERIFY_ENFORCE": "true"` (`.env.example` stays
   `false`; setting it `false` is the rollback that restores today's dry run). Update every pin this changes
   (config contract, reverify tests, any coverage count tests) and `docs/plans/FINAL-open-all.md` §5.
5. **Proof before and after the flip:** deterministic suite on the 30-day rule, bounce, grandfathering,
   day-25 confirm and re-verify renewal; a composed real-MySQL/sandbox run where a referrer verified 31 days
   ago gets one notice, is excluded from routing/coverage, has no new request emailed, then confirms through
   the one-click link and is routed again; a switch-off run keeps the dry run and today's routing; 1280/390
   captures of the "Confirm you still work at" step; exact-head required CI; live readback (config switch
   value, dry-run absent from the job log, a sandbox proof) and the 24 h Sentry watch.

## Owns

`wrangler.jsonc`, `shared/reverify.ts`, `server/db.ts`, `server/workEmailReverifySweep.ts`,
`server/workEmailReverify.test.ts`, `shared/flowBaseline.ts`, `shared/flowBaseline.test.ts`,
`server/companyDirectory.ts`, `server/configContract.test.ts`, `docs/plans/REVERIFY-enforce-release.md`,
`docs/plans/FINAL-open-all.md`, `docs/plans/assignments.json`.

Shared `server/db.ts` and `wrangler.jsonc` are already owned by open rows (build ahead under D-309/D-314;
merge at landing).

## Acceptance

- Red-first tests: a referrer verified 31 days ago is not routed (`server/workEmailReverify.test.ts`); a
  bounced referrer is not routed; a referrer renewed at day 25/31 is routed again; `isOpenReferrer` /
  `isVerifiedReferrerProfile` exclude the stale one; the switch-off path is unchanged; the config contract
  pins `REVERIFY_ENFORCE` as `"true"` in `wrangler.jsonc` and `false` in `.env.example`.
- `pnpm check`, focused Vitest files, `pnpm build`, `bash scripts/lint-deploy-migrations.sh`,
  `node scripts/check-deploy-triggers.mjs`, exact-head required CI.
- Live readback after the deploy proves `REVERIFY_ENFORCE=true` reached the container, the sweep logs
  "enforced" instead of "dry run", and the D-393 sandbox journey (stale → notice → confirm → routed) passes
  with captures at 1280 and 390. Gauge 8/8 with the `Gauge:` line; Human line ("a person whose work email is
  stale stops receiving requests and is told how to confirm, instead of being counted as supply they cannot
  act on"). Rollback: set `"REVERIFY_ENFORCE": "false"` in `wrangler.jsonc` (one line).

## Why now

D-494 is a live owner-approved rule (PASSWORD_EVERYONE_ENABLED=true) whose "nothing is routed to them past
30 days" promise is not enforced in routing, and the one built enforcement (`REVERIFY_ENFORCE`) is switched
off with no finishing row, invisible to both D-481 recounts because it is a string env switch. Finishing it
closes the gap between the owner's rule, the routing supply count and the D-393 qa.

## Status

- REVERIFY-enforce-release: done — DeepSeek V4.1 Flash 1214 · c3d2 — 2026-12-19 — branch agent/queue/reverify-enforce-release

## Release evidence (2026-12-19)

- **Code:** `shared/reverify.ts` now sets `REVERIFY_DAYS = 30` and exports `isReferrerWorkEmailFresh` /
  `isReferrerReverifyCurrent` (bounced `workEmailBouncedAt` is stale at once, switch off restores today's rule;
  grandfathering epoch unchanged). `server/referrerAvailability.ts` `isOpenReferrer` uses the same predicate;
  `server/flowBaseline.ts` `isVerifiedReferrerProfile` maps rows through it; `server/companyDirectory.ts`
  passes `nowMs`; `server/db.ts` passes `workEmailBouncedAt` from its profile selects into routing,
  coverage and flow-health checks; `server/workEmailReverifySweep.ts` uses the shared 30-day cutoff.
- **Switch:** `wrangler.jsonc` vars `"REVERIFY_ENFORCE": "true"`; `.env.example` stays `false` and setting
  it `false` is the one-line rollback (dry run and today's routing return). `server/configContract.test.ts`
  pins the example false, wrangler true and `src/worker.ts` passthrough.
- **Deterministic tests:** `server/workEmailReverify.test.ts` (23), `shared/flowBaseline.test.ts`,
  `server/companyDirectory.test.ts`, `server/companyDomainRouting.test.ts`,
  `server/referrerAvailability.test.ts`, `server/similarCompanies.test.ts`, `server/flowHealth.test.ts`,
  `server/configContract.test.ts` — 173 passed.
- **Composed real-MySQL journey:** `e2e/reverify-enforce.e2e.ts` (2 passed on local MySQL): a referrer
  verified 31 days ago is held waiting (0 `ask_new`), the sweep sends exactly one notice and marks
  `workEmailConfirmSentAt`, a second sweep run sends none, `renewVerifiedWorkEmail` makes the next request
  route with 1 `ask_new`; with `REVERIFY_ENFORCE=false` a stale referrer still routes (rollback).
- **Build/gates:** `pnpm check`, `pnpm build`, `bash scripts/lint-deploy-migrations.sh`,
  `node scripts/check-deploy-triggers.mjs` — all pass.
- **Captures:** `design/goal-ui/captures/reverify-enforce-release/` (`PROOF.md`, `manifest.json`) —
  1280/390 synthetic captures of the real `/queue` app showing the D-494 renewal step "Confirm you still
  work at Example Works." and its one-click sent state; no page errors, no horizontal overflow.
- **Still to verify live (reported separately):** exact-head required CI, deployed container switch readback
  and enforced sweep log, D-393 sandbox journey and 24 h Sentry watch.
- **Gauge:** intent 2 · win 2 · trust 2 · return 2 = 8/8 (stale referrer is no longer counted as supply or
  emailed requests they cannot review; one honest confirm link restores routing; rollback is one line).
  Evidence: `e2e/reverify-enforce.e2e.ts` and focused suites above.
- **Human:** a person whose work email is stale stops receiving requests and is told how to confirm, instead
  of being counted as supply they cannot act on.
