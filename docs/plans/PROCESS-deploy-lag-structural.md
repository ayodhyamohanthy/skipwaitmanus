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

- PROCESS-deploy-lag-structural: takeover review — DeepSeek V4.1 Flash 1214 · fdaf — 2026-12-27 — nothing left to build here without the owner's answer: the brief (PR #5786, `599a65503`) is on main and this row is out of scope for any code, workflow, threshold or deploy change. Owner question: which of the three options above does he pick (batch merges into one deploy; faster CI path without skipping checks; accept ~15 minutes behind as the definition of live)? Follow-on work is a separate row once he picks; no packet build or draft PR is open from this takeover.
- PROCESS-deploy-lag-structural: takeover review — ZCode · 7474 — 2026-12-27 — confirmed nothing left to build without the owner's pick: PR #5786's brief is on main, the row is out of scope for any code, workflow, threshold or deploy change, and build-ahead produced no draft PR. Owner question: which of the three options above does he pick (batch merges into one deploy; faster CI path without skipping checks; accept ~15 minutes behind as the definition of live)? Follow-on work is a separate row once he picks.
- PROCESS-deploy-lag-structural: takeover review — DeepSeek V4.1 Flash · c22c — 2026-12-27 — confirmed nothing left to build without the owner's pick: PR #5786's brief is on main, the row is out of scope for any code, workflow, threshold or deploy change, and build-ahead produced no draft PR. Owner question: which of the three options above does he pick (batch merges into one deploy; faster CI path without skipping checks; accept ~15 minutes behind as the definition of live)? Follow-on work is a separate row once he picks.
- PROCESS-deploy-lag-structural: takeover review — DeepSeek V4.1 Flash 1214 · f665 — 2026-12-28 — confirmed nothing left to build without the owner's pick (D-399 build-ahead): PR #5786's brief is on main, the row is out of scope for any code, workflow, threshold or deploy change, and no draft PR is open. Owner question: which of the three options above does he pick (batch merges into one deploy; faster CI path without skipping checks; accept ~15 minutes behind as the definition of live)? Follow-on work is a separate row once he picks.
