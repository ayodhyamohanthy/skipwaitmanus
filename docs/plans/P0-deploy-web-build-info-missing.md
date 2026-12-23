# P0-deploy-web-build-info-missing: Deploy Web fails on a target checkout that predates scripts/writeBuildInfo.mjs

| Field | Value |
|---|---|
| Task / tier | `P0-deploy-web-build-info-missing` / Tier 2 |
| Lane / branch | `p0-deploy-web-build-info-missing` / `agent/queue/p0-deploy-web-build-info-missing` |
| Packet | `docs/plans/P0-deploy-web-build-info-missing.md` |
| Checked | main `8d698d2ed`, D-1143 |
| Depends on | none |

## Status

- P0-deploy-web-build-info-missing: in progress — GPT-6.3 Astra · aecc — 2026-12-23 — branch agent/queue/p0-deploy-web-build-info-missing

## Why

On 23 Dec 2026 Deploy Web (Cloudflare Pages) fails on every run with
`Cannot find module '/home/runner/work/skipwaitmanus/skipwaitmanus/scripts/writeBuildInfo.mjs'`
(run 51260249824 on `6795b307e`; incident #4891 is open). The workflow file on main — the
`workflow_run` version — checks out the resolved target sha, which is the live API commit
`b0c1d9476`, and then runs `pnpm build` followed by `node scripts/writeBuildInfo.mjs`.
`scripts/writeBuildInfo.mjs` was added in PR #4895 (`ed3acc723`, `f925a9c88`), which is not an
ancestor of `b0c1d9476`, so the target checkout does not contain the script. The build step
fails before upload, the live web stays on `ae88c1517`, the live release is red on lights 3, 4
and 7, and D-212 holds every landing except a registered fix and documentation-only pull
requests.

The workflow's own comment already states the skew: the source tree is the resolved target sha,
while the env block and the workflow file are main's version at run time. The build-info step
assumed the target tree contained the new script.

## What to build

- In `.github/workflows/deploy-pages.yml`, run the build-info writer from the workflow's own
  checkout (main's version) rather than the target tree. The script only reads `process.env`
  and writes `dist/public/build-info.json`, so it does not depend on target-tree files: for
  example, keep a copy of `scripts/writeBuildInfo.mjs` from the first checkout (main) outside
  the repo, or after the target checkout run
  `git show "$GITHUB_SHA:scripts/writeBuildInfo.mjs" > /tmp/writeBuildInfo.mjs` and run it from
  the target workspace so it still writes `dist/public/build-info.json` from the build step's
  exact environment.
- Audit the other scripts the deploy job runs after the target checkout
  (`scripts/classify-api-changes.sh`, `scripts/rollbackTarget.mjs` and any other) for the same
  skew: a script added to main's workflow but missing from an older target must not fail the
  deploy. Guard or source them from the workflow commit.
- Add a focused regression test (for example in `scripts/writeBuildInfo.test.ts` or a new
  `scripts/deployPagesBuildInfo.test.ts`) that pins the workflow runs the build-info writer
  from the workflow checkout (or guards it) and does not assume the target tree contains it.
- Red-first: reproduce the failure locally by checking out a commit without
  `scripts/writeBuildInfo.mjs` (for example `b0c1d9476`) and running the build step; the test
  fails before the workflow fix and passes after.

## Done when

Deploy Web succeeds on a target commit that predates `scripts/writeBuildInfo.mjs` (or the target
advances past #4895 and the workflow still proves the guard), `https://skipwait.me/build-info.json`
answers with the target sha and the `VITE_*` values, the live release lights recover, and
incident #4891 closes.

## What this row must not do

- No change to the build output, `VITE_*` flags, prices, money, login, identity, privacy, legal
  text, target resolution (REL-web-follows-api) or the release gate. No switch flip. No
  weakening of the release gate or the build-info evidence.
