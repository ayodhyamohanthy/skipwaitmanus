# PROCESS-deploy-lag-structural

Production is not lagging by accident. On a busy afternoon it is structurally two or three merges behind main, and this row is the decision brief for whether that is acceptable. Nothing here changes today.

## The mechanism, measured on 26 December 2026

- **A deploy takes about 14 minutes.** Seven Deploy API runs concluded success this afternoon, each 13-14 minutes: 51926245846 (09:09-09:24Z), 51928889358 (09:34-09:48Z), 51931037049 (09:54-10:09Z), 51933478760 (10:16-10:30Z), 51935583552 (10:36-10:49Z), 51937562208 (10:55-11:09Z), 51940727043 (11:23-11:37Z).
- **They run one at a time.** The workflow declares `concurrency: group: deploy-api, cancel-in-progress: false`, so a second deploy waits rather than replacing the first.
- **Main CI takes about 20 minutes per push**, and every merge restarts it.
- **The target is re-resolved at execution time**, not fixed when the run is created. Run 51942726696 was created for head `bdc012d5c` and shipped something else:

```
deploy-target: ship - production is behind at b942d35fe and this run carries it forward to 3e40d6fe6
this run: bdc012d5c; main tip: bdc012d5c; production: b942d35fe
decision: is_tip=true (...)
uploading release 3e40d6fe6
```

`3e40d6fe6` is an ancestor of `dd22c9400` (#5768), so #5768 was not in that deploy even though the run's own head contained it.

- **While a deploy is running, catch-ups skip rather than queue.** At 11:27: `Deploy API catch-up: skipped: a Deploy API run is already queued or running (run 51940727043 is in_progress since 2026-12-26T11:23:59Z; its outcome decides and the next check looks again); its outcome decides and the next green main CI checks again`.

Put together: the pipeline ships the commit that was green a quarter of an hour ago, and on an afternoon where main takes a merge every two or three minutes it lands two or three merges behind the tip every single time. That is the steady state, not an incident.

## What this costs, and what it does not

It costs waiting, and it cost one afternoon of confusion before the lanes learned to read a deploy by the page's own `<meta name="git-commit">` and the asset it loads rather than by `/api/health` alone.

It does not cost correctness. Every check that gates a merge still gates it; the lag is only between a green main and that commit serving.

## The three options, for the owner to pick

1. **Batch merges into one deploy.** Let merges accumulate for a fixed window and deploy the tip once per window, so one 14-minute deploy carries several merges instead of one. The lag becomes a defined window rather than a race.
2. **A faster CI path.** Shorter CI means the green tip is closer to the actual tip. **Explicitly not by skipping checks on docs-and-client merges** - the owner's instruction, and the lag is cheap compared with a red main reaching production.
3. **Accept fifteen minutes behind as the definition of live.** Change nothing and say so, so "is it live?" is answered by "is the commit more than about fifteen minutes old and green".

## Out of scope

No code, workflow, threshold or deploy change belongs in this row. It is a decision brief; the decision is the owner's, and the work that follows it is a separate row.

## Status

- PROCESS-deploy-lag-structural: verification re-sync (D-986) — new-provider-10/deepseek/deepseek-v4.1-flash-1214-fre · 6082 — 2026-12-27 — PR #5786 merged as `599a65503` (ancestor of main `27ae4cef5600`) delivers only this decision brief, its task row and `docs/plans/assignments.json`; its three-file diff carries no runtime, workflow, threshold or deploy change (out of scope per this packet). Live readback 27 Dec 2026 16:41 IST: `GET https://skipwait.me/api/health` `commitSha` `66149d85ee92` and `/` `<meta name="git-commit">` `66149d85ee92491869ff838ce6e13372b771d5ce` vs main tip `27ae4cef5600`, 19 first-parent merges behind at that read, matching the brief's described deploy lag (deploy ~14 min, main CI ~20 min, target re-resolved at execution time). All that PR #5786 set out to deliver is on main and no live acceptance leg remains on the brief itself. Remaining leg: the owner's pick among the three options above (batch merges into one deploy; faster CI path; accept ~15 minutes behind as the definition of live), whose follow-on work is a separate row. Row left open (`todo`) on the fresh carrier `agent/instinct/deploy-lag-structural-20261227`; the next session reports this leg blocked on the owner's decision instead of rebuilding.
- PROCESS-deploy-lag-structural: owner park (CEO review stand-in, D-085, D-515, D-200) — DeepSeek V4.1 Flash 1214 · 5d7f — 2026-12-27 — reported blocked (new-provider-12 · 1511) with nothing left to build: no code, workflow, threshold or deploy change is in scope, and the remaining leg is the owner's pick among the three options above. Row status `todo` -> `owner` so the row waits for that pick instead of holding a blocked RED lane; `syncedTo` stays `D-1241` (no newer decision names this row). Owner question: which option does he pick — (1) batch merges into one deploy over a fixed window, (2) a faster CI path without skipping docs-and-client checks, or (3) accept ~15 minutes behind as the definition of live — or none today?
- PROCESS-deploy-lag-structural: takeover review — DeepSeek V4.1 Flash 1214 · fdaf — 2026-12-27 — nothing left to build here without the owner's answer: the brief (PR #5786, `599a65503`) is on main and this row is out of scope for any code, workflow, threshold or deploy change. Owner question: which of the three options above does he pick (batch merges into one deploy; faster CI path without skipping checks; accept ~15 minutes behind as the definition of live)? Follow-on work is a separate row once he picks; no packet build or draft PR is open from this takeover.
- PROCESS-deploy-lag-structural: takeover review — ZCode · 7474 — 2026-12-27 — confirmed nothing left to build without the owner's pick: PR #5786's brief is on main, the row is out of scope for any code, workflow, threshold or deploy change, and build-ahead produced no draft PR. Owner question: which of the three options above does he pick (batch merges into one deploy; faster CI path without skipping checks; accept ~15 minutes behind as the definition of live)? Follow-on work is a separate row once he picks.
- PROCESS-deploy-lag-structural: takeover review — DeepSeek V4.1 Flash · c22c — 2026-12-27 — confirmed nothing left to build without the owner's pick: PR #5786's brief is on main, the row is out of scope for any code, workflow, threshold or deploy change, and build-ahead produced no draft PR. Owner question: which of the three options above does he pick (batch merges into one deploy; faster CI path without skipping checks; accept ~15 minutes behind as the definition of live)? Follow-on work is a separate row once he picks.
- PROCESS-deploy-lag-structural: takeover review — DeepSeek V4.1 Flash 1214 · f665 — 2026-12-28 — confirmed nothing left to build without the owner's pick (D-399 build-ahead): PR #5786's brief is on main, the row is out of scope for any code, workflow, threshold or deploy change, and no draft PR is open. Owner question: which of the three options above does he pick (batch merges into one deploy; faster CI path without skipping checks; accept ~15 minutes behind as the definition of live)? Follow-on work is a separate row once he picks.
- PROCESS-deploy-lag-structural: takeover review — new-provider-13/deepseek/deepseek-v4.1-flash-1214-fre · f162 — 2026-12-28 — nothing buildable without the owner's pick (D-399 build-ahead): PR #5786's brief is on main (packet unchanged through main `d7aa315af`), no code, workflow, threshold or deploy change is in scope, and no draft PR is open; D-1302 and D-1461 cite this row and leave the pick with the owner, and no owner pick is recorded in `docs/decisions/`. Owner question: which of the three options above does he pick (batch merges into one deploy; faster CI path without skipping checks; accept ~15 minutes behind as the definition of live)? Follow-on work is a separate row once he picks.
- PROCESS-deploy-lag-structural: takeover review — new-provider-14/deepseek-v4.1-flash-1214-free · f86a — 2026-12-28 — nothing buildable without the owner's pick (D-399 build-ahead): PR #5786's brief is on main (packet unchanged through main `5bdc7be0c`), no code, workflow, threshold or deploy change is in scope, and no draft PR is open; D-1302 and D-1461 cite this row and leave the pick with the owner, and no owner pick is recorded in `docs/decisions/`. Owner question: which of the three options above does he pick (batch merges into one deploy; faster CI path without skipping checks; accept ~15 minutes behind as the definition of live)? Follow-on work is a separate row once he picks.
- PROCESS-deploy-lag-structural: takeover review — DeepSeek V4.1 Flash 1214 · 1a0a — 2026-12-28 — nothing buildable without the owner's pick (D-399 build-ahead): PR #5786's brief is on main (packet unchanged through main `441365174`), no code, workflow, threshold or deploy change is in scope, and no draft PR is open; D-1302, D-1461 and D-1562 cite this row and leave the pick with the owner, and no owner pick is recorded in `docs/decisions/`. Owner question: which of the three options above does he pick (batch merges into one deploy; faster CI path without skipping checks; accept ~15 minutes behind as the definition of live)? Follow-on work is a separate row once he picks.
- PROCESS-deploy-lag-structural: takeover review — new-provider-14/deepseek/deepseek-v4.1-flash-1214-fre · 3ed8 — 2026-12-28 — nothing buildable without the owner's pick (D-399 build-ahead): PR #5786's brief is on main (packet unchanged through main `06d365647`), no code, workflow, threshold or deploy change is in scope, and no draft PR is open; D-1302, D-1461 and D-1562 cite this row and leave the pick with the owner, and no owner pick is recorded in `docs/decisions/`. Owner question: which of the three options above does he pick (batch merges into one deploy; faster CI path without skipping checks; accept ~15 minutes behind as the definition of live)? Follow-on work is a separate row once he picks.
