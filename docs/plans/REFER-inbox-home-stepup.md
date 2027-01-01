# REFER-inbox-home-stepup: the referrer's Inbox and Referrer home never show the in-session work-email step-up a personal-login session needs (D-057, D-245, D-153)

| Field | Value |
|---|---|
| Task / tier | `REFER-inbox-home-stepup` / Tier 2 |
| Lane / branch | `refer-inbox-home-stepup` / `agent/queue/refer-inbox-home-stepup` |
| Depends on | none |
| Tracked issue | none open (CEO review finding, filed with this packet) |
| Checked | main `c507cf05b` (20 Dec 2026), D-901 |

## Why

D-057 (with D-245) lets a referrer add a personal login (Google, personal email or password) and keeps their
verified work email on the same account. A session made by that personal login has no work-email proof, so
every referrer action is gated: `GET /api/company-referrals/access` answers `verifiedCompanyAccess: true`
with `codeRequired: true` (`server/privateReferralRoutes.ts:1354`), `useReferrerAccess` returns
`{ status: "code_required", access }` (`client/src/hooks/useReferrerAccess.ts:19-21,47`), and the gated
routes (`server/referrerSessionGate.ts:102-103`: `GET /api/company-referrals/inbox` and
`GET /api/referrer/home-bundle`) answer 403 `work_email_code_required` until the person confirms their
work email in the same session through `GoalWorkEmailStepUp`.

Every other signed-in referrer surface renders that step-up in place for `code_required`:
`client/src/pages/MyCompanyInbox.tsx:316`, `client/src/pages/goal/referrer/GoalReferrer.tsx:431`,
`client/src/pages/goal/referrer/GoalReferrerImpact.tsx:104`,
`client/src/pages/goal/post-opportunity/GoalPostOpportunity.tsx:95`,
`client/src/pages/goal/alerts/GoalAlerts.tsx:142`,
`client/src/pages/goal/email-review/GoalEmailReviewAction.tsx:121,304-313`,
`client/src/pages/RequestShare.tsx:61` and `client/src/pages/AskInviteLink.tsx:124`.

Two signed-in referrer surfaces do not — the two the referrer reviews and answers requests from:

- **`/inbox`** — `client/src/pages/goal/inbox/GoalInbox.tsx:115-116` computes
  `const isReferrer = access.status === "verified";`, so for `code_required` the referring query is disabled
  (`:120`), the `Referring` filter chip is hidden (`:213`), the `failed` source list ignores the state
  (`:161`) and no `GoalWorkEmailStepUp` is imported or rendered. With no seeker asks, `planNextStep`
  (`:69-73`) shows a seeker-flavoured empty state: "No conversations yet." / "They open when a referrer
  accepts your referral request. Send one strong request to one company." with the primary button
  "Find a referrer" → `/explore`. The person's live referring conversations vanish, and a verified referrer
  is told to find a referrer.
- **`/referrer-home`** — `client/src/pages/goal/referrer-home/GoalReferrerHome.tsx:1-29` imports neither
  `useReferrerAccess` nor `GoalWorkEmailStepUp`. `fetchReferrerHome`
  (`client/src/components/referrer-home/referrerData.ts:265-267`) tries the gated
  `/api/referrer/home-bundle`, catches its 403 (`:235-263`; the bundle's access mapping at `:239-245` also
  drops `codeRequired`), then `fetchReferrerHomeSeparately` (`:269-290`) reads the access verdict with
  `codeRequired: true` (`:160`) and rejects when the gated inbox reads (`:274-275`) answer 403. The
  `home.isError` branch (`GoalReferrerHome.tsx:247-253`) then shows "We could not load your referral home."
  with the server's refusal and a "Try again" that can never succeed; there is no code field or step-up.

The gate packet already deferred this exact gap and nobody registered the follow-up:
`docs/plans/D-057-session-gate.md:116` says "With `code_required` its referring side stays hidden ... A
step-up prompt there is that row's follow-up after it lands", and `:245` repeats it.

No open row or pull request covers it (board and open PRs checked 20 Dec 2026):
`REFER-phone-referrer-home-link` (D-894, PR #4029) is the phone nav link to `/referrer-home`,
`REFER-home-share-profile-link` (D-877, PR #3988) is the empty-state share link, and
`REFER-impact-verify-link` (D-882, done) was the impact page, which now renders the step-up.
`client/src/pages/inboxGoal.test.tsx`, `client/src/pages/referrerHomeGoal.test.tsx` and
`client/src/components/referrer-home/fetchReferrerHome.test.ts` have no `code_required`/`codeRequired`
case.

What a referrer hits today: signed in on a personal login at `/inbox`, their "Referring" tab and
conversations are gone and the page offers "Find a referrer"; at `/referrer-home` the page offers no data and
a retry that always fails. `/queue`, `/referrer` and `/referrer/impact` show the step-up for the same
session.

## What to build (`owns`)

- **`client/src/pages/goal/inbox/GoalInbox.tsx`**: after the signed-out gate, add the `code_required`
  branch that renders the page heading (`PageHeading`) and `<GoalWorkEmailStepUp access={access.access} />`
  (same pattern as `MyCompanyInbox.tsx:316` and `GoalReferrerImpact.tsx:104`). It must not show the
  "Find a referrer" plan, the "No conversations yet." seeker copy or the "Referring" toggle in that state.
  Keep the signed-out, `checking`, `error`, `unverified` and verified paths unchanged; after the code
  confirms, the existing `referrerAccessKey` invalidation re-reads the verdict and the referring side opens
  in place (D-057: never `referrerSignInHref` for a signed-in person).
- **`client/src/pages/goal/referrer-home/GoalReferrerHome.tsx`** and
  **`client/src/components/referrer-home/referrerData.ts`**: surface `code_required` before the failing
  home fetch (branch on `useReferrerAccess`, or make `fetchReferrerHome` return the access verdict with
  `codeRequired: true` and no gated reads) and render `<GoalWorkEmailStepUp access={...} />` in place of the
  "We could not load your referral home." error card. Carry `codeRequired` through `fetchHomeBundle`'s
  access mapping (`referrerData.ts:239-245`). Keep the signed-out, loading, unverified and verified home
  unchanged.
- **Tests (red-first):**
  - `client/src/pages/inboxGoal.test.tsx`: a `code_required` referrer sees the step-up, no "Find a
    referrer" link and no referring fetch; after confirm the Referring side loads in place.
  - `client/src/pages/referrerHomeGoal.test.tsx`: a `code_required` referrer sees the step-up and never
    "We could not load your referral home." or a `Try again` button; the verified home stays as is.
  - `client/src/components/referrer-home/fetchReferrerHome.test.ts`: the home data path carries
    `codeRequired` instead of rejecting on the gated reads.
- **`design/goal-ui/captures/refer-inbox-home-stepup/**`**: 1280 and 390 captures of the step-up on
  `/inbox` and `/referrer-home` (D-437).
- **This packet**: Status line and evidence.
- **`docs/plans/assignments.json`**: row state only.

No other files are in this row. No schema, migration, switch, environment key, dependency, price, money,
login-rule, identity, privacy or legal-text change; the session gate and every server rule stay unchanged.

## 10/10 precheck (D-437)

- **Any signed-in person, keyboard and screen-reader users included:** `GoalWorkEmailStepUp` is a labelled
  form (`GoalField`/`GoalTextInput`/`GoalButton`) with status and alert regions, already used on eight
  surfaces; it is keyboard- and screen-reader-reachable at 1280 and 390.
- **Any device and entry path:** both surfaces are reachable from the account menu and the referrer
  workspace at desktop and phone widths; the step-up replaces content in place and never navigates a
  signed-in person to the standalone code sign-in.
- **Truth:** `/inbox` stops telling a verified referrer to "Find a referrer"; `/referrer-home` stops
  showing a retry that cannot succeed and states the one next step, the code.
- **Empty, error and offline states:** the step-up handles loading, error, rate-limited and offline
  states; the `checking`, `error` and `unverified` inbox/home states are unchanged.
- **Trust:** the person confirms the work email they already verified, in the same session and on the same
  account; nothing is linked, merged or signed out, and no referring data is fetched before the code.

## Acceptance

- Red-first tests fail before the change and pass after; `inboxGoal`, `referrerHomeGoal`,
  `fetchReferrerHome` and the affected goal suites stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`,
  `node scripts/check-deploy-triggers.mjs` and `pnpm build` pass on the branch merged with current `main`.
- Required CI green on the exact head; after deploy, a signed-in personal-login session of a verified
  referrer (or the sandbox equivalent) sees the step-up on `/inbox` and `/referrer-home` at 1280 and 390,
  confirms the code, and both surfaces open on the same account with the referring side visible (D-547).
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy or
  legal-text change.

## Sources

- Code read 20 Dec 2026 (main `c507cf05b`): `client/src/hooks/useReferrerAccess.ts:19-21,47`;
  `client/src/pages/goal/inbox/GoalInbox.tsx:31,69-73,115-116,120,127,161,168,213`;
  `client/src/pages/goal/referrer-home/GoalReferrerHome.tsx:1-29,193-201,247-253`;
  `client/src/components/referrer-home/referrerData.ts:122,139,160,235-267,269-290`;
  `server/referrerSessionGate.ts:102-103`; `server/privateReferralRoutes.ts:1354`;
  `shared/referrerStepUp.ts:22-23`; `client/src/pages/MyCompanyInbox.tsx:316`;
  `client/src/pages/goal/referrer/GoalReferrer.tsx:431`;
  `client/src/pages/goal/referrer/GoalReferrerImpact.tsx:104`;
  `client/src/pages/goal/post-opportunity/GoalPostOpportunity.tsx:95`;
  `client/src/pages/goal/alerts/GoalAlerts.tsx:142`;
  `client/src/pages/goal/email-review/GoalEmailReviewAction.tsx:121,304-313`;
  `client/src/pages/RequestShare.tsx:61`; `client/src/pages/AskInviteLink.tsx:124`;
  `docs/plans/D-057-session-gate.md:116,245`.
- Live read 20 Dec 2026: `GET https://skipwait.me/inbox` and `GET https://skipwait.me/referrer-home` answer
  200 (signed out); the `code_required` state needs a signed-in personal-login session of a verified
  referrer and is evidenced by the code and test-gap reads above.
- D-057, D-245, D-494, D-153, D-437, D-434, D-200, D-085.

## Status

- REFER-inbox-home-stepup: in progress — ZCode · bcf6 — 2026-12-20 — `/inbox` shows `GoalWorkEmailStepUp` in place and skips the seeker "Find a referrer" plan under `code_required` while the seeker side stays available; `/referrer-home` carries `codeRequired` without the gated inbox reads and shows the step-up instead of the load error, reopening in place after the code; red-first tests in `inboxGoal.test.tsx`, `referrerHomeGoal.test.tsx` and `fetchReferrerHome.test.ts`; 1280/390 captures in `design/goal-ui/captures/refer-inbox-home-stepup/PROOF.md`; check, tokens, migrations, triggers and build pass — live signed-in journey and exact-release check unverified until deploy.
- 20 Dec 2026: registered by CEO review (D-901).
- REFER-inbox-home-stepup: verification re-sync — DeepSeek V4.1 Flash 1214 · e3ce — 2026-12-23 — [PR #4085](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/4085) (head `728efb29f`, merged 2026-12-20T18:11:55Z) is merged as `846a9d32f`, an ancestor of main and of live web `c07ebd1b2`. Focused `client/src/pages/inboxGoal.test.tsx`, `client/src/pages/referrerHomeGoal.test.tsx` and `client/src/components/referrer-home/fetchReferrerHome.test.ts` pass 87/87 on main. The 1280/390 captures, `PROOF.md`, `capture.mjs` and `results.json` are present in `design/goal-ui/captures/refer-inbox-home-stepup/` (4/4 screens, zero horizontal overflow, no page errors or unmocked calls; fictional local fixtures). Live web `c07ebd1b2` serves `GoalInbox-C1CtPe8f.js` importing `GoalWorkEmailStepUp` with `code_required` and `ReferrerHome-DpWpDlUp.js` carrying `GoalWorkEmailStepUp` and `Verify your work email`; `/inbox` and `/referrer-home` answer 200 signed out. Remaining leg: the signed-in personal-login session of a verified referrer on the live site (or the sandbox equivalent) at 1280 and 390, confirming the code and seeing both surfaces open on the same account with the referring side visible — no personal-login demo account or credentials exist for a verified referrer (the demo referrer signs in with a verified work email, so its session is `verified`, not `code_required`), and no live QA mode covers the step-up; the captures are fictional local fixtures. Row left open (`todo`) with this remaining leg recorded.
- REFER-inbox-home-stepup: verification re-sync — Kimi k3.1 pro · 50ee — 2026-12-23 — [PR #4085](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/4085) (head `728efb29f`, merge `846a9d32f`) is still an ancestor of main `d2208a523`; `GoalInbox.tsx:175,211,216` and `GoalReferrerHome.tsx:254,277` still carry the `code_required` branch, and `inboxGoal`, `referrerHomeGoal` and `fetchReferrerHome` pass 87/87 on that head under Node 22 (this Mac's default Node 20.11 cannot start a jsdom 30 worker: `ERR_REQUIRE_ESM`). Live web `e65530e26` serves `GoalInbox-DtDHOIyU.js` (`code_required` twice) and `ReferrerHome-DnGIxC7J.js`, both importing `GoalWorkEmailStepUp-DiE0OvtF.js`, which carries `Confirm you still work at` and `referrer-step-up`; `/inbox` and `/referrer-home` answer 200 signed out; live API `45c596f6c` at 17:33Z. The remaining leg is unchanged and still unverifiable from inside the repo: a signed-in personal-login session of a verified referrer at 1280 and 390 to confirm the code and see both surfaces open with the referring side visible needs an account and credentials no agent holds (the reviewer accounts are repository secrets and sign in with a work email, so their session is `verified`; no personal-login demo account exists; no live QA mode covers the step-up). The earlier re-sync (`[redacted] 1214 · e3ce`, PR #5075 merged 17:08Z) was handed out again 20 minutes later because a re-sync whose own-branch PR merged loses its lease — the lock's markers are in main, so `holderOf` is null — so the row now carries `needsAccess: demo-personal-login` (D-1028) and the picker skips it until the owner supplies that session; row stays open (`todo`).
- REFER-inbox-home-stepup: verification re-sync — Buffy · 3127 — 2026-12-23 — [PR #4085](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/4085) (head `728efb29f`, merge `846a9d32f`) is an ancestor of main `5e6647237`; `inboxGoal`, `referrerHomeGoal` and `fetchReferrerHome` pass 87/87 on that head; `design/goal-ui/captures/refer-inbox-home-stepup/` holds the four 1280/390 captures, `PROOF.md`, `capture.mjs` and `results.json`; `GoalInbox.tsx:175,211` and `GoalReferrerHome.tsx:254,277` carry the `code_required` step-up branch. Live: `/inbox` serves `GoalInbox-BcjGUgIL.js` (`GoalWorkEmailStepUp`, `code_required`) and `/referrer-home` serves `ReferrerHome-Kx1mhWu0.js` (`GoalWorkEmailStepUp`, `Verify your work email`, `code_required`) with `GoalWorkEmailStepUp-CUloLNU8.js` (`Confirm you still work`, `Send code`); both pages answer 200 signed out. Remaining leg UNVERIFIED: a signed-in personal-login session of a verified referrer at 1280 and 390 that confirms the code and sees both surfaces open with the referring side visible — no personal-login demo account or credentials exist, no live QA mode covers the step-up, and this session's VM has no MySQL or Docker for the real-server sandbox journey; row stays open (`todo`) with `needsAccess: demo-personal-login`.
- REFER-inbox-home-stepup: unblock ruling — DeepSeek V4.1 Flash 1214 · 3e1e — 2026-12-31 — D-900000000000000000000000000 (CEO review, D-085/D-515 stand-in, red/blocked/re-sync rows): the `demo-personal-login` block is stale and `needsAccess`/`needsAccessReason` are cleared; `owns` adds `e2e/refer-inbox-home-stepup.e2e.ts` and `e2e/referInboxHomeStepUp.ts`; `branch` moves to fresh carrier `agent/queue/refer-inbox-home-stepup-20261231`; row stays `todo`. The remaining leg needs no owner credential: the local e2e database seeds the verified referrer `test_referrer_qa` (`scripts/seed-test-accounts.ts:59-63`, cookie minted by `createSessionToken` at `:103`), a fresh unstepped session cookie for that account answers `verifiedCompanyAccess: true, codeRequired: true` (`server/privateReferralRoutes.ts:1542,1564`; gate `server/referrerSessionGate.ts:200,222,383`), and `stepUpSeededReferrer` (`scripts/seed-test-accounts.ts:186-213`; child pattern `e2e/impactCardStepUp.ts:1-29`, `e2e/impact-card.e2e.ts:73-89`) completes the real step-up with the code captured in-process; the journey proves `GoalWorkEmailStepUp` on `/inbox` and `/referrer-home` at 1280x900 and 390x844 and captures to `design/goal-ui/captures/refer-inbox-home-stepup/`.
- REFER-inbox-home-stepup: in progress — DeepSeek · 5201 — 2026-12-31 — branch agent/queue/refer-inbox-home-stepup-20261231 — fresh carrier builds the remaining acceptance leg: `e2e/refer-inbox-home-stepup.e2e.ts` + `e2e/referInboxHomeStepUp.ts` (mint a fresh unstepped `test_referrer_qa` cookie, prove `GoalWorkEmailStepUp` on `/inbox` and `/referrer-home` at 1280x900 and 390x844, complete the real step-up, see both surfaces open in place).
- REFER-inbox-home-stepup: done — ef44290a07 — DeepSeek · 5201 — 2026-12-31 — branch agent/queue/refer-inbox-home-stepup-20261231. The remaining acceptance leg is built and proven locally on the real server and MySQL (no demo credential): `e2e/refer-inbox-home-stepup.e2e.ts` + `e2e/referInboxHomeStepUp.ts` (the child helper mints a fresh unstepped `test_referrer_qa` session cookie and completes the real `stepUpSeededReferrer` handlers with the code in-process, retrying the 30 s per-address send window the seeder opens). At 1280x900 and 390x844 the journey proves the step-up on `/inbox` (never "Find a referrer") and `/referrer-home` (never the load error/"Try again"), confirms the code, and sees the referring side and verified home open in place, zero horizontal scroll and no page errors or 5xx; local run `1 passed (43.8s)` with captures and `e2e-results.json` under `design/goal-ui/captures/refer-inbox-home-stepup/`. `e2e/shard-times.json` + `e2e/shard-plan.json` updated (shared registry files, D-314); scoped e2e `tsc`, `node scripts/e2eShardPlan.mjs --check`, `pnpm check`, token audit, migration lint, deploy triggers and `pnpm build` pass; exact-head CI follows.
- REFER-inbox-home-stepup: make-green takeover — Claude Code · db76 — 2027-01-01 — [PR #7740](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/7740) was red on e2e shard 3: `referral-title` (1280/390), `report-from-conversation`, `mobile-app-shell-release` referrer and `mobile-install-release` referrer, each failing in ~100 ms at `e2e/fixtures.ts:93` "the seeded referrer session has no step-up proof". The cause is the PR's own journey, not #7756 (merging current `origin/main`, `878fb4efcb`, left the same 10 failures on `20b4036103`): its real step-up on `test_referrer_qa` renews the work-email window (`renewVerifiedWorkEmail`, `server/referrerStepUpRoutes.ts`), and the shared seeded session's older proof then fails `work_email_reverified_after_proof` (`server/referrerStepUp.ts`) for every `referrerPage` journey after it. Fix (test-only, no product or assertion change): an `afterEach` in `e2e/refer-inbox-home-stepup.e2e.ts` steps the seeded session up again, and `e2e/referInboxHomeStepUp.ts` skips the fixture send limits like the other step-up fixtures since #7756 (the 31 s 429 retry is gone). Red first locally on real MySQL 8: the journey then `referral-title` -> 1 passed, 2 failed with that exact message; after the fix the journey, `referral-title` and `report-from-conversation` -> 4 passed (41.6 s). Observation for the identity owners, unchanged here: a step-up in one session invalidates every other session's step-up for the same account (same-address renewal trips `work_email_reverified_after_proof`), so a referrer on two devices re-enters a code on the first. Shard plan: `e2e/shard-plan.json` is now main's plan plus this one journey in shard 3 (beside `referral-title` and `report-from-conversation`, loads 167/167/173/167 s, `--check` passes). The planner's full rewrite had moved 85 journeys between shards, and shard 1's Slow 4G budget then failed `/queue` integrity (`measurement_failed`, `wrong_route`, `not_ready`) on `20b4036103` and `f106d8fcb0`, while main's shard 1 passes it. That points to a journey moved into shard 1 leaving referrer state behind; it is not proven here and is not this row's change.
