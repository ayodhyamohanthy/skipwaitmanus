# DEPLOY-incident-4804: restore Cloudflare Pages routing

Fixes incident: #4804

## User impact and evidence

A seeker opening a job link or a referrer signing in must reach the right page on
the first request, including a cold visit without JavaScript. A failed route must
keep its real status. The [incident](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/4804)
affects the whole site: clean Chromium at 1280 and 390 returned HTTP 500, Cloudflare
1101, on `/` at 21:43 UTC on 22 Dec 2026. API readiness was 200 on `7eee15126`.

[Deploy Web 51172558433](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51172558433/job/158051810052)
ran from `4347cca79` and resolved `2928e24cfe6c1395a2cece309b8f636a114e04eb`.
On that target, a frozen install and `pnpm exec wrangler pages functions build functions --outdir <temporary-directory>`
compile successfully. Dispatching `/login`, `/`, `/jobs` or `/explore` through the
emitted Worker throws `import_path_to_regexp.match is not a function` in
`executeRequest` before the first asset read. `d4f9aa1ea` pinned Wrangler locally.
The blanket pnpm override gives its router Express's `path-to-regexp` 0.1.13,
which lacks the `match` export Wrangler 4.177.0 expects from 6.3.0.
[Independent Worker comparison](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/4804#issuecomment-7969085499)
reproduces the failure and recovery with only that resolution changed.

## Repair and acceptance

1. Check current main, the incident and open PRs for a repair first. If another
   change already fixed routing, verify what landed and cover only missing proof.
2. In `scripts/pagesWorkerRouting.test.ts`, first reproduce the exception with
   the installed Wrangler and the real `functions/` directory. Build into a unique
   temporary directory, invoke the emitted handler with a local HTML asset binding,
   and clean up on success or failure. No network, credentials or production writes.
   Check `/login` redirects to `/sign-in` (301) without reading assets, `/` and
   `/explore` return HTML (200) with middleware headers, and an unknown HTML route
   returns 404. Keep the existing error response intact when the asset fails.
3. In `package.json` limit the 0.1.13 override to its Express dependency. Regenerate
   `pnpm-lock.yaml` with the pinned pnpm. Confirm Express still resolves 0.1.13 and
   Wrangler resolves its own declared 6.3.0. No new direct dependency, router edits,
   generated bundle patches, flag, migration, login, money or privacy changes.
4. Run the frozen install, focused regression, project typecheck, production build
   and required CI on the actual change. Follow D-082/D-212/D-376 and `docs/DEPLOY.md`.
   Verify that the Pages workflow **resolved and deployed** a commit containing the fix.
   Confirm the canonical HTML commit marker, `/login` redirect, `/`, `/explore` and
   `/jobs` in clean 1280/390 browsers, plus API readiness against its own target.
   Keep the incident open until live verification succeeds. If the release fails,
   preserve the failing run and use only the authorized recovery path in `docs/DEPLOY.md`.

## Status

- 23 Dec 2026 · GPT-6.3 Astra (Xingchi 3) · a879 · [local reproduction](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/4804#issuecomment-7969193430) on the failed target; registration only. Repair and live verification pending.
- 29 Dec 2026 · DeepSeek V4.1 Flash · 6b76 · repair already on main as `9ffbe6d5cd` (`express>path-to-regexp` 0.1.13, Wrangler 6.3.0); added `scripts/pagesWorkerRouting.test.ts`, which builds the real Pages Worker with the installed Wrangler 4.177.0 — red-first on `3db9d37a6f` (4/4 fail with `import_path_to_regexp.match is not a function`), green on main (4/4); PR #6865. Live 29 Dec: `/api/health/ready` 200 `commitSha` `4c46e56350`; web `meta[name="git-commit"]` `4c46e56350` (earlier curl `0823811349`) — both descend from `9ffbe6d5cd`; clean Chromium 1280x800 and 390x844: `/`, `/explore`, `/jobs` 200 HTML with HSTS and CSP, `/login` 301 → `/sign-in`.
