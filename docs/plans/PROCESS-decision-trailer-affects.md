# PROCESS-decision-trailer-affects

A decision file's body `Affects tasks:` trailer is never compared with its `affects:` front matter, so a decision can name a row in its own text while the machine-read `affects` list omits it. D-1800 does: its front matter names only `JOBS-workday-count-unobservable`, its body trailer names `JOBS-workday-count-unobservable, JOBS-full-read-pass-cursor`, and the decision itself registers the `JOBS-full-read-pass-cursor` row. This row adds the check in `scripts/decisionFileShape.test.ts` and adds the missing row to D-1800's `affects:` line.

## Why it matters

`affects` is the picker's index for three behaviours (`docs/decisions/README.md` states `affects: TASK-KEY, TASK-KEY` as the contract):

- **Re-sync (D-202):** `outOfSyncOf` (`scripts/nextTaskCore.mjs:1600-1609`) looks up, for an open row `v`, the newest register entry after the row's `syncedTo` whose `affects` includes `v.task.id`.
- **P1 priority (D-509):** `recentlyNamed` (`scripts/nextTaskPriority.mjs:86-96`) gives a row P1 when a decision dated in the last 14 days names it in `affects`.
- **Block evidence (D-346/D-378):** `blockEvidenceFor` (`scripts/nextTaskCore.mjs:1377-1400`, decisions at `:1398`) counts a decision that names the row as new evidence that can clear a standing blocked report.

`parseDecisionFile` (`scripts/nextTaskCore.mjs:983-997`) reads `affects:` from the front matter only (`parseAffectsField`, `:1000-1008`). The body `Affects tasks:` trailer — still written by 375 of the 670 decision files — is never parsed for a decision file: `parseAffects` (`:927-945`) runs only on `docs/DECISIONS.md` table rows via `parseDecisionRegister` (`:952-976`). So when the two disagree, the picker silently uses the front matter while a human or agent reading the decision sees the trailer.

What catches related mistakes today, and what does not:

- `scripts/decisionFileShape.test.ts:49-70` (PROCESS-decision-affects-row, D-930000) resolves every front-matter `affects` token against the row register and the decision register, but never reads the body trailer.
- `PICKER-affects-trailer-plural` pinned the plural `Affects tasks:` trailer in the `docs/DECISIONS.md` table parser only (`scripts/registerShape.test.ts`).
- Nothing compares a decision file's body `Affects tasks:` line with its `affects:` front matter.

## The miss

Measured 30 Dec 2026 on origin/main `72b567b5a9da58c834d23eb497bf6b4567f1f7f1` (670 decision files, 375 with a body trailer, 1948 rows in `docs/plans/rows/`):

| File | Front matter (`:5`) | Body trailer (`:45`) | Row the decision registers |
|---|---|---|---|
| `docs/decisions/D-1800.md` | `affects: JOBS-workday-count-unobservable` | `Affects tasks: JOBS-workday-count-unobservable, JOBS-full-read-pass-cursor` | `docs/plans/rows/2000-JOBS-full-read-pass-cursor.json` (`status: "done"`, `syncedTo: "D-1801"`; also named by `D-1801`'s `affects:`) |

Resolving every decision file's body-trailer row ids against its front matter leaves exactly this one mismatch. Consequence today is nil (`JOBS-full-read-pass-cursor` is done and stamped `D-1801`, newer than D-1800; `JOBS-workday-count-unobservable` is stamped `D-130000`); what is live is the class: a decision that names a row in its body but forgets the front matter silently misses its re-sync, P1 naming and block-evidence effect, and the reverse reading misleads a person.

## What to build (`owns`)

- **`scripts/decisionFileShape.test.ts`**: add a test (beside the existing `decision file affects resolve` block at `:49-70`) that, for every `docs/decisions/D-<id>.md` file:
  - reads the file with `parseDecisionFile` from `./nextTaskCore.mjs` and the row ids with `readRowRegister()` (`new Set(readRowRegister().tasks.map(task => task.id))`);
  - finds the file's last body line matching a case-insensitive `Affects tasks:` prefix (the same trailer form as the table parser) and takes the comma-separated tokens before any prose; a file with no such line, or a `none` trailer, is skipped;
  - treats only tokens that are row ids in the row register as row names (prose words and `D-<n>` decision ids are ignored — the 375 trailers carry prose notes such as "which D-217 unparked" in other files), and fails naming the file and the missing row id when one is absent from `entry.affects ?? []`;
  - does not require the reverse direction: 294 of 670 decision files carry no trailer line and state their affects only in the front matter, and a decision may legitimately list in the front matter a row it creates.
- **`docs/decisions/D-1800.md`**: change only the `affects:` front-matter line (`:5`) to `affects: JOBS-workday-count-unobservable, JOBS-full-read-pass-cursor`; no other byte of the file changes (its body, trailer and `Affects tasks:` line stay as written).
- **This packet**: Status and evidence.
- **`docs/plans/rows/1300000-PROCESS-decision-trailer-affects.json`**: the row file for this row.

## Proof

- Red first: add the test before the metadata correction and show it failing with exactly `docs/decisions/D-1800.md` and `JOBS-full-read-pass-cursor`; then correct D-1800's `affects:` line and show it green.
- `npx vitest run scripts/decisionFileShape.test.ts scripts/decisionSyncTargets.test.ts scripts/nextTaskDecisionFiles.test.ts --maxWorkers=1` green.
- `pnpm check` green.
- `node scripts/queueJsonCanonical.mjs --check` green.
- The row's own `syncedTo` stays `D-1300000`.

## Out of scope

No change to `docs/DECISIONS.md`, decision bodies other than D-1800's `affects:` line, the row register's existing rows, `scripts/nextTaskCore.mjs`, `scripts/nextTaskPriority.mjs` or the picker's logic; no runtime, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal or ranking change. Not the table register's trailer parser (`PICKER-affects-trailer-plural`) and not the front-matter token resolution check (`PROCESS-decision-affects-row`, D-930000).

## Status

- PROCESS-decision-trailer-affects: done — 7f99cd1b4a — new-provider-11/deepseek/deepseek-v4.1-flash-1214-fre · e087 — 2026-12-30 — branch agent/queue/process-decision-trailer-affects — added the test in `scripts/decisionFileShape.test.ts` (`every body Affects tasks: trailer row id is in the file's affects front matter`): for every `docs/decisions/D-<id>.md` it reads `parseDecisionFile` and the row register, takes the file's last body line matching a case-insensitive `Affects tasks:` prefix, skips no-trailer/none files, treats only row ids in the register as row names (prose and D-nnn ids ignored) and fails naming the file and missing row id; changed only D-1800's `affects:` front-matter line (`:5`) to `affects: JOBS-workday-count-unobservable, JOBS-full-read-pass-cursor` (no other byte of the file changed); red first showed exactly `docs/decisions/D-1800.md: body trailer names row "JOBS-full-read-pass-cursor" but affects front matter omits it`, then green; proof `scripts/decisionFileShape.test.ts scripts/decisionSyncTargets.test.ts scripts/nextTaskDecisionFiles.test.ts` 690/690 pass, `pnpm check` passes, `node scripts/queueJsonCanonical.mjs --check` passes; no picker logic, docs/DECISIONS.md, other decision bodies, row register rows, runtime, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal or ranking change.
