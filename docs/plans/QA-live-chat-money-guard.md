# QA-live-chat-money-guard: one manual-dispatch Live QA mode that proves the chat money-request guard end to end as the demo seeker and referrer

| Field | Value |
|---|---|
| Task / tier | `QA-live-chat-money-guard` / Tier 2 |
| Lane / branch | `qa-live-chat-money-guard` / `agent/queue/qa-live-chat-money-guard` |
| Packet | `docs/plans/QA-live-chat-money-guard.md` |
| Checked | main `fbb884d8cf`, D-12000000000 (CEO review, 31 Dec 2026) |
| Depends on | none |

## Why

`AUDIT-chat-money-guard` (row 0109, `todo`) is the only open leg of the chat money-request guard. Its release row `AUDIT-chat-money-guard-release` (row 0111) is `done` and `CHAT_MONEY_GUARD_ENABLED` is `true` (`shared/chatMoneyGuard.ts:3`), so the guard is live; the open row waits on `needsAccess: "demo-accounts"` whose reason says: "the D-393 sandbox conversation between the fixed demo seeker and referrer accounts with matching and clean messages at 1280 and 390, and the one-tap report reaching the admin queue, need the demo credentials (repository secrets; no session holds them) and a sandbox conversation; no live QA mode covers the chat money guard (the safety mode covers reports, blocks and suggestions, not chat)."

That premise stopped being true: the fixed D-393 demo accounts sign in inside the manual-dispatch Live QA modes with repository secrets (D-373 (3)) and drive their real surfaces:

- `safety` mode (`.github/workflows/live-qa.yml:591-639`, `scripts/live-qa-safety.mjs`, `scripts/liveQaSafety.mjs`) signs in as `SEEKER_EMAIL` and `REFERRER_EMAIL`, files a QA-marked report, reads `GET /api/admin/safety-reports` with the QA admin demo (`admin@reviewer.skipwait.me`, `REVIEWER_ADMIN_PASSWORD`; D-542 (2), D-1200000000) and decides it with the existing dismiss/reject payloads;
- `referrer-journey` mode (`.github/workflows/live-qa.yml:232`, `scripts/live-qa-referrer-journey.mjs:157,173,198-236`) signs in both demo accounts, accepts a sandbox request and reaches `/conversation/:id`, stepping back accepted leftovers and withdrawing pending ones.

## What the guard is

- `shared/chatMoneyGuard.ts`: `CHAT_MONEY_GUARD_ENABLED = true` and the rule-based `isChatMoneyRequest` detector (no AI, no network; payment destinations, fees, "pay me", Hindi/Hinglish, Spanish/Portuguese).
- `server/chatMoneyGuard.ts`: `isGuardedMoneyRequest` and `flagMoneyRequestMessages` (the flag is computed on read for the other person's messages only).
- `server/privateReferralRoutes.ts:92` uses them on the referral conversation read (`:2178`) and send (`:2206`); `server/dmRoutes.ts:7` on the DM thread read (`:80`) and send (`:121`); a match records activity `chat.money_request_detected` with `{ bodyLength }` only.
- `client/src/pages/conversation/ChatMoneyGuard.tsx`: the recipient `ChatMoneyNotice` renders `data-testid="chat-money-notice"` with `CHAT_MONEY_NOTICE` ("SkipWait referrers never ask for money") and a one-tap **Report** button that POSTs `/api/safety-reports` with reason `"Asked for or offered money"`, `messageId` and `referralRequestId`/`reportedUserId`, then shows "Reported. Thank you."; the sender sees `ChatMoneyReminder` (`data-testid="chat-money-reminder"`, `CHAT_MONEY_REMINDER`) under the composer.

## What to build (`owns`)

- **`.github/workflows/live-qa.yml`**: add `chat-money-guard` to the dispatch `mode` options and a manual-dispatch-only job (`if: github.event_name == 'workflow_dispatch' && inputs.mode == 'chat-money-guard'`) on `ubuntu-24.04` that masks the demo and admin secrets, runs `node scripts/live-qa-chat-money-guard.mjs`, and uploads the redacted summary and captures. Add it to the mode exclusion lists where every other dispatch-only mode is listed. Never on push, pull_request, schedule or workflow_run; never the founder account; fail closed without the secrets.
- **`scripts/live-qa-chat-money-guard.mjs`** (new entry) and **`scripts/liveQaChatMoneyGuard.mjs`** (new config, checks, summary shape, redaction, runner; scaffold from `scripts/live-qa-safety.mjs` / `scripts/liveQaSafety.mjs` and the conversation helpers in `scripts/live-qa-referrer-journey.mjs`): sign in as the fixed D-393 demo seeker and referrer through `POST /api/auth/reviewer/sign-in`, verify both identities, and in one run prove:
  1. **Sandbox conversation:** ensure a conversation between the demo seeker and demo referrer the way `referrer-journey` does — reuse an active sandbox request or create one as the seeker, accept it as the referrer, reach `/conversation/<id>`; idempotent, stepping back accepted leftovers and withdrawing pending ones, never touching another request.
  2. **Matching and clean messages:** send one matching money-request message (e.g. "Pay me ₹500 for the referral") and one clean message (e.g. "Thanks for the referral, happy to answer questions") through the conversation composer as the seeker.
  3. **Recipient notice and sender reminder:** as the referrer at 1280x900 and 390x844, `data-testid="chat-money-notice"` with "SkipWait referrers never ask for money" appears under the matching message only, and the clean message has no notice; as the seeker composing a matching draft, `data-testid="chat-money-reminder"` shows the sender reminder. No error state, no horizontal overflow; redacted captures.
  4. **One-tap report reaches the admin queue:** click the notice's **Report** button, assert "Reported. Thank you."; then as the QA admin demo (`admin@reviewer.skipwait.me`, `REVIEWER_ADMIN_PASSWORD` via `POST /api/auth/reviewer/sign-in`, the admin role verified as `scripts/live-qa-safety.mjs` does) read `GET /api/admin/safety-reports` and find the new report with reason `"Asked for or offered money"` tied to the message/request, then dismiss it with the safety mode's existing payload so the sandbox row leaves the queue.
  5. **Summary:** redacted summary records each leg and viewport pass/fail, the release identity (API/web commit) and the created/reused request id where redaction allows; never an email, password, token or raw message body.
- **`scripts/liveQaChatMoneyGuard.test.ts`** (red first): config fails closed without credentials; viewports; the matching/clean fixture messages classify the right way; notice/reminder selectors and the Report flow contract; the queue-match reason check; redaction never prints the email, password or message body; the manual-only workflow pin and job inventory.
- **`scripts/ciMarkerSkip.test.ts`**: update the Playwright job inventory for the new manual-only job (the QA-admin-flow-health and QA-admin-jobs-readback precedent).
- **This packet** and **`docs/plans/rows/12000000000-QA-live-chat-money-guard.json`**.

No other files are owned. No change to the chat money guard detector, `server/chatMoneyGuard.ts`, the conversation or DM routes, `/api/safety-reports`, `/api/admin/safety-reports`, schema, migration, switch, environment key, dependency, price, money, login method, identity, privacy, legal-text or ranking-order change.

## Never

- Never run on push, pull_request, schedule or workflow_run; never use the founder account; never fail open without the demo and admin credentials.
- Never print, capture or store an email, password, token or raw message body in an artifact; redact before writing; the summary and captures only.
- Never spend, pay, send email or erase a person; the only persistent writes are the sandbox conversation messages and the QA-marked safety report, which the mode dismisses through the existing admin decision.

## Acceptance

- Red-first `scripts/liveQaChatMoneyGuard.test.ts` fails before and passes after; `scripts/ciMarkerSkip.test.ts` stays green; `pnpm check`, focused vitest, `pnpm build` and required CI on the exact head pass (D-082).
- One dispatched `mode=chat-money-guard` run on live passes and its redacted summary records every leg (conversation, matching notice, clean no-notice, sender reminder, report to admin queue and dismissal) at 1280x900 and 390x844; the captures are uploaded redacted.
- On passing, `AUDIT-chat-money-guard` (row 0109) is verified and marked done by its verification re-sync; its `needsAccess` and dependency on this row are removed.
- No change to the guard detector, its routes, the safety-report routes, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal text or ranking order.

## 10/10 precheck (D-437)

- **Truth (D-153):** the mode asserts the notice text and reminder text the live UI ships and never invents a claim; every summary line names the viewport and the observed answer.
- **Any device and state:** desktop 1280x900 and phone 390x844; busy/error states of Report are exercised and a failed report fails the leg rather than passing silently.
- **Privacy and security:** secrets masked; redaction before any write; no email, password, token or message body in the summary or captures; never the founder account.
- **Agent/LLM (D-443):** no new public route or rule; the mode is internal QA only.
- **Person route unchanged:** the conversation, DM, safety-report and admin-safety-report routes, the detector and the switch keep behaving as today.

## Sources

- Decision: [D-12000000000](../decisions/D-12000000000.md) (CEO review, D-085, D-515 stand-in, the board's red, blocked and re-sync rows).
- Code on origin/main `fbb884d8cf`: `shared/chatMoneyGuard.ts:3`; `server/chatMoneyGuard.ts:8-24`; `server/privateReferralRoutes.ts:92,2178,2206`; `server/dmRoutes.ts:7,80,121`; `client/src/pages/conversation/ChatMoneyGuard.tsx` (`CHAT_MONEY_NOTICE`, `CHAT_MONEY_REMINDER`, `REPORT_REASON`, `data-testid="chat-money-notice"`, `data-testid="chat-money-reminder"`); `scripts/live-qa-safety.mjs:406-450`; `scripts/live-qa-referrer-journey.mjs:157,173,198-236`; `.github/workflows/live-qa.yml:17-20,232,591-639`.
- Rows: `docs/plans/rows/0109-AUDIT-chat-money-guard.json` (re-carried), `0111-AUDIT-chat-money-guard-release.json` (done), `1200000000-QA-admin-jobs-readback.json` (precedent).
- Tests: `shared/chatMoneyGuard.test.ts`, `server/chatMoneyGuard.test.ts`, `server/chatMoneyGuardRoutes.test.ts`, `scripts/liveQaSafety.test.ts`, `scripts/ciMarkerSkip.test.ts`.

## Status

- QA-live-chat-money-guard: in progress — DeepSeek V4.1 Flash · ce75 — 2027-01-02 — branch agent/queue/qa-live-chat-money-guard — Evidence — QA-live-chat-money-guard — DeepSeek V4.1 Flash · ce75 — 2027-01-02. Red first: `scripts/liveQaChatMoneyGuard.test.ts` failed before the module existed ("Cannot find module './liveQaChatMoneyGuard.mjs'"), 21/21 pass after. Gate: check 0 · token audit OK · migration lint OK · deploy triggers OK · build 0 · focused 171/171 (liveQaChatMoneyGuard, ciMarkerSkip, liveQaAdminJobs pin, liveQaSafety, liveQaWorkflows) · full vitest 2066 files / 38553 tests passed / 72 skipped; 9 macOS-env files fail only (127.0.0.x bind EADDRNOTAVAIL, sync/branch hook scripts). `scripts/liveQaAdminJobs.test.ts` lease needs-list pin updated for the new job. Live: `mode=chat-money-guard` dispatch after merge, then `AUDIT-chat-money-guard` verification re-sync.
- QA-live-chat-money-guard: verification re-sync — DeepSeek V4.1 Flash 1214 · 18f3 — 2027-01-02 — branch agent/architect/qa-live-chat-money-guard — merged PR #8063 (merge `bee99c4d2f`) verified on main: the workflow option, manual-dispatch-only `chat-money-guard` job, `scripts/live-qa-chat-money-guard.mjs`, `scripts/liveQaChatMoneyGuard.mjs` and its tests are present, so no rebuild is needed. Live acceptance NOT passed: dispatched `mode=chat-money-guard` run [53200728114](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/53200728114) (2027-01-01T21:15Z, runner main `f6b1080348`, live API/web `1df2aea7d1`) signed in the demo seeker, referrer and QA admin (all ok, identityVerified true) then failed closed with `failureCode: free_wallet_unavailable` before creating the sandbox conversation (`conversation.status: not_started`, all phases `not_started`, summary artifact `live-qa-chat-money-guard-1df2aea7d1acdf72b3d984fb48c4a7af0f314b37`, no captures). Cause: the 1 Jan 2027 UTC monthly roll met the D-1259 verified-card gate (`FREE_CREDITS_REQUIRE_CARD_VALIDATION=true`) and the D-393 sandbox seeker's free cycle opened locked (`monthlyAllowance: 0`, `totalAvailable: 0`), so `freeWallet()` in `scripts/liveQaJourneyContracts.mjs` returns null; the same preflight fails a11y-referrer `/demo-request` in open issue #7876 (still failing in scheduled run 53191407825) and network `/ask` in #7875. The fix is open PR #7911 (BUG-7876, head `bc536abff9`, all 19 checks green, MERGEABLE CLEAN) and sibling PR #7910 (BUG-7875, head `b6e8a8867f`, checks green, MERGEABLE CLEAN); both are held from landing because live release `1df2aea7d1` has red lights 4 (D-212; Deploy API runs failing) and only its registered repair and documentation-only PRs may land (D-520 (5)). Remaining leg: after PR #7911 (or #7910) lands and a deploy serves it live, dispatch `live-qa.yml` with `mode=chat-money-guard` again and verify its redacted summary records every leg (conversation, matching notice only on the matching message, clean no-notice, sender reminder, one-tap Report in the admin safety queue and its dismissal at 1280x900 and 390x844) and uploads the captures, then mark this row done — <sha>. Row stays `todo` on the fresh carrier `agent/queue/qa-live-chat-money-guard-20270102` (D-1209); `dependsOn` unchanged (no row owns the fix; it waits on the held release / open bug #7876 and PR #7911, so the next session reports it blocked rather than rebuilding). No code, runtime, switch, env or dependency change.
- QA-live-chat-money-guard: blocked — new-provider-10/deepseek/deepseek-v4.1-flash-1214-fre · 3f96 — 2027-01-02 — branch agent/queue/qa-live-chat-money-guard-20270102 — no rebuild: build merged in PR #8063 (merge `bee99c4d2f`) is present on main and in live API/web `9b6772e018`; remaining live leg still blocked: issue #7876 is open and its fix PR #7911 is OPEN and DIRTY (`mergeable=false`, base `dcbd1825ed`, head `bc536abff9`), sibling PR #7910 is open, and live `9b6772e018` predates both, so the D-1259 free-wallet preflight (`free_wallet_unavailable`) still blocks `mode=chat-money-guard`. Next: after PR #7911 or #7910 lands and a deploy serves it live, dispatch `live-qa.yml` with `mode=chat-money-guard`, verify the redacted summary (conversation, matching notice only, clean no-notice, sender reminder, one-tap Report in the admin safety queue and dismissal at 1280x900 and 390x844) and mark the row done. No code, runtime, switch, env or dependency change.
