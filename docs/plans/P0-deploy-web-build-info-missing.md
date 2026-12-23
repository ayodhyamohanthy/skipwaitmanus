# P0-deploy-web-build-info-missing: Deploy Web fails on a target checkout that predates scripts/writeBuildInfo.mjs

| Field | Value |
|---|---|
| Task / tier | `P0-deploy-web-build-info-missing` / Tier 2 |
| Lane / branch | `p0-deploy-web-build-info-missing` / `agent/queue/p0-deploy-web-build-info-missing` |
| Packet | `docs/plans/P0-deploy-web-build-info-missing.md` |
| Checked | main `8d698d2ed`, D-1143 |
| Depends on | none |

## Status

- P0-deploy-web-build-info-missing: locally verified — GPT-6.3 Astra · aecc — 2026-12-23 — branch agent/queue/p0-deploy-web-build-info-missing — [run 51260249824](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51260249824): reproduced `MODULE_NOT_FOUND` on `b0c1d9476`; #4916 skipped the stamp; the local build now stamps that target SHA and seven test `VITE_*` keys with the secret-shaped value redacted; 229/229 focused tests passed; CI and live verification of this fix pending.

The workflow saves four helpers under `$RUNNER_TEMP/pages-tools` before switching to the target.
`classify-api-changes.sh` uses the target working directory. `rollbackTarget.mjs` needs its sibling
`require-green-release.mjs`, so the final gate also uses the same version as the first gate.
`writeBuildInfo.mjs` runs in the target working directory with the same environment as `pnpm build`.
The target still supplies the package and build inputs and Wrangler.

Incident #4891 closed after [run 51265175276](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51265175276)
deployed the newer target `4235a9ec7`. That deployment did not verify this fix.

## Why

On 23 Dec 2026 Deploy Web (Cloudflare Pages) failed on `6795b307e` with
`Cannot find module '/home/runner/work/skipwaitmanus/skipwaitmanus/scripts/writeBuildInfo.mjs'`.
The workflow and build environment came from the run's initial checkout (push or dispatch).
The job then checked out the live API target `b0c1d9476` and ran `pnpm build` followed by
`node scripts/writeBuildInfo.mjs`. The build step assumed the target contained the writer,
but `b0c1d9476` predated PR #4895 (`ed3acc723`, `f925a9c88`), which added it.
The build failed before upload, the live web stayed on `ae88c1517`, and release lights 3, 4
and 7 were red. D-212 held every landing except a registered fix and documentation-only pull
requests.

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
