# DEPLOY-catchup-duplicate-if: all three catch-up workflows fail on every push because the D-864 once-per-head step left two `if:` keys in the dispatch step

| Field | Value |
|---|---|
| Task / tier | `DEPLOY-catchup-duplicate-if` / Tier 2 |
| Lane / branch | `deploy-catchup-duplicate-if` / `agent/queue/deploy-catchup-duplicate-if` |
| Packet | `docs/plans/DEPLOY-catchup-duplicate-if.md` |
| Depends on | none |
| Tracked issue | none (found in the 20 Dec 2026 CEO review, focus: the board's red, blocked and re-sync rows; D-212, D-541, D-551, D-864, D-865, D-166, D-085) |
| Checked | main `6077d5342` (20 Dec 2026), D-900 |

## Why

Commit `67d58caab` (D-864/D-865, 20 Dec 2026 14:39 IST) added a "Decide this head once" step to all three
catch-up workflows and put `if: steps.once.outputs.skip != 'true'` on the dispatch step — directly above the
existing `if: steps.owed.outputs.deploy == 'true'` (or `verify == 'true'`). Two `if:` keys in one YAML mapping
is invalid YAML, so GitHub refuses the whole workflow file and creates no jobs:

```
$ gh run view 50638359884
X main .github/workflows/deploy-api-catch-up.yml · 50638359884
Triggered via push about 5 minutes ago
X This run likely failed because of a workflow file issue.
```

Every push to main since `67d58caab` has produced three failed runs (`deploy-api-catch-up.yml`,
`deploy-web-catch-up.yml`, `release-verify-catch-up.yml`) and no catch-up has run. The catch-up is the
automatic retry for a Deploy API/Web run the release gate refused (D-541) and for a skipped Release verify
(D-551); while it is dead, a refused deploy or skipped verification waits for a person to dispatch it.

| Workflow | Duplicate keys (main `6077d5342`) | Introduced by |
|---|---|---|
| `.github/workflows/deploy-api-catch-up.yml` | lines 70-71: `if: steps.once.outputs.skip != 'true'` then `if: steps.owed.outputs.deploy == 'true'` | `67d58caab` |
| `.github/workflows/deploy-web-catch-up.yml` | lines 67-68: `if: steps.once.outputs.skip != 'true'` then `if: steps.owed.outputs.deploy == 'true'` | `67d58caab` |
| `.github/workflows/release-verify-catch-up.yml` | lines 65-66: `if: steps.once.outputs.skip != 'true'` then `if: steps.owed.outputs.verify == 'true'` | `67d58caab` |

A line-based duplicate-key scan over every `.github/workflows/*.yml` finds exactly these three and no others.
The three workflow tests did not catch it because each matched the dispatch step's `if:` line on its own and
never checked that the step had only one `if:` key.

## What to build (`owns`)

- **`.github/workflows/deploy-api-catch-up.yml`**, **`.github/workflows/deploy-web-catch-up.yml`**,
  **`.github/workflows/release-verify-catch-up.yml`**: replace the two `if:` lines on the dispatch step with
  one combined condition:
  - API: `if: steps.once.outputs.skip != 'true' && steps.owed.outputs.deploy == 'true'`
  - Web: `if: steps.once.outputs.skip != 'true' && steps.owed.outputs.deploy == 'true'`
  - Verify: `if: steps.once.outputs.skip != 'true' && steps.owed.outputs.verify == 'true'`
  No trigger, permission, step, input or dispatch command changes.
- **`scripts/workflowDuplicateKeys.mjs`** (new): `duplicateMappingKeys(text)` (line-based, dependency-free
  duplicate-key detector for block mappings, skipping block scalar bodies, comments and flow mappings) and
  `workflowDuplicateKeys(dir)` over `.github/workflows/*.yml`.
- **`scripts/check-deploy-triggers.mjs`**: run `workflowDuplicateKeys()` in the required typecheck job and
  fail on any duplicate key, naming the file, line and first occurrence.
- **`scripts/workflowDuplicateKeys.test.ts`** (new, red first): the detector finds the two `if:` keys in a
  dispatch step, passes one combined `if:` and repeated keys in different mappings, ignores block scalar
  bodies/comments/flow mappings, finds a duplicate key in a nested mapping; every repository workflow has no
  duplicate keys; each catch-up dispatch step has exactly one `if:` key with the combined condition.
- **`scripts/deployApiCatchUp.test.ts`**, **`scripts/deployWebCatchUp.test.ts`**,
  **`scripts/releaseVerifyCatchUp.test.ts`**: pin the combined `if:` condition and exactly one `if:` key on
  the dispatch step.
- **This packet**: Status line and evidence.
- **`docs/plans/assignments.json`**: row state only.

No schema, migration, switch, environment key, dependency, trigger, permission, deploy workflow, price,
money, login, identity, privacy or legal-text change.

## 10/10 precheck (D-437)

- **Any session or person reading the board** sees the three catch-up workflows green on the next push
  instead of three failed runs, and a refused deploy or skipped release verify is dispatched by itself again.
- **Truth:** the combined condition is exactly the two conditions the step had (`skip != 'true'` and
  `owed == 'true'`), so the catch-up runs only when it ran before D-864 and only for a head not already
  decided.
- **Failure stays honest:** the duplicate-key guard fails the required typecheck job with the file, line and
  first occurrence; no workflow is silently skipped.
- **No new cost or risk:** no new dependency, provider call, secret, trigger or gate; the deploy workflows
  and their gates are untouched.

## Acceptance

- Red-first `scripts/workflowDuplicateKeys.test.ts` and the three catch-up workflow tests (8 failed against
  the unfixed workflows, 102 passed after the fix); `node scripts/check-deploy-triggers.mjs` passes;
  `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh` and
  `pnpm build` pass; required CI green on the exact head (D-082).
- After landing, the next push to main runs `deploy-api-catch-up.yml`, `deploy-web-catch-up.yml` and
  `release-verify-catch-up.yml` with jobs created and no "workflow file issue" failure; a catch-up run
  reports its decision (deploying/skipped) in the job summary.
- No schema, migration, switch, environment key, dependency, trigger, permission, deploy workflow, price,
  money, login, identity, privacy or legal-text change.

## Sources

- `gh run view 50638359884` ("This run likely failed because of a workflow file issue", no jobs);
  `gh run list --branch main` shows the three catch-up workflows failing on `05a1e1f04`, `192dc25eb`,
  `53632580c` and earlier pushes since `67d58caab`.
- `.github/workflows/deploy-api-catch-up.yml:70-71`, `.github/workflows/deploy-web-catch-up.yml:67-68`,
  `.github/workflows/release-verify-catch-up.yml:65-66`; commit `67d58caab` (D-864/D-865).
- D-212, D-541, D-551, D-864, D-865, D-166, D-085.

## Status

- DEPLOY-catchup-duplicate-if: landed — PR #4038 merged as `ced51bf48` (2026-12-20); red-first 8 failed / 102
  passed after the fix; live on `ced51bf48`: Deploy API catch-up 50648452081 (job `catch-up` 33s), Deploy Web
  catch-up 50648452071 and Release verify catch-up 50648457575/50648452103 all completed success with jobs
  created (no workflow file issue).
