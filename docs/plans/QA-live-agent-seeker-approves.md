# QA-live-agent-seeker-approves: the live agent journey stops at `seeker-approves` with HTTP 409 and discards the reason

**Registration only · 30 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-970000.md) · `agent/queue/qa-live-agent-seeker-approves` · no dependencies. Implementation needs a separate assignment.

**Human:** The owner and every agent rely on the manual Live QA agent run (`mode=agent`, `scripts/live-qa-agent.mjs`) to prove the real acting-agent path on `https://skipwait.me`: OAuth/MCP connect, a pending `propose_ask`, the demo seeker approving at `/approve`, the queue label, the free-allowance debit, decline, revoke-mid-flight and auto-send. Today the run proves `mcp-tools` and then stops at `seeker-approves: FAIL — HTTP 409, approval ?`; the step line throws away the server's `error`/`code`, so nobody can tell whether the card's cost, an open-request slot cap, or an `AgentSendRefusal` refused the approval, and every later proof step has been unrun since 27 Dec 2026.

## Evidence (30 Dec 2026; origin/main `112bbd49fb`; live API `836c36f848`, web `bfab83f53b`; run 52793374202 read)

- **Live run 52793374202 (`live-qa.yml`, `mode=agent`, dispatched 30 Dec 2026 16:37 UTC).** The job log reads `mcp-tools: ok — tools 10`, then `seeker-approves: FAIL — HTTP 409, approval ?`, `journey stopped: step failed: seeker-approves`, and the summary table has `| seeker-approves | FAIL | HTTP 409, approval ? |`. This run was dispatched to prove `AGENT-MCP-read-tools` (`mcp-tools` passed with ten tools) and stopped at the pre-existing approval step.
- **The same stop is recorded since 27 Dec 2026.** `docs/plans/AGENT-ACT-resume-autofill.md:252` records run `51994466600` passing its own steps and then stopping at "the later unrelated pre-existing `seeker-approves` step (HTTP 409)". No row in `docs/plans/rows/` names `seeker-approves`, `scripts/live-qa-agent.mjs` or `scripts/liveQaAgent.mjs` except `1554-AGENT-ACT-resume-autofill.json` (done; lists the scripts as owned paths).
- **The step discards the 409 reason.** `scripts/live-qa-agent.mjs:333-339` clicks **Send referral** on the card, waits for `POST /api/assistants/approvals/<id>/decision`, passes the response to `decisionApproval`, and calls `requireStep("seeker-approves", Boolean(decision1?.requestId), \`HTTP ${decision1Response.status()}, approval ${decision1?.id ?? "?"}\`)`. `scripts/liveQaAgent.mjs:52-58` `decisionApproval` returns null unless the status is 200 and `body.approval.status` is `approved`, so the 409 body (`error`, `code`, `cost`, `slots`) is never shown or stored.
- **The 409 answers the decision route can give.** `server/assistantRoutes.ts:251-282`:
  - an approve whose `expectedCost` is missing or differs from the fresh cost answers `409 { error, code: "cost_changed", cost }` (`:252-258`);
  - `OpenAskSlotCapError` answers `409 { error, code, slots }` (`:273-274`);
  - `AgentSendRefusal` maps `grant` to 403, `limit` to 429, `needs_referrals` to 402 and every other code to 409 (`:276-279`).
  `server/agentSendApproval.ts:34` lists the refusal codes (`grant`, `limit`, `cost`, `company`, `resume`, `needs_referrals`, `cost_changed`, `payment`); `:119-141` throws `company` for a missing or non-listed company, `cost` when the stored `creditCount` differs from the fresh quote, `limit` over the per-request ceiling, and `payment` when `AGENT_PAYMENT_GRANTS_ENABLED` is on and the paid-spend quote is unavailable.
- **What the stop hides.** `scripts/live-qa-agent.mjs:340-506` performs every proof after approval: `request-created`, the demo referrer `/queue` label **Sent via the seeker's assistant**, one keyed free-allowance debit across an approval retry, decline, revoke-mid-flight, opt-in auto-send within the grant's limits, and `free-wallet-after`. Because the journey stops at `seeker-approves`, none of those steps has run live since at least 27 Dec 2026. The `finally` cleanup still runs for the approval it created.
- **Tests today.** `scripts/liveQaAgent.test.ts:69-74` pins `REQUIRED_MCP_TOOLS` (the ten names) and tests `decisionApproval` through helper fixtures; it does not pin that a failed decision records the server's `error`/`code`. No test or live run since 27 Dec 2026 reaches `request-created`.
- **Not covered** (30 Dec 2026, origin/main `112bbd49fb`; `docs/plans/rows/`, `docs/decisions/` and open pull requests checked): the only row naming the live agent script is `1554-AGENT-ACT-resume-autofill` (done, 27 Dec 2026; added the resume-autofill steps and recorded the pre-existing 409 in its packet); open agent PRs `#7232`, `#7231`, `#7223` and `#7220` add REST routes and touch neither the live agent scripts nor the approval decision route; `#7230` is the owner-batch docs PR.

## What to build (`owns`)

`scripts/live-qa-agent.mjs`, `scripts/liveQaAgent.mjs`, `scripts/liveQaAgent.test.ts`, `server/assistantRoutes.ts`, `server/agentSendApproval.ts`, this packet and its row file.

- **Record the refusal, never the body.** Add a pure helper in `scripts/liveQaAgent.mjs` (for example `decisionFailure(response)` or an optional detail returned beside `decisionApproval`) that turns a non-200 decision response into a short redacted sentence naming the HTTP status and the server's `error`/`code` (for example `HTTP 409 cost_changed` or `HTTP 409 open_request_slot_cap`), never a token, cookie, email, job link, note text or raw body dump. Use it at `scripts/live-qa-agent.mjs:339` for the `seeker-approves` step detail and summary row. Pin it in `scripts/liveQaAgent.test.ts`: 200 approved, 200 wrong status, 409 with `code` and `error`, 409 without `code`, 500 with HTML, non-JSON body, and a test that private fields in the body are not echoed.
- **Make the sandbox approval pass.** Reproduce the 409 in a `mode=agent` run with the new detail, then fix its cause:
  - when the refusal is a fixture or state problem (for example stale pending approvals or open-request slots on the D-393 demo seeker, or the `/approve` card sending a missing or stale `expectedCost`), correct the sandbox/UI setup or cleanup within the owned files;
  - when the server refuses a valid approval wrongly, fix the refusal in `server/assistantRoutes.ts` or `server/agentSendApproval.ts` with a focused red-first unit test, keeping the real approval, spending and grant rules unchanged.
  The row is done only when a live `mode=agent` run passes `seeker-approves` and reaches the later steps, or the packet records the exact step blocked on an owner credential/state with its evidence.
- **No weakening of the journey.** Keep every existing proof step, the D-393 demo-only accounts, the sandbox replenishment, cleanup and redaction rules; do not skip the real `/approve` click, replace it with a direct API call, relax the 409 checks or change production money, approval, grant or identity rules.

## Not in scope

The ten-tool MCP list (`AGENT-MCP-read-tools`), the other live QA modes, the `/approve` page design beyond the cost/body it sends, real approval, spending, grant or identity rules, D-393 sandbox replenishment policy, cleanup of accounts outside the run's own rows, schema, migration, switch, environment key, dependency, price, money, login rule, privacy, legal text or ranking order.

## Acceptance

- `scripts/liveQaAgent.test.ts` red first: a failed approval decision detail names the HTTP status and `code`/`error`, never private body fields; existing helper pins stay green.
- `pnpm check`, design-token-audit, lint-deploy-migrations, check-deploy-triggers and `pnpm build` pass on the branch merged with `origin/main`.
- After merge and deploy: a manual `live-qa.yml` `mode=agent` run passes `seeker-approves` and reaches the later proof steps, or the packet records the exact blocked step and its evidence.

## Status

- QA-live-agent-seeker-approves: in progress — DeepSeek · a1ef — 2026-12-30 — branch agent/queue/qa-live-agent-seeker-approves — `decisionFailure` names the HTTP status and server `code`/`error` of a failed decision (redacted, never other body fields) and `seeker-approves` uses it; `scripts/liveQaAgent.test.ts` 14/14 pass. Unverified: live `mode=agent` run to read the 409 code and fix its cause.
