# RSEARCH-weekly-note-freshness: the referrer candidate-search weekly note emails a stale or bounced work email

**Registration only · 31 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-2340000000.md) · `agent/queue/rsearch-weekly-note-freshness` · no dependencies. Implementation needs a separate assignment.

**Human:** a referrer who opted in to the weekly candidate-search note (`notifyDigest`) keeps receiving "`<count>` new people match roles at `<Company>` — Open Find candidates in your referrer home to review them anonymously" after their work email is more than 30 days stale or has hard-bounced. Routing, company presence, verified coverage and (since D-173000000) candidate search itself already refuse that viewer; the weekly job still counts candidates for them, claims the weekly notification and emails an address that may have bounced.

## Evidence (31 Dec 2026; origin/main `dc0ad713e0a63bfbe92a839f3023ac91b8fac856`; code read)

- **The live freshness rule.** `shared/reverify.ts:4,35-53` (`REVERIFY_DAYS = 30`, `isReferrerWorkEmailFresh`, `isReferrerReverifyCurrent`); production sets `"REVERIFY_ENFORCE": "true"` (`wrangler.jsonc:145`, forwarded by `src/worker.ts:44`, pinned in `server/configContract.test.ts:582-583`).
- **Siblings apply it.** `server/referrerAvailability.ts:81-86` `isOpenReferrer`; `server/companyDirectory.ts:40-43` `isJoinedReferrer`; `server/flowBaseline.ts:97-99`; `RSEARCH-viewer-freshness` (D-173000000, PR #7384 `616cba8de3`) made `loadReferrerViewer` in the same file require `isReferrerReverifyCurrent(profile.workEmailVerifiedAt, now, profile.workEmailBouncedAt)`.
- **The weekly note does not.** `ReferrerSearchWeeklyRecipient` (`server/referrerSearch.ts:134-139`) has `workEmailVerifiedAt` and no `workEmailBouncedAt`. `listWeeklyNoteRecipients` (`:1384-1425`) selects no bounce column (field list `:1387`) and at `:1407` filters only `if (!row.workEmailDomain || row.workEmailVerifiedAt === null) continue;`. Its `.where` (`:1394-1398`) filters account type, `notifyDigest`, not paused, not user-suspended and a listed company only.
- **The send loop repeats the gap.** `runReferrerSearchWeeklyNote` (`:1037-1075`) at `:1055` skips only paused/not-digest/suspended/non-referrer/no-domain/verified-null; at `:1059-1061` builds the title "`${count}` new people match roles at `${recipient.companyName}`" and body "`${count}` opted-in people match roles at `${recipient.companyName}` this week. Open Find candidates in your referrer home to review them anonymously, or turn this weekly note off in Settings."; at `:1062-1075` claims the weekly notification, mints the one-click-off link and queues `sendEmail` to `recipient.email`.
- **The count helper bypasses the viewer gate.** `countNewMatchingSeekers` (`:1429-1455`) builds an `AllowedViewer` directly from the recipient (`:1435-1439`) and calls `canViewReferrerSearchCandidate`; it never calls `loadReferrerViewer`, so D-173000000's freshness gate cannot reach the weekly note.
- **The job is wired and live.** `server/scheduledJobRegistry.ts:264-275` registers `referrer-search-weekly-note` (window 60 min, lease 5 min); `server/referrerSearchRoutes.ts:383-392` `createReferrerSearchWeeklyNoteJob` calls `runReferrerSearchWeeklyNote`; `shared/clientRouteFlags.ts:11` `REFERRER_SEARCH_ENABLED = true`; `drizzle/schema.ts:377` `notifyDigest` is opt-in default false.
- **Harm.** The note tells a stale or bounced referrer to open Find candidates while D-173000000 now refuses that surface for them (D-153 untrue call to action) and emails an address that may have hard-bounced (`server/db.ts:2535-2541` sets `workEmailBouncedAt` only).
- **Tests today.** `server/referrerSearch.test.ts:781-812` seeds one `weeklyRecipients[0]` with fresh `workEmailVerifiedAt: VERIFIED_AT` (`NOW` 2026-12-16, `VERIFIED_AT` 2026-12-01) and never a stale or bounced recipient.
- **Not covered** (31 Dec 2026; `docs/plans/rows/`, `docs/decisions/` and every open pull request's changed files checked): no row, packet or decision names freshness or bounce for `listWeeklyNoteRecipients`, `runReferrerSearchWeeklyNote` or `ReferrerSearchWeeklyRecipient`. `RSEARCH-viewer-freshness` (D-173000000) owns `loadReferrerViewer` only; `ALERTS-insider-freshness` (D-90000000) fixed two seeker-digest readers; `KEYWORD-demand-join-email` (D-1700000) is the join email. Open PR #4886 touches `server/referrerSearch.ts`/`server/referrerSearchRoutes.ts` and #6473 touches `server/referrerSearchRoutes.ts`; neither diff adds a freshness or bounce check for the weekly note.

## What to build (`owns`)

`server/referrerSearch.ts`, `server/referrerSearch.test.ts`, this packet and its row file.

- **`server/referrerSearch.ts`** — add `workEmailBouncedAt` to `ReferrerSearchWeeklyRecipient`; select `tables.profiles.workEmailBouncedAt` and return it in `listWeeklyNoteRecipients` (`:1384-1425`); in `runReferrerSearchWeeklyNote` (`:1037-1075`) require `isReferrerReverifyCurrent(recipient.workEmailVerifiedAt, now.getTime(), recipient.workEmailBouncedAt)` (import already present in the file, or filter in the query the same way) so a stale (>30 days, grandfathered epoch) or bounced recipient gets no notification claim and no email. Fresh recipients and the k >= 3 threshold, once-per-week event key, count-only text, one-click-off link, schedule and D-060 limits stay unchanged.
- **`server/referrerSearch.test.ts`** — red-first tests with `REVERIFY_ENFORCE=true`: a weekly recipient verified more than 30 days before `NOW` produces `processed: 0, failed: 0`, no email and no notification claim; a recipient with `workEmailBouncedAt` set despite a recent `workEmailVerifiedAt` produces the same; the existing fresh recipient still sends once. Restore the env through the file's `afterEach(() => vi.unstubAllEnvs())`.
- **This packet** and its row file.

**Not in scope:** `loadReferrerViewer`, candidate search/aggregate/interest/availability, `countNewMatchingSeekers`, the weekly-note off route or token, notification kind or alert open path, D-060 limits, job registry or schedule, client settings, consent, policy version, ranking, exclusions, card grants, quotas, routes or response shapes, `server/db.ts`, the bounce handler, `shared/reverify.ts`, schema, migration, switch, environment key, dependency, price, money rule, login, identity, privacy text, legal text or ranking order.

## Red-first test (fails before the change)

New cases in `server/referrerSearch.test.ts` fail on main `dc0ad713e0` (with `REVERIFY_ENFORCE=true` a stale and a bounced weekly recipient are still sent the note today; the fresh recipient stays green) and pass after.

## 10/10 precheck (D-437)

- **Any opted-in referrer:** a stale or bounced work email gets no weekly note until the day-25 confirm or re-verify step makes it fresh; a fresh opted-in referrer gets exactly the same note as today.
- **Truth (D-153):** the note no longer promises a Find candidates link the product refuses for that recipient; no new copy is invented.
- **Privacy:** count-only text and the off token are unchanged; the recipient read gains one boolean/comparison from an already-read profile row.
- **No new cost or risk:** no table, route, switch or dependency; one pure shared predicate in an existing loop.

## Acceptance

- Red-first pins fail before and pass after; `server/referrerSearch.test.ts` is green and `pnpm check` and required CI on the exact head pass (D-082).
- A stale (>30 days) or bounced weekly recipient produces no email, no notification claim and `processed: 0`; a fresh recipient is unchanged; the k >= 3 threshold, once-per-week key, count-only text, one-click-off link, schedule and D-060 limits are unchanged.
- No change to `loadReferrerViewer`, candidate search, `countNewMatchingSeekers`, the off route/token, notification kind, job registry, client settings, or any schema, migration, switch, environment key, dependency, price, money, login, identity, privacy text, legal text or ranking order.

## Sources

- Code on origin/main `dc0ad713e0a63bfbe92a839f3023ac91b8fac856`: `server/referrerSearch.ts:134-139,1037-1075,1384-1425,1429-1455`; `shared/reverify.ts:4-53`; `wrangler.jsonc:145`; `src/worker.ts:44`; `server/configContract.test.ts:582-583`; `server/referrerAvailability.ts:81-86`; `server/companyDirectory.ts:40-43`; `server/flowBaseline.ts:97-99`; `server/db.ts:2535-2541`; `server/scheduledJobRegistry.ts:264-275`; `server/referrerSearchRoutes.ts:383-392`; `shared/clientRouteFlags.ts:11`; `drizzle/schema.ts:377`; `server/referrerSearch.test.ts:781-812`.
- D-2340000000, D-494, D-724, D-173000000, D-460, D-475, D-060, D-153, D-437, D-434, D-200, D-085, D-515.

## Status

- RSEARCH-weekly-note-freshness: done — 0b5b344e8e — ZCode DeepSeek V4.1 · d95d — 2026-12-31 — branch agent/queue/rsearch-weekly-note-freshness — `ReferrerSearchWeeklyRecipient` carries `workEmailBouncedAt`; `listWeeklyNoteRecipients` selects and returns `profiles.workEmailBouncedAt`; `runReferrerSearchWeeklyNote` requires `isReferrerReverifyCurrent(workEmailVerifiedAt, now, workEmailBouncedAt)` so a stale (>30 days) or bounced recipient gets no notification claim and no email; fresh recipients, k >= 3, once-per-week key, count-only text, one-click-off link, schedule and D-060 limits unchanged; red-first stale/bounced processed:1 then 32/32 pass with `REVERIFY_ENFORCE=true`; `pnpm check`, design-token-audit, lint-deploy-migrations, check-deploy-triggers and `pnpm build` pass on merged origin/main; full local vitest 37,090 passed with 6 failures in 5 unrelated files (3 Mac-env script tests branchHygiene/syncClone/syncTidy; 3 timing files installBar/reviewerLogin/seekerAgentRequestShareResolve passing serially 55/55); exact-head CI and post-release live readback pending (unverified).
