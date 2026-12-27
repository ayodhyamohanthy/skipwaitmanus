---
id: D-PENDING
date: 2026-12-27
status: active
affects: DEPLOY-catchup-once-per-head
---
**Register `DEPLOY-catchup-once-per-head`: the catch-up once-per-head guard spends a head on a run that judged an older target, so the newest green commit cannot ship on its own, the live release sits two commits behind, light 7 stays red and every landing is held — incident #5808 (changeable; rated 9/10).**

CEO review under D-085, D-515 (stand-in, the live release's red lights focus), D-212, D-520 (5), D-509, D-153, D-434 and D-200. Registers [DEPLOY-catchup-once-per-head](../plans/DEPLOY-catchup-once-per-head.md) only. Registration is not a release or a change in authority.

No row or open pull request covers it: the board (1,599 rows on main `3b2761dc1`, 27 Dec 2026 00:45 IST) and open pull requests checked 27 Dec 2026 show no row or pull request for incident #5808 or the once-per-head guard. `QUEUE-catch-up-once-per-head` and `QUEUE-catch-up-any-earlier-run` are done rows that built the guard and its in-flight/cancelled rules; neither covers this gap.

## (1) Evidence, 26-27 Dec 2026 (main `3b2761dc1`, live release `922e42d7`)

**The incident is open and holds every landing.** Issue #5808 is open and labelled `incident` (created 26 Dec 2026 15:48:06Z). The picker's live-release reader printed `Live release 922e42d7 has red lights 7` at 00:45 IST on 27 Dec 2026: light 7 is "No open incident" (`docs/plans/ENTERPRISE-PIPELINE.md` §4), so under D-212 every landing is held except its explicitly registered repair and documentation-only pull requests (D-520 (5)). No row carries `Fixes incident: #5808` on main `75071adad` (grep over `docs/plans/assignments.json` and `docs/plans/tasks/`), so no registered repair exists for it yet.

**Measured in the issue (26 Dec 2026, in order).**

- 14:55:29Z, run 51964332976 (Deploy API catch-up, event head `362a221c5`) reached its decision step and decided about `d1d7357a1f05`, not the head: `catch-up-once: every earlier run for d1d7357a1f05… skipped before deciding; deciding d1d7357a1f05… now` / `Deploy API catch-up skipped: no API-path change between live 8a490d504b55 and d1d7357a1f05`.
- 15:07:02Z, CI on `362a221c5` concluded green (CI run 51963635003).
- 15:07:03Z, run 51965690092 (Deploy API catch-up, same event head `362a221c5`) said `catch-up-once: 362a221c56e34a52c9eafffc345fa19105dba7cd was already decided by run 51964332976 (completed/success); skipping this repeat` — nothing dispatched.
- 14:55:58Z bot-dispatched Deploy API run 51964386979 (head `362a221c5`) resolved at 14:57:10Z `deploy-target: ship - production is behind at 8a490d504b55 and this run carries it forward to d1d7357a1f05` and shipped `d1d7357a` at 15:10:32Z — one commit behind its own head.
- Same shape twice earlier that evening: run 51960202520 (head `8a490d504`) decided `81866c7fd` and skipped `no API-path change between live 9d2a74667 and 81866c7fd`; run 51962438446 then reported `8a490d504 was already decided by run 51960202520 (completed/success); skipping this repeat`.

**The cause is in `scripts/catchUpOncePerHead.mjs` (read on main `3b2761dc1`).** It keys on `event.workflow_run.head_sha` (`:43`) and lists actions runs for that head (`:46`). An earlier run for the head counts as a decision whenever its steps reached the `Decide whether` step (`runReachedItsDecision` `:107-125`, any conclusion but skipped), regardless of which commit that step actually judged. The three catch-up decisions compute their target as the newest green main commit, not the event head (`scripts/deployApiCatchUp.mjs:96-110` — `const target = redHeadTarget`; `scripts/deployWebCatchUp.mjs` and `scripts/releaseVerifyCatchUp.mjs` likewise). So an earlier run raised for head `H` while `H`'s own CI was still in flight judges older green `T`, decides or skips against `T`, and is recorded as `H`'s decision; when `H`'s own CI later concludes green, the catch-up raised by that completion is skipped by the guard (`:98-100`). `H` is never judged and reaches production only by riding a newer commit.

**All three catch-up workflows use the guard:** `.github/workflows/deploy-api-catch-up.yml:48`, `deploy-web-catch-up.yml:56`, `release-verify-catch-up.yml:50` (`node scripts/catchUpOncePerHead.mjs <workflow>.yml`), each before its `Decide whether …` step. `scripts/catchUpOncePerHead.test.ts` covers unreadable history, an in-flight sibling, a skipped decision, a completed decision, a cancelled run and no head; no test covers an earlier run raised before the head's own CI concluded green.

**The issue names two shapes and leaves the choice.** Issue #5808: re-take the decision when the head it was recorded against completes its own CI (key the record on the commit the decision actually judged, and invalidate or re-take it when the head's own CI concludes), or do not record a decision against a head until that head's own CI is done. Both keep the one-decision-per-head intent and neither weakens a release gate; the header's warning against simplifying back to one run per head stands. The issue closes: "No change tonight. This is a row for the pipeline owner to pick a shape from."

## (2) Ruling

Register Tier 2 row `DEPLOY-catchup-once-per-head` (lane `deploy-catchup-once-per-head`, branch `agent/queue/deploy-catchup-once-per-head`, packet `docs/plans/DEPLOY-catchup-once-per-head.md`, task row `docs/plans/tasks/1485-DEPLOY-catchup-once-per-head.json`, `syncedTo: D-1291`, `dependsOn: []`, owns `scripts/catchUpOncePerHead.mjs`, `scripts/catchUpOncePerHead.test.ts`, the packet, its task row file and `docs/plans/assignments.json`). Its note carries the line `Fixes incident: #5808`, so the picker treats it as the incident's explicitly registered repair (`releaseFixTasks` in `scripts/nextTaskCore.mjs:2430-2438`; D-520 (5), D-212) and computes its P0 level from the note (`scripts/nextTaskPriority.mjs:139-141`).

- **Shape chosen: a run for head `H` counts as `H`'s decision only when it was created at or after `H`'s own CI first concluded green.** Give `catchUpOncePerHead.mjs` the time `H`'s own CI concluded green: read the CI workflow runs for `H` (`GET /repos/{repo}/actions/workflows/ci.yml/runs?head_sha=${head}`) and use the earliest run with `conclusion === "success"` and its `updated_at` as `greenAt`. An earlier catch-up run for `H` counts as a decision only when its `created_at` is at or after `greenAt`; before that it could only have judged an older target. If the CI runs cannot be read, fail open (`skip=false`, decide again), exactly as every other error path does. (The event's `workflow_run.updated_at` is acceptable too when no earlier green CI run exists, as long as the same ordering rule is pinned by its tests.)
- **Keep the guard's existing rules unchanged:** a run still in flight for `H` skips this repeat; a run whose decision step was skipped does not consume `H`; a cancelled run is ignored; any read error prints `skip=false`.
- **Red-first tests in `scripts/catchUpOncePerHead.test.ts`:** the #5808 ordering — an earlier run for `H` created at 14:55:29Z that reached its decision step (judging an older target), with `H`'s own CI run concluding success at 15:07:02Z, must print `skip=false` (this run decides `H`); an earlier run for `H` created after `H`'s CI concluded green and that reached its decision step still prints `skip=true` (a repeated CI completion for `H` does not decide twice); unreadable CI runs for `H` print `skip=false`; all six existing cases stay green.
- No change to the target resolver, the decision scripts, the workflow gates, the release verifier, or any release, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order rule.

## (3) Why 9/10, and the case against

An open incident keeps light 7 red on the live release, holds every landing except its registered repair and documentation-only pull requests, and let production stall two commits behind green main with every run reporting success; issue #5808 proves the ordering and the failed guard on four measured runs, and the fix is one small rule in one script plus its tests. **Strongest counterargument:** the issue says the pipeline owner should pick a shape, and #4596 deliberately made the catch-up decide about the target rather than the tip, so a careless fix could put back the 20 Dec pile-up (25 runs on one head) the guard exists to stop. Answer: the guard's one-decision-per-head rule is kept for every CI completion after the head's own CI is green; only a decision recorded before the head could be judged stops counting. Rated 9, not 10, because the fix needs a live run showing `H` ships on its own after landing and the incident closes with light 7 green.

## (4) Unchanged

No scope, branch, status, runtime, switch, schema, migration, price, money, login, identity, privacy, legal-text or ranking-order change beyond registering the row. No report is rewritten; no block is lifted.

Affects tasks: DEPLOY-catchup-once-per-head
