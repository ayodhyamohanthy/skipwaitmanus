# PROCESS-decision-affects-row

A decision file's `affects:` front matter is never checked against the row register, so a decision can land naming a row that does not exist. D-710001 did: `affects: DEVICE-preview-origin`, a packet that calls the thing a row, and no row file in `docs/plans/rows/` (PR #7185 changed only `docs/decisions/D-710001.md` and `docs/plans/DEVICE-preview-origin.md`). This row adds the check and corrects the `affects` metadata of the four earlier decision files that name neither a row nor a decision.

## Why it matters

`affects` is the picker's re-sync index (D-202). `outOfSyncOf` (`scripts/nextTaskCore.mjs:1600-1609`) looks up, for an open row `v`, the newest register entry after the row's `syncedTo` whose `affects` includes `v.task.id`. A token that matches no row is a silent no-op: no error, no warning, no board entry. The decision that carries it can ask for a row, a re-sync or an owner question and nothing in the queue will ever see it.

What catches related mistakes today, and what does not:

- `scripts/decisionFileShape.test.ts:28-44` checks each decision file has the four front-matter fields (`id`, `date`, `status`, `affects`) and a bold one-line title. It never resolves the `affects` tokens.
- `scripts/decisionSyncTargets.test.ts:21-31` checks every row's `syncedTo` resolves to a decision in the table or the files (the opposite direction).
- `validateAssignments` (`scripts/nextTaskCore.mjs:1119-1124`) checks a row's own `syncedTo` is an entry in the register.
- Nothing resolves a decision's `affects` against `docs/plans/rows/`.

So a decision whose `affects` names an unregistered row passes every gate. D-710001 landed that way on 30 Dec 2026 and the owner question it opens was invisible to the board, the priority counts, claims and re-sync until D-930000 registered the row late. `docs/decisions/README.md` states the contract (`affects: TASK-KEY, TASK-KEY`), with no enforcement.

## What the check should be

In `scripts/decisionFileShape.test.ts` (the file that already walks every `docs/decisions/D-<id>.md`), add a test that:

- reads the row register with `readRowRegister()` from `./nextTaskCore.mjs` (the ids of `docs/plans/rows/*.json`) and the decision register (the table in `docs/DECISIONS.md` plus the decision files — `parseDecisionRegister`, `decisionFilesIn` and `mergeDecisionRegister` in `./nextTaskCore.mjs` already do this);
- parses each decision file's front matter `affects:` using the same reader the picker uses (`parseDecisionFile` from `./nextTaskCore.mjs`), which returns the token list or `null`. `none` and an absent/`—` field are valid and mean "no task affected" (`parseAffectsField`).

The test asserts that every token in a non-empty `affects` list resolves either to a row id in the row register or to a decision id in the decision register (`/^D-\d+$/` matching an entry's `id`), and fails naming the decision file and the token:

```
docs/decisions/D-1141.md: affects token "NO-SHOW-ban" is neither a row in docs/plans/rows/ nor a decision id
```

Using the picker's own parser keeps one definition of what `affects` is; do not duplicate the front-matter parsing in the test.

## The four earlier files to correct

The test fails on the pre-fix tree naming these files and tokens (checked 30 Dec 2026, origin/main `4cc85686b4`, 652 decision files). Correct **only** the `affects:` front-matter line of each, with the value each decision's own text supports; no other byte changes:

| File | Today | After | Why |
|---|---|---|---|
| `docs/decisions/D-1141.md` | `affects: NO-SHOW-ban` | `affects: NO-SHOW-call-ui, NO-SHOW-decision-evidence, REFER-email-review-no-show, AGENT-ACT-referral-calls` | The no-show ladder decision; those are the rows whose notes cite D-1141 (branch `agent/queue/NO-SHOW-ban` was its carrier, never a row id). |
| `docs/decisions/D-1246.md` | `affects: GATE-dispatch-measurement` | `affects: none` | Decides release-gate measurement behaviour; no queued row's scope, owns, dependencies or acceptance changes. |
| `docs/decisions/D-640001.md` | `affects: d222-referral-count-on-referrer-surfaces` | `affects: D-222-referral-count-shell` | The owner ruling that D-222 governs over D-467 for the person-owned referral count; `D-222-referral-count-shell` is the row for that shell count. |
| `docs/decisions/D-9993.md` | `affects: NO-SHOW-ban, SAFETY-report-reasons` | `affects: none` | The operator alert and `/report` missed-call reason landed under D-9993 with their tests; no queued row covers them (grep of `docs/plans/rows/` for D-9993 returns none). |

D-710001 (`affects: DEVICE-preview-origin`) is resolved on main by PR #7195's row file `docs/plans/rows/800000-DEVICE-preview-origin.json` (`status: "owner"`, `syncedTo: "D-710001"`, merged `c466f40ce9c00197ae6cf3c6aae5d2ddb03d65cd`): its token matches a row id, so the test must not name D-710001 in its red list.

Do not touch any decision body, `docs/DECISIONS.md`, `docs/plans/DEVICE-preview-origin.md`, the row register's existing rows or the picker's logic.

## Proof

- Red first: add the test before the metadata corrections and show it failing, naming the four files; then make the corrections and show it green. (D-710001 is already resolved by PR #7195's row on main, so it must not appear in the red list.)
- `npx vitest run scripts/decisionFileShape.test.ts scripts/decisionSyncTargets.test.ts scripts/nextTaskDecisionFiles.test.ts --maxWorkers=1` green.
- `pnpm check` green (no source change expected, but the repo gate needs it).
- `node scripts/queueJsonCanonical.mjs --check` green (no row added by this build).

## Out of scope

No runtime, schema, migration, switch, env key, dependency, price, money, login, identity, privacy, legal or ranking change. No change to `scripts/nextTaskCore.mjs` or the picker. No retroactive renumbering of any decision id. No new decision file for this row's build; it lands as the code and metadata change the packet describes.

## Status

- PROCESS-decision-affects-row: in progress — DeepSeek · 0152 — 2026-12-30 — branch agent/queue/process-decision-affects-row.
- PROCESS-decision-affects-row: done — 969a775253 — DeepSeek · 0152 — 2026-12-30 — branch agent/queue/process-decision-affects-row — added the affects resolution test to `scripts/decisionFileShape.test.ts` using the picker's `parseDecisionFile`, `decisionFilesIn`, `parseDecisionRegister`, `mergeDecisionRegister` and `readRowRegister` (every affects token must resolve to a row id in `docs/plans/rows/` or a decision id in the register; `none`/absent valid); the red run named only D-1141 `NO-SHOW-ban`, D-1246 `GATE-dispatch-measurement`, D-640001 `d222-referral-count-on-referrer-surfaces` and D-9993 `NO-SHOW-ban`, `SAFETY-report-reasons` (D-710001 not named); corrected only the `affects:` front-matter lines of those four decisions to `NO-SHOW-call-ui, NO-SHOW-decision-evidence, REFER-email-review-no-show, AGENT-ACT-referral-calls`, `none`, `D-222-referral-count-shell` and `none`; focused 3 files 683/683, `pnpm check` and `node scripts/queueJsonCanonical.mjs --check` pass.
