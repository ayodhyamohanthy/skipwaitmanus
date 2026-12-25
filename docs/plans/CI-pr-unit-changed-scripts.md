# CI-pr-unit-changed-scripts: the PR unit job selects tests that run a changed script as a process

**Registration only · 24 Dec 2026 · `todo` · Tier 2 · L6.** [D-1242](../decisions/D-1242.md) · `agent/queue/ci-pr-unit-changed-scripts` · no dependencies. Implementation needs a separate assignment.

**Human:** A change to a script that tests run as a child process goes green on its PR and breaks main, blocking every landing and deploy until a fix lands. The PR's own checks should catch it.

## Reproduce the finding

24 Dec 2026, issue [#5350](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/5350): PR #5329 changed `scripts/e2e-server.mjs` (`supplyRewardGrants` added to `DEPLOY_OWNED_TABLES`). Every required check on the PR passed and it merged as `ff067867b`; main CI then failed in `unit tests (shard 1/1)` and `unit + component + route tests` on `scripts/migrationGateCleanup.test.ts > [DB-2]` (`AssertionError: R01: exact deploy-owned drop list, children first`), keeping main red from 10:59 to about 11:39 UTC until #5341 added the line to the test.

`.github/workflows/ci.yml:325` runs `pnpm vitest run --changed="$BASE_SHA" --passWithNoTests --shard=...` on pull requests. `--changed` selects tests by their import graph; `scripts/migrationGateCleanup.test.ts` never imports `scripts/e2e-server.mjs` — it runs it in a child process (`spawnSync`, `SUBJECT_FILE = scripts/e2e-server.mjs`).

## Acceptance and rollback

1. A change to a script that a test runs as a child process selects that test in the PR unit job (for example `scripts/e2e-server.mjs` selects `scripts/migrationGateCleanup.test.ts`).
2. The selection stays fail-closed: an unreadable base or an unmapped changed script runs the full shard, never a fast green.
3. Red-first unit test pinning the selection; `pnpm check`; exact-head CI.
4. No runtime, server, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy or legal-text change.

**Rollback:** revert the CI selection change.

## Status

- CI-pr-unit-changed-scripts: todo — registered by CEO review (D-1242) — DeepSeek V4.1 Flash 1214 · b98e — 2026-12-24 — no implementation yet.
- CI-pr-unit-changed-scripts: in progress — new-provider-18/deepseekv4.1-flash-1214 · 71c2 — 2026-12-25 — branch agent/queue/ci-pr-unit-changed-scripts
- CI-pr-unit-changed-scripts: implemented — new-provider-18/deepseekv4.1-flash-1214 · 71c2 — 2026-12-25 — `scripts/ciChangedScripts.mjs` prints the changed scripts under `scripts/` that no vitest test maps to (import graph or spawned process); the PR unit job sets `FULL_SUITE=true` and runs the full shard when it prints any; an unreadable base exits non-zero. Red-first `scripts/ciChangedScripts.test.ts` (15 tests). PR #5534 merged e8a0f567c; #5540 restructures the check to reuse the pinned full-shard branch (ciMarkerSkip pin). Focused: ciChangedScripts 15/15, ciMarkerSkip 50/50, ciChangedScriptTests 67/69 (2 repo-reading tests timed out under local load ~100). Local gate: check 0, token audit OK, migration lint OK, deploy triggers OK; full vitest incomplete under load (31 timeouts/unrelated failures); build pending. Exact-head CI on #5540: typecheck, unit tests 3/3, production build pass; e2e pending.
- CI-pr-unit-changed-scripts: done — `a934bb049` — Claude Code · db76 — 2026-12-25 (D-942 re-sync).
  - **Builds merged:** PR #5534 as `e8a0f567c`, PR #5540 as `f6f25accf` and PR #5542 as `a934bb049`.
  - **Main CI:** green on `f6f25accf` and on `a934bb049`.
  - **Acceptance re-checked on a throwaway commit over main:**
    - Changing `scripts/e2e-server.mjs` selects `scripts/migrationGateCleanup.test.ts` through `scripts/ciChangedScriptTests.mjs` (acceptance 1).
    - A new script that no test maps to is listed by `scripts/ciChangedScripts.mjs`, so the job runs the full shard (acceptance 2).
    - An unreadable base exits 1 (acceptance 2).
