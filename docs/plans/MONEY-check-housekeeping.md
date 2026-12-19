# MONEY-check-housekeeping: stop reporting the reviewer demo wallets and the all-zero coverage line (D-707)

| Field | Value |
|---|---|
| Task / tier | `MONEY-check-housekeeping` / Tier 2 |
| Lane / branch | `money-check-housekeeping` / `agent/queue/money-check-housekeeping` |
| Depends on | none |
| Tracked issue | #3465 (open, 19 Dec 2026) |
| Checked | main `461241811`, D-707 |

## Why

The daily money check is the founder's morning signal that no money is out of place. On a clean
day it still sends an email with two kinds of noise, and both make a real finding harder to see
(D-457: never at the cost of what we sell):

- The **two reviewer demo wallets** drift every morning by design: the sandbox demo seeker's free
  bucket is set back to the allowance by the daily sandbox top-up, while only the difference is
  written to the ledger (D-393 (a)). The wallet audit reads every wallet (D-065), so the same
  mismatch is reported every day.
- The **`provider_recon_coverage` line** is a coverage statement, not a fault: on a clean day every
  counter in it is zero, and it still goes into `findings`, so it is counted in the subject
  `skipwait.me daily money check · N finding(s)` and makes the check email.

Live and code facts on `461241811`:

- `server/dailyMoneyCheck.ts:1009` builds `provider_recon_coverage: ${siteLabel}comparing
  Chargebee legacy packs, banded plans and extra-referral invoices; skipped N provider payment(s)
  covering M invoice(s) (U unknown-kind invoice(s), V unusable evidence invoice(s)); P pack row(s)
  lack usable paid evidence; ... S site mismatch(es). ...` and pushes it into `findings`
  unconditionally.
- `server/dailyMoneyCheck.ts` returns without an email only when `findings.length === 0`; the
  subject counts `findings.length`.
- `server/db.ts` `auditWallets` (D-065) reads every wallet in id order —
  `D-065: the daily money check reads every wallet in id order, not the 200-latest admin page` —
  with no exclusion for the reviewer demo accounts (`SANDBOX_SEEKER_EMAIL`,
  `SANDBOX_REFERRER_EMAIL`).
- `server/scheduledJobRunner.ts` `JobRunOutput` is `{ processed, failed, itemFailures?,
  firstError?, skipped? }`; it has no field for an informational line that is neither a failure
  nor a finding.
- Issue #3465 records a pushed branch `money-check-housekeeping` (head `aa43bad6e`, 5 files,
  88 insertions, 14 deletions; 300 commits behind main) with the fix and its tests, but no pull
  request and a branch name that is not a landable shape under D-166.

## What to build (`owns`)

- **`server/scheduledJobRunner.ts`**: add an optional `notes?: string[]` to `JobRunOutput` for
  informational lines a run wants recorded without being counted as failures or findings.
- **`server/dailyMoneyCheck.ts`**: collect `provider_recon_coverage` into a `coverage` list; a line
  whose own counters are all zero rides in `notes`, and a real gap (non-zero skipped payments,
  unknown-kind or unusable evidence invoices, pack or banded rows without usable paid evidence, or a
  site mismatch) stays in `findings`. When findings exist the coverage lines are listed under a
  separate "Coverage (informational, not counted as findings):" line in the email body; on a clean
  day no email is sent. Keep the email's "no names, emails or request content" rule.
- **`server/db.ts`**: exclude the two reviewer demo wallets (`SANDBOX_SEEKER_EMAIL`,
  `SANDBOX_REFERRER_EMAIL`) from `auditWallets`, counting how many wallets were skipped; the admin
  page (`getCreditLedgerAudit`) still shows them.
- **Tests**: `server/dailyMoneyCheck.test.ts` asserts a clean coverage line is a note, not a
  finding, and that no email goes on a clean day; `server/sandboxTopUp.test.ts` and the wallet
  audit suite assert the demo wallets are skipped. Add the assertions red-first.
- **This packet**: Status line and evidence.
- **`docs/plans/assignments.json`**: row state only.

No other files are in this row. No balance, payment, transaction, price, ledger, switch, schema,
migration, environment key, dependency, login-rule, identity, privacy or legal-text change. The
1,267 aged checkouts stay open by the owner's instruction.

## 10/10 precheck (D-437)

- **The founder's morning email** says only what is wrong: a clean day sends no email and its job
  run row still records `processed` and the coverage note; a real finding (a wallet mismatch that
  is not a reviewer demo wallet, or a non-zero coverage gap) still emails with the same subject
  and lists its ids, amounts, currencies and reasons only.
- **Truth:** a coverage line says it is informational and is never counted in the subject; the
  message never claims a clean day went unexamined.
- **No hidden drift:** the skipped demo wallets are counted (`skippedSandboxWallets`) so the admin
  read and the run row show what was left out.
- **Money and privacy:** no balance, payment, price, ledger, consent or legal-text change.

## Acceptance

- Red-first tests for the clean coverage note, the skipped demo wallets and the no-finding day
  fail before the change and pass after; the five affected suites (`dailyMoneyCheck`,
  `dailyMoneyCheck.cardValidation`, `sandboxTopUp`, `scheduledJobRunner`,
  `scheduledJobsContract`) stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `pnpm build` and required exact-head CI
  pass on the branch merged with current `main`.
- After deploy, live readback: the daily money check's run row records the coverage note and no
  `provider_recon_coverage` finding on a clean day; the admin `getCreditLedgerAudit` still shows
  the demo wallets.
- No server switch, schema, migration, environment key, dependency, price, money, login, identity,
  privacy or legal-text change.

## Sources

- Issue #3465 (open, 19 Dec 2026); branch `money-check-housekeeping` (`aa43bad6e`) — reference
  only, not landable under D-166.
- `server/dailyMoneyCheck.ts:1009`; `server/db.ts` `auditWallets` (D-065);
  `server/scheduledJobRunner.ts`; `SANDBOX_SEEKER_EMAIL`, `SANDBOX_REFERRER_EMAIL` (D-393 (a)).
- D-457, D-065, D-393, D-085, D-153, D-166, D-437.

## Status

- MONEY-check-housekeeping: done — cfc4f62a2 — new-provider-12/deepseek/deepseek-v4.1-flash-1214-fre · 8a4b — 2026-12-19 — branch agent/queue/money-check-housekeeping — the daily money check collects `provider_recon_coverage` into `coverage`: a line whose counters are all zero rides in `JobRunOutput.notes` and sends no email, a real gap stays in `findings` and the email lists clean coverage under "Coverage (informational, not counted as findings):"; `getFullCreditLedgerAudit` skips the `SANDBOX_SEEKER_EMAIL`/`SANDBOX_REFERRER_EMAIL` wallets and reports `skippedSandboxWallets`, while `getCreditLedgerAudit` still shows them; red-first tests in `dailyMoneyCheck.test.ts` and `sandboxTopUp.test.ts` plus the five affected suites pass (139); exact-head CI, landing and live readback pending.
