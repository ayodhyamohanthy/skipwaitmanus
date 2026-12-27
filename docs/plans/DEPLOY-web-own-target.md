# DEPLOY-web-own-target: Deploy Web targets the live API's commit, so a client-only merge reaches nobody until the next API deploy (#5774)

**Registration only · 27 Dec 2026 · `todo` · Tier 2 · ROADMAP · P1 (named by its registration decision).** [Decision](../decisions/D-1312.md) · `agent/queue/deploy-web-own-target` · no dependencies · owns `scripts/rollbackTarget.mjs`, `scripts/rollbackTarget.test.ts`, `.github/workflows/deploy-pages.yml`, `scripts/require-green-release.mjs`, `scripts/requireGreenRelease.test.ts`, `scripts/nextTaskReleaseRead.mjs`, `scripts/nextTaskReleaseRead.test.ts`, `scripts/releaseSmokeCore.mjs`, `scripts/releaseSmoke.test.ts`, `scripts/releaseVerifyCatchUp.mjs`, `scripts/releaseVerifyCatchUp.test.ts`, `scripts/deployWebCatchUp.mjs`, `scripts/deployWebCatchUp.test.ts`, `scripts/deployPagesBuildInfo.test.ts`, `vite.config.ts`, `docs/DEPLOY.md`, `docs/plans/REL-web-target-verify.md`, this packet, its task row file and `docs/plans/assignments.json`. Implementation needs a separate assignment.

**Human:** a fix a customer reported merges on main with green CI; the served page keeps the old behaviour, and it can stay that way for hours — the owner measured the served build **40 commits behind main** — because the web deploy is pinned to the commit the last API release served. The person who reported the fix sees no change and no error. On the outside everything reads green: `/api/health/ready` says `ready`, every deploy run succeeded.

## Evidence (26-27 Dec 2026; main `f65fbc957`)

**Issue [#5774](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/5774)** (open, labelled `bug`, created 26 Dec 2026 11:34:58Z). The owner's comment of 26 Dec 17:39Z measures it:

- the served job page `git-commit` meta and `/api/health` both read `3e40d6fe` (the merge of #5757);
- `origin/main` was `ea196c22` (the merge of #5781);
- the served build was **40 commits behind main** and did not contain `dd22c94` (the merge of #5768), so #5768's after-measurement could not be taken on the served page.

The issue corrects an earlier service-worker attribution (`/sw.js` handles navigations with `cache: 'no-store'`; Vite assets are content-hashed, so the worker cannot serve stale app code): the served page's `git-commit` meta already read one sha while the page showed old behaviour because the web built a commit that did not contain the new code.

**Code read on main `f65fbc957`:**

- `.github/workflows/deploy-pages.yml:72-75` (release-gate) and `:96-105` (deploy) resolve the target with `node scripts/rollbackTarget.mjs web-target`. `:109` checks out `steps.target.outputs.sha`; `:149` builds with `VITE_GIT_COMMIT_SHA: ${{ steps.target.outputs.sha }}`; `:374` records `release/web-target` on the run's head commit.
- `scripts/rollbackTarget.mjs:156-205` (`webTarget`) reads `refs/tags/api-runtime` and sampled `/api/health` commits (5 samples, 60 s deadline) and returns the live API's commit — `REL-web-follows-api` (owner, 21 Dec 2026; D-1085/D-1119, "the web may not run ahead of the verified release"). A `client/**`-only merge starts no Deploy API run, so the web target never advances to it until a later API-path merge deploys. `deploy-pages.yml`'s `Wait for the live API to still run this commit` step (`:198-215`, `rollbackTarget.mjs wait-api`) refuses any web target the live API does not contain.
- `vite.config.ts:183-199` (`gitCommitMetaPlugin`) and `:203-225` (`swBuildStampPlugin`) read `commit-sha.txt` first — written only by `deploy-api.yml:360` holding the API target — then fall back to `git rev-parse --short HEAD`. On a Pages build the checkout is the web target, so while the target is the API's commit the `git-commit` meta and `__SW_BUILD__` cache stamp are the API's sha and do not change on a client-only merge.
- The readers are already built for a target independent of the API: `scripts/nextTaskReleaseRead.mjs:80-92` reads the `release/web-target` status as `expectedWeb` (REL-web-target-verify); `scripts/releaseSmokeCore.mjs:401-434` records `release/verified` on the web target; `scripts/require-green-release.mjs:370-410` (`supersededBy`) compares the web target with the live site's `git-commit` meta.
- The shared-schema safety net exists: `scripts/require-green-release.mjs:734-777` (`schemaSkewProblem`, D-1258) refuses a web deploy whose `shared/` modules (imported by Pages functions) disagree with the live API commit; `deploy-pages.yml:303-326` runs it (`--schema-skew --web-sha`).
- `scripts/deployWebCatchUp.mjs` (D-388) already resolves its decision target as the newest commit whose own CI is green (it says "resolved exactly as the API deploy resolves its target, so both surfaces converge on the same commit"); `deploy-api.yml:113-120` resolves that target from `GET /repos/{repo}/actions/workflows/ci.yml/runs?branch=main&status=success&per_page=1` → first `head_sha`.

**Not covered:** the board (1,600 rows on `f65fbc957`) has no row for #5774 or the web target policy; no decision file rules it. Open PR #5866 registers `DEPLOY-web-cache-headers` for the static `_headers` rules only (separate `sw.js` / `/assets/*` cache-control observations from the same issue) and explicitly does not reopen the target policy, the build stamp or release identity.

## What to build (`owns`)

**Chosen shape** (issue #5774's three directions together; the owner's 26 Dec comment names it — "a web deploy should be able to name its own sha, and the page meta should be compared against main, not against `/api/health`"). This amends D-1119's "the web may not run ahead of the verified release" clause for a web-only target.

1. **`scripts/rollbackTarget.mjs`: web target = the web's own merge.** `web-target` resolves the newest green main commit the way `deploy-api.yml:113-120` (`resolve-target`) and `deployWebCatchUp.mjs` do: `GET /repos/{repo}/actions/workflows/ci.yml/runs?branch=main&status=success&per_page=1` with `GITHUB_TOKEN`/`GITHUB_REPOSITORY`/`GITHUB_API_URL` → the first run's `head_sha`; fail closed when the read fails, is non-2xx, or carries no run. It does not read `/api/health` or `api-runtime` for the target. Keep `wait-api` and the rollback helpers unchanged. Export the pure resolver for its test.
2. **`.github/workflows/deploy-pages.yml`:** give both target-resolution steps the GitHub token/repo env the resolver needs. Keep `require-green-release --target web` on the exact target and the D-1258 `--schema-skew --web-sha` gate against the live API commit. Replace the unconditional `Wait for the live API to still run this commit` step with a conditional one: read the live API commit (`/api/health/ready`), and if `git diff --name-only <live-api-sha> <target>` touches an API runtime path — the `runtime=…` regex read from `scripts/classify-api-changes.sh` via `apiPathsOf` (`scripts/deployApiCatchUp.mjs`) and `matchesAnyPath` (`scripts/deployWebCatchUp.mjs`) — run today's `wait-api` convergence check; when the changed paths are client/web-only (no API runtime path), skip the wait so the client-only merge ships at once. Fail closed when the live API commit cannot be read. Keep the build at the target, `VITE_GIT_COMMIT_SHA` = target and the `release/web-target` status recording the target.
3. **Release identity reads the web target, not `/api/health`:** `scripts/nextTaskReleaseRead.mjs` and `scripts/releaseSmokeCore.mjs` / `scripts/releaseVerifyCatchUp.mjs` must treat the recorded `release/web-target` (the web's own merge) as the expected web sha; light 5 is green when the served page's `git-commit` meta equals it and the live API equals `api-runtime`, even when the web target is newer than the API commit. Remove or adjust any assumption that the web target equals or descends from the live API commit (`scripts/require-green-release.mjs` `--target web` path). Do not weaken `supersededBy` or the schema-skew rule.
4. **`vite.config.ts`: stamp the page meta and worker cache with the web target.** `gitCommitMetaPlugin` and `swBuildStampPlugin` prefer the build's own target (`VITE_GIT_COMMIT_SHA` / `TARGET_SHA`, which `deploy-pages.yml:149` sets to the target) before `commit-sha.txt` (the API build's file) and git HEAD — so every web deploy, including a client-only merge, writes a new `git-commit` meta and a new `__SW_BUILD__` stamp and `activate` drops the old cache.
5. **Red-first tests:**
   - `scripts/rollbackTarget.test.ts`: `web-target` returns the newest green `ci.yml` run's `head_sha` (not the live API commit, not `api-runtime`), makes no `/api/health` read for the target, and fails closed on an unreadable response or no green run. Update the tests that pin the old API-derived target.
   - `scripts/requireGreenRelease.test.ts` / `scripts/nextTaskReleaseRead.test.ts` / `scripts/releaseSmoke.test.ts` / `scripts/releaseVerifyCatchUp.test.ts`: a web target newer than the live API commit with green CI on that target and a matching `release/web-target` passes, and the release reader reads light 5 green with served page meta = web target and live API = `api-runtime`; the existing target-status tests stay green.
   - `scripts/deployPagesBuildInfo.test.ts`: target resolution still runs in both jobs (the last `rollbackTarget.mjs web-target` command), and the wait step is skipped for a client-only diff and kept for an API-path diff.
   - `scripts/deployWebCatchUp.test.ts`: its newest-green target and decisions stay green.
   - A stamp test (pure helper or mocked fs) proving the target env wins over `commit-sha.txt` and git HEAD and that a new web target changes the stamp.
6. **Docs in the same PR:** `docs/DEPLOY.md` and `docs/plans/REL-web-target-verify.md` state the new target rule; this packet, `docs/plans/tasks/1488-DEPLOY-web-own-target.json` and `docs/plans/assignments.json` — row state only.

## Never

- No change to the shared-schema skew rule (D-1258), the green-CI gate, rollback/`rollbackTarget.mjs` rollback modes, the deploy triggers, required CI, or the release gate's red/refused rules.
- No product code, copy, price, money, login method, identity, privacy, legal-text, schema, migration, switch, environment key or dependency change.
- No direct push to `main`, no weakened test, no bypass of any deploy gate.

## 10/10 precheck (D-437)

- **Every merge type:** a client-only merge reaches the served page on its own web deploy while the API stays on an older commit; a merge that changes API runtime paths still waits for the API to converge, as today; a schema disagreement under `shared/` is still refused by the D-1258 gate.
- **The #5774 case:** a web target newer than the live API commit with its own green CI passes `--target web`, deploys, and the served page's `git-commit` meta and `/sw.js` `__SW_BUILD__` both equal the web target.
- **Release identity:** light 5 compares the served page with the recorded web target and the API with `api-runtime`; it never compares the web sha with `/api/health`.
- **Error, timeout, offline:** an unreadable CI run list fails the target resolver closed (no deploy); an unreadable live API commit fails the schema-skew gate closed; no new exception path and no new secret.
- **Truth:** no user-facing copy changes; `release/web-target` and `build-info.json` still state exactly what was deployed.

## Acceptance

- Red-first tests fail before the change and pass after; `pnpm vitest run scripts/rollbackTarget.test.ts scripts/requireGreenRelease.test.ts scripts/nextTaskReleaseRead.test.ts scripts/releaseSmoke.test.ts scripts/releaseVerifyCatchUp.test.ts scripts/deployWebCatchUp.test.ts scripts/deployPagesBuildInfo.test.ts` and `pnpm check` pass on the branch merged with latest main; required CI green on the exact head (D-082).
- Live proof after release: a genuinely client-only merge lands and the served page's `git-commit` meta advances to it while `/api/health` stays on an older commit; its `/sw.js` carries a new `__SW_BUILD__`; release light 5 is green.
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change.

## Sources

- Issue #5774 (open, `bug`, 26 Dec 2026 11:34:58Z) with the owner's measurement comment (26 Dec 17:39Z); open PR #5866 (`DEPLOY-web-cache-headers`, static `_headers` only); board 1,600 rows on main `f65fbc957`.
- `.github/workflows/deploy-pages.yml:72-75,96-105,109,149,198-215,303-326,374`; `.github/workflows/deploy-api.yml:113-120,360`; `scripts/rollbackTarget.mjs:156-205`; `vite.config.ts:183-225`; `scripts/nextTaskReleaseRead.mjs:80-92`; `scripts/releaseSmokeCore.mjs:401-434`; `scripts/require-green-release.mjs:370-410,734-777`; `scripts/deployWebCatchUp.mjs`; `scripts/deployApiCatchUp.mjs` (`apiPathsOf`); `scripts/classify-api-changes.sh`.
- D-212, D-1119, D-1085, D-1258, D-541, D-388, D-153, D-434, D-200, D-085.

## Status

- DEPLOY-web-own-target: in progress — DeepSeek V4.1 Flash 1214 · cbc3 (takeover from DeepSeek V4.1 Flash 1214 · 9815) — 2026-12-27 — branch agent/queue/deploy-web-own-target
- DEPLOY-web-own-target: todo — registered by CEO review (decision file `D-1312`, 27 Dec 2026) — new-provider-13/deepseek/deepseek-v4.1-flash-1214-fre · 190e — no implementation yet.
- DEPLOY-web-own-target: done — DeepSeek V4.1 Flash 1214 · cbc3 — 2026-12-27 — `web-target` resolves the head of the newest green `ci.yml` run on main (GitHub API, fail closed; no health/api-runtime read); `api-wait-needed` keeps `wait-api` only when the diff from the live API commit touches an API runtime path (`apiPathsOf` + `matchesAnyPath`, unreadable live API refuses); `deploy-pages.yml` passes token/repo and copies the helper modules and gates the wait on it; `buildCommitSha` makes the git-commit meta and `__SW_BUILD__` stamp prefer `VITE_GIT_COMMIT_SHA`/`TARGET_SHA`; release-identity tests read a web target newer than the live API at its own SHAs; focused 7 suites 360/360 on merged main `ef6b810a1`, `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` green, shared-file drift pass; PR #6002; live client-only-merge proof pending the first release after merge.
