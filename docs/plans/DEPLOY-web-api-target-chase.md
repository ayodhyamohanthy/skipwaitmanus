# DEPLOY-web-api-target-chase: Deploy Web's API wait expires because Deploy API resolves its own target

**Registration only · 28 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-1461.md) · `agent/queue/deploy-web-api-target-chase` · no dependencies.

**Human:** a fix merged to main reaches production only when the web deploy lands. Tonight the live web has stayed on `2af99eadf` for ~3 hours while the live API moved to `2c68f324f`; the pages a person opens can 404 chunks that the stale web points at, and every merged client fix waits.

## Evidence (28 Dec 2026; origin/main `7b3bc14c3`; live `https://skipwait.me` read ~21:40Z)

- **Live is split.** `GET https://skipwait.me/api/health` → `commitSha 2c68f324f3106588cdac21511f922a0b36f0f0c3`; `GET https://skipwait.me/` → `<meta name="git-commit" content="2af99eadf2e73cf15e2b40ac40ebfcde84896fe1">`.
- **The web waits for an API commit the API is not deploying.** `deploy-pages.yml:199-224` (D-1312, `DEPLOY-web-own-target`): the web target is the web's own newest journey-tested main commit (`rollbackTarget.mjs web-target`, `newestGreenMainTarget`); when commits since the live API commit touch an API runtime path (`api-wait-needed`), the deploy job waits up to `RELEASE_API_WAIT_MINUTES = 12` for `/api/health/ready` to report a ready commit equal to the target or a descendant (`rollbackTarget.mjs wait-api`). It then fails closed with `API WAIT DID NOT CONVERGE` and the incident step writes "The web was NOT deployed (REL-rollback-skew): it wanted to serve `<target>` and the commits since the live API commit change an API runtime path, but the API no longer runs `<target>` or a descendant."
  - Run 52160911438 (head `44fbb298f`, target `cfb292e05`): expired 19:55Z, live API then `2af99eadf`.
  - Run 52169262534 (head `0ec2f9c29`, target `ee5ae3425`): failed 21:02Z.
  - Run 52170834837 (head `7919d7503`, target `2c68f324f`): expired 21:21Z, live API then `ee5ae3425`.
- **The API resolves its own target, at its own start.** `deploy-api.yml:112-134` resolves `node scripts/releaseTarget.mjs --deployed "$live" --cap 25` (newest main commit whose own tree executed and passed the journeys). Run 52169253603 (head `60491d1c9`) resolved `RELEASE_TARGET_SHA: ee5ae3425` while the main tip was `60491d1c9`; run 52171667363 deployed `2c68f324f`. Under sustained merges the web's target (resolved later) is routinely newer than the API's target; the API needs another full deploy (about 10–14 min plus CI) to reach it and the web's 12-minute wait expires first.
- **Catch-up re-dispatches into the same chase.** `deploy-web-catch-up.yml` runs 52172700636 / 52173081737 succeeded and 52172924221 was cancelled; the next `deploy-pages` run resolves an even newer web target and waits again. The live web stayed on `2af99eadf` while the live API moved to `2c68f324f`.
- **Incidents already record it.** Incident #6189 "Deploy failed: Deploy Web (Cloudflare Pages)" is OPEN; its comments 20:23Z–21:21Z name three different wanted targets (`bd8a68d2e`, `ee5ae3425`, `2c68f324f`) with the same REL-rollback-skew sentence. Incidents #6171 and #6195 (closed) were release-verify page checks failing with ten routes' console 404s while the web was stale.
- **No row covers this.** `PROCESS-deploy-lag-structural` (owner) is the structural lag choice; `DEPLOY-web-own-target` (D-1312) created the own-target rule; `DEPLOY-web-catch-up-no-retry` (merged carrier, status todo) fixed catch-up re-arming; `DEPLOY-gate-target-sha`, `DEPLOY-api-wait-bound`, `DEPLOY-incident-4166`, `DEPLOY-newest-tested-at-execution` are done and cover other legs. Board rows and open PRs checked 28 Dec 2026.

## What to build (`owns`)

- **Make the API convergence wait able to converge under merges.** Either:
  - **(a) shared target:** when `api-wait-needed` is true, the web deploy resolves/awaits the same target the API will ship (read the API's resolved/pending release target or trigger `deploy-api`/`deploy-api-catch-up` for the web target), so the web waits on a commit the API is actually deploying; or
  - **(b) chase-aware wait/requeue:** `wait-api` checks whether any `Deploy API` run is queued/running for a target at or ahead of the web target, or triggers one when the API's next target trails the web target; if the API is progressing normally toward the web target, do not fail at 12 minutes — requeue/re-dispatch bounded, else fail closed.
  Keep fail-closed when the live API commit is unreadable or the API is on a non-ancestor, keep the D-1312 client-only fast path (no wait when no API runtime path changed), keep D-212's skew rule and `REL-web-follows-api`. Do not reopen the owner's structural choice in row 1599.
- **Tests (red first)** in `scripts/rollbackTarget.test.ts` and/or `scripts/deployWebCatchUp.test.ts`: web target ahead of live API and ahead of the API's pending target → the workflow triggers/awaits the API target instead of expiring; API target at or ahead of web target → waits as today; API runtime path unchanged → no wait; unreadable/503 API → fail closed and names the reason; no run is dispatched twice for one target.
- **Docs:** this packet and `docs/plans/rows/1672-DEPLOY-web-api-target-chase.json`; row status only.

**Not in scope:** no change to D-1312's own-target choice, `REL-web-follows-api`, D-212, the release gate, container/runtime code, copy, API, schema, migration, switch, env key, dependency, price, money, login, identity, privacy, legal-text or ranking order.

## 10/10 precheck (D-437)

- **Truth (D-153):** no user-facing copy change; the live web stops serving stale hashed chunks that 404.
- **Any entry path:** a merge on main (any workflow) converges to a live web at or ahead of the live API with no human dispatch.
- **Phone/accessibility:** no layout or target change.
- **Privacy:** none; CI plumbing only.

## Acceptance

- Red-first tests in `scripts/rollbackTarget.test.ts` / `scripts/deployWebCatchUp.test.ts` fail before and pass after; existing `rollbackTarget`, `deployWebCatchUp`, `deployApiCatchUp`, `require-green-release` and `deployResolveAnchor` suites stay green.
- `pnpm check`, `pnpm build`, `node scripts/check-deploy-triggers.mjs`, `bash scripts/lint-deploy-migrations.sh`, focused Vitest and required CI on the exact head pass.
- Live or replayed proof: with live web `2af99eadf` behind live API `2c68f324f` and a newer journey-tested merge on main, the web deploy converges (web commit at or ahead of the API commit) without a human dispatch, and the 12-minute expiry no longer re-dispatches into the same divergence. Evidence: run ids, the two live SHAs and the minutes between them.
- No owner decision reopened; no runtime, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change.

## Sources

- Live read 28 Dec 2026 ~21:40Z: `https://skipwait.me/api/health` (`commitSha 2c68f324f…`), `https://skipwait.me/` (`git-commit 2af99eadf…`).
- `deploy-pages.yml:199-245`; `deploy-api.yml:100-147`; `scripts/rollbackTarget.mjs` (`web-target`, `api-wait-needed`, `wait-api`, `newestGreenMainTarget`); `scripts/deployWebCatchUp.mjs`; `scripts/releaseTarget.mjs`; `scripts/deployApiCatchUp.mjs`.
- Runs: 52160911438 (failed), 52169262534 (failed), 52170834837 (failed), 52169253603 (success, target ee5ae3425), 52171667363 (success, deployed 2c68f324f), 52172700636 / 52173081737 / 52172924221 (catch-up). Incidents #6189 (open), #6171 / #6195 (closed).
- D-1312, D-212, D-1320, D-1395, D-153, D-437, D-434, D-085, D-515, D-200.

## Status

- DEPLOY-web-api-target-chase: done — DeepSeek V4.1 Flash · 6211 — 2026-12-28 — branch agent/queue/deploy-web-api-target-chase: no code change needed — the described target chase is already fixed on `main` by PR #6240 (`68ebe73467`, merged 2026-12-27T21:49Z, before D-1461 registered this row at 22:25Z against stale main `7b3bc14c3`): `scripts/rollbackTarget.mjs web-target` now targets the commit the live API runs (`REL-web-follows-api-exactly`), so the web target equals the live API commit and `api-wait-needed` is false by construction; shipped `scripts/rollbackTarget.test.ts` + `scripts/deployWebCatchUp.test.ts` 82/82 pass on merged main (incl. "writes the commit the live API runs" and "refuses an API commit the served page does not descend from"); live converged web/API `47ba2763e` (read 22:43Z); no runtime or owner decision changed.
