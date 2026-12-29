# FLAGS-stale-comments: 17 files still tell readers released switches are off

**Registration only · 29 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-22000.md) · `agent/queue/flags-stale-comments` · no dependencies. Implementation needs a separate assignment.

**Human:** A session or the owner reading the source of a released final-version feature is told it is dark — "off in production", "stays false until release", "off until QA", "no env value enables it" — while `wrangler.jsonc` and `.github/workflows/deploy-pages.yml` resolve the switch on. Two files even contradict their own constant two lines below.

## Evidence (29 Dec 2026, origin/main `da417ab1fb`; code and config read; open pull requests checked)

- **No dark switch — the recount.** On main `da417ab1fb` (157 commits after §5.26's `0a090fef7e`, 22 after §5.27's `2d2317cc28`) every `= false` constant, every `wrangler.jsonc` `"false"` var, every `deploy-pages.yml` `"false"` build env, every `*_ENABLED`/`ENABLE` env name read in code and every client `VITE_*` flag still has a finishing row or a recorded deliberate-off decision; no switch file changed in the range (`wrangler.jsonc`, `.env.example`, `deploy-pages.yml`, `server/billingSettings.ts`, `shared/runtimeFlag.ts`, `shared/flagReport.ts`, `server/flagsRoute.ts`, `shared/clientRouteFlags.ts`, `client/index.html` diff empty).
- **20 stale comment sites across 17 files:**
  - `shared/planFamily.ts:93-100` — "behind FREE_CREDITS_REQUIRE_CARD_VALIDATION, which is off in production (.env.example sets it false; wrangler.jsonc leaves it unset), so no card is required today" — `wrangler.jsonc:121` is `"true"` since `RELEASE-nine-switches` (`2dee7b0a9`), `shared/planFamily.ts:102` is `FREE_ALLOWANCE_REQUIRES_VERIFIED_CARD = true`, and `shared/moneyCopy.ts:28` renders "with a verified card".
  - `shared/moneyCopy.ts:27` — "the free allowance; the card condition is off in production" — same switch on (D-1259 records the live copy read).
  - `server/_core/index.ts:290` — "Coach stays dark (REASONS_COACH_ENABLED = false) and unfunded; no env value enables it" — `wrangler.jsonc:117` sets `REASONS_COACH_ENABLED: "true"` (forwarded by `src/worker.ts:18`); the web surface stays hidden only by `VITE_REASONS_COACH_ENABLED: "false"` (`deploy-pages.yml:191`).
  - `server/_core/index.ts:360` — "device push routes stay behind WEB_PUSH_ENABLED=false" — `wrangler.jsonc:116` `"true"`, `deploy-pages.yml:185` `VITE_WEB_PUSH_ENABLED: "true"`.
  - `server/_core/index.ts:418` — "behind REQUEST_SHARING_ENABLED=false until release" — `shared/requestSharing.ts:4` is `true`.
  - `server/_core/index.ts:438` — "behind PRE_ACCEPT_QUESTION_ENABLED=false" — `shared/preAcceptQuestion.ts:7` is `true`.
  - `server/boardDiscovery.ts:502` — "the activation switch stays off in shared/boardDiscovery.ts" — `shared/boardDiscovery.ts:10` is `BOARD_DISCOVERY_ENABLED = true`.
  - `server/jobDescriptionRoutes.ts:4` — "The source switch stays off until its separate release row" — `shared/jobDescription.ts:6` is `JOB_FULL_DESCRIPTION_ENABLED = true`.
  - `server/jobExplorerRoutes.ts:1` — "The source switch stays off until its separate release" — `shared/jobsResults.ts:18` is `JOBS_RESULTS_V2 = true`.
  - `client/src/components/auth/DeviceAutoPrompt.tsx:18` — "the switch stays off until release" — `shared/deviceAutoPrompt.ts:4` is `DEVICE_AUTO_PROMPT_ENABLED = true`.
  - `client/src/components/requests/PreAcceptQuestionPanel.tsx:4-5` — "The switch PRE_ACCEPT_QUESTION_ENABLED stays false until CLARIFY-release" — `shared/preAcceptQuestion.ts:7` is `true`.
  - `shared/companyResponseSignal.ts:1` — "flag company_response_signal, off until QA" — `wrangler.jsonc:128` `COMPANY_RESPONSE_SIGNAL_ENABLED: "true"`, `deploy-pages.yml:174` `VITE_COMPANY_RESPONSE_SIGNAL: "true"`.
  - `server/companyDirectoryRoutes.ts:64` — "Flag company_response_signal (D-097): off until QA" — same switch on.
  - `shared/shareWinCard.ts:1` — "flag VITE_SHARE_WIN_CARD, off until QA" — `deploy-pages.yml:172` `VITE_SHARE_WIN_CARD: "true"`.
  - `server/agentPaymentGrants.ts:690` — "switch off until release" — `wrangler.jsonc:115` `AGENT_PAYMENT_GRANTS_ENABLED: "true"`.
  - `server/agentSendApproval.ts:52` — "off until the release switch" — same flag on.
  - `client/src/pages/goal/agents/AgentSpendGrantControls.tsx:44` — "which is off until AGENT-PAY-release" — same switch on (`wrangler.jsonc:115`, `deploy-pages.yml:184`).
  - `server/atsReferralProof.ts:3-4` — "dark ... behind ATS_RECEIPT_PROOF_ENABLED (off until ATS-CONFIRM-release)" — `shared/atsReferralProof.ts:7` is `ATS_RECEIPT_PROOF_ENABLED = true`.
  - `client/src/pages/conversation/ChatMoneyGuard.tsx:3-4` — "switch off until release" — `shared/chatMoneyGuard.ts:3` is `CHAT_MONEY_GUARD_ENABLED = true`.
  - `server/_core/passkeyLogin.ts:12` — "in-code constant, off until QA passes (D-097 pattern)" — `:36` is `const PASSKEY_SIGNIN_ENABLED = true`.
- **Prior same-class fixes.** D-12100 added the admin flag reader after "two readers were misled by a comment that restated deployment config" (`shared/flagReport.ts:4-6`); D-1505 corrected seven row notes; D-1259 corrected the free-credit rows. These 20 comment sites were not included.
- **Not covered** (29 Dec 2026; `docs/plans/rows/`, `docs/decisions/`, open pull request files checked): no row, packet, decision or open PR names these comments. `FLAGS-report-defaults` (D-12100) owns `shared/flagReport.ts` and `server/flagsRoute.test.ts` only; open PRs #6437, #4886, #6476 and #6479 touch some of these files but none changes these comments.

## What to build (`owns`)

`shared/planFamily.ts`, `shared/moneyCopy.ts`, `server/_core/index.ts`, `server/boardDiscovery.ts`, `server/jobDescriptionRoutes.ts`, `server/jobExplorerRoutes.ts`, `client/src/components/auth/DeviceAutoPrompt.tsx`, `client/src/components/requests/PreAcceptQuestionPanel.tsx`, `shared/companyResponseSignal.ts`, `server/companyDirectoryRoutes.ts`, `shared/shareWinCard.ts`, `server/agentPaymentGrants.ts`, `server/agentSendApproval.ts`, `client/src/pages/goal/agents/AgentSpendGrantControls.tsx`, `server/atsReferralProof.ts`, `client/src/pages/conversation/ChatMoneyGuard.tsx`, `server/_core/passkeyLogin.ts`, this packet and its row file.

- Update each comment listed above to state the live switch value and where it comes from, for example:
  - `shared/planFamily.ts:93-100`: `FREE_CREDITS_REQUIRE_CARD_VALIDATION` is `"true"` in `wrangler.jsonc:121` since `RELEASE-nine-switches` (`2dee7b0a9`, 23 Dec 2026); `.env.example` keeps false as the rollback; `FREE_ALLOWANCE_REQUIRES_VERIFIED_CARD = true` agrees with it.
  - `shared/moneyCopy.ts:27`: the card condition is on in production.
  - `server/_core/index.ts:290`: the server flag is `REASONS_COACH_ENABLED` `"true"` at `wrangler.jsonc:117`; the web surface is hidden by `VITE_REASONS_COACH_ENABLED: "false"` at `deploy-pages.yml:191`.
  - The same live-value statement for the other 15 files, each naming its switch and config line from the evidence above. Keep wording that is still true ("false is the one-line rollback") where it is accurate.
- Comment-only change: touch no runtime expression, string, value, test contract, switch, config or copy shown to a user.
- Append `FINAL-open-all` §5.28 recording this recount on main `da417ab1fb` and the row (if §5.28 is not already present when the row builds; the next free section number then).

## 10/10 precheck (D-437)

- **Truth (D-153):** every corrected comment states the same value `wrangler.jsonc` / `deploy-pages.yml` / the constant resolves on the commit; no claim is invented.
- **Any reader:** a session or owner reading the file sees the live state without opening the config; a comment-only diff cannot change behaviour.
- **Containment:** no runtime code, config, test contract, money, login, identity, privacy, legal or ranking change.
- **No secret, price, private surface or employer claim** is touched.

## Acceptance

- Each of the 20 comment sites states the live switch value (with the config line it comes from) and no longer claims the released switch is off; `git diff` touches comments/docstrings only (no executable line changed).
- `pnpm check` and the tests for the touched modules stay green on the exact head; required CI on the head merged with main is green (D-082).
- `FINAL-open-all` §5.28 records the recount on `da417ab1fb` and the row.
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking change.

## Sources

- Code and config on origin/main `da417ab1fb`: the 20 sites at `shared/planFamily.ts:93-100,102`; `shared/moneyCopy.ts:27-28`; `server/_core/index.ts:290,360,418,438`; `server/boardDiscovery.ts:502`; `shared/boardDiscovery.ts:10`; `server/jobDescriptionRoutes.ts:4`; `shared/jobDescription.ts:6`; `server/jobExplorerRoutes.ts:1`; `shared/jobsResults.ts:18`; `client/src/components/auth/DeviceAutoPrompt.tsx:18`; `shared/deviceAutoPrompt.ts:4`; `client/src/components/requests/PreAcceptQuestionPanel.tsx:4-5`; `shared/preAcceptQuestion.ts:7`; `shared/companyResponseSignal.ts:1`; `server/companyDirectoryRoutes.ts:64`; `shared/shareWinCard.ts:1`; `server/agentPaymentGrants.ts:690`; `server/agentSendApproval.ts:52`; `client/src/pages/goal/agents/AgentSpendGrantControls.tsx:44`; `server/atsReferralProof.ts:3-4`; `shared/atsReferralProof.ts:7`; `client/src/pages/conversation/ChatMoneyGuard.tsx:3-4`; `shared/chatMoneyGuard.ts:3`; `server/_core/passkeyLogin.ts:12,33-36`; `wrangler.jsonc:87,111,114-121,123,128,147`; `.github/workflows/deploy-pages.yml:172,174,180,184-185,191,192-193`; `shared/requestSharing.ts:4`; `src/worker.ts:18`.
- Related decisions and rows: D-22000, D-12100, D-1505, D-1259, D-497, D-481, D-153, D-437, D-434, D-200, D-085, D-515; row FLAGS-report-defaults.

## Status

- FLAGS-stale-comments: registered — DeepSeek V4.1 Flash · 439e — 2026-12-29 — branch docs/ceo-review-flags-stale-comments-20261229; decision D-22000.
- FLAGS-stale-comments: in progress — DeepSeek V4.1 Flash · 439e — 2026-12-29 — branch agent/queue/flags-stale-comments.
- FLAGS-stale-comments: done — 0c56003198 — DeepSeek V4.1 Flash · 439e — 2026-12-29 — branch agent/queue/flags-stale-comments. Corrected all 20 stale switch-state comments in the 17 files to the live values (comment-only diff, 26 lines, no executable line changed): `planFamily.ts`/`moneyCopy.ts` card condition on (`FREE_CREDITS_REQUIRE_CARD_VALIDATION` `"true"` `wrangler.jsonc:121`); `server/_core/index.ts` coach server on (`REASONS_COACH_ENABLED` `"true"` `wrangler.jsonc:117`, web hidden by `VITE_REASONS_COACH_ENABLED` `"false"`), `WEB_PUSH_ENABLED`, `REQUEST_SHARING_ENABLED`, `PRE_ACCEPT_QUESTION_ENABLED`; `boardDiscovery.ts`, `jobDescriptionRoutes.ts`, `jobExplorerRoutes.ts` (`JOBS_RESULTS_V2`), `DeviceAutoPrompt.tsx`, `PreAcceptQuestionPanel.tsx`, `companyResponseSignal.ts`, `companyDirectoryRoutes.ts`, `shareWinCard.ts`, `agentPaymentGrants.ts`, `agentSendApproval.ts`, `AgentSpendGrantControls.tsx`, `atsReferralProof.ts` (`ATS_RECEIPT_PROOF_ENABLED`), `ChatMoneyGuard.tsx`, `passkeyLogin.ts` (`PASSKEY_SIGNIN_ENABLED`). Evidence: `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, `pnpm build` pass on the branch merged with latest main; focused vitest 20 files / 786 tests pass; full vitest 35,455 passed / 71 skipped / 7 failed outside this comment-only diff (4 pass alone; 3 are the known macOS script flakes `branchHygiene`/`syncClone`/`syncTidy` that fail on clean main too); required CI on the exact head is the proof of record. Live readback after release follows the deploy.
