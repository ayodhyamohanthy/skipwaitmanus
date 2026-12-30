# DEPLOY-merging-publishes: `docs/DEPLOY.md` never says that merging to main publishes

**Registration only · 28 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-3000.md) · `agent/queue/deploy-merging-publishes` · no dependencies. Implementation needs a separate assignment.

**Human:** A reader of the deploy procedure — a person or an agent — who treats "main is green" or a merged pull request as proof that a change is live is wrong, and that misreading already produced a wrong root-cause attribution (#5774 was blamed on a service worker until the code showed the worker could not serve a stale shell; the web deploy was lagging). A short rule in `docs/DEPLOY.md` says what publishing is tied to and what read actually proves it.

## Evidence (28 Dec 2026; origin/main `85ddc9555`, live API and live web `e285bb7e8`)

- **Issue #5900** (`Merging publishes: every push gets its own catch-up deploy, so there is no chosen release`, opened 27 Dec 2026, one Linear linkback comment, no other) has no row, packet, decision or open pull request naming it. Its sibling #5879 is `DEPLOY-red-fallback-loud` (row 1596, done, D-1321); #5900 says it is its own row, not #5879. Its recommendation is option 3: document that merging publishes with the rule "do not merge anything that must not be live, and treat 'is it in the served HTML' as the only proof that it is", and build a release marker only when an intermediate commit must not be public.
- **What a merge on main does.** `deploy-pages.yml` triggers on `push` to `main` for its deploy paths (`client/**`, `shared/**`, `functions/**`, `scripts/prerender-public-pages.tsx`, `scripts/prerenderSeo.ts`, `scripts/routePreload.ts`, `vite.config.ts`, `package.json`, `pnpm-lock.yaml`, the workflow, `wrangler.toml`); a docs-only merge matches no path and starts nothing. `deploy-api.yml` has no push trigger (lines 4-25: removed 20 Dec 2026, DEPLOY-on-ci-completion); its automatic runs come from `deploy-api-catch-up.yml` and `deploy-reconcile.yml` after a CI run on `main` completes (`workflow_run`, `CI`, completed, branch `main`). `deploy-web-catch-up.yml` fires on the same event. None of them asks anyone to choose a release.
- **The target is re-resolved at execution.** `deploy-api.yml` `resolve-target` (lines 64-135) runs `scripts/releaseTarget.mjs --deployed "$live" --cap 25 --budget-ms 90000`: since `RELEASE-target-journey-tested` (owner, 27 Dec 2026; `scripts/releaseTarget.mjs:2-17`) it picks the newest main commit whose own tree executed and passed the journeys, from the live tip, never downgrading, reporting every skipped commit. `deploy-pages.yml` runs `scripts/rollbackTarget.mjs web-target` in `release-gate` and again in `deploy` (lines 76, 108); since `REL-web-follows-api-exactly` (owner, 28 Dec 2026; `scripts/rollbackTarget.mjs:331-345`) that target is the commit the live API actually runs, so the page follows the API.
- **`docs/DEPLOY.md` never states it.** Lines 5-63 describe `require-green-release.mjs`, the gates, catch-up and recovery; no line says merging publishes, that nothing which must not be live is merged, or that the served output is the only proof a change is live.
- **Live readback at this review.** `/api/health` `commitSha` and the page `<meta name="git-commit">` both read `e285bb7e802ea4f425ab980bbb133e1ec7ffc492` while `origin/main` was `85ddc9555f`: production behind main, and only this read says so.
- **Not covered** (28 Dec 2026, origin/main `85ddc9555`; rows, decisions and the changed files of the 123 open pull requests checked): no row, packet, decision or open PR names #5900, "chosen release" or "merging publishes"; `PROCESS-deploy-lag-structural` (row 1586, `owner`) is the separate lag/capacity question (deploy ~14 min, main CI ~20 min) and says so in its own note; `DEPLOY-red-fallback-loud` (row 1596, done) is #5879; `PROCESS-deploy-policy`/`DEPLOY-tip-only`/`DEPLOY-web-own-target`/`DEPLOY-web-api-target-chase` are other mechanisms.

## What to build (`owns`)

- **`docs/DEPLOY.md`** — add a short section `### What a merge publishes` inside "Production release gates", after the existing bullets of the gate description and before `### Retry a normal release`; it states, in four points:
  - merging is publishing: a merged change on a deploy path is carried to production by the automatic deploy paths when main's CI is green (deploy-pages push paths; deploy-api-catch-up, deploy-web-catch-up and deploy-reconcile on CI completion), with no chosen-release marker, and the deploy resolves its target at execution time — the API to the newest journey-tested green main commit, the web to the commit the live API runs — so a commit other than the one merged can be what ships;
  - do not merge anything that must not be live (a migration, a price change, a policy page, any owner-held or unfinished user-visible change); a release marker scoped to such paths is built first, not after;
  - main being green, a merged pull request or a deploy run's status is not proof a change is live; the only proof is a read of the canonical origin's served output — the page's `<meta name="git-commit">` and `/api/health` `commitSha`, cache-busted after the deploy settles — and it can sit behind main by the queue delay;
  - the lag itself (a deploy takes ~14 minutes, main CI ~20) is a separate capacity question (`PROCESS-deploy-lag-structural`), not part of this rule.
  Keep every existing line of `docs/DEPLOY.md` unchanged, including the outdated `e8e161a06` sentence in the intro (that edit is not this row's scope).
- **`docs/plans/DEPLOY-merging-publishes.md`**, **its row file** — row state only.

**Not in scope:** changing any workflow, `scripts/releaseTarget.mjs`, `scripts/rollbackTarget.mjs`, `scripts/deployApiCatchUp.mjs`, `scripts/deployWebCatchUp.mjs`, release gates, `AGENTS.md`, `docs/BRIEF.md`, code, tests, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal text or ranking order; building a chosen-release marker (deliberately not built now, see D-3000).

## 10/10 precheck (D-437)

- **Truth (D-153):** every sentence matches the current workflows, resolvers and live readback above; "merging publishes" names the automatic paths and the execution-time target resolution, and says main being green is not proof of live.
- **Any entry path and network:** the section is in the one deploy procedure agents and people read; no UI, route or language surface changes.
- **Empty, error, offline, accessibility:** no UI, copy, layout, landmark or behaviour change; a reader with no deploy access learns what read to ask for instead of assuming.

## Acceptance

- `docs/DEPLOY.md` carries the new section with the four statements above and every other line unchanged; the only changes are the three owned paths; `node scripts/queueJsonCanonical.mjs --check` and `node scripts/taskRows.mjs --check` pass, and the focused shape tests (`scripts/decisionFileShape.test.ts` is unchanged by this row; run `pnpm vitest run scripts/queueJsonCanonical.test.ts scripts/decisionIdFiles.test.ts` on the branch) pass; required CI on the exact head is green (D-082).
- No workflow, resolver, release gate, catch-up script, code, test, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change.

## Sources

- Issue #5900 (27 Dec 2026); #5879 and row `DEPLOY-red-fallback-loud` (D-1321, done); row `PROCESS-deploy-lag-structural` (1586, owner).
- Code on origin/main `85ddc9555`: `.github/workflows/deploy-pages.yml:3-22,76,108`, `.github/workflows/deploy-api.yml:4-25,64-135`, `.github/workflows/deploy-api-catch-up.yml:11-15`, `.github/workflows/deploy-web-catch-up.yml:9-17,20-23`, `scripts/releaseTarget.mjs:2-17`, `scripts/rollbackTarget.mjs:331-345`, `docs/DEPLOY.md:5-63`.
- Live reads 28 Dec 2026: `https://skipwait.me/api/health` `commitSha e285bb7e802ea4f425ab980bbb133e1ec7ffc492`, page `<meta name="git-commit">` `e285bb7e802ea4f425ab980bbb133e1ec7ffc492`, `origin/main 85ddc9555f`.
- D-3000, D-1106, D-541, D-388, D-1312, D-1321, D-153, D-437, D-434, D-200, D-085, D-515.

## Status

- DEPLOY-merging-publishes: todo — registered by CEO review, ZCode DeepSeek · d243, 28 Dec 2026 — docs/DEPLOY.md "What a merge publishes" section only.
- DEPLOY-merging-publishes: in progress — ZCode DeepSeek · e86c — 2026-12-28 — branch agent/queue/deploy-merging-publishes.
- DEPLOY-merging-publishes: done — ZCode DeepSeek · e86c — 2026-12-28 — branch agent/queue/deploy-merging-publishes: PR #6537 added `### What a merge publishes` to `docs/DEPLOY.md` before `### Retry a normal release` (7 lines added, no existing line changed) with the four D-3000 points — merging is publishing via the automatic deploy paths with the target re-resolved at execution; do not merge anything that must not be live (a path-scoped release marker is built first for an intermediate commit that must not be public); the served output (`<meta name="git-commit">` and `/api/health` `commitSha`, cache-busted) is the only proof a change is live; the queue lag is the separate `PROCESS-deploy-lag-structural` question. `queueJsonCanonical --check`, `taskRows --check` and `queueJsonCanonical.test.ts` + `decisionIdFiles.test.ts` (24/24) pass; required CI and landing follow.
