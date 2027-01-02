# QA-close-fixed-8056: verify the merged device-lane cadence-gate fix (PR #8074) on a real-device run and close issue #8056

**Registration only · 2 Jan 2027 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-zavzvlsy0bshqea28tt1ohcgus0595nptr7i08p27woa4bp1sne1h0fm5v774huahfmt7rnyrpus1w4ilsk45ymq3tq4md3927h3h4vpd8ylarrax4j1sexc99kz654towsefacnexnmrnfrwsuvvc55gkte5nw9xvlkqpzlq5dgil6dl0z388qb8o0qli8kraz0c2f91q5yghrsv4ahab3o09smqji6dvlguzlofbc3x8bjakwebr04xv.md) · row `docs/plans/rows/202701020522-QA-close-fixed-8056.json` · branch `agent/queue/qa-close-fixed-8056`.

Refs issue: #8056

| Field | Value |
|---|---|
| Task / tier | `QA-close-fixed-8056` / Tier 2 |
| Lane / branch | `qa-close-fixed-8056` / `agent/queue/qa-close-fixed-8056` |
| Depends on | none (`dependsOn: []`) |
| Tracked issue | #8056 (`bug,automated`, opened 2027-01-01T20:37:19Z, no `live-qa-key`: Live QA devices — the cadence gate counts its own deferred runs as the last device run, so after one deferral the lane starves) |
| Out of scope | #8113, #8058, #8057, #7876, #7875, #7847, #8029, #5774, #2935, #2914, the device workflow's provider/plan settings, credentials or spending, any code, test, schema, switch, environment key, price, money, login, identity, privacy, legal text or ranking change |
| Checked | origin/main `0761d5c62f82ad8e730daa0ea3abc671b6c645cf` (2 Jan 2027 05:20 UTC); issue #8056; merged PR #8074 (`ab355a082e`); `.github/workflows/live-qa-devices-live.yml`; `scripts/liveQaDevicesLastRun.mjs`; `scripts/liveQaDevicesLastRun.test.ts`; `scripts/liveQaWorkflows.test.ts`; rows and open PRs |

## Why

Issue #8056 records that the device lane's cadence gate computed the "last device run" from the newest completed run of `.github/workflows/live-qa-devices-live.yml` even when that run deferred (`proceed=false`, `devices` skipped, conclusion `success`). Each deferral reset the 120-minute cadence clock, so after the 15:12Z deferral on 1 Jan every trigger deferred again — no device run since run 53144373879 at 2027-01-01T13:21:44Z.

Merged PR #8074 (`ab355a082e0545efa3b2a8a343c49b359d65a79e`, 2027-01-02T04:19:12Z) fixes the gate: the decide job checks out the repo and calls `node scripts/liveQaDevicesLastRun.mjs`, whose `lastDeviceRun` walks completed runs newest first and returns the first whose `devices` job actually ran (or `null` when none did); `scripts/liveQaDevicesLastRun.test.ts` (8 tests) pins the incident's eight-run fixture returning `53144373879` and not a deferred run. The PR carried `Refs #8056` only, so the issue stays open until a later matching device run proves the fix on live.

**Not covered elsewhere** (2 Jan 2027, origin/main `0761d5c62f`; rows, decisions and open PRs checked): #8056 has no `live-qa-key`, so `scripts/qa-file-bugs.mjs` (D-409) never auto-closes it; no row, packet, decision, branch or open pull request tracks the matching device-run verification or the issue's closure. Rows `PICKER-landing-squash-text` and `QA-close-fixed-8058` mention #8056 only as "covered by open PR #8074", which has now merged. A dispatched device run 53249154902 (head `cf56a27785`, created 04:37:25Z) passed its decide job and moved to `demo-accounts-lease`; its device result is unread.

## What to do (`owns`)

`docs/qa/qa-close-fixed-8056.md`, `docs/plans/QA-close-fixed-8056.md` and `docs/plans/rows/202701020522-QA-close-fixed-8056.json`.

1. **Verify the fix on main.** Confirm `git merge-base --is-ancestor ab355a082e origin/main`; confirm `.github/workflows/live-qa-devices-live.yml` calls `node scripts/liveQaDevicesLastRun.mjs` and `scripts/liveQaDevicesLastRun.mjs` exists; run `pnpm vitest run scripts/liveQaDevicesLastRun.test.ts scripts/liveQaWorkflows.test.ts` and record the test count (41/41 on `0761d5c62f`).
2. **Read a matching real-device run on a commit containing `ab355a082e`.** Use `.github/workflows/live-qa-devices-live.yml` (`tier=quick` or `full`, a build containing the merge, e.g. main head at the time; dispatch if no matching run exists yet — real-device proof is the default, AGENTS.md) and read the run's job summary and artifacts: the decide job's `last device run` reading and `proceed`, the devices job and the BrowserStack session id (AGENTS.md: every UI report names the session id). If the run defers because the served build is already tested, record that reading and read the run that actually executed `devices`.
3. **Record and close.** Write `docs/qa/qa-close-fixed-8056.md` with the issue, main sha, fixing merge `ab355a082e`, the exact run id, event, head sha, live API/web sha, device class, BrowserStack session id, the decide job's last-device-run reading and the devices job result. When a matching run passes on a build containing `ab355a082e`, close #8056 with one evidence comment naming PR #8074 `ab355a082e`, the run id, head sha, release sha and session id. If the run fails or cannot be read, leave #8056 open naming the run id, head, failing step and missing evidence.
4. **Do not touch** #8113, #8058, #8057, #8029, #7876/#7875/#7847, #5774, #2935/#2914, the device workflow's provider/plan settings, credentials or spending, any code or the fix's own tests. This row is docs/QA only: no runtime change.
5. **Status and row** — update this packet's Status and the row state only.

**Not in scope:** any code or test change to the fix, `.github/workflows/live-qa-devices-live.yml`, `scripts/liveQaDevicesLastRun.mjs`, provider/plan settings, credentials or spending, prices, money, login, identity, privacy, legal text or ranking.

## 10/10 precheck (D-437)

- **Real-device proof:** the close rests on a real-device run on a build containing the merged fix, with its run id, release sha and BrowserStack session id, never a resize or a local repro alone.
- **Truth (D-153):** a deferral is not reported as a device pass; a failing or unreadable run leaves the issue open with the exact gap.
- **Privacy and security:** no personal data, account id, token or credential in the verification record or issue comment.
- **No runtime change:** docs/QA only; the fix's code and tests are untouched.

## Acceptance

- `docs/qa/qa-close-fixed-8056.md` records the merge, the focused test count, the matching real-device run (run id, head sha, release sha, device class, BrowserStack session id), the decide job's last-device-run reading and the devices job result; #8056 is closed with one evidence comment or left open naming the failing check.
- Required CI green on the exact head; docs-only change (verification record, packet Status, row), no code or runtime change.

## Sources

- Issue #8056 (open, `bug,automated`, opened 2027-01-01T20:37:19Z); PR #8074 (merge `ab355a082e0545efa3b2a8a343c49b359d65a79e`, 2027-01-02T04:19:12Z); run 53144373879; dispatched run 53249154902; row `QA-close-fixed-8058` (the same shape for #8058).
- Code on origin/main `0761d5c62f`: `.github/workflows/live-qa-devices-live.yml`; `scripts/liveQaDevicesLastRun.mjs`; `scripts/liveQaDevicesLastRun.test.ts`; `scripts/liveQaWorkflows.test.ts`.
- Decisions: D-409, D-437, D-153, D-434, D-200, D-085, D-515.

## Status

- QA-close-fixed-8056: todo — registered by CEO review (D-085, D-515 stand-in — open GitHub issues labelled bug or incident that no queue row covers yet) on origin/main `0761d5c62f`, 2 Jan 2027; packet and row only, no runtime change.
- QA-close-fixed-8056: in progress — DeepSeek V4.1 Flash 1214 · d465 — 2027-01-02 — branch agent/queue/qa-close-fixed-8056
- QA-close-fixed-8056: done — 33bb5a9541 — DeepSeek V4.1 Flash 1214 · d465 — 2027-01-02 — docs/qa/qa-close-fixed-8056.md: fix `ab355a082e` is an ancestor of main; focused `scripts/liveQaDevicesLastRun.test.ts` + `scripts/liveQaWorkflows.test.ts` 41/41; the decide job now counts only device-executed runs (deferred runs 53253513830 and 53254875277 read run 53249207081 at 04:37:58Z, 55/62 min ago, and deferred; run 53260721456 read the same run 122 min ago and proceeded, serving 291263d7ac), so the starvation is gone; but every matching run that ran `devices` failed in the journey steps (iPhone/iPad `browserType.connect` timeout with provider HTTP 404 Invalid Command; Android 900s limit exit 124; no BrowserStack session id recorded), so #8056 — closed by a closing keyword in registration PR #8178 at 07:25:17Z without device evidence — was reopened with the failing runs and missing evidence named; docs/QA only, no runtime change.
