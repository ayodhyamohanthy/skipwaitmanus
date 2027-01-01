# ADMIN-alert-seat-follows-config: operational alert copies keep going to admin@skipwait.me after the administrator seat moves

**Registration only · 2 Jan 2027 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-2027010260000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000042603.md) · `agent/queue/admin-alert-seat-follows-config` · no dependencies. Implementation needs a separate assignment.

**Human:** The owner hands the delegable administrator seat to another mailbox by changing `SKIPWAIT_ADMIN_EMAIL` alone (D-400's promised one-value handover). Admin sign-in follows the new seat, but every operational alert copy — the D-065 daily money check, the D-018 daily ops check, error alerts and billing review envelopes — still goes to the hardcoded `admin@skipwait.me`. The new administrator receives no money/ops/error/billing-review copy, and the old mailbox keeps receiving them, including money check lines with ids and amounts.

## Evidence (2 Jan 2027; origin/main `1df2aea7d1`; server code and tests read)

- **The rule (FOUNDER-LOCKED, owner, Nov 25 2026, D-400; AGENTS.md "Super administrator rule").** "`ayodhya@skipwait.me` is the founder and the permanent super administrator... `admin@skipwait.me` is the administrator: the one delegable seat, named by `SKIPWAIT_ADMIN_EMAIL` and handed over by changing that value alone." "Operational alerts go to both addresses: the founder as primary, the administrator as a copy." `server/_core/adminIdentity.ts:5-6`: "Handing the seat to someone else is a change to that one value."
- **One source, no alert callers.** `server/_core/adminIdentity.ts:21-24` exports `administratorEmails(configured = process.env.SKIPWAIT_ADMIN_EMAIL)`; `isAdministratorEmail` uses it for sign-in and the admin role (`server/db.ts:521,707`; `server/identityLinkStore.ts:70`). `administratorEmails` has no production caller outside `adminIdentity.ts` itself (`server`, `shared`, `client/src`, `scripts` searched).
- **The hardcoded administrator copies (each sends its primary to the founder, so only the copy is wrong today):**
  - `server/errorAlerting.ts:12` `export const ADMIN_MAILBOX_COPY_RECIPIENT = "admin@skipwait.me"`, sent in the copy loop at `:24` beside `ADMIN_ALERT_COPY_RECIPIENT`.
  - `server/dailyOpsCheck.ts:25` `const ADMIN_COPY_EMAIL = "admin@skipwait.me"; // D-400`, sent at `:147` (`sendOpsEmail` primary to `OWNER_EMAIL` at `:146`).
  - `server/dailyMoneyCheck.ts:72,896` `MONEY_CHECK_RECIPIENT = "ayodhya@skipwait.me"` primary and the copy list `["ayodhya@mail.instinct.com", "admin@skipwait.me"]` at `:896` (`sendMoneyCheckEmail`).
  - `server/billingReviewOutbox.ts:12,87-92` the stored envelope's `to` is a union of literal tuples `["ayodhya@skipwait.me", "admin@skipwait.me"]` or `["ayodhya@skipwait.me"]`; `reviewEnvelope` builds `to: ["ayodhya@skipwait.me", "admin@skipwait.me"]` — a new administrator address cannot be written into the envelope without changing the schema.
- **What happens on a handover (by code reading).** Setting `SKIPWAIT_ADMIN_EMAIL` to another mailbox moves the administrator sign-in seat but the error alert, daily ops check, daily money check and billing review outbox copies keep going to `admin@skipwait.me`; the new administrator receives no copy of money/ops findings, error alerts or billing reviews. The money check email lists ids, amounts and currencies (`server/dailyMoneyCheck.ts:2129`).
- **Not covered.** No row, packet, decision or open PR names the alert copies or `SKIPWAIT_ADMIN_EMAIL`; `ADMIN-email-switch` (done, D-400) built `adminIdentity` and the copies when `admin@skipwait.me` was the seat; the rows that mention `admin@skipwait.me` (ADMIN-baseline-subscriber-scope, etc.) concern other subjects; no open PR touches `errorAlerting.ts`, `dailyOpsCheck.ts`, `dailyMoneyCheck.ts` or `billingReviewOutbox.ts`.

## What to build (`owns`)

`server/_core/adminIdentity.ts` (the shared recipient helper), `server/errorAlerting.ts`, `server/dailyOpsCheck.ts`, `server/dailyMoneyCheck.ts`, `server/billingReviewOutbox.ts`, `server/adminAlertRecipients.test.ts` (new), `server/errorAlerting.test.ts`, `server/dailyOpsCheck.test.ts`, `server/dailyMoneyCheck.test.ts`, `server/billingReviewOutbox.test.ts`, this packet and its row file `docs/plans/rows/20270102600000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000042603-ADMIN-alert-seat-follows-config.json`.

- **One helper derived from the seat.** Export a recipient function (from `server/_core/adminIdentity.ts` or a small helper in `server/`) returning the founder primary `ayodhya@skipwait.me` plus every administrator seat from `administratorEmails()` (today `admin@skipwait.me`; on handover the configured `SKIPWAIT_ADMIN_EMAIL`), de-duplicated and never the founder twice. `errorAlerting.ts`, `dailyOpsCheck.ts`, `dailyMoneyCheck.ts` and `billingReviewOutbox.ts` send their administrator copy(s) to that list instead of the literal `admin@skipwait.me`; the owner copy (`ayodhya@mail.instinct.com`) and the founder primary stay unchanged.
- **Billing review envelope.** Validate the stored envelope `to` against the helper's administrator addresses while still accepting the legacy literal `admin@skipwait.me` tuple and the founder-only tuple, so pre-change envelopes remain readable; `reviewEnvelope` builds `to` from the helper. No schema or migration change.
- **Keep today's behaviour.** With `SKIPWAIT_ADMIN_EMAIL` unset or `admin@skipwait.me`, the recipients are exactly today's; best-effort copy failures still never fail the primary; the founder primary stays fixed in code (`FOUNDER_SUPER_ADMIN_EMAIL`) and is never configurable; who may sign in as administrator does not change.
- **Red-first tests.** `server/adminAlertRecipients.test.ts` (new) pins: unset and `admin@skipwait.me` yield today's copies; `SKIPWAIT_ADMIN_EMAIL=new-admin@example.test` makes every alert path's administrator copy that address and not `admin@skipwait.me` (error alert, ops email, money check email, billing review envelope), founder primary unchanged, no duplicate when the seat is the founder; the existing alert/check tests keep their pins green.

**Not in scope:** prices, plans, money rules, refund logic, the money/ops check findings themselves, login rule, founder protection, admin sign-in/role logic, identity, privacy, legal text, ranking order, client UI, any schema, migration, switch or environment key.

## 10/10 precheck

- **Any handover:** changing only `SKIPWAIT_ADMIN_EMAIL` makes every operational alert copy reach the new administrator and stop reaching the old mailbox; today's configuration is unchanged.
- **Trust and truth (D-153):** the alert's recipient list matches the seat D-400 names; no email is sent to a mailbox that no longer administers.
- **No new cost or risk:** no new service, dependency, switch or schema; founder primary and admin sign-in logic untouched.

## Acceptance

- Red first: `server/adminAlertRecipients.test.ts` fails before the change (configured seat ignored) and passes after; focused `errorAlerting`, `dailyOpsCheck`, `dailyMoneyCheck`, `billingReviewOutbox` suites stay green.
- `pnpm check`, `pnpm build` and required CI green on the exact head (D-082).
- No schema, migration, route, switch, environment key, dependency, price, money rule (other than recipient), login, identity, privacy, legal-text or ranking-order change.

## Sources

- Code on origin/main `1df2aea7d1`: `server/_core/adminIdentity.ts:5-6,21-30`; `server/errorAlerting.ts:12,24`; `server/dailyOpsCheck.ts:25,144-154`; `server/dailyMoneyCheck.ts:72,892-905,2129`; `server/billingReviewOutbox.ts:12,87-92`; `server/db.ts:521,707`; `server/identityLinkStore.ts:70`.
- Decisions: D-400, D-030, D-065, D-018, D-153, D-437, D-434, D-200, D-085, D-515.

## Status

- ADMIN-alert-seat-follows-config: in progress — DeepSeek V4.1 Flash 1214 · a2c9 — 2027-01-02 — branch agent/queue/admin-alert-seat-follows-config
- ADMIN-alert-seat-follows-config: built — DeepSeek V4.1 Flash 1214 · a2c9 — 2027-01-02 — branch agent/queue/admin-alert-seat-follows-config — `server/_core/adminIdentity.ts` gains `DEFAULT_ADMINISTRATOR_EMAIL`, `administratorCopyRecipients(configured = SKIPWAIT_ADMIN_EMAIL)` (the configured seat, or `admin@skipwait.me` when unset; never the founder) and `operationalAlertRecipients` (founder primary first, de-duplicated); `errorAlerting.ts`, `dailyOpsCheck.ts` and `dailyMoneyCheck.ts` send their administrator copy to `administratorCopyRecipients()` instead of the literal `admin@skipwait.me` (owner copy and founder primary unchanged); `billingReviewOutbox.ts` `reviewEnvelope` builds `to` from `operationalAlertRecipients()` and `envelopeSchema` validates `to` via `validReviewEnvelopeRecipients` (founder-only and legacy literal `admin@skipwait.me` tuples still accepted); red-first `server/adminAlertRecipients.test.ts` failed 5 of 6 before (missing helpers; billing envelope still `admin@skipwait.me`) and passes 6/6 after (handed-over `new-admin@example.test` receives the error alert, daily ops, daily money check and billing review copies and `admin@skipwait.me` does not; unset/default keep today's copies; founder never copied twice); focused `adminAlertRecipients` + `errorAlerting` + `dailyOpsCheck` + `dailyMoneyCheck` + `billingReviewOutbox` 5 files 203 passed 1 skipped (Node 22.21.1); `tsc --noEmit` 0, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs` and `pnpm build` pass on the branch merged with origin/main `46044d39c7`; required CI on the exact head and a live alert readback remain unverified (no live handover run).
- ADMIN-alert-seat-follows-config: todo — registered by CEO review (D-085, D-515 stand-in) on origin/main `1df2aea7d1`, 2 Jan 2027; packet and row only, no runtime change yet.
