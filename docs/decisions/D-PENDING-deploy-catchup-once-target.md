---
id: D-PENDING
date: 2026-12-27
status: active
affects: DEPLOY-catchup-once-target
---
**Register `DEPLOY-catchup-once-target`: the catch-up once-per-head guard counts an earlier decision that judged an older target as deciding the head, so when a head's own CI completes green the catch-up is skipped and the newest green commit cannot ship on its own (#5808) — count a decision only when it ran after that head's CI concluded (changeable; rated 8/10).**

CEO review under D-085, D-515 (stand-in, open incident focus), D-541, D-388, D-551, D-212, D-324, D-965, D-153, D-434 and D-200. Register [DEPLOY-catchup-once-target](../plans/DEPLOY-catchup-once-target.md) only. Registration is not a release or a change in authority.

## (1) Evidence, 26-27 Dec 2026 (main `922e42d76`)

- Incident [#5808](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/5808) (open, labelled `incident`, filed 26 Dec 2026 15:48Z): production sat on `d1d7357a1f05` while every deploy run was green and nothing refused; `362a221c56e3` (#5804) was merged, its own CI concluded green at 15:07:02Z, and it still could not reach production. Deploy Web could not help because its target is the commit the live API serves, and three lanes were blocked on it. This is the open incident behind release light 7.
- **14:55:29Z, run 51964332976** (Deploy API catch-up, event head `362a221c5`) reached its decision step and decided about the *target*, not the head: `catch-up-once: every earlier run for d1d7357a1f05e9295da37a17afb87b005e86b878 skipped before deciding; deciding d1d7357a1f05e9295da37a17afb87b005e86b878 now`, then `Deploy API catch-up skipped: no API-path change between live 8a490d504b55 and d1d7357a1f05`.
- **15:07:02Z** CI on `362a221c56e3` concluded green (CI run 51963635003).
- **15:07:03Z, run 51965690092** (Deploy API catch-up, same event head `362a221c5`), raised by that completion: `catch-up-once: 362a221c56e34a52c9eafffc345fa19105dba7cd was already decided by run 51964332976 (completed/success); skipping this repeat`. Nothing dispatched.
- A Deploy API run that did run, 51964386979 (head `362a221c5`, started 14:55:58Z), resolved its target at 14:57:10Z to `d1d7357a` and shipped that commit at 15:10:32Z: green, honest, and one commit behind its own head.
- The same shape occurred twice earlier the evening of 26 Dec: run 51960202520 (head `8a490d504`) decided `81866c7fd` and skipped for `no API-path change between live 9d2a74667 and 81866c7fd`; run 51962438446 then reported `8a490d504 was already decided by run 51960202520 (completed/success); skipping this repeat`.
- **Cause.** `scripts/catchUpOncePerHead.mjs` lists the workflow's own runs for the event head (`event.workflow_run.head_sha`) and counts an earlier run as having decided that head whenever its `Decide whether…` step ran (`runReachedItsDecision`), regardless of which commit that step judged. A catch-up raised while the head's CI is still in flight (a re-run, a cancellation, a sibling event) resolves the then-newest green commit `T` as the target and decides `T`. When the head's own CI later completes green, the catch-up it raises is skipped by the guard as already decided — the head itself was never judged, and it becomes a target only when a newer commit goes green and carries it.
- **No repair row exists.** `docs/plans/assignments.json` (1,599 rows on main `922e42d76`) has no row naming `#5808` or `catchUpOncePerHead`; no open pull request names either; no decision file rules it.

## (2) Ruling

Register Tier 2 row `DEPLOY-catchup-once-target` (lane `deploy-catchup-once-target`, branch `agent/queue/deploy-catchup-once-target`, packet `docs/plans/DEPLOY-catchup-once-target.md`, task row `docs/plans/tasks/1484-DEPLOY-catchup-once-target.json`, `syncedTo: D-1290`, `dependsOn: []`, owns `scripts/catchUpOncePerHead.mjs`, `scripts/catchUpOncePerHead.test.ts`, the packet, its task row file and `docs/plans/assignments.json`) **carrying `Fixes incident: #5808` in its note**, so it computes P0 and its pull request is the registered repair that may land under D-520 (5):

- **Count an earlier decision as deciding the head only when it ran after that head's own CI concluded.** Read the CI completion time from the event (`workflow_run.updated_at`; missing or unparseable → keep today's behaviour). An earlier run whose `updated_at` is before that time was raised by an older CI completion while the head's CI was still in flight; it judged whatever target was newest then, not this head's own CI completion, so it does not consume the head and this run decides (`skip=false`, logging both times).
- An earlier decision after the CI completion still counts, so one head's completed green CI still gets one decision and duplicate catch-ups stay skipped. Runs that skipped at the guard and cancelled runs are ignored as today (D-965).
- Red-first tests in `scripts/catchUpOncePerHead.test.ts`: the #5808 shape (event `workflow_run.updated_at` after the earlier completed run's `updated_at`, earlier run reached its decision step → `skip=false`); an earlier decision after the CI completion → `skip=true`; the existing tests (their event carries no timestamp) keep their current answers.
- Keep the in-flight sibling rule and the skip-is-not-a-decision rule unchanged. No change to any deploy gate, workflow trigger, deploy workflow or release-verification path.

## (3) Why 8/10, and the case against

An open incident that holds every landing (release light 7, D-212) and can leave production behind a green commit indefinitely with every run green and nothing refused; the fix is a bounded change in the guard that already has its own test file, using a timestamp the event already carries.

**Strongest counterargument:** D-965's design was that any earlier decision that reached its step decides the head, and keying on timestamps adds a comparison that could disagree with the decision step's own evidence if GitHub's `updated_at` is late or rounded. Answer: the fallback when the timestamp is missing or invalid is today's behaviour, the comparison only ever re-takes a decision (it never weakens a release gate and never deploys without a green target), and the failure it fixes is a silent stall rather than a noisy error.

## (4) Unchanged

No runtime, server, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change in this registration; no report is rewritten; no block is lifted.

Affects tasks: DEPLOY-catchup-once-target
