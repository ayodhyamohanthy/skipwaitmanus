---
id: D-PENDING
date: 2026-12-27
status: active
affects: PERF-phone-budget-2500-next
---
**RESYNC ruling for `PERF-phone-budget-2500-next`: the `landed` report `85188ce` (Kimi k3.1 pro · 2393) is a D-1125 mislabel — its own note records 4 overruns and issue #2239 open, and the post-merge main CI samples still show 2 overruns — so the row stays `todo`, is never marked done, and moves to the fresh carrier `agent/queue/perf-phone-budget-2500-next-20261224-20261225-20261226-20261227` so the next pick is a build on the remaining critical path (changeable; rated 8/10).**

Resync ruling under D-1125, D-1247, D-1209, D-373 (6), D-942 and D-200. The picker handed `DeepSeek V4.1 Flash 1214 · 3087` the D-942 landed-report resync `RESYNC PERF-phone-budget-2500-next` on lock `agent/architect/perf-phone-budget-2500-next-20261224-20261225-20261226` (claim `97db8f85e`, 27 Dec 2026 05:25Z), whose step 2 says to set the row's `status` to `done`.

## (1) The hand-out

The newest report for the row is `85188ce` (`Report PERF-phone-budget-2500-next: landed — Kimi k3.1 pro · 2393`, 27 Dec 2026 10:51 IST) while `docs/plans/assignments.json` still has `"status": "todo"`; `reportedLanded` in `scripts/nextTaskCore.mjs:1413` is true because the merge the report names changed non-docs files, so the picker hands the D-942 landed-report resync and tells the session to mark the row done.

## (2) Evidence, 27 Dec 2026 (main `6667aec93`)

- **The landed report itself keeps the row open.** Its note reads: "PR #5739 merged as 667120a45b97d5dffa2e49c50ab75e25a026cab4; required checks green on 9e5affa52 before merge; latest PR-head perf sample (perf-budget-52053981649-1-shard1): home 2498.9 within, explore 2600.4, requests 2511.4, referrer-home 2701.0, queue 2493.6 within, inbox 2592.3 ms (4 overruns, issue #2239 open, row stays todo)".
- **PR #5739 merged, acceptance unmet.** PR #5739 ("PERF-phone-budget-2500-next: cut route asset waves, precompress assets and trim font preloads", head `9e5affa52`, 72 files) merged 2026-12-27T04:35:43Z as `667120a45`, from the row's branch `agent/queue/perf-phone-budget-2500-next-20261224-20261225-20261226`; it is an ancestor of main.
- **Post-merge main CI samples still overrun.** Run 52057589005 (main `667120a45`, artifact `perf-budget-52057589005-1-shard1`): explore 2602.6 and referrer-home 2566.8 ms over 2500; home 2268.8, requests 2225.7, queue 2199.3, inbox 2329.5 within (2 overruns, 6/6 valid routes, 0 integrity failures). Run 52059623888 (main `4b9bab53d`, artifact `perf-budget-52059623888-1-shard1`): explore 2600.0 and referrer-home 2542.4 ms over; home 2346.5, requests 2355.3, queue 2206.0, inbox 2335.0 within (2 overruns, 6/6 valid routes, 0 integrity failures).
- **Issue #2239 is OPEN** (label `bug`). The packet's closing condition is unchanged: close #2239 only when a matching valid CI sample meets 2500 ms on all six routes.
- **The rule.** D-1125: "A verification re-sync whose findings keep a row open reports `review` or `blocked`, never `landed`; a landed report that records the row staying todo is a mislabel and is superseded, not obeyed." D-1247 answered the same row's earlier `landed` mislabel (`b4c402a96`) the same way: the row stayed `todo` and moved to a fresh carrier.

## (3) Ruling

**(a) The row stays `todo`; `status` is not set to `done`.** The landed report `85188ce` is a D-1125 mislabel and is superseded by this session's `review` report; no past report is rewritten. Marking the row done would close a P1 performance row while issue #2239 is open and two of six routes still exceed the 2500 ms budget.

**(b) The row moves to the fresh carrier.** `docs/plans/assignments.json` changes only the row's `branch` from `agent/queue/perf-phone-budget-2500-next-20261224-20261225-20261226` (the merged branch) to `agent/queue/perf-phone-budget-2500-next-20261224-20261225-20261226-20261227` (D-1209, D-373 (6)); `status`, `syncedTo`, `owns`, `note` and `dependsOn` are unchanged. The next pick is a build, not another verification or a set-done resync.

**(c) The remaining leg is unchanged.** Build the remaining critical path, worst route first (explore 2600.0, referrer-home 2542.4 ms): the entry bundle (react-dom, the tRPC/react-query stack, tailwind-merge), the CSS and the Instrument Sans weights; issue #2239 closes only on a matching valid CI sample at or under 2500 ms on all six routes.

**(d) No runtime change.** Docs and queue row only. No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal or ranking-order change.

**8/10.** The picker's D-942 hand-out would have closed a row its own latest report says is not done; the ruling stops that without closing an unmet acceptance and returns the row to a build. **Strongest counterargument:** this is a repeat of the same row's D-1125 mislabel, so a picker-side guard that reads a landed note recording the row open would fix the class (the D-1125 guard only catches docs-only merges). Answer: the picker fix is a separate code change held by red main/lit release lights; this docs ruling is the immediate correction and the evidence for that guard is recorded here.
