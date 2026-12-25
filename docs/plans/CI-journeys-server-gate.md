# CI-journeys-server-gate: a pull request that touches `server/` or `drizzle/` runs the e2e journeys

**Registration only · 25 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-PENDING-ceo-review-ci-journeys-server-20261225.md) · `agent/queue/ci-journeys-server-gate` · no dependencies. Implementation needs a separate assignment.

**Human:** A server or database-migration change goes green on its pull request with the journeys skipped, then breaks the journeys on main, holding every landing and deploy until a red-main fix lands. The PR's own required `e2e journeys` check should mean the journeys ran.

## Why

On a branch push, the four `e2e journeys (shard n/4)` jobs run only when the diff matches the path regex in the "Does this change reach a journey?" step (`.github/workflows/ci.yml:558-587`, regex at `:582`):

`^(client/|e2e/|shared/|design/|index\.html|vite|tailwind|postcss|package\.json|pnpm-lock\.yaml|\.github/workflows/ci\.yml|scripts/e2e|tsconfig|vitest\.config|vitest\.setup)`

The comment at `:580-581` says: "Not here on purpose: docs/, server/, .github/workflows/*.yml other than this one. They do not decide whether a journey runs, and adding them would make every push pay for four shards." That premise is false. The journeys run the real built server against the real deploy migrations: `scripts/e2e-server.mjs` (header, lines 4-20) pushes the base schema, runs `scripts/apply-deploy-migrations.sh` twice against MySQL (`prepare`) and then runs `dist/index.js` (`start`). A change under `server/` or `drizzle/` can break every journey while the PR's required `e2e journeys` check reads green.

## Evidence, 25 Dec 2026 (origin/main `5f343939e` / `3646e6884`)

| Merge | Files touched | PR CI run | What the PR's e2e shards did | Main then failed |
| --- | --- | --- | --- | --- |
| #5586, merged 12:11:06Z as `822d9cd35` | `server/jobSources/catalogSyncStore.ts`, `server/jobSources/catalogSyncStore.test.ts` | 51778800706 | Shard 1 job 160073118575 logged `A branch change that touches none of client/, e2e/, shared/, design/ or the build config does not run the journeys here; main runs them before anything ships.` at 11:40:20Z; shards finished in 30-46 s with every journey step skipped; `e2e journeys` green | Main CI run 51782980480 (12:11:09Z) failed. Issue #5628 (12:39:26Z): `e2e/job-catalog-sync.e2e.ts:330` x3 (`lastSeenAt` expected `12:00`, received `13:00`), `e2e/catalog-sync-scale.e2e.ts:142` and `:198` (`written` expected `updated: 0`, received `1000`), `:214` (4 of 300 boards failed with a deadlock). Main red 12:11:09Z to 13:09:10Z (run 51787349544 on the red-main fix #5629, `3544ab7dc`, went green): 58 min, 8 red main runs |
| #5656, merged 17:21:09Z as `7a505217b` | `drizzle/deploy/0191_catalog_job_last_full_read.sql`, `drizzle/schema.ts`, `functions/jobs/[id].ts`, `server/jobExplorerStore.ts`, `server/jobSources/catalogSyncStore.test.ts`, `server/jobSources/catalogSyncStore.ts`, `server/jobSources/sync.ts` | 51817118125 | Shard 1 job 160195297854 logged the same skipped-journey line at 16:49:49Z; shards finished in 40-50 s; `e2e journeys` green | Main CI runs 51821083320 (17:21:12Z), 51824939586 (17:52:58Z), 51826564642 (18:06:23Z), 51830133849 (18:35:20Z) failed on 13 journey tests: `e2e/jobs-index.e2e.ts:328` and `e2e/board-discovery-release.e2e.ts:144` (Zod `Unrecognized key: "lastFullReadAt"`: `server/jobExplorerStore.ts` returns a field the strict schema at `shared/jobsResults.ts:747` / `shared/jobCatalog.ts:104` does not declare), `e2e/jobs-results.e2e.ts:18`, `e2e/job-catalog-sync.e2e.ts` x7 (147, 179, 245, 330) and `e2e/catalog-sync-scale.e2e.ts` x3 (142, 203, 219) (`Unknown column 'lastFullReadAt' in 'field list'`: the hand-kept migration replay at `e2e/job-catalog-sync.e2e.ts:22-30` omits the 0191 migration). Issue #5667 filed 18:10:24Z. Main red from 17:21:09Z; a `fix-main-8486be20` lock was claimed at 18:40:34Z with no commit by 19:07Z |

**Cost of the skip vs the cost of the fix.** A real journey run takes each shard 5.6-6.7 minutes in parallel (green main run 51807047060: started 15:27:30-31Z, finished 15:33:07-15:34:11Z); GitHub-hosted standard minutes on this public repository are free. Adding `server/` and `drizzle/` costs about 6 minutes of wall clock on a server or migration pull request, once per push. The two skipped-journey merges cost 58 minutes + 106 minutes and counting of red main, 8 + 4 red main CI runs, 13 failing journey tests, two bug issues and two red-main fix cycles in one day. Every red main holds every landing (D-324).

**Not already covered.** `docs/plans/assignments.json` (1,571 rows on origin/main) has no row naming the journey path filter (`FIX-red-main-ci-vitest-lines` is done and only fixed a CI shape test reading a vitest path pattern); 99 open pull requests at 19:06Z name neither the filter nor a server-path change to it; no decision since D-1242 touches it (D-1242 fixed the PR unit `--changed` selector; D-1231 only hands a red main's fix out sooner).

## What to build (`owns`)

- **`.github/workflows/ci.yml`**: in the "Does this change reach a journey?" step, add `server/` and `drizzle/` to the path regex at `:582` (e.g. `^(client/|server/|drizzle/|e2e/|shared/|design/|index\.html|...`), and replace the `:580-581` comment with why they are on it: the journeys run `dist/index.js` built from `server/` and MySQL built by `scripts/e2e-server.mjs prepare` from `drizzle/` and `drizzle/deploy/`. Keep `docs/` and other `.github/workflows/*.yml` out (the 24 Dec intent for them stands), keep every fail-closed read unchanged (`FULL_SUITE`, unreadable base, unreadable diff all select the journeys), and leave `functions/` out on purpose: the journey harness never loads Pages Functions (it runs `dist/index.js`).
- **`scripts/ciMarkerSkip.test.ts`**: add a red-first pin that reads the "Does this change reach a journey?" step out of `.github/workflows/ci.yml`, extracts its `grep -Eq` path regex, and asserts it selects the journeys for `server/jobSources/catalogSyncStore.ts`, `drizzle/schema.ts` and `drizzle/deploy/0191_catalog_job_last_full_read.sql`, while it does not select for `docs/plans/CI-speed-dec17.md`, `README.md` or another workflow file (`.github/workflows/deploy-api.yml`). The pin fails on today's main and passes with the change.
- **This packet**: Status line.

Out of scope: no runtime product, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal or ranking-order change; no change to the e2e harness or shard plan; no change to main or merge-queue behaviour (they already run every shard).

## 10/10 precheck (D-437)

- **Any entry path:** every pull request event on a branch push takes the same step; main and the merge queue stay on `FULL_SUITE=true`; docs-only pull requests still exit before the filter; a fork or unreadable diff still runs the journeys.
- **Empty, error, offline states:** an unreadable diff, an unreadable base or an absent base all keep `ui_relevant=true`; the pin names the missing path in its failure message.
- **Trust:** the required `e2e journeys` check only reads green after the four shards ran the journeys on a pull request whose diff touches the server or the deploy migrations.

## Acceptance and rollback

1. A diff that touches `server/...` or `drizzle/...` selects the journeys (`ui_relevant=true`) on a branch push; `docs/...`, `README.md` and other workflow files still do not.
2. `scripts/ciMarkerSkip.test.ts` pins the three runtime path samples above and the two negative samples; the pin fails on `5f343939e` and passes with the change.
3. Fail-closed behaviour is unchanged: unreadable base/diff still runs the journeys; `FULL_SUITE=true` on main and `merge_group` is untouched.
4. The row's own pull request changes `.github/workflows/ci.yml` (already on the filter), so its exact-head CI runs all four e2e shards green as proof.
5. `pnpm check`; focused `vitest run scripts/ciMarkerSkip.test.ts`; `node scripts/design-token-audit.mjs`; `bash scripts/lint-deploy-migrations.sh`; `node scripts/check-deploy-triggers.mjs`; exact-head CI.
6. No runtime, server, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy or legal-text change.

**Rollback:** remove `server/` and `drizzle/` from the regex and restore the comment in `.github/workflows/ci.yml`, and remove the pin.

## Status

- CI-journeys-server-gate: done — 569414598 — DeepSeek V4.1 Flash 1214 · 177a, 2026-12-26 — added `server/` and `drizzle/` to the journey path filter in `.github/workflows/ci.yml` (the journeys run `dist/index.js` built from `server/` against MySQL built by `scripts/e2e-server.mjs prepare` from `drizzle/` and `drizzle/deploy/`), updated the comment and skipped-journey message, kept `docs/`, other workflows and `functions/` out; red-first pin in `scripts/ciMarkerSkip.test.ts` (52/52 pass); `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh` and `node scripts/check-deploy-triggers.mjs` pass; exact-head CI runs all four e2e shards.
