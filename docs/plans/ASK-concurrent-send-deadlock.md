# ASK-concurrent-send-deadlock: concurrent sends through one personal link answer 400 "Something went wrong" and create nothing (#5463)

| Field | Value |
|---|---|
| Task / tier | `ASK-concurrent-send-deadlock` / Tier 2 |
| Lane / branch | `ask-concurrent-send-deadlock` / `agent/queue/ask-concurrent-send-deadlock` |
| Packet | `docs/plans/ASK-concurrent-send-deadlock.md` |
| Checked | main `030256147`, D-1261 |
| Depends on | none |

## Why

Issue [#5463](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/5463) (24 Dec 2026, `bug`): when several
seekers send through the same referrer's personal link at once, `POST /api/company-referrals` answers **400** with
`{"error":"Something went wrong on our side. Please try again in a moment."}` and no request is created.

What the issue measured:
- Real MySQL 8, `--repeat-each` with `--workers=4`, each copy signing in a fresh seeker and sending through the
  same referrer's personal link: **4 of 120 copies failed** this way (2/20, 0/20, 2/40, 0/40).
- With CI's own setting (`workers: 1`) the test passed 10 of 10; CI never runs two copies at once.
- One failure also had a `503 POST /api/profile/resume-autofill`.
- The driver error itself was not captured: the one rerun with the server log recorded passed 40 of 40.

Why the answer is wrong in code:
- The create route (`server/privateReferralRoutes.ts:1081`) ends in one generic catch
  (`server/privateReferralRoutes.ts:1269`): it answers **400** whenever the error message matches
  `/credit|document|link|company domain|employer behind|submission key|opening/i`, else 500. A raw database driver
  message (`Failed query: … params: …`) can match that regex on a table or column word, so a database failure is
  answered as a **client** error.
- The response wrapper (`server/privateReferralRoutes.ts:338-346`) then substitutes `GENERIC_SERVER_ERROR`
  (`server/privateReferralRoutes.ts:309`) whenever `isDriverErrorMessage` (`server/privateReferralRoutes.ts:306`)
  matches, so the person reads "Something went wrong on our side. Please try again in a moment." with a 400.
- `createCompanyReferralRequest` (`server/db.ts:3171`) runs `realDb.transaction(tx => runCompanyReferralRequestTx(…))`
  (`server/db.ts:3183`) with **no deadlock or lock-wait retry**. Other money paths already retry a rolled-back
  transaction: `server/feedbackStatusStore.ts:58-60,99`, `server/openToReferralsReferrerService.ts:121-129`,
  `server/reachStore.ts:62,194`, `server/groupPlanSendStore.ts:51`.
- A 400 tells the composer and any agent that the request itself was wrong, so neither knows a retry may succeed.

**The person's moment (D-454).** A seeker has just written their note and pressed Send on a personal link. They
fear losing their work or being told they did something wrong. They expect either a sent request or an honest
"try again" that works.

**The principle.** Honest recovery and no silent failure (AGENTS.md): a transient database conflict is retried
where it happens, and a failure that remains is a 5xx the client may retry, never a 400 blaming the person.

## What to build (`owns`)

**`server/db.ts`: retry the create transaction on a rolled-back conflict.**
- Wrap the `realDb.transaction(tx => runCompanyReferralRequestTx(…))` call in a bounded retry (one retry after
  the first attempt) only for a MySQL deadlock or lock-wait timeout (`ER_LOCK_DEADLOCK` / errno 1213,
  `ER_LOCK_WAIT_TIMEOUT` / errno 1205), matching the existing helpers' shape.
- A deadlock or lock-wait timeout rolls the whole transaction back, so the retry re-reads committed state and
  cannot double-create: the idempotency key and the wallet lock still decide a replay.
- Any other error propagates unchanged; no retry on validation, cap, price or idempotency refusals.

**`server/privateReferralRoutes.ts`: a driver failure is never a 400.**
- In the create route's generic catch (`:1269`), a driver error message (`isDriverErrorMessage`) answers **503**
  (or 500) with `GENERIC_SERVER_ERROR`, never 400, whatever words the SQL text contains.
- Keep the existing typed refusals (409/402/400) and their bodies unchanged.
- Keep the `res.json` wrapper withholding raw driver text.

**Tests (red-first).**
- `server/companyReferralSelectedCompany.test.ts` (or a new focused `server/privateReferralRoutes.createError.test.ts`):
  a create that throws a driver error whose text matches the old 400 regex (for example a `Failed query:` naming
  `document` or `credit`) answers 5xx with `GENERIC_SERVER_ERROR`, not 400.
- `server/db.blockDelivery.test.ts` or a new focused `server/db.createDeadlockRetry.test.ts`: a transaction that
  throws `ER_LOCK_DEADLOCK` once and then succeeds creates exactly one request; a second deadlock propagates; a
  non-deadlock error is not retried.
- A concurrent create test (two sends through one personal link) that reproduces the conflict against real MySQL
  where the local database is available, or a deterministic transaction test that names the driver error.

**This packet**, **`docs/plans/tasks/1469-ASK-concurrent-send-deadlock.json`** and
**`docs/plans/assignments.json`:** status and evidence only.

**Not in scope:**
- no change to pricing, credits, refunds, the idempotency contract, caps, routing or delivery;
- no new switch, environment key, schema, migration or dependency;
- no change to login, identity, privacy text or legal text.

## Acceptance

- Red-first tests fail before the change and pass after; `pnpm check`, the design-token audit, migration lint,
  deploy-trigger check and `pnpm build` pass; required CI green on the exact head (D-082).
- A create that fails with a driver error answers 5xx with `GENERIC_SERVER_ERROR`, never 400.
- A deadlock or lock-wait timeout on the create transaction retries once and succeeds with exactly one request;
  a second failure propagates as 5xx.
- The concurrent personal-link send (four workers, real MySQL where available) creates every request or answers a
  retryable 5xx, never a 400 "Something went wrong".
- No price, money, login, identity, privacy, legal-text, schema, migration, switch, environment key or dependency
  change.

## Status

- ASK-concurrent-send-deadlock: in progress — new-provider-11/deepseek/deepseek-v4.1-flash-1214-fre · 3090 — 2026-12-25 — branch agent/queue/ask-concurrent-send-deadlock.
- ASK-concurrent-send-deadlock: takeover — new-provider-18/deepseekv4.1-flash-1214 · f199 — 2026-12-26 — branch agent/queue/ask-concurrent-send-deadlock. The fix and red-first tests were already on the branch (`2bf030e1d` red, `4dfc48a16` fix): `withCreateLockRetry` in `server/db.ts` retries `createCompanyReferralRequest`'s transaction once on `ER_LOCK_DEADLOCK`/1213 or `ER_LOCK_WAIT_TIMEOUT`/1205 and propagates any other error; `server/privateReferralRoutes.ts` answers a driver error with 503 `GENERIC_SERVER_ERROR` instead of 400. Focused `server/companyReferralSelectedCompany.test.ts` + `server/db.blockDelivery.test.ts` 35/35; `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass; full local vitest 33,090 passed / 70 skipped with 7 known local-only/load flakes (3 macOS script tests fail on this host; 2 re-run files pass 88/88 alone). Merged main `5f343939e` into the branch. No price, money, login, identity, privacy, legal-text, schema, migration, switch, environment key or dependency change.
- ASK-concurrent-send-deadlock: done — 932e18554 — new-provider-20/deepseekv4.1-flash-1214 · 8deb — 2026-12-26 — landed PR #5676: merged origin/main `ab87ecbee` into the branch at `932e18554`; focused `server/companyReferralSelectedCompany.test.ts` + `server/db.blockDelivery.test.ts` 35/35; design-token audit, migration lint, deploy-trigger check and scope-check pass; required CI on the exact head and live readback recorded in the `--report landed` note.
