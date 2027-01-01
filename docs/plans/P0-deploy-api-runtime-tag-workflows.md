# P0-deploy-api-runtime-tag-workflows: Deploy API cannot move the api-runtime tag across a workflow-file change

| Field | Value |
|---|---|
| Task / tier | `P0-deploy-api-runtime-tag-workflows` / Tier 2 |
| Lane / branch | `p0-deploy-api-runtime-tag-workflows` / `agent/queue/p0-deploy-api-runtime-tag-workflows` |
| Packet | `docs/plans/P0-deploy-api-runtime-tag-workflows.md` |
| Checked | main `4235a9ec7`, D-1144 |
| Depends on | none |

## Why

On 23 Dec 2026 Deploy API deploys the container and then fails at "Update deployed runtime
marker" with:

```
! [remote rejected] api-runtime -> api-runtime (refusing to allow a GitHub App to create or
  update workflow `.github/workflows/deploy-pages.yml` without `workflows` permission)
error: failed to push some refs to 'https://github.com/ayodhyamohanthy/skipwaitmanus'
```

(run 51259139641 on `6795b307e`; incident #4908 is open). The step runs
`git tag -f api-runtime "${{ needs.resolve-target.outputs.target }}"` and
`git push -f origin refs/tags/api-runtime` with the default `GITHUB_TOKEN` (`contents: write`).
The tag is still at `b0c1d9476`; the deployed target `6795b307e` (and the live API
`88fd0fc24`) spans changes to `.github/workflows/ci.yml` and
`.github/workflows/deploy-pages.yml` (PR #4895 and others), and GitHub refuses a git push from a
GitHub App that would create or update a workflow file without the `workflows` permission. The
tag therefore stays at `b0c1d9476`, light 5 (API vs api-runtime) stays red, and incident #4908
stays open.

`rollback.yml` already moves the same tag through the REST API with the same `GITHUB_TOKEN`:
`gh api --method PATCH "repos/$GITHUB_REPOSITORY/git/refs/tags/api-runtime" -f sha=... -F force=true`
(`.github/workflows/rollback.yml:182`). The REST ref update does not go through the git
receive-pack workflow-file check.

## What to build

- In `.github/workflows/deploy-api.yml`, replace the `git tag -f` + `git push -f` marker step
  with the REST API ref update used by `rollback.yml`:
  `gh api --method PATCH "repos/$GITHUB_REPOSITORY/git/refs/tags/api-runtime" -f sha="${{ needs.resolve-target.outputs.target }}" -F force=true`
  with `GH_TOKEN: ${{ secrets.GITHUB_TOKEN }}`. Keep the step after the release gate and the
  same `if:` condition so the recheck-before-production pin still holds.
- Update the workflow-structure pins that name the old marker command: the `PRODUCTION` regex in
  `scripts/requireGreenRelease.test.ts` (line 634) must recognize the new marker step as a
  production step after the recheck, and any other test that pins the marker step.
- Add a focused regression test that proves the marker step uses the REST ref update (not a git
  push) and that the production-step ordering pin still passes.
- Red-first: reproduce the failure by checking the tag update against a commit that changes a
  workflow file (or assert the workflow text before the fix); the test fails before the change
  and passes after.

## Done when

Deploy API moves `refs/tags/api-runtime` to the deployed target even when the target spans a
workflow-file change, the live API matches `api-runtime`, light 5 recovers, and incident #4908
closes.

## What this row must not do

- No change to the deployed container, build output, `VITE_*` flags, prices, money, login,
  identity, privacy, legal text, target resolution, release gate or rollback behavior. No switch
  flip. No weakening of the release gate or the marker's meaning.

## Status

- P0-deploy-api-runtime-tag-workflows: done — 030badc33 — verified 2026-12-23 by DeepSeek V4.1 Flash 1214 · e3ce — [PR #4917](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/4917) (head `c3398583e`) merged as `030badc33`. Changed the "Update deployed runtime marker" step in `.github/workflows/deploy-api.yml` from `git tag -f` + `git push -f` to the REST ref update `gh api --method PATCH "repos/$GITHUB_REPOSITORY/git/refs/tags/api-runtime" -f sha="${{ needs.resolve-target.outputs.target }}" -F force=true` with `GH_TOKEN: ${{ secrets.GITHUB_TOKEN }}` (the same call `rollback.yml:182` uses with the same token). Updated the `PRODUCTION` regex in `scripts/requireGreenRelease.test.ts` and the marker pin in `scripts/releaseSmoke.test.ts`, and added a red-first regression test in `scripts/requireGreenRelease.test.ts` (both failed before the workflow change; 184/184 pass after). Deploy-related suites 346/346 pass; `scripts/assert-api-workflow-selection.sh` passes; `pnpm check`, design-token audit, migration lint, deploy-trigger check, scope-check and `pnpm build` pass; full local vitest 31,444 passed with only the 3 known macOS script flakes and 3 load flakes passing alone. Live: `refs/tags/api-runtime` and the live API both answer `4235a9ec7` (the tag moved through the REST ref update), incident #4908 is closed, and the live release light 5 recovered. No change to the deployed container, build output, `VITE_*` flags, prices, money, login, identity, privacy, legal text, target resolution, release gate or rollback behavior.
