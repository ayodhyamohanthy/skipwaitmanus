# QA-close-fixed-8179: verify the merged real-device slot serialisation (PR #8194) on a live device workflow pair and close issue #8179

**Registration only · 2 Jan 2027 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-4018.md) · row `docs/plans/rows/202701021150-QA-close-fixed-8179.json` · branch `agent/queue/qa-close-fixed-8179`.

Refs issue: #8179

| Field | Value |
|---|---|
| Task / tier | `QA-close-fixed-8179` / Tier 2 |
| Lane / branch | `qa-close-fixed-8179` / `agent/queue/qa-close-fixed-8179` |
| Depends on | none (`dependsOn: []`) |
| Tracked issue | #8179 (`bug,automated`, opened 2027-01-02T05:33:09Z, no `live-qa-key`: Live QA devices — the post-deploy journeys and the device matrix start together and share one BrowserStack slot, so the journeys time out with no session, runs 53249207081 and 53249207161) |
| Out of scope | #8291 (open PRs #8295/#8285), #8241 (row `QA-close-fixed-8241`), #8211 (open PR #8226), #8208 (open PR #8214), #8058 (row done, left open), #8057/#8056 (open PRs #8078/#8074), #7876/#7875/#7847 (open PRs #7911/#7910/#7895), #5774, #2935/#2914 (row 1113, owner), workflow/provider settings, credentials or spending, any code or test change to PR #8194, prices, money, login, identity, privacy, legal text or ranking |
| Checked | origin/main `5ce7b94c9d` (2 Jan 2027 11:45 UTC); issue #8179; merged PR #8194 (`59aa7c39cb`); `.github/workflows/device-matrix.yml`; `.github/workflows/live-qa-devices-live.yml`; `.github/workflows/live-qa-devices.yml`; `scripts/deviceSlotLease.mjs`; `scripts/deviceSlotLease.test.ts`; `scripts/liveQaWorkflows.test.ts`; recent live runs |

## Why

Issue #8179 records that on 2 Jan 2027 both deploy-triggered real-device workflows started from the same Deploy Web completion: matrix run 53249207161 held the account's single BrowserStack parallel session while journeys run 53249207081 reached its device phase and failed with `browserType.connect: Timeout 240000ms exceeded` and no provider build. The two workflows each read the free-slot count once at job start and opened sessions with nothing serialising them.

Merged PR #8194 (`59aa7c39cb3ba102a9fd758a221a83078f24ec10`, 2027-01-02T07:53:08Z, an ancestor of origin/main) fixes it with one shared `qa-browserstack-slot` tag lease (`scripts/deviceSlotLease.mjs`): the journeys take the slot (bounded wait) and release it; the matrix asks once and yields as `deferred (slot busy)` when a journey run is using or about to use the slot, recording no `device/matrix` status; the manual lane shares the same lease. The contract pins are `scripts/deviceSlotLease.test.ts` and `scripts/liveQaWorkflows.test.ts`.

The lease is already observable on live runs after the merge: matrix dispatch run 53277709604 (09:24Z) ended `deferred (slot busy): slot held by run 53274623372`; matrix run 53279778849 acquired the slot at 09:54Z; matrix workflow_run runs 53288347024 and 53290209787 deferred with `slot held by run 53288346941` (journeys). **Not covered elsewhere** (2 Jan 2027, origin/main `5ce7b94c9d`; rows, decisions and open PRs checked): #8179 has no `live-qa-key`, so `scripts/qa-file-bugs.mjs` (D-409) never auto-closes it, and no row, packet, decision, branch or open pull request tracks the deploy-pair verification or the issue's closure.

## What to do (`owns`)

`docs/qa/qa-close-fixed-8179.md`, `docs/plans/QA-close-fixed-8179.md` and `docs/plans/rows/202701021150-QA-close-fixed-8179.json`.

1. **Verify the fix on main.** Confirm `git merge-base --is-ancestor 59aa7c39cb origin/main`; confirm the shared lease is present in `scripts/deviceSlotLease.mjs` and wired in the three workflow files; run `pnpm vitest run scripts/deviceSlotLease.test.ts scripts/liveQaWorkflows.test.ts` and record the test count.
2. **Read a live deploy-triggered pair after the merge.** Read the `device-matrix.yml` and `live-qa-devices-live.yml` workflow_run runs after `59aa7c39cb`: a journeys run that records its provider build and BrowserStack session ids in its job summary, and the matrix run that either starts only after the journeys run finishes or ends `deferred (slot busy)` naming the journeys run; record run ids, event, head shas, job start/finish times and the session ids. If no fresh deploy-triggered pair exists, dispatch one (or read the observed pair 53277709604 deferred against 53274623372 plus a journey run's summary) and record exactly what was read.
3. **Record and close.** Write `docs/qa/qa-close-fixed-8179.md` with the issue, main sha, fixing merge `59aa7c39cb`, focused test count, the runs read (ids, events, heads, timings, provider build/session ids, lease messages). When a pair shows the journeys recorded a provider build/session ids and the matrix ran only after them or deferred `slot busy`, close #8179 with one evidence comment naming PR #8194 `59aa7c39cb`, the run ids, heads and session ids. If a pair still overlaps or a run fails, leave #8179 open naming the failing run and step.
4. **Do not touch** #8291, #8241, #8211, #8208, #8058, #8057, #8056, #7876, #7875, #7847, #5774, #2935/#2914, the workflows, provider/plan settings, credentials or spending, any code or the fix's own tests. This row is docs/QA only: no runtime change.
5. **Status and row** — update this packet's Status and the row state only.

**Not in scope:** any code or test change to PR #8194, `.github/workflows/device-matrix.yml`, `live-qa-devices-live.yml`, `live-qa-devices.yml`, `scripts/deviceSlotLease.mjs`, provider/plan settings, credentials or spending, prices, money, login, identity, privacy, legal text or ranking.

## 10/10 precheck (D-437)

- **Real-device proof:** the close rests on real workflow runs after the merge, with their run ids, heads, timings and provider build/session ids, never a code reading alone.
- **Truth (D-153):** a matrix `deferred (slot busy)` is recorded as the guard working, not as a matrix pass; a failing or overlapping pair leaves #8179 open naming the run and step.
- **Privacy and security:** no personal data, account id, token or credential in the verification record or issue comment.
- **No runtime change:** docs/QA only; the fix's code, tests and workflows are untouched.

## Acceptance

- `docs/qa/qa-close-fixed-8179.md` records the merge, focused test count, the runs read (ids, heads, timings, lease messages, provider build/session ids) and the serialisation result; #8179 is closed with one evidence comment or left open naming the failing check.
- Required CI green on the exact head; docs-only change (verification record, packet Status, row), no code or runtime change.

## Sources

- Issue #8179 (open, `bug,automated`, opened 2027-01-02T05:33:09Z); PR #8194 (merge `59aa7c39cb3ba102a9fd758a221a83078f24ec10`, 2027-01-02T07:53:08Z); runs 53249207081, 53249207161, 53274623372, 53277709604, 53279778849, 53288346941, 53288347024, 53290209787.
- Code on origin/main `5ce7b94c9d`: `.github/workflows/device-matrix.yml`; `.github/workflows/live-qa-devices-live.yml`; `.github/workflows/live-qa-devices.yml`; `scripts/deviceSlotLease.mjs`; `scripts/deviceSlotLease.test.ts`; `scripts/liveQaWorkflows.test.ts`.
- Decisions: D-409, D-437, D-153, D-434, D-200, D-085, D-515.

## Status

- QA-close-fixed-8179: in progress — DeepSeek V4.1 Flash · 50dc — 2027-01-02 — branch agent/queue/qa-close-fixed-8179
- QA-close-fixed-8179: done — DeepSeek V4.1 Flash · 50dc — 2027-01-02 — verified PR #8194 merge `59aa7c39cb` on main `fbc3bcd94c`; focused `deviceSlotLease` + `liveQaWorkflows` 2 files / 58 tests pass; deploy-triggered pairs 53288346941+53288347024/53290209787 and 53314910555+53314910556 show the journeys holding the `qa-browserstack-slot` lease with provider build/session ids in the summary and the matrix deferred `(slot busy): slot held by run …`; matrix 53279778849 acquired only after journeys 53274623372 concluded; #8179 reopened with the evidence comment (https://github.com/ayodhyamohanthy/skipwaitmanus/issues/8179#issuecomment-8313849308) and left open naming the failing `suspended account notice` step (#8208, out of scope). Record: `docs/qa/qa-close-fixed-8179.md`. No runtime change.
