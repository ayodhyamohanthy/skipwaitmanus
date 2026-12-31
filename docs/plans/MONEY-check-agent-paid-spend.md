# MONEY-check-agent-paid-spend: the daily money check has no line for the agent paid-spend slice

**Registration only · 31 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-30000000000.md) · `agent/queue/money-check-agent-paid-spend` · no dependencies. Implementation needs a separate assignment.

**Human:** the owner's daily money check is the payments bar (D-065): every wallet against its ledger, one purchase credit per payment, parked refunds, stale checkouts, and one check per money-rule slice as each ships. The agent paid-spend slice is live (`AGENT_PAYMENT_GRANTS_ENABLED` is `"true"` in `wrangler.jsonc:124` and `VITE_AGENT_PAYMENT_GRANTS_ENABLED: "true"` in `.github/workflows/deploy-pages.yml:184`), and it keeps its own durable record — each grant's lifetime `paidReferralsSpent` counter, its `maxReferralsPerGrant` cap and one `agentReferralSpends` row per spend. The daily job reads neither table, so a counter that drifted from its spends, a counter above its own cap, or a charged spend with no request behind it would never reach him.

## Evidence (31 Dec 2026; origin/main `d5a039c4bb4f7613eb7d08de6f3861f13d675863`; code read)

- **The slice is on in production.** `shared/agentPaymentGrants.ts:14` `runtimeFlag("AGENT_PAYMENT_GRANTS_ENABLED", false)`; `wrangler.jsonc:124` `"AGENT_PAYMENT_GRANTS_ENABLED": "true"`; `.github/workflows/deploy-pages.yml:184` `VITE_AGENT_PAYMENT_GRANTS_ENABLED: "true"`. This is a money path a seeker's agent can use, not a build-only switch.
- **Three writes move the counter, all under the grant row's lock.** `server/agentPaymentGrants.ts:263-272` (`admitAgentPaidSpendTx`) increments when the accepted cost is one unit; `:378-396` (`completeDeferredAgentPaidSpendTx`) increments at first visibility for a spend admitted at zero units; `:401-419` (`failAgentPaidSpend`) decrements when a one-unit admitted send fails. Nothing else writes `paidReferralsSpent` (`paymentSettingsFromGrant` only reads it, `:102-140`; `drizzle/schema.ts:2748-2756` records that settings, pause and revoke never reset it).
- **The spend rows are the other side of the arithmetic.** `drizzle/schema.ts:2797-2813` `agentReferralSpends`: `grantId`, `userId`, `units` (`CHECK IN (0,1)`), `status` (`admitted` | `executed` | `failed`), nullable `requestId` with no foreign key, `acceptedCost`, `band`, `failureReason`. `drizzle/schema.ts:2752-2753` holds `maxReferralsPerGrant` and `paidReferralsSpent` on `seekerAgentGrants`.
- **Where each path runs.** Deferred (waiting for coverage): `server/db.ts:4758` `authorizeDeferredAgentPaidSpendTx`, `:4771` `completeDeferredAgentPaidSpendTx`, beside the banded charge at `:4772`. Upfront (seeker-approved send): `server/agentSendApproval.ts:170` admit, `:221` attach the created request id, `:232` release on failure.
- **The daily check reads neither table.** `server/dailyMoneyCheck.ts` and `server/dailyMoneyCheck.test.ts` contain no `seekerAgentGrants` and no `agentReferralSpends` (0 grep matches). The injected slices are listed at `:130-163`, wired at `:1318-1330` and run at `:1368-1500`; the file's own header comment (`:4-21`) lists every check it performs and has no agent line.
- **The wallet side is already covered; the grant side is not.** Every agent charge writes a normal `referral_request` ledger row (`server/db.ts:4772`, `:4774`), so `auditWallets` (`:1338-1345`) catches a missing or doubled ledger row. It cannot see a drifted lifetime counter, a counter above the grant's cap, or an `executed` spend with no request row — a charge with nothing behind it.
- **The shape to copy.** `listBandedMoneyCheckFindings` (`server/dailyMoneyCheck.ts:890`) and `listGroupPlanMoneyCheckFindings` (`:1116`) are optional dependencies (`:159`, `:161`), defaults (`:1324-1325`) and calls beside each other (`:1472-1482`); each pages every matching row by id (`MONEY-check-remaining-page-scans`, D-1255) and keeps the newest `limit` findings (`FINDINGS_PREVIEW_LIMIT`, `:56`).
- **Not covered** (31 Dec 2026; `docs/plans/rows/` — every `MONEY-check-*` row — `docs/decisions/` and every open pull request's changed files checked): `MONEY-check-housekeeping`, `MONEY-check-banded-group-scan`, `MONEY-check-banded-group-review-scans`, `MONEY-check-banded-refund-double-count`, `MONEY-check-included-balance`, `MONEY-check-pickup-scan`, `MONEY-check-unmatched-refund-scan`, `MONEY-check-skippie-readonly-write`, `MONEY-check-billing-site-stamp`, `MONEY-check-ask-cost-reference-shape`, `MONEY-check-remaining-page-scans` and `MONEY-check-status-alert-scan` own other slices; no row, packet or open pull request names a daily-check line for agent grants.

## What to build (`owns`)

`server/dailyMoneyCheck.ts`, `server/dailyMoneyCheck.agent.test.ts` (new), this packet and its row file.

- **`listAgentPaidSpendFindings(nowMs, limit): Promise<string[]>` in `server/dailyMoneyCheck.ts`**, beside `listBandedMoneyCheckFindings` (`:890`) and written in the same style: ids, counts, currencies and reasons only, never a name, address or request text. It emits:
  - `agent_spend_counter_mismatch` — the grant's `paidReferralsSpent` differs from its own spend rows' counted units: `status = 'executed'` plus `status = 'admitted' AND units = 1`. That is the exact arithmetic the three counter writes produce (`:269-271`, `:385-387`, `:411-413` in `server/agentPaymentGrants.ts`), so any other value is a drift.
  - `agent_grant_over_cap` — `paidReferralsSpent` above the grant's own `maxReferralsPerGrant`.
  - `agent_spend_executed_without_request` — an `executed` spend whose `requestId` is null or has no `referralRequests` row.
  - Page every grant by id and every spend by `(grantId, createdAt, id)` in `MONEY_CHECK_BATCH` pages, throwing if a page does not move past the previous id (`MONEY-check-remaining-page-scans`, D-1255); keep the newest `limit` findings; skip `revokedAt`-only concerns (a grant stays reconcilable after revoke, because its historical spends still count).
  - Inject as `listAgentPaidSpendFindings?: (nowMs: number, limit: number) => Promise<string[]>` (`:159-161` area), wire the default (`:1324-1325` area) and call it beside the banded and Group Plan blocks (`:1472-1482`) with `FINDINGS_PREVIEW_LIMIT`.
  - Add one line to the header check list (`:4-21`) naming the agent paid-spend slice.
- **`server/dailyMoneyCheck.agent.test.ts` (new)** — beside `server/dailyMoneyCheck.banded.test.ts` and `server/dailyMoneyCheck.group.test.ts`: a clean fixture yields no finding; a grant whose counter is one above its spends yields `agent_spend_counter_mismatch`; a counter above `maxReferralsPerGrant` yields `agent_grant_over_cap`; an executed spend with a null `requestId` and one whose `requestId` has no request row each yield `agent_spend_executed_without_request`; a deferred `admitted` spend with `units = 0` yields nothing; a grant with more spends than one batch is still reconciled; and the seeded rows are byte-identical after the run (read-only).

**Not in scope:** `server/agentPaymentGrants.ts`, `server/agentSendApproval.ts`, `server/db.ts` and `drizzle/schema.ts` (the guard, the counter and the tables stay as they are); any finding for consent, band or scope settings a seeker may legitimately change after a spend (`allowPaidBalanceSpend`, `paymentScopes`, `allowedBands` are current settings, not history); the grant routes and `/agents` UI; the `/admin/money-check` page; schema, migration, switch, environment key, dependency, price, money rule, login, identity, privacy, legal text or ranking order.

## Red-first check (fails before the change)

`server/dailyMoneyCheck.agent.test.ts` fails on main before the change: the run's findings contain no agent line at all (the function and its dependency do not exist), so the counter-mismatch, over-cap and executed-without-request assertions fail; they pass once the slice is added and wired. The existing `server/dailyMoneyCheck*.test.ts` suites stay green.

## 10/10 precheck (D-437)

- **The owner on desk and phone:** the agent slice's drift arrives in the same daily email as every other money finding, in the same wording, so he reads one message, not a second surface.
- **Truth (D-153):** each finding states a fact and its ids; no number is estimated, and a clean run still says nothing rather than "0 problems".
- **Privacy:** ids, counts and reason codes only; no name, work email, request text or agent key, matching the job's existing rule.
- **No new cost or risk:** two indexed reads per run (`seekerAgentGrants` by id, `agentReferralSpends` by grant id), no provider call, no write, no switch.

## Acceptance

- The three findings fire on their fixtures and stay silent on a clean database; the deferred `units = 0` case is silent; paging past one batch is reconciled; seeded rows are unchanged after the run.
- The slice is injected, wired and called beside the banded and Group Plan blocks with `FINDINGS_PREVIEW_LIMIT`, and the header check list names it.
- `pnpm check` and required CI on the exact head pass (D-082); no change to `server/agentPaymentGrants.ts`, `server/agentSendApproval.ts`, `server/db.ts`, `drizzle/schema.ts`, the routes, the admin page, any schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal text or ranking order.

## Sources

- Code on origin/main `d5a039c4bb4f7613eb7d08de6f3861f13d675863`: `server/dailyMoneyCheck.ts:4-21`, `:48`, `:56`, `:130-163`, `:890`, `:1116`, `:1318-1330`, `:1338-1345`, `:1468-1482`; `server/agentPaymentGrants.ts:102-140`, `:263-272`, `:332-338`, `:351-376`, `:378-396`, `:401-419`; `server/agentSendApproval.ts:170`, `:221`, `:232`; `server/db.ts:4758`, `:4771-4774`; `drizzle/schema.ts:2748-2756`, `:2797-2813`; `shared/agentPaymentGrants.ts:14`; `wrangler.jsonc:124`; `.github/workflows/deploy-pages.yml:184`.
- Tests: `server/dailyMoneyCheck.banded.test.ts`, `server/dailyMoneyCheck.group.test.ts` (the shape a new suite follows).
- Decisions: D-30000000000, D-065, D-058, D-443, D-475, D-219, D-031, D-200, D-437.

## Status

- MONEY-check-agent-paid-spend: todo — registered by CEO review (D-085, D-515 stand-in — the money and funnel numbers: D-018 panel, D-054 analytics, D-065 money check), 31 Dec 2026, origin/main `d5a039c4bb4f7613eb7d08de6f3861f13d675863`.
- MONEY-check-agent-paid-spend: verification re-sync — DeepSeek V4.1 Flash 1214 · d3ec — 2026-12-31 — PR #7483 (merge `d43bb9ba4`) on the old branch `agent/queue/money-check-agent-paid-spend` is the docs-only registration (decision `D-30000000000`, packet and row only: 3 files added, no runtime or test file); no build has landed: on main `d91496f9b` `server/dailyMoneyCheck.ts` has 0 occurrences of `seekerAgentGrants`/`agentReferralSpends`/`listAgentPaidSpendFindings` and `server/dailyMoneyCheck.agent.test.ts` does not exist, and no open PR builds the row. Remaining acceptance is the full build in this packet; row stays `todo` with fresh carrier `agent/queue/money-check-agent-paid-spend-20261231` (D-986, D-1125).
- MONEY-check-agent-paid-spend: in progress — Claude Code · db76 — 2026-12-31 — branch agent/queue/money-check-agent-paid-spend-20261231
