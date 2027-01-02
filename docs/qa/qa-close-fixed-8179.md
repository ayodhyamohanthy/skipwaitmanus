# QA-close-fixed-8179: verification record for issue #8179

Verification record for row `QA-close-fixed-8179` (Tier 2 · ROADMAP · decision `D-4018` · 2 Jan 2027), following [the packet](../plans/QA-close-fixed-8179.md). Verified by session `DeepSeek V4.1 Flash · 50dc` on branch `agent/queue/qa-close-fixed-8179`, on a branch merged with origin/main `fbc3bcd94c` at 18:27 UTC.

## The fix on main

- Issue #8179: Live QA devices — the post-deploy journeys (`live-qa-devices-live.yml`) and the route matrix (`device-matrix.yml`) both start on every completed `Deploy Web (Cloudflare Pages)` run and share the account's single BrowserStack parallel session; nothing serialised them. The matrix holds the slot for most of an hour, so whichever workflow starts second is starved (`browserType.connect: Timeout 240000ms exceeded`, no provider build — runs 53249207081 and 53249207161).
- Merged PR #8194: merge commit `59aa7c39cb3ba102a9fd758a221a83078f24ec10` (2027-01-02T07:53:08Z). `git merge-base --is-ancestor 59aa7c39cb origin/main` exits 0 on origin/main `fbc3bcd94c`.
- One shared `qa-browserstack-slot` tag lease (`scripts/deviceSlotLease.mjs`):
  - `:25` `DEVICE_SLOT_LEASE_TAG = "qa-browserstack-slot"` — creating the tag ref succeeds for one run (201) and is refused for every other (422), so two runs cannot both open provider sessions;
  - `:29` `DEVICE_SLOT_DEFERRED = "deferred (slot busy)"`;
  - `:97` `journeyRunState` — a journey run is "proceeding" while its `decide` gate passed and its demo-accounts-lease is not skipped;
  - `:122` `matrixSlotBlocker` — the matrix yields while another run holds the lease or a journey run is proceeding/undecided;
  - `:333` `acquireJourneysSlot` — the journeys take the slot with a bounded wait and release it; `:292` `acquireMatrixSlot` — the matrix side.
- Wired in the three real-device workflows: `.github/workflows/device-matrix.yml:96,399` (`acquire --priority matrix` / `release`), `.github/workflows/live-qa-devices-live.yml:190,581` (`acquire --priority journeys` / `release`), `.github/workflows/live-qa-devices.yml:51,126` (`acquire --priority journeys` / `release`).
- **Focused tests**, on the branch merged with origin/main `fbc3bcd94c` (2 Jan 2027 18:11 UTC): `pnpm vitest run scripts/deviceSlotLease.test.ts scripts/liveQaWorkflows.test.ts` → **2 files, 58 tests passed** (25 in `scripts/deviceSlotLease.test.ts`, 33 in `scripts/liveQaWorkflows.test.ts`).
- Later change noted: `6d01b2e832` (MATRIX-WAITS, merged 2027-01-02T15:38Z) changed the matrix side to wait up to 30 minutes and fail its lease job when the slot never frees, instead of ending a green `deferred (slot busy)` run. The lease tag, priorities and deferred notice read below are unchanged by it.

## Deploy-triggered pairs read after the merge

All runs below are `workflow_run` runs started by a completed Deploy Web run, after `59aa7c39cb`. Job times are UTC; `device-slot-lease` is the lease job, `devices` the journeys device phase, `matrix` the route matrix job.

### Pair A — Deploy Web completion 11:03:42Z, head `2cd45e47db5bce0e17fdcc94a96e6d9a82025340`

| Run | Workflow | Event | Head | Created → updated | Conclusion |
|---|---|---|---|---|---|
| [53288346941](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/53288346941) | live-qa-devices-live.yml | workflow_run | `2cd45e47db5bce0e17fdcc94a96e6d9a82025340` | 11:03:42Z → 12:15:39Z | failure |
| [53288347024](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/53288347024) | device-matrix.yml | workflow_run | `2cd45e47db5bce0e17fdcc94a96e6d9a82025340` | 11:03:42Z → 11:22:26Z | success (deferred) |
| [53290209787](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/53290209787) | device-matrix.yml | workflow_run | `2cd45e47db5bce0e17fdcc94a96e6d9a82025340` | 11:21:08Z → 11:24:30Z | success (deferred) |

- **Journeys 53288346941**: `decide` success 11:19:52–11:20:14; `device-slot-lease` success 11:21:11–11:21:37 — log notice `BrowserStack device slot held by run 53288346941 (journeys)`; `demo-accounts-lease` success 11:23:15–11:55:16; `devices` failure 11:56:36–12:14:08; `device-slot-lease-release` success 12:15:08–12:15:31; `demo-accounts-lease-release` success 12:15:08–12:15:38.
  - Provider build: `skipwait-devices-53288346941` — iOS build `174aa299a08106175a4db8b827211b05654f7d14`; Android SDK build `152bb45268103664b967e333178d3234c2d9af4c`.
  - BrowserStack sessions (job summary and SDK log): failed `iPhone 16 Pro Max` `3dc3af0fef0d05739cd581cdf1a950990ebb96b4`; passed `iPhone 16 Pro Max` `0c7bad76f32e49436b09a0bc52c19e2acf9cebb0`; Android `d5797f3900e21813f3a02c4d605c72f93f74b859` (passed `ask-and-accept`, then failed `suspended account notice`).
  - Failing step: `suspended account notice` journey — `suspended-sign-in: suspended test account not provisioned: suspended@reviewer.skipwait.me signed in as an ordinary account (the device landed on /explore)` (separate issue #8208, out of scope).
- **Matrix 53288347024**: `device-slot-lease` success 11:22:05–11:22:25 — log notice `deferred (slot busy): slot held by run 53288346941`; `matrix` skipped (acquired=false, no provider session opened).
- **Matrix 53290209787**: `device-slot-lease` success 11:24:12–11:24:29 — log notice `deferred (slot busy): slot held by run 53288346941`; `matrix` skipped.

### Pair B — Deploy Web completion 15:05:40Z, head `7ca226a63aa670ed8e2211311774682d3815fa34`

| Run | Workflow | Event | Head | Created → updated | Conclusion |
|---|---|---|---|---|---|
| [53314910555](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/53314910555) | live-qa-devices-live.yml | workflow_run | `7ca226a63aa670ed8e2211311774682d3815fa34` | 15:05:40Z → 15:35:26Z | failure |
| [53314910556](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/53314910556) | device-matrix.yml | workflow_run | `7ca226a63aa670ed8e2211311774682d3815fa34` | 15:05:40Z → 15:10:13Z | success (deferred) |

- **Journeys 53314910555**: `decide` success 15:05:43–15:06:14; `device-slot-lease` success 15:06:16–15:09:47 — log first `waiting for the BrowserStack device slot (run 53311492088 holds the device slot until 2027-01-02T18:39:12.622Z)` (a matrix run), then `BrowserStack device slot held by run 53314910555 (journeys)`; `demo-accounts-lease` success 15:09:50–15:16:00; `devices` failure 15:16:03–15:34:46; `device-slot-lease-release` success 15:34:49–15:35:25; `demo-accounts-lease-release` success 15:34:49–15:35:09.
  - Provider build: `skipwait-devices-53314910555` — iOS build `c55512b4648e7eb322c66427292c6d2636e8bbd0`; Android SDK build `ecdd766925a301e5cd226e406d63d0af6ecdf30d`.
  - BrowserStack sessions: failed `iPhone 16 Pro Max` `8e40e3532bdf0445c044479d493f99aff6712ef9`; passed `iPhone 16 Pro Max` `0f5f3998e3ad51e8430285ede2d344c6fedd62d4`; passed `iPhone 16 Pro Max` `273c82c56372f1877a2206a15174a0019b143e2b`; Android `3b9a9282b4139652ca053b4bfb90f9e916e8aa94` (passed catalogue), `de3680b05ccc9aaca3407c732587c857e972dc0b` (passed `ask-and-accept`), `50f2c3554ee87aa26b07812528ee6251d7567824` (failed `suspended account notice`).
  - Failing step: `suspended account notice` journey — same fixture precondition (`suspended test account not provisioned ...`).
- **Matrix 53314910556**: `device-slot-lease` success 15:09:51–15:10:12 — log notice `deferred (slot busy): slot held by run 53314910555`; `matrix` skipped.

### Pair C — matrix yields to an in-flight journeys run from an earlier deploy (14:01:54Z)

- [53307569306](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/53307569306) (device-matrix.yml, workflow_run, head `0ecd477960f057f71b152062c06790d14063c0f5`, 14:01:54Z → 14:02:30Z, success): `device-slot-lease` success 14:02:08–14:02:29 — `deferred (slot busy): slot held by run 53301317955`; `matrix` skipped.
- Named journeys run [53301317955](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/53301317955) (workflow_run, head `c1480de110fbd42aa6cc1a581fa9130d06d6d55f`, 13:04:50Z → 14:04:35Z, failure) held the slot through its `devices` job 13:44:40–14:03:04 and recorded build `skipwait-devices-53301317955`; its `suspended account notice` journey failed and the served-build guard refused the run (`production was redeployed during the device phase (5ce7b94c9d212338f7858bdd9693181a08d1da22 -> c1480de110fbd42aa6cc1a581fa9130d06d6d55f); this run is not a reading of one build`).

### Pair D — matrix acquired the slot only after the journeys run concluded (09:54Z)

- Journeys [53274623372](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/53274623372) (workflow_run, head `de3019fcb0...`, 08:51:20Z → 09:30:15Z, failure): `devices` 09:12:16–09:26:45 recorded build `skipwait-devices-53274623372` (iOS build `c9e862e204a3b86e3b60460521113c08a5e3329a`, session `ce6c49f9709c35f94c6739b59e9923b95e580bfb` failed `iPhone 16 Pro Max`; Android session `40ef5560cd2b1b2f2afa4a0f7ef1c6cfa25246dc` failed) and concluded at 09:30:15Z. Its failure was the `suspended account notice` journey and the served-build guard (`production was redeployed during the device phase (291263d7ac70de72e727ffea19f67186ce4f543d -> 5b2cb6eabff9c4207d8f6b41eb8bf94524052576)`).
- A manual matrix dispatch [53277709604](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/53277709604) (workflow_dispatch, 09:21:02Z) logged `deferred (slot busy): slot held by run 53274623372`.
- Matrix [53279778849](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/53279778849) (workflow_run, head `84445c33a7add5f5c4c379593c16ba024f3c5ebc`, 09:41:03Z → 11:20:57Z, cancelled): `device-slot-lease` success 09:54:08–09:54:40 — log notice `BrowserStack device slot held by run 53279778849 (matrix)`; `matrix` job ran 10:13:47–11:19:09. The journeys run it waited behind had concluded at 09:30:15Z, so the matrix took the slot only after it.

### Pair E — live deploy-triggered pair read to completion — head `5803e744295b48ea832f736bcb98230c2c43a5e4`

| Run | Workflow | Event | Head | Created → updated | Conclusion |
|---|---|---|---|---|---|
| [53330029626](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/53330029626) | live-qa-devices-live.yml | workflow_run | `5803e744295b48ea832f736bcb98230c2c43a5e4` | 17:11:49Z → 18:31:13Z | failure |
| [53330029181](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/53330029181) | device-matrix.yml | workflow_run | `5803e744295b48ea832f736bcb98230c2c43a5e4` | 17:11:49Z → 18:32:53Z | failure (lease wait expired) |

- Both runs were started by the same Deploy Web completion at 17:11:49Z.
- **Journeys 53330029626**: `decide` success 17:11:53–17:12:27; `device-slot-lease` success 17:12:30–18:01:57 — log first `waiting for the BrowserStack device slot (run 53327083762 holds the device slot until 2027-01-02T20:56:12.341Z)` (the matrix run 53327083762 held the lease; cancelled 18:01:18Z, lease released 18:01:54Z), then `BrowserStack device slot held by run 53330029626 (journeys)`; `demo-accounts-lease` success 18:02:38–18:19:47; `devices` failure 18:20:41–18:28:14; `demo-accounts-lease-release` success 18:30:16–18:30:38; `device-slot-lease-release` success 18:30:40–18:30:59.
  - Provider build: `skipwait-devices-53330029626` — iOS build `c76e3e3a4285e05d2c96dab700efd429f1c09342`, session failed `iPhone 16 Pro Max` `81968e6f80ec8c3c6042a1b32198ab223d3e1e60`; Android SDK build `fdc598261a92f3d99be1b571f4d07d420bbc937f`, sessions `6d7c55b168acd685cbe951cf1c080352b712fa8e` (passed `the catalogue's jobs screens hold on a real device`), `f4711475c817e2447360d7431d5a62f85911720f` (failed `seeker asks for a referral and the referrer accepts it`), `e6e6d069e1b6ec8837086b15292803929bb1c3c5` (failed `suspended account notice`).
  - Failing steps: iOS `seeker asks for a referral and the referrer accepts it` (`ios-large referrer-queue: expect(locator).toBeVisible() failed`, 3.2m) plus the on-screen cleanup (`No elements found for selector: internal:role=button[name="Withdraw request"s]`); Android `seeker asks for a referral and the referrer accepts it` (`seeker-sign-in: locator.click: Timeout 45000ms exceeded`) and `suspended account notice` (`suspended-sign-in: suspended test account not provisioned: suspended@reviewer.skipwait.me signed in as an ordinary account (the device landed on /explore)`).
- **Matrix 53330029181**: `device-slot-lease` failure 18:02:27–18:32:52 — `::error::the device route matrix waited 30m of 30m for the BrowserStack device slot and never got it (slot held by run 53332156560); failing the run instead of reporting a skipped matrix as a success`; `matrix` skipped. It opened no provider session and did not overlap: it waited while journeys 53330029626 held the slot, then the scheduled journeys run 53332156560 took the slot at 18:31:02Z, right after 53330029626 released it at 18:30:59Z. This failure is the `6d01b2e832` MATRIX-WAITS behaviour (a matrix that never gets the slot fails its lease job rather than ending a green `deferred (slot busy)` run).
- **Schedule journeys 53332156560** (schedule, head `5803e744295b48ea832f736bcb98230c2c43a5e4`, 17:29:26Z): `decide` success 17:29:29–17:30:01; `device-slot-lease` success 17:30:04–18:31:02 (waited behind 53330029626 and took the slot at 18:31:02Z); `demo-accounts-lease` queued at 18:31:02 (status at 18:33Z).

## The serialisation result

- **The starvation symptom in #8179 did not recur on any post-merge run read.** No `devices` job log of runs 53274623372, 53288346941, 53301317955 or 53314910555 contains `browserType.connect: Timeout` or `no build named`; every journeys run that took the slot recorded a provider build and BrowserStack session ids in its job summary (`### Real-device sessions (quick)` / `Build \`skipwait-devices-<run>\``).
- **The matrix yielded and opened no session.** In Pairs A and B (and C) the matrix's `device-slot-lease` job logged `deferred (slot busy): slot held by run <journeys run>` and its `matrix` job was skipped (acquired=false), so the journeys held the one parallel session alone.
- **Matrix after journeys.** In Pair D the matrix's lease job logged `BrowserStack device slot held by run 53279778849 (matrix)` only after the journeys run 53274623372 had concluded (09:30:15Z vs lease acquired 09:54:40Z); in Pair E the journeys' lease job waited behind a running matrix (53327083762) until it was cancelled, and the matrix lease job waited the whole 30 minutes and failed (`wait-expired`) rather than overlap or report a skipped matrix as a pass.

## Why #8179 is left open

- Every journeys run that actually ran devices after the merge concluded **failure** in its `devices` job on the separate `suspended account notice` journey: `suspended-sign-in: suspended test account not provisioned: suspended@reviewer.skipwait.me signed in as an ordinary account (the device landed on /explore)` on iPhone and Android (runs 53274623372, 53288346941, 53301317955, 53314910555, and the live Pair E Android session at 18:27:59Z). Runs 53274623372 and 53301317955 also hit the served-build guard (`production was redeployed during the device phase`). The live Pair E journeys run also failed the `seeker asks for a referral and the referrer accepts it` step on iOS (`referrer-queue: expect(locator).toBeVisible() failed`) and Android (`seeker-sign-in: locator.click: Timeout 45000ms exceeded`), and its matrix run's lease job exhausted the 30-minute MATRIX-WAITS bound while the scheduled journeys run held the slot.
- That fixture issue is #8208 (open PR #8214), listed out of scope for this row.
- Per the packet: "If a pair still overlaps or a run fails, leave #8179 open naming the failing run and step."
- Missing evidence for closure: a deploy-triggered pair on a commit containing `59aa7c39cb` whose journeys `devices` job concludes success while the matrix run deferred naming it or started only after it finished (the serialisation half is already proven above).

## Issue state

- #8179 was **CLOSED at 2027-01-02T12:36:17Z by registration PR #8306** (`c1e6439e9d5c0ed539935b910e260392385b098d`): the PR body's prose "close #8179 with evidence" registered as a GitHub closing reference, and the closure had no evidence comment.
- The issue is **reopened** with one evidence comment (posted 2027-01-02T18:35:28Z, https://github.com/ayodhyamohanthy/skipwaitmanus/issues/8179#issuecomment-8313849308) naming PR #8194 `59aa7c39cb`, the run ids, heads, timings, provider builds and session ids above, and the failing `suspended account notice` step (issue #8208) that keeps it open.

## Outcome

- **Serialisation verified on main; #8179 left open naming the failing check.** `59aa7c39cb` is an ancestor of origin/main `fbc3bcd94c`, the shared lease is present and wired in the three workflows, and the focused tests pass (2 files, 58 tests). Two deploy-triggered post-merge pairs (A and B) show the journeys run holding the `qa-browserstack-slot` lease and recording a provider build and BrowserStack session ids in its summary, while the matrix run logged `deferred (slot busy): slot held by run <journeys>` and skipped its matrix job; a further pair (D) shows the matrix acquiring the slot only after the journeys run concluded. The remaining leg is a clean journeys run (the separate `suspended account notice` fixture failure #8208, out of scope) and the evidence comment on #8179.
- No code, test, workflow, schema, switch, environment key, dependency, price, money, login, identity, privacy or legal-text change; docs-only record.

## Sources

- Issue #8179; PR #8194 merge `59aa7c39cb3ba102a9fd758a221a83078f24ec10`; PR #8306 merge `c1e6439e9d5c0ed539935b910e260392385b098d`; issue #8208 / PR #8214 (out of scope).
- Runs read: 53274623372, 53277709604, 53279778849, 53288346941, 53288347024, 53290209787, 53301317955, 53307569306, 53314910555, 53314910556, 53330029626, 53330029181, 53332156560 (job logs and summaries via `gh run view --job <id> --log`, `gh api .../actions/runs/<id>/jobs`).
- Code on origin/main `fbc3bcd94c`: `.github/workflows/device-matrix.yml`; `.github/workflows/live-qa-devices-live.yml`; `.github/workflows/live-qa-devices.yml`; `scripts/deviceSlotLease.mjs`; `scripts/deviceSlotLease.test.ts`; `scripts/liveQaWorkflows.test.ts`.
- Decisions: D-409, D-437, D-153, D-434, D-200, D-085, D-515, D-4018.
