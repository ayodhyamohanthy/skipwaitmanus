# QUEUE-deploy-web-reconcile: reconcile the live web with main on a clock, and close a superseded Deploy Web incident

| Field | Value |
|---|---|
| Task / tier | `QUEUE-deploy-web-reconcile` / Tier 2 |
| Lane / branch | `queue-deploy-web-reconcile` / `agent/queue/queue-deploy-web-reconcile` |
| Packet | `docs/plans/QUEUE-deploy-web-reconcile.md` |
| Checked | main `429a4cd37`, D-982 |
| Depends on | none |

## Why

D-890 (`QUEUE-deploy-reconcile`) gave the API a clock-based reconcile: `scripts/deployReconcile.mjs`
reads the live commit from `/api/health` and dispatches `deploy-api.yml` when production is behind
the newest green main commit. The web has no such clock path.

Live 21 Dec 2026 (main `429a4cd37`, 02:18Z):

- `https://skipwait.me/` serves `git-commit` `1bec87b3a` (last successful Deploy Web run
  `2026-12-20T21:48:25Z`); main is `429a4cd37` and 78 web-path files changed between them.
- `https://skipwait.me/api/health` serves `d9d5eb90d`.
- Deploy Web runs since `1bec87b3a` are cancelled/failed/in_progress/pending: run `50708653927`
  (head `517447baa`, 01:37Z) is stuck in `release-gate` waiting for CI on `517447baa`, which is
  queued since 01:37Z; run `50712968122` (head `2b3f3afde`) is pending.
- Incident #4166 (`Deploy failed: Deploy Web (Cloudflare Pages)`, opened
  `2026-12-20T23:30:25Z` for the cancelled run on `0e26cfb76`) is open and holds light 7 red.

Code read 21 Dec 2026:

- `scripts/deployReconcile.mjs:19,25,60-100` reads the live commit from `/api/health` and
  dispatches only `deploy-api.yml` (`DEPLOY_WORKFLOW`); `.github/workflows/deploy-reconcile.yml:55-62`
  runs it on CI completion and a `*/10` clock.
- The web's only catch-up is event-only: `scripts/deployWebCatchUp.mjs:46-57` requires
  `ciConclusion === "success"` and `ciHead === mainTip`; `.github/workflows/deploy-web-catch-up.yml:12-16`
  fires only on `workflow_run: CI completed`.
- `.github/workflows/deploy-pages.yml:26-28` has `concurrency: group: deploy-pages,
  cancel-in-progress: false`, so each push replaces the pending run; `:198-235` closes a
  "Deploy failed" incident only on a `success` run.

No open row or pull request covers the web reconcile: `QUEUE-deploy-reconcile` (D-890) is done and
reconciles `deploy-api.yml` only; `DEPLOY-web-catch-up` (D-388) is done and is event-only;
`QUEUE-catch-up-any-earlier-run` (D-965) is the catch-up once-per-head count; `DEPLOY-tip-only`
(D-759) is the deploy run's own older commit; `DEPLOY-incident-close-all` (D-827) closes duplicates
on a success run; open PRs checked 21 Dec 2026.

## What to build (`owns`)

- **`scripts/deployReconcile.mjs`**: extend the clock reconcile to the web. Read the live web
  commit from the `git-commit` meta tag on `https://skipwait.me/` (the same `liveShaOf` pattern as
  `scripts/deployWebCatchUp.mjs`), find the newest main commit whose own CI completed successfully
  and that has web-path changes since the live commit (the `deploy-pages.yml` push paths, read from
  the workflow, never copied), and dispatch `deploy-pages.yml` when the live web is behind it and
  no Deploy Web run for that commit is queued or running. Keep the API reconcile unchanged and
  keep every Deploy Web gate unchanged (release gate, API wait, superseded-release refusal,
  re-check before upload, canonical git-commit check).
- **`.github/workflows/deploy-reconcile.yml`**: pass the web target (or run the same script with
  the web inputs) on the existing CI-completion and `*/10` triggers; keep `cancel-in-progress:
  false`.
- **`scripts/deployWebCatchUp.mjs`** (or the notify step in `.github/workflows/deploy-pages.yml`):
  close a "Deploy failed: Deploy Web (Cloudflare Pages)" incident when the live web is healthy and
  carries a commit newer than the incident's commit (superseded), not only on a success run, so a
  cancelled run's incident cannot hold light 7 red after the web has moved on. Keep the existing
  success-run close and the duplicate-incident guard.
- **Red-first tests**: `scripts/deployReconcile.test.ts` (web behind with web-path changes
  dispatches `deploy-pages.yml`; web already live does nothing; no web-path change does nothing;
  a Deploy Web run already queued/running does nothing; live web unreadable refuses to guess; the
  API cases stay) and `scripts/deployWebCatchUp.test.ts` (superseded incident closes; newer
  incident stays open; success-run close stays).
- **Proof**: focused Vitest files, `node scripts/check-deploy-triggers.mjs`, `pnpm check`,
  `pnpm build`, and a live readback after deploy.

## Never

- Bypass any Deploy Web gate or the release gate; dispatch a commit whose own CI is not green.
- Change the API reconcile's behaviour, the deploy workflows' gates, or any live product, switch,
  environment key, schema, migration, price, money, login, identity, privacy, legal or
  ranking-order rule.

## Status

- `QUEUE-deploy-web-reconcile`: in progress — DeepSeek V4.1 Flash 1214 · e3ce — 2026-12-21 — branch
  agent/queue/queue-deploy-web-reconcile; registered by CEO review D-982 on 21 Dec 2026 (main
  `429a4cd37`); build in progress.
- Evidence — QUEUE-deploy-web-reconcile — DeepSeek V4.1 Flash 1214 · e3ce — 2026-12-21
  Branch agent/queue/queue-deploy-web-reconcile @ 3e33c2799, merged with origin/main 64fe17ae8
  Red first: 12 failing before the fix in scripts/deployReconcile.test.ts and scripts/deployWebCatchUp.test.ts
  Gate: check 0 · token audit OK · migration lint OK · deploy triggers OK · vitest 1635 files passed / 28682 tests passed / 70 skipped / 5 failed (3 known local script flakes, 1 seekerAgentCompanyAlerts flake passing alone, 1 releaseSmoke fixed in 3e33c2799 and passing alone) · build 0
  Live: pending deploy
  Left out / follow-ups: none
