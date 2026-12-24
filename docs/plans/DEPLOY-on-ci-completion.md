# DEPLOY-on-ci-completion: the release gate refused the `workflow_run` trigger, so every API deploy after PR #3837 failed and live API stayed on 4834fab27

| Field | Value |
|---|---|
| Task / tier | `DEPLOY-on-ci-completion` / Tier 2 |
| Lane / branch | `deploy-on-ci-completion` / `agent/queue/deploy-on-ci-completion` (landed via PR #3880 on `fix/gate-accept-ci-completion`) |
| Depends on | none |
| Checked | main `b292e4f4b` (live read 2026-12-20), D-841 |

## Why

D-212's light 4 ("Deployed") is red while the newest Deploy API run is not a success, and a red
live release holds every landing but its fix. On 20 Dec 2026 the picker printed
"Live release 6c6d5c73 has red lights 4: landings only are held (D-212), not builds, fixes or
packets."

Every Deploy API run since PR #3837 (`58090839c`, merged `ca6f2c6ac`) failed at the release gate:

```
##[error]RELEASE GATE REFUSED (api): fb6c7d245adf3878f71da74e73e3a68bd780baa1 -
a workflow_run run never releases; only a push to main or a manual dispatch of main does
```

PR #3837 changed `.github/workflows/deploy-api.yml` to start on CI completing on `main`
(`workflow_run`), replacing the push trigger. `scripts/require-green-release.mjs:62` still had
`RELEASE_EVENTS = new Set(["push", "workflow_dispatch"])` and `contextProblem` refused every
`workflow_run` run, so the gate rejected the very trigger that replaced the push trigger. The
live API stayed on `4834fab27` while `main` moved through `d3765b842`, `fb6c7d245`, `c51c326aa`
and later commits.

Live on 20 Dec 2026 (main `d3765b842`, API `4834fab27`, web `6c6d5c73`):

| Read | Answer |
|---|---|
| `gh run list --workflow=deploy-api.yml` | 50585085711 (`d3765b842`), 50584939396 (`fb6c7d245`), 50584449098 (`fb6c7d245`), 50584365021 (`c51c326aa`), 50583706843 (`3611d1020`) — all `workflow_run`, all `failure` |
| Release-gate log | `RELEASE GATE REFUSED (api): … a workflow_run run never releases; only a push to main or a manual dispatch of main does` |
| `GET https://skipwait.me/api/health` | `commitSha: 4834fab273644d7b5297f2d8d325fe133c912b99` |
| Picker board | "Live release 6c6d5c73 has red lights 4: landings only are held (D-212)" |

Source on main `d3765b842`:

- `.github/workflows/deploy-api.yml` — `on: workflow_run: workflows: ["CI"], types: [completed], branches: [main]` (added by PR #3837).
- `scripts/require-green-release.mjs:62` — `const RELEASE_EVENTS = new Set(["push", "workflow_dispatch"]);`.
- `scripts/require-green-release.mjs:65` — `if (!RELEASE_EVENTS.has(event)) return \`a ${event} run never releases; only a push to ${RELEASE_BRANCH} or a manual dispatch of ${RELEASE_BRANCH} does\`;`.

## What landed

PR #3880 (`fix/gate-accept-ci-completion`, "fix(deploy): let the release gate accept a run started
by CI completing") added a separate `DEPLOY_EVENTS = new Set(["push", "workflow_dispatch",
"workflow_run"])` for `contextProblem` while leaving `RELEASE_EVENTS` as the set of CI runs that
count as evidence about a commit, and added red-first tests in `scripts/requireGreenRelease.test.ts`
(accepts `workflow_run` on `refs/heads/main`; still refuses `schedule` and a run off `main`; a lone
`workflow_run` entry in the run list still leaves the CI verdict `missing`).

The pull request was green and `mergeStateStatus: CLEAN` with auto-merge off. Auto-merge was
enabled at 05:22:36Z and it merged as `0f7ba9205b9d27c67540b553f5dc4989f7f57ed1`.

Proof after the merge:

| Read | Answer |
|---|---|
| `gh run view 50586644914` (Deploy API, head `8da42012a`, event `workflow_run`) | `resolve-target`, `release-gate`, `reviewer-reset-preflight`, `source-retirement`, `migrate-db`, `deploy` all `success`; run `success` |
| `GET https://skipwait.me/api/health` | `commitSha: ff9a492fd97a36ec4b0aee16487358eb034492b2` (moved off `4834fab27`) |
| `gh run list --workflow=deploy-api.yml` | newer runs for later `main` commits queued behind the `deploy-api` concurrency group |

## Board check (red, blocked and re-sync rows)

- **Red rows:** none on the board; the one red live-release light was light 4, cleared by the
  merged gate fix and the successful Deploy API run above.
- **Blocked rows:** all 14 are at `owner` (owner-reserved): `JOBS-index-seed-boards-5`,
  `PRIVACY-erasure-release`, `ALERTS-whatsapp-release`, `AGENT-PAY-release`, `PUSH-notifications`,
  `REACH-dashboard`, `REASONS-coach-release`, `GROUP-release`,
  `D-057-referrer-continuity.release`, `GROWTH-assistant-listings`, `EXTENSION-store-publish`,
  `QA-demo-test-billing-release`, `LEGAL-banded-plans-copy`, `AUTH-reset-two-emails`. Nothing a
  session may unblock.
- **Re-sync rows:** none open; the picker reports no out-of-sync row.

No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy,
legal or ranking-order change.
