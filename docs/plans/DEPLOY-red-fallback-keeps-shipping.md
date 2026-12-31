# DEPLOY-red-fallback-keeps-shipping: a shipped Deploy API run is not a failed deploy because its warning job failed

**Registration only · 1 Jan 2027 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-27182818284590452353.md) · `agent/queue/deploy-red-fallback-keeps-shipping` · no dependencies. Implementation needs a separate assignment.

**Human:** production is frozen behind a green main commit. Deploy API run `53010093764` shipped and verified `8d3245d67` (all of resolve-target, release-gate, migrate-db, source-retirement and deploy succeeded; `/api/health/ready` served it), but the run concluded `failure` because the deliberately non-blocking `red-fallback-check` job failed as designed (red CI at `74e131eec` in the gap). `scripts/deployApiCatchUp.mjs` classifies any run whose gate passed and conclusion is not success as `failed-after-gate`, so catch-up run `53014664604` at 18:12:27Z skipped with "the newest Deploy API run failed after its release gate passed; a person looks before any retry", every later catch-up skipped on its cancelled CI head, and the live API stayed on `8d3245d67` while green main run `53011509981` (`c8595b3d1`) completed success at 18:11:33Z and main moved about 20 commits ahead. The alarm job should stay loud; it must not stop automatic deploys.

## Evidence (31 Dec 2026–1 Jan 2027; origin/main `a4f2b937c1421872f820fcc2ecc8ccb2c69d7c37`; code, tests and live GitHub runs read)

- **Non-blocking by design.** `.github/workflows/deploy-api.yml:204-208`: "`red-fallback-check`: a separate non-blocking check. It does not gate release-gate, migrate-db or deploy, so the last-green deployment still finishes; the workflow run conclusion is red with both SHAs in the message". Row 1596 `DEPLOY-red-fallback-loud` (D-1302) built it.
- **Run `53010093764`.** Created 17:39:31Z, head `e40a3d81e`: `resolve-target` success, `release-gate` success, `migrate-db` success, `source-retirement` success, `deploy` success (`RUNTIME CONVERGED: release=8d3245d67…` 17:54:43Z, verified `EXPECTED_SHA=8d3245d67…`), `red-fallback-check` failure ("shipped `8d3245d67` (13 first-parent merges behind main tip `52c94faec`); red CI at `74e131eec`"). Run conclusion `failure`.
- **Classification.** `scripts/deployApiCatchUp.mjs:83-89` `classifyNewestFinished`: not success → if `release-gate` conclusion is success returns `failed-after-gate`, ignoring `deploy` and any warning-only job; `decideApiCatchUp` `:136` skips on `failed-after-gate` (`notice: true, waiting: true`); `readRunState` `:166-174` passes the finished run's conclusion/jobs; `:176-178` finds `liveDeployedAt` via `deploy-api.yml/runs?head_sha=${liveSha}&status=success`, which also misses a shipped run whose conclusion failed on the warning job.
- **Live freeze.** Catch-up `53014664604` 18:12:27Z log: `Deploy API catch-up: skipped: the newest Deploy API run failed after its release gate passed; a person looks before any retry, and one successful dispatch is the look that clears it`. Later catch-ups skipped "CI on <cancelled head> concluded cancelled" (`53014904210`, `53015150995`); no Deploy API run dispatched since 17:39:31Z. `GET https://skipwait.me/api/health/ready` = `8d3245d67…` at 18:35–18:50 UTC while CI `53011509981` (`c8595b3d1`) completed success at 18:11:33Z and main reached `43355300a` (~20 merges).
- **Tests.** `scripts/deployApiCatchUp.test.ts:213-233` (`jobs(gate, deploy)`; `jobs("success","failure")` and `jobs("success","cancelled")` → `failed-after-gate`), `:350-351` (waiting flag). No fixture adds a warning-only job beside a successful deploy.
- **Not covered** (rows, plans, decisions, open issues, open PR files/titles checked): no row, packet, decision, issue or open PR names the `red-fallback-check` / `failed-after-gate` interaction; row 1596 is done; open PR #6523 only changes workflow summaries ("No change to target selection, the release gate, or when anything ships"); no open PR touches `scripts/deployApiCatchUp.mjs`.

## What to build (`owns`)

`scripts/deployApiCatchUp.mjs`, `scripts/deployApiCatchUp.test.ts`, `.github/workflows/deploy-api.yml` only if a job name/marker is recorded there, this packet and its row file.

- **Classify by whether the run shipped.** In `classifyNewestFinished` (`scripts/deployApiCatchUp.mjs:83-89`), name the warning-only job(s) (`red-fallback-check`): a finished run whose `release-gate` passed and whose `deploy` succeeded is a shipped run (a state that lets `decideApiCatchUp` continue) even when `red-fallback-check` failed. Keep `failed-after-gate` when `deploy` (or `migrate-db`, `source-retirement`, `reviewer-reset-preflight`) failed or was cancelled after the gate; keep `refused` for a failed/cancelled gate and `replaced` for a run cancelled before jobs started.
- **Keep the alarm loud.** `red-fallback-check` stays red with its annotation/summary; only the catch-up classification changes.
- **Same conflation where present.** Update `readRunState`'s `gatePassed`/`lastDeployCompletedAt` and the `liveDeployedAt` lookup (`:166-178`) if needed so a shipped-with-warning run is recognised consistently; do not change rollback rules beyond that.
- **Red-first pins** in `scripts/deployApiCatchUp.test.ts`: gate success + deploy success + `red-fallback-check` failure is not `failed-after-gate` and `decideApiCatchUp` proceeds; deploy failure/cancellation after a passed gate and refused gate/replaced stay as today; the real `failed-after-gate` waiting skip still pins.
- **Live acceptance.** After the fix is on main, the next green main CI completion's catch-up must dispatch a Deploy API run with no manual dispatch (or record the one dispatch if an old-script run delays it); that run ships the newest green main commit; `/api/health/ready` moves past `8d3245d67`; record the catch-up and Deploy API run ids, deployed SHA and date; a red main with a >1-merge gap still fails `red-fallback-check` loudly while the deploy ships.

**Not in scope:** target selection, the release gate, journey evidence, making `red-fallback-check` non-red or silent, rollback logic, weakening `failed-after-gate` for a real deploy failure, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal text or ranking order.

## 10/10 precheck (D-437)

- **Any operator, any merge:** a shipped run never stops the next automatic deploy; a genuinely failed deploy after the gate still waits for a person; the red-main alarm stays visible in the run and summary.
- **Truth (D-153):** the classification says what happened — shipped, refused, replaced, or failed after gate.
- **No new cost or risk:** pure classification and test change; no workflow weakening, spend, schema or dependency.

## Acceptance

- Red-first pins fail before and pass after; `scripts/deployApiCatchUp.test.ts`, `pnpm check` and required CI on the exact head pass (D-082).
- Live readback after deploy: a catch-up run after a green main CI completion dispatches Deploy API without manual dispatch; the deploy ships the newest green main commit; `/api/health/ready` commitSha is past `8d3245d67`; `red-fallback-check` still fails loudly on a red main gap; run ids, SHA and date recorded.

## Sources

- Code on origin/main `a4f2b937c1`: `.github/workflows/deploy-api.yml:204-220`; `.github/workflows/deploy-api-catch-up.yml`; `scripts/deployApiCatchUp.mjs:83-89,136,166-178`; `scripts/deployApiCatchUp.test.ts:213-233,350-351`; `scripts/deployFallbackReport.mjs`; `scripts/deployDispatchGuard.mjs`.
- Decisions: D-27182818284590452353, D-541, D-1106, D-1302, D-212, D-520 (4), D-153, D-437, D-434, D-200.
- Live reads 31 Dec 2026–1 Jan 2027: Deploy API runs 53010093764, 53005280383, 53001981540; catch-up runs 53014664604, 53014904210, 53015150995; CI runs 53011509981, 53004670613; `GET /api/health/ready`.

## Status

- DEPLOY-red-fallback-keeps-shipping: todo — registered by CEO review (D-085, D-515 stand-in) on origin/main `a4f2b937c1`, 1 Jan 2027; packet and row only, no runtime change yet.
- DEPLOY-red-fallback-keeps-shipping: in progress — DeepSeek · 9c28 — 2027-01-01 — branch agent/queue/deploy-red-fallback-keeps-shipping
- DEPLOY-red-fallback-keeps-shipping: built — DeepSeek · 9c28 — 2027-01-01 — branch agent/queue/deploy-red-fallback-keeps-shipping — `scripts/deployApiCatchUp.mjs`: `classifyNewestFinished` now returns `shipped-with-warning` when `release-gate` passed, `deploy` succeeded and every failed/cancelled job is warning-only (`red-fallback-check`), so `decideApiCatchUp` continues and dispatches instead of skipping as `failed-after-gate`; real post-gate failures (`deploy`, `migrate-db`, `source-retirement`, `reviewer-reset-preflight`) and `refused`/`replaced` stay as before, and the alarm job itself stays red. `readRunState`'s `liveDeployedAt` lookup also accepts a shipped-with-warning run for the live commit (instead of `status=success` only). Red-first pin in `scripts/deployApiCatchUp.test.ts` failed at `44258ddb5d` (`expected 'failed-after-gate' to be 'shipped-with-warning'`), green after: 68/68; `pnpm check` exit 0 on the branch merged with main `d66abd464d`. Remaining: required CI on the exact head, landing, and the live catch-up acceptance (dispatch after a green main CI completion, newer green commit live past `8d3245d67`, red-fallback-check still loud on a red main gap).
