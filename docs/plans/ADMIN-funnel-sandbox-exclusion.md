# ADMIN-funnel-sandbox-exclusion: the admin sign-in-code and activation funnels count the two D-393 sandbox accounts as real sign-ins

| Field | Value |
|---|---|
| Task / tier | `ADMIN-funnel-sandbox-exclusion` / Tier 2 (admin metrics truthfulness) |
| Lane / branch | `admin-funnel-sandbox-exclusion` / `agent/queue/admin-funnel-sandbox-exclusion` |
| Depends on | none |
| Checked | main `cf8a46954`, D-709 |

## Why

`GET /api/admin/flow-health` shows two auth-event funnels on `/admin/flow-health`: the D-490 A3
"Sign-in code step" (`server/signInCodeFunnel.ts`) and the D-054 "Activation funnel"
(`shared/activationFunnel.ts`). Both count auth events written for the two fixed D-393 sandbox
accounts (`seeker@reviewer.skipwait.me`, `referrer@reviewer.skipwait.me`):

- `getReferralFlowHealth` (`server/db.ts:4551-4553`) reads **every** `operationalActivityLogs` row
  whose action is in `SIGN_IN_CODE_ACTIONS` (`auth.work_email_code_sent`,
  `auth.work_email_code_verified`, `auth.seeker_email_code`) for the 30-day window; the select has
  no `actorUserId` column and no sandbox exclusion. `buildSignInCodeFunnel` (`server/signInCodeFunnel.ts:52-61`)
  keys recipients by `plane + emailKey/maskedEmail` and never asks whether the recipient is a
  sandbox account.
- `getReferralFlowHealth` (`server/db.ts:4562-4564`) reads the success `ACTIVATION_SIGN_IN_ACTIONS`
  events for the window without excluding the sandbox accounts. `buildActivationFunnel`
  (`shared/activationFunnel.ts:143`) filters the sandbox seeker out of the request cohort only;
  its sign-in loop (`shared/activationFunnel.ts:149-171`) counts every seeker-plane event. D-644
  added the plane check; it did not add a sandbox check.
- The sandbox paths are live: `shared/sandboxRequests.ts:14-23` fixes the two addresses and the
  one predicate; `server/sandboxEmailTransport.ts:12` has `SANDBOX_EMAIL_TRANSPORT_ENABLED = true`
  (D-516); `server/_core/seekerEmailCode.ts:61,71` records `auth.seeker_email_code` with
  `plane: "seeker"` and admits the sandbox seeker through `sandboxSeekerAdmitted`;
  `server/_core/otpLogin.ts:70-72` records `auth.work_email_code_sent|verified` with
  `plane: "referrer"` for work-email codes. The QA inbox sign-in proof
  (`scripts/liveQaInboxSignin.mjs:32-54`, `scripts/live-qa-inbox-signin.mjs:187,277`) posts the
  production `/api/auth/workos/email-code/send|verify` and `/api/auth/otp/send|verify` endpoints
  at `https://skipwait.me` for both fixed accounts, so its rows sit in the same 30-day auth-event
  window with `emailKey`/`maskedEmail` and `actorUserId`.

Reproduction on `cf8a46954` (pure builders, fixture: one real seeker password sign-in plus one
sandbox seeker email-code verify and one sandbox referrer code verify; one real code send+verify
plus one sandbox code send+verify):

| Builder | Expected (real only) | Actual on main |
|---|---|---|
| `buildActivationFunnel` `sign_in` | 1 | **2** |
| `buildSignInCodeFunnel` `sent` / `verified` / `peopleSent` / `peopleFinished` | 1 / 1 / 1 / 1 | **2 / 2 / 2 / 2** (completion 100%) |

A quiet day with one sandbox QA sign-in shows a phantom signed-in seeker (with no request, so it
also lowers `sign_in → request_sent` conversion) and inflates every code-step figure. D-393 (a)
says a sandbox account is never counted with a real figure; D-593 removed the demo referrer from
the D-018 baseline supply counts for the same reason.

`shared/activationFunnel.test.ts:94` covers only the sandbox request filter and `:165` the D-644
plane rule; `server/signInCodeFunnel.test.ts` has no sandbox case. No open row or open pull
request covers sandbox auth events in these two funnels (board and open PRs checked 19 Dec 2026;
D-644 is merged, D-593 covers the baseline supply counts only).

## What to build (`owns`)

- **`server/funnelSandboxExclusion.ts`** (new pure helper):
  - `SandboxFunnelFilter = { userIds: readonly number[]; emailKeys: readonly string[]; maskedEmails: readonly string[] }`.
  - `buildSandboxFunnelFilter(rows, secret)` takes user rows `{ id, email }`; picks ids with the
    shared `isSandboxAccount(email)` predicate; always computes `emailKeys` (`authEmailKey` when
    `secret` is set) and `maskedEmails` (`maskEmail`) for both fixed `SANDBOX_SEEKER_EMAIL` and
    `SANDBOX_REFERRER_EMAIL`, so an event written before the account row exists is still excluded.
  - `isSandboxFunnelAuthEvent(row, filter)` returns true when `row.actorUserId` is in
    `filter.userIds`, or the parsed metadata `emailKey` is in `filter.emailKeys`, or its
    `maskedEmail` is in `filter.maskedEmails`; malformed JSON never throws and is false unless
    `actorUserId` matches.
  - `withoutSandboxAuthEvents(rows, filter)` returns the remaining rows in order.
- **`server/db.ts`** (`getReferralFlowHealth`, around lines 4537-4577): load the id and email of
  the two fixed sandbox accounts (rows where email is one of `SANDBOX_SEEKER_EMAIL` /
  `SANDBOX_REFERRER_EMAIL`), build the filter with `process.env.JWT_SECRET`; add `actorUserId` to
  the code-events select (`:4552-4554`); pass both the code events and the activation auth events
  through `withoutSandboxAuthEvents` before calling `buildSignInCodeFunnel` and
  `buildActivationFunnel`. Keep `sandboxSeekerId`, the request filters, the four-number funnel,
  the sign-in-code funnel fields and every other block unchanged.
- **`server/funnelSandboxExclusion.test.ts`** (new): red-first helper and builder cases — the
  filter builder selects both fixed ids and omits a real user; includes both fixed emailKeys and
  masked emails even when no user row exists; excludes sandbox events by `actorUserId`, by
  `emailKey` and by `maskedEmail` fallback; keeps a real event with another id/key, null metadata
  and malformed JSON; then the reproduction fixture: before filtering `buildActivationFunnel`
  `sign_in` is 2 and `buildSignInCodeFunnel` is 2/2/2/2, and after filtering they are 1 and
  1/1/1/1 (completion 100%).
- **This packet**: Status line and evidence.
- **`docs/plans/assignments.json`**: row state only.

No other files are in this row. No client/UI copy, API shape, schema, migration, switch,
environment key, dependency, price, money, login, identity, privacy, legal, matching or ranking
change.

## 10/10 precheck (D-437)

- **Truth:** the admin sign-in-code and activation funnels count real accounts only; sandbox QA
  sign-in codes and code verifies never move their counts. D-644 (plane) and this exclusion
  (account) cover both contamination axes.
- **Any admin, desktop or phone:** same funnel fields, labels and panel; only the two auth-event
  inputs become truthful.
- **Edge states:** a sandbox event written before its user row exists is still excluded by
  `emailKey`/`maskedEmail`; real accounts (including accounts on the same company domains) are
  unaffected; malformed metadata is safe; an empty window returns zero/`null` as today.
- **No new cost or risk:** one bounded lookup of two fixed emails and a pure filter over the rows
  already read; no new table, route, switch, provider or dependency.
- **Privacy:** aggregate counts only; the filter is server-side and adds no address, id or event to
  the response.

## Acceptance

- Red-first `server/funnelSandboxExclusion.test.ts` fails on main (activation `sign_in` 2 vs 1,
  code funnel 2/2/2/2 vs 1/1/1/1) and passes after the change; focused
  `shared/activationFunnel.test.ts`, `server/signInCodeFunnel.test.ts` and `server/flowHealth.test.ts`
  stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`,
  `node scripts/check-deploy-triggers.mjs`, `pnpm build` and scope-check pass on the branch merged
  with current `main`.
- Required CI green on the exact head; after deploy an administrator readback of
  `GET /api/admin/flow-health` (signed-in runner or owner) shows the sign-in-code and activation
  funnels unchanged for real accounts and no sandbox sign-in counted.
- No schema, migration, switch, environment key, dependency, price, money, login, identity,
  privacy or legal-text change.

## Sources

- Main `cf8a46954`: `server/db.ts:4537,4551-4554,4562-4564,4576-4577`;
  `shared/activationFunnel.ts:143,149-171`; `server/signInCodeFunnel.ts:35-61`;
  `shared/sandboxRequests.ts:14-23`; `server/sandboxEmailTransport.ts:12`;
  `server/_core/seekerEmailCode.ts:61,71`; `server/_core/otpLogin.ts:70-72`;
  `scripts/liveQaInboxSignin.mjs:32-54`; `scripts/live-qa-inbox-signin.mjs:187,277`;
  `shared/activationFunnel.test.ts:94,165`; `server/signInCodeFunnel.test.ts`;
  fixture run 2026-12-19 (activation `sign_in` 2, code funnel 2/2/2/2).
- D-393 (a) (sandbox never counted), D-516 (sandbox email transport on), D-593 (baseline sandbox
  supply exclusion), D-644 (activation plane filter), D-054, D-490 A3, D-018, D-153, D-437, D-085.

## Status

- ADMIN-funnel-sandbox-exclusion: in progress — DeepSeek V4.1 Flash 1214 · e3ce — 2026-12-19 — branch agent/queue/admin-funnel-sandbox-exclusion.
- Evidence: red-first `server/funnelSandboxExclusion.test.ts` failed before the helper existed (module missing); `server/funnelSandboxExclusion.ts` now builds the sandbox filter from the two fixed accounts' user rows plus both fixed `authEmailKey`/`maskEmail` values (so an event written before the account row exists is still excluded), matches by `actorUserId`, metadata `emailKey` or `maskedEmail` with malformed JSON safe, and filters rows in order; `getReferralFlowHealth` loads the two fixed user rows, selects `actorUserId` on the code events, and passes both the code events and the activation auth events through `withoutSandboxAuthEvents` before `buildSignInCodeFunnel` and `buildActivationFunnel`. Focused `funnelSandboxExclusion`, `activationFunnel`, `signInCodeFunnel` and `flowHealth` suites 31/31 pass; `pnpm check` clean; full gate green.
- Blocked on a main e2e migration-gate defect outside this row's owns: PR #3524's `e2e journeys` job fails in "Base schema, deploy migrations applied twice, drift check" on `0175_ask_reconfirm_email_outbox.sql: ERROR 3141 at line 197: Invalid JSON text in argument 1 to function json_extract` because the base schema pushed from `72ed2805b` includes `askReconfirmEmailOutbox` (the Drizzle model) and the 0175 guard rejects its table collation. The same class as 0162/0174: add `"askReconfirmEmailOutbox"` to `DEPLOY_OWNED_TABLES` in `scripts/e2e-server.mjs` (outside this row's owns) so the migration creates the table. Question for the owner/CEO: should a separate fix row add `askReconfirmEmailOutbox` to `DEPLOY_OWNED_TABLES`?
