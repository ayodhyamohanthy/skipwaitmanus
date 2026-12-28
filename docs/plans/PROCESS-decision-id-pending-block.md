# PROCESS-decision-id-pending-block

A decision file that still reads `D-PENDING` on a landing branch turns main red, and a red main stops every deploy. This row makes the placeholder unmergeable at the pull request, where the failure is cheap, instead of on main, where it costs the whole pipeline.

## What happened on 26 December 2026

The assign-at-merge step (D-1275) is manual: a branch opens `docs/decisions/D-PENDING-<slug>.md` with `id: D-PENDING`, and whoever lands it runs `node scripts/decision-id-assign.mjs` first. Two merges that day did not:

- `ef2d723a4` at 00:11 IST, #5615, `D-PENDING-ceo-review-unit-focusscope-timer-20261225.md`
- `25813378b` at 12:11 IST, #5581, `D-PENDING-ceo-review-app-shell-status-20261226.md`

The second is what tipped it. The assertion `scripts/decisionIdAssign.test.ts > origin/main carries no pending decision file` failed with `expected [ …(2) ] to deeply equal []` on six consecutive main pushes:

| push | created (UTC) |
|---|---|
| ac9e608cd | 06:46Z |
| 0e572df76 | 06:56Z |
| c3d88ea03 | 06:58Z |
| 3a8dcebc2 | 07:04Z |
| d19ceb043 | 07:04Z |
| b09ff6784 | 07:07Z |

Pull requests failed it too, because the assertion reads `origin/main`, so no PR could go green either.

The deploy resolver was not broken; it was answering correctly for a tip that could not go green. From Deploy API run 51915037399, step `Resolve the deploy target from the live API`:

```
deploy-target: nothing owed - production already runs b0fee6539538732fb876dca8adf6adf4d1aeff70, the newest green main commit; nothing to deploy
this run: 13ee2df36; main tip: 13ee2df36; production: b0fee6539
decision: is_tip=false
```

Production stayed on `b0fee6539` from the 06:55Z deploy until the fix (#5735, merge `c4674960e`, assigning D-1287 and D-1288) landed at 07:11Z: about two hours, across every lane.

## The change

`decisionIdViolations` gains `headPendingFiles`, and `runDecisionIdCheck` passes `pendingDecisionFilesAt(head)`. A landing branch that still carries `docs/decisions/D-PENDING-*.md` fails with the file named and the command to run, and with the rule that the id comes from the register (the highest id on origin/main plus one) rather than being chosen by hand.

Scope: `runDecisionIdCheck` already returns early unless the event is a pull request, so a branch that is not landing is never failed for a placeholder it is still working on. The `origin/main` assertion stays where it is, as the backstop for anything that bypasses CI.

## Tests

`scripts/decisionIdCheck.test.ts`:
- a landing branch carrying `docs/decisions/D-PENDING-alpha.md` produces exactly one violation, naming the file, `node scripts/decision-id-assign.mjs`, and "never chosen by hand";
- no placeholder produces none, and a path that only looks like one (`…D-PENDING-notes.md.bak`, or a placeholder under `docs/plans/`) is not refused.
