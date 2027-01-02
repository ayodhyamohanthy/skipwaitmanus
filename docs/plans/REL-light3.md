# REL-light3: release light 3 "Landed cleanly" reads red for a properly squash-merged release because it still requires a two-parent merge commit

**Implementation built; landing validation in progress · Tier 2 · ROADMAP.** [Decision](../decisions/D-99999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999920270102.md) · `agent/queue/rel-light3` · no dependencies. Landing takeover: Codex GPT-6 · 0f56, 3 Jan 2027.

**Human:** An operator reads the seven release lights (D-212) and sees "Landed cleanly: red" on a clean release: PR #8007's changes are live, its branch and markers are retired and its commit is on main, but the light says the landing is dirty because the commit is a squash — the method the repo now requires (`docs/DEPLOY.md:23`). The false red hides a real dirty landing (an unretired branch or marker, or a release commit not on main) and keeps "all seven green" from ever being true for a squash release.

## Evidence (1 Jan 2027, origin/main `790ee579a3`; live API `1df2aea7d1`, live web `d1ae9c4a58`; status board read 20:32 UTC)

- **The check.** `scripts/nextTaskReleaseRead.mjs:77-88` reads the live web commit's pull request (`/commits/<sha>/pulls`, matching `merge_commit_sha === liveWeb`), its ancestry (`merge-base --is-ancestor liveWeb origin/main`), its retired refs (`for-each-ref` on `origin/<head ref>`, `origin/agent/review/<slug>`, `origin/agent/heartbeat/<slug>`) and its parent count (`rev-list --parents -n 1 liveWeb`), then sets `landed = parents === null || refs === null || ancestry === null ? "unknown" : parents.trim().split(/\s+/).length === 3 && !refs ? "green" : "red"`. `parents.length === 3` demands a two-parent merge commit.
- **The live red.** The status board at 20:32 UTC printed `Web SHA: d1ae9c4a58… · API SHA: 1df2aea7d1…` and `3. Landed cleanly: red — merged PR into main, merge commit and retired branch/markers`. Live web stayed `d1ae9c4a58` while the live API was `1df2aea7d1`, checked directly at 20:50 UTC: `https://skipwait.me/api/health/ready` answers `1df2aea7d1…` and the page `git-commit` meta is `d1ae9c4a58…`.
- **The live web commit is a GitHub squash.** PR #8007 (`agent/device/matrix-every-route-20270102`) merged at 2026-01-01T19:09:47Z with `merge_commit_sha` `d1ae9c4a58a89711eaa59cac4e17f6aac5c1a2d4`; `git log -1 d1ae9c4a58` shows committer `GitHub <noreply@github.com>` and `git rev-list --parents -n 1 d1ae9c4a58` prints two fields (`d1ae9c4a58… a1a1f103aa`). Its head branch and the `agent/review/matrix-every-route-20270102` and `agent/heartbeat/matrix-every-route-20270102` refs are gone (`git ls-remote origin` and local `for-each-ref` empty), and `git merge-base --is-ancestor d1ae9c4a58 origin/main` exits 0: ancestry and retired refs hold, only the parent count fails.
- **The rule it contradicts.** `DEPLOY-squash-only` (commit `b80dc4a377`, 31 Dec 2026) made squash the required landing method on every path: `scripts/autoLand.mjs:198` (`merge_method: "squash"`), `.github/workflows/dependabot-auto-merge.yml` (`gh pr merge --squash`), the picker's merge route and `scripts/squashOnlyMergePaths.test.ts`. `docs/DEPLOY.md:23-25` ("What a merge publishes"): "Merge with a squash of a branch rebased onto the current tip, always… A merge commit's tree is never the tree any pull-request run tested… A squashed commit's tree is the tested tree." Open PR #7470 (`PROCESS-squash-only-instructions`) aligns the remaining instruction docs and does not touch the light.
- **What it costs.** Light 3 is one of the seven release lights (D-212). `releaseLandingHold` (`scripts/nextTaskCore.mjs:2595-2599`) holds landings only on lights 4-7 red, so this red does not hold landings today; it is a false red that will reappear every time a squash-merged release is the live web commit, and it masks a real light-3 red (an unretired branch or marker, or a release commit off main).
- **Tests today.** `scripts/nextTaskReleaseRead.test.ts:49` stubs `rev-list --parents -n 1 ${WEB}` as `${WEB} ${HEAD} ${OLD}` (three fields, a merge commit) and the seven-green case depends on it; no test covers a single-parent squash.
- **Not covered** (1 Jan 2027; `docs/plans/rows/`, `docs/decisions/` on `origin/main` and every open pull request's changed files checked): no row, packet or decision names light 3 or `nextTaskReleaseRead.mjs`, and no open PR touches it. Open PR #7470 is the docs alignment only; open PR #8053 registers `DEPLOY-incident-8031` (the Deploy API smoke probe at incident #8031), a different defect.

## What to build (`owns`)

`scripts/nextTaskReleaseRead.mjs`, `scripts/nextTaskReleaseRead.test.ts`, this packet and its row file.

- **`scripts/nextTaskReleaseRead.mjs`** — in `governanceRead`, keep the PR match, ancestry and retired-refs check unchanged, and accept the released commit's parentage the way the deploy resolver now does: green when the parents are two (a historical two-parent merge commit) or one (a single-parent squash, whose tree is the PR's tested tree); unknown when a read is unreadable; red when any of ancestry, parents or refs says dirty, including a non-ancestor commit and any live branch/review/heartbeat ref.
- **Red-first tests in `scripts/nextTaskReleaseRead.test.ts`** — a fixture whose `rev-list --parents -n 1 ${WEB}` returns `${WEB} ${PARENT}` (a single-parent squash) with retired refs is red on origin/main `790ee579a3` (light 3 red) and green after; the existing two-parent fixture, the live-ref red and the not-on-main red stay green.
- **Not in scope:** no change to the deploy resolver, the landing paths, `AGENTS.md`/`DELEGATION.md`/`DEPLOY.md` (open PR #7470), release lights 1-2 or 4-7, any route, response, client code, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal text or ranking order.

## 10/10 precheck (D-437)

- **Truth (D-153):** the light reports what the deploy resolver accepts: a tested squash ("Landed cleanly: green") and a dirty landing ("red") are told apart.
- **Any phone / accessibility:** no layout, control or copy change.
- **Empty, error, offline:** unreadable GitHub data stays "unknown", never green; no new runtime request for users.

## Acceptance

- Red-first tests in `scripts/nextTaskReleaseRead.test.ts` fail on origin/main `790ee579a3` and pass after; the focused `scripts/nextTaskReleaseRead.test.ts` file stays fully green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, focused vitest and `pnpm build` pass; required CI on the exact head is green (D-082).
- No change to the deploy resolver, the landing paths, any route, response, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal text or ranking order.

## Sources

- Status board read 20:32 UTC; live reads 20:50 UTC (`https://skipwait.me/api/health/ready`, page `git-commit` meta); `git rev-list --parents -n 1 d1ae9c4a58`, `git log -1 d1ae9c4a58`, `git merge-base --is-ancestor d1ae9c4a58 origin/main`, `git ls-remote origin` on 1 Jan 2027.
- Code on origin/main `790ee579a3`: `scripts/nextTaskReleaseRead.mjs:77-88`; `scripts/nextTaskReleaseRead.test.ts:49`; `scripts/nextTaskCore.mjs:2595-2599`; `scripts/autoLand.mjs:198`; `docs/DEPLOY.md:23-25`; commit `b80dc4a377`.
- PR #8007, PR #7470 (open), PR #8032 (merged), PR #8053 (open), incident #8031.
- D-212, D-520 (5), D-437, D-153, D-434, D-200, D-085, D-515.

## Status

- REL-light3: registered — DeepSeek V4.1 Flash 1214 · a4b1 — 2027-01-02 — CEO review (D-085, D-515 stand-in — the board's red, blocked and re-sync rows), origin/main `790ee579a3`; repair and its red-first test pending a separate assignment.
- REL-light3: in progress — new-provider-11/deepseek/deepseek-v4.1-flash-1214-fre · 595d — 2027-01-02 — branch agent/queue/rel-light3
- REL-light3: built (historical validation; landing pending) — new-provider-11/deepseek/deepseek-v4.1-flash-1214-fre · 595d — 2027-01-02 — branch agent/queue/rel-light3 @ 5a09ed8fca (merged with origin/main 562dd4a8aa) — `scripts/nextTaskReleaseRead.mjs` accepts a single-parent squash (parents length 2) as well as a historical two-parent merge (3) for light 3 "Landed cleanly"; ancestry, retired-refs and unknown/unreadable checks unchanged, any other parent shape still red. Red first: new squash fixture read light 3 red before the fix; test file 36/36 after, focused release suites 77/77; pnpm check, design-token audit, lint-deploy-migrations and check-deploy-triggers clean; pnpm build 0; full vitest 2,068 files / 38,610 tests passed, remaining failures are macOS 127.0.0.x loopback env tests plus main's own D-PENDING and DIRECTORY_LIST_MAX_AGE_MS failures (present on unmodified main); required CI on the exact head pending.


## Landing takeover read receipt — 3 Jan 2027

- Session: Codex GPT-6 · 0f56; picker assigned LAND of existing PR #8096. Main integrated: `09bff72660b2aba94f9f6585f3a2cc02c6ac0bf7`; merge checkpoint `be3b8f7608`.
- Read: `docs/BRIEF.md`, `docs/BUILD_CONTINUITY.md`, `AGENTS.md`, `COLLABORATION.md`, `docs/DECISIONS.md` and the task's registration, `docs/PRD.md`, `docs/KIT_V4_BUILD_PLAN.md` §3b, `docs/BUGFREE_GATE.md`, `docs/SYSTEM_MAP.md`, `docs/DEPLOY.md` and D-4004. D-509 sets the picker order; D-370/D-1127 retain exact required CI; DEPLOY-squash-only governs landing. No newer decision changes this row's scope.
- Prior outcome: PR #8096's existing implementation `5a09ed8fca` and evidence `bfe12804ce` had not landed. The historical local failures and green head do not verify this integrated tree. The takeover preserves main's separate REL-light2 required-check logic.
- Goal: make the release board distinguish a clean published fix from a dirty landing, so operators can trust the release signal while fixing referral journeys. Owned paths remain the release adapter, its test, this packet and its row; no user surface or production runtime changes.
- Acceptance repair inside the same adapter: `merge-base --is-ancestor` returns the same nullable result for a negative predicate and a Git error. A valid SHA from `rev-list -1 origin/main..<release>` proves off-main membership and makes light 3 red; absent/unreadable proof stays unknown. The two new ancestry cases failed before implementation (2 failed, 5 passed in the focused REL-light3 run); root and more-than-two-parent controls already passed. PR matching and retired-ref requirements stay intact.
- BrowserStack is inapplicable to this CLI-only release observation; no mobile or browser verification is claimed.
