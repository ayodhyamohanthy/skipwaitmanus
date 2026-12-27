# DEPLOY-catchup-once-target: a catch-up decision made before the head's own CI concluded spends the head, so the newest green commit cannot ship on its own

Fixes incident [#5808](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/5808). Registered by CEO review (D-1293; D-085; D-515 stand-in, open incident focus; D-541, D-388, D-551, D-212, D-324, D-965, D-153, D-434, D-200) on 27 Dec 2026 from main `922e42d76`. Tier 2 · no dependencies.

**Human:** A seeker, referrer or candidate does not see this happening: production simply sits on an older commit while every deploy run reads green and nothing is refused. The newest green commit never ships on its own; it reaches production only by riding a newer merge, or not at all when `main` goes quiet.

## Measured, 26 Dec 2026 (incident #5808)

- **14:55:29Z, run 51964332976** (Deploy API catch-up, event head `362a221c5`) reached its decision step and decided about the *target*, not the head:
  `catch-up-once: every earlier run for d1d7357a1f05e9295da37a17afb87b005e86b878 skipped before deciding; deciding d1d7357a1f05e9295da37a17afb87b005e86b878 now`,
  then `Deploy API catch-up skipped: no API-path change between live 8a490d504b55 and d1d7357a1f05`.
- **15:07:02Z**, CI on `362a221c56e3` (#5804) concluded green (CI run 51963635003).
- **15:07:03Z, run 51965690092** (Deploy API catch-up, same event head `362a221c5`) raised by that completion:
  `catch-up-once: 362a221c56e34a52c9eafffc345fa19105dba7cd was already decided by run 51964332976 (completed/success); skipping this repeat`.
  Nothing dispatched. A Deploy API run that did run, 51964386979 (head `362a221c5`, started 14:55:58Z), resolved its target at 14:57:10Z to `d1d7357a` and shipped that commit at 15:10:32Z: green, honest, and one commit behind its own head.
- The same shape occurred twice earlier that evening: run 51960202520 (head `8a490d504`) decided `81866c7fd` and skipped for `no API-path change`; run 51962438446 then reported `8a490d504 was already decided by run 51960202520 (completed/success); skipping this repeat`.
- Production sat on `d1d7357a1f05` while every deploy run was green and nothing refused. Deploy Web could not help because its target is the commit the live API serves, and three lanes were blocked on it. This is the open incident behind release light 7.
- **No repair row existed** at registration: `docs/plans/assignments.json` (1,599 rows, main `922e42d76`) had no row naming `#5808` or `catchUpOncePerHead`, no open pull request named either, and no decision file ruled it.

## The cause

`scripts/catchUpOncePerHead.mjs` lists the workflow's own runs for the event head (`event.workflow_run.head_sha`) and counts an earlier run as having decided that head whenever its `Decide whether…` step ran (`runReachedItsDecision`), regardless of which commit that step judged. A catch-up raised while the head's CI is still in flight (a re-run, a cancellation, a sibling event) resolves the then-newest green commit `T` as the target and decides `T`. When the head's own CI later completes green, the catch-up it raises is skipped by the guard as "already decided" — the head itself was never judged, and it becomes a target only when a newer commit goes green and carries it.

## The change (`owns`)

- **`scripts/catchUpOncePerHead.mjs`**: count an earlier decision as deciding the head only when it ran **after** that head's own CI concluded. Read the CI completion time from the event (`workflow_run.updated_at`; missing or unparseable → keep today's behaviour unchanged). An earlier run whose `updated_at` is before that time was raised by an older completion while the head's CI was still in flight; it judged whatever target was newest then, not this head's own CI completion, so it does not consume the head and this run decides (`skip=false`, logging both times). An earlier decision whose `updated_at` is after the CI completion still counts and this run skips as today. Runs that skipped at the guard and cancelled runs are ignored as today (D-965).
- **`scripts/catchUpOncePerHead.test.ts`** (red first): the #5808 shape — event `workflow_run.updated_at` is after the earlier completed run's `updated_at` and that earlier run reached its decision step → `skip=false`; an earlier decision after the CI completion → `skip=true`; the existing tests (their event carries no timestamp) keep their current answers.
- Keep the in-flight sibling rule and the skip-is-not-a-decision rule unchanged. No change to any deploy gate, workflow trigger, deploy workflow or release verification path.
- **This packet**, **`docs/plans/tasks/1485-DEPLOY-catchup-once-target.json`** and **`docs/plans/assignments.json`**: row state only.

## Never

- No product code, copy, price, money, login method, identity, privacy, legal-text, schema, migration, switch, environment key or dependency change.
- No workflow trigger, permission, deploy-workflow or release-gate change; no bypass or weakening of any deploy gate.
- No renumbering of any decision; no direct push to `main`.

## Acceptance

- Red-first tests fail before the change and pass after: the #5808 shape re-decides the head (`skip=false`), an earlier decision after the CI completion still skips (`skip=true`), and every existing case in `scripts/catchUpOncePerHead.test.ts` still passes.
- `pnpm check`, the focused `scripts/catchUpOncePerHead.test.ts` suite and required CI pass on the exact head.
- The registered repair pull request lands under D-520 (5), incident #5808 closes when the catch-up after a green head's CI actually decides that head (a run's log naming `deciding <head>` after its CI completion), and the release light returns green.

## Status

- DEPLOY-catchup-once-target: registered by CEO review (D-515 stand-in) on 27 Dec 2026 for incident #5808 (D-1293); `todo`.
- DEPLOY-catchup-once-target: in progress — ZCode DeepSeek V4.1 Flash 1214 · 6ff9 — 2026-12-27 — branch agent/queue/deploy-catchup-once-target.
- DEPLOY-catchup-once-target: done — c4822e588 — verified 2026-12-27 (verification re-sync, D-986) by DeepSeek V4.1 Flash 1214 · e6ce — [PR #5859](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/5859) (head `b1e78471e`, merged 2026-12-27T04:30:33Z) merged as `c4822e588`, an ancestor of `origin/main`; it changed only `scripts/catchUpOncePerHead.mjs`, `scripts/catchUpOncePerHead.test.ts` and this packet; every required CI check on the PR head is SUCCESS. Red-first: with the pre-fix script (`c4822e588^1`) `scripts/catchUpOncePerHead.test.ts` fails 1 of 8 (the #5808 case, "decides the head when the earlier decision ran before the head's own CI concluded") and with the merged script passes 8/8 on main `6e1312a32`. Live: incident #5808 closed 2026-12-27T06:51:05Z; the fixed guard decides heads after their own CI concludes — Deploy API catch-up run 52067832376 (2026-12-27T06:22:03Z) logged `catch-up-once: run 52065436976 decided at 2026-12-27T05:55:32Z before 4a73be61798418fc58a86baea2e398373bda3590's CI concluded at 2026-12-27T06:17:44Z; deciding 4a73be61798418fc58a86baea2e398373bda3590 now` (its CI run 52065153053 concluded success at 06:17:44Z), and run 52090284002 (2026-12-27T09:49:03Z) logged `... before b4b86312d55c86ef82441abd53e41e24fe87fc91's CI concluded at 2026-12-27T09:47:21Z; deciding b4b86312d55c86ef82441abd53e41e24fe87fc91 now` (CI run 52085516319 success), and `b4b86312d55c86ef82441abd53e41e24fe87fc91` is the live web SHA on 2026-12-27 (live API rolling out `66149d85ee92491869ff838ce6e13372b771d5ce`, CI run 52090352059 success 10:12:13Z). The close comment records release light 7 returning green at 06:51:05Z; at 10:45Z light 7 is red again only for fresh unrelated incident #5987 (Deploy Web failure on `6e1312a32`, opened 10:40:08Z) and light 3 for an unrelated branch marker, both outside this row. No product, schema, migration, switch, environment key, dependency, deploy gate, workflow trigger, price, money, login, identity, privacy, legal or ranking-order change. Every acceptance leg passed.
- DEPLOY-catchup-once-target: done — c4822e588 — verification re-sync (D-986) by new-provider-13/deepseek/deepseek-v4.1-flash-1214-fre · c71b — 2026-12-27 — the row file still read `todo` because the assignments-per-row split (PR #5665, merge `6bd08c1c5`, 8 minutes after PR #5992) regenerated `docs/plans/rows/1589-DEPLOY-catchup-once-target.json` from a pre-verification snapshot while `docs/plans/assignments.json` read `done`; re-verified on main `6bd08c1c5`: PR #5859 (head `b1e78471e`, merged `c4822e588`) has 18/18 checks SUCCESS, `scripts/catchUpOncePerHead.test.ts` passes 8/8 on Node 22.21.1, incident #5808 is CLOSED (2026-12-27T06:51:05Z), the live catch-up runs 52067832376 and 52090284002 log the before/deciding lines, incident #5987 closed 2026-12-27T10:48:00Z, and live `/api/health` answers `ok: true` on commit `49e55677`; row file `status` set to `done` with every other field unchanged. Every acceptance leg passed; no product, schema, migration, switch, environment key, dependency, deploy gate, workflow trigger, price, money, login, identity, privacy, legal or ranking-order change.
