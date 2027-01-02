# PICKER-zindex: BUG-7994's base-36 decision file names fail the decision-shape generated-index assertion (next assigned id is 10^250, a D-z name)

**Registration only · 2 Jan 2027 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-9999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999995.md) · `agent/queue/picker-zindex` · no dependencies. Implementation needs a separate assignment.

**Human:** decision files past 255 bytes are spelled in base 36 (`D-z<base36>.md`) so the register can keep growing. One test still compares the generated index against the file-name stem rather than the decision id, so the first base-36-named decision file — and the register's next free id is exactly that — fails the required docs-only check. Every future decision registration, including a `D-PENDING` file the land path assigns an id to, trips it.

## Evidence (2 Jan 2027; origin/main `5c8843898a`; code and tests read, reproduced)

- **The assertion uses the file-name stem.** `scripts/decisionFileShape.test.ts:108-112`:
  ``expect(generated).toContain(`${decisionFiles(dir).length} decisions.`);``
  `for (const name of decisionFiles(dir)) expect(generated).toContain(name.slice(0, -3));`
  `generateIndex` (`scripts/decisions-index.mjs:27-42`) emits the front-matter `id` (`| ${field(front, "id")} | …`, decimal `D-<digits>`), not the file name. `decisionFiles` filters with `decisionIdFromFileName` (`scripts/nextTaskCore.mjs:1054-1068`), which returns the decimal id for both `D-<id>.md` and the BUG-7994 base-36 spelling `D-z<base36>.md` (`decisionFileName`, `:1044-1052`), so a z-named file is included in `files` and the assertion fails.
- **The next free id is base-36 named.** Main's highest id is 250 nines; `registerAt('origin/main').next` (`scripts/decision-id-assign.mjs`, `registerIds`) is 10^250 (251 digits), and `decisionFileName("D-10^250")` is `D-z9t3qidxdkuapm3obddunw62cr2kmnuds3232vcynz8e3w424ggesb125pdrr6q95i83mgfe5ec6bocbdfvoh4tt25i9oy4ntoo1ikn28zqps93blrdr4ue94vo0mfo12qubcur32izl060sr3sa797gsupefosc1s.md` (167 bytes). `assignPendingFiles` (`scripts/decision-id-assign.mjs:115-131`) renames any `D-PENDING-*.md` to that name at land (D-1275/D-1289), and any hand-picked id past 250 digits gets the same spelling.
- **Measured on origin/main `5c8843898a`.** A temporary 300-digit decision file with its `D-z<base36>.md` name made `npx vitest run scripts/decisionFileShape.test.ts scripts/queueJsonCanonical.test.ts scripts/decisionIdCollision.test.ts scripts/decisionSyncTargets.test.ts scripts/nextTaskDecisionFiles.test.ts --maxWorkers=1` fail at `:111` (1 failed / 932 passed) while the generated index showed the decimal `D-…` row; with only decimal-named files all five pass. A temporary vitest file is not committed.
- **CI runs that test on docs-only changes.** `.github/workflows/ci.yml` "Script tests and the tests that read docs (docs-only change)" runs `classifyCiChange.mjs --docs-light-tests` (starts with `scripts/`) on exactly the docs-only pull requests decision files use. A `D-PENDING` branch's green run predates the assigner's push (`assignPendingDecisionIdAtLand`, `scripts/autoLand.mjs:40-92`); the pushed head then carries the z-name and fails.
- **Only this line assumes the stem is the id.** `grep -n "slice(0, -3)" scripts/` matches only `scripts/decisionFileShape.test.ts:111`; `addedDecisionIds` (`scripts/decisionIdCollision.mjs:21-29`) already reads ids via `decisionIdFromFileName`.
- **Not covered** (2 Jan 2027; rows, decisions and open pull-request files read): no row, packet, decision or open PR names this assertion or the z-name index check. `PICKER-stand-in-rotation` and `PICKER-never-idle` are unrelated picker rows.

## What to build (`owns`)

`scripts/decisionFileShape.test.ts`, this packet and its row file.

- **`scripts/decisionFileShape.test.ts` — line 111.** Compare the generated index against the decision id from the file name instead of the stem, using the already-imported `decisionIdFromFileName`: `for (const name of decisionFiles(dir)) expect(generated).toContain(decisionIdFromFileName(name) ?? "");`. Keep the count assertion and the four front-matter checks unchanged; the file already pins that the file name is `decisionFileName(fields.id)`.
- **`scripts/decisionFileShape.test.ts` — red-first pin for a base-36 file.** Add a test that writes a decision file named `decisionFileName(id)` for an id past 250 digits (e.g. the 251-digit next free id, or a 300-digit id) into a temporary decisions directory with `generateIndex(tempDir)` and asserts the generated index contains `decisionIdFromFileName(name)` — or, without a temp dir, extract the index check into a helper `indexCoversFiles(dir)` used by both the real-dir test and a fixture with a `D-z<base36>.md` entry, failing before the change and passing after. Do not add a real z-named decision file to `docs/decisions/`.
- **This packet** and its row file.

**Not in scope:** `decisionFileName` / `decisionIdFromFileName` (`scripts/nextTaskCore.mjs`), `scripts/decisions-index.mjs`'s output shape (it may stay decimal), `scripts/decision-id-assign.mjs` / `assignPendingFiles`, `scripts/decisionIdCollision.mjs`, `scripts/decision-id-check.mjs`, any register row or decision content, any runtime code, schema, migration, switch, environment key, dependency, price, money rule, login rule, identity, privacy, legal text or ranking order.

## Red-first check (fails before the change)

On origin/main `5c8843898a`, a temporary 253+ digit id's `D-z<base36>.md` file in `docs/decisions/` makes `scripts/decisionFileShape.test.ts:111` fail (measured: 1 failed / 932 passed across the five register tests) while decimal-named files pass; the new fixture or helper pin fails before the assertion change and passes after; the real-directory tests stay green before and after.

## 10/10 precheck (D-437)

- **Any person on desk and phone:** test-only change; no page, API or route is affected.
- **Truth (D-153):** the generated index check names the decision id the index actually prints, for both file-name spellings the readers already accept.
- **Privacy and fairness:** no data, log or register content changes.
- **No new cost or risk:** one assertion and one fixture; no dependency, schema, migration or sweep.

## Acceptance

- Red-first pin fails before the change and passes after; `scripts/decisionFileShape.test.ts`, `scripts/decisionIdCollision.test.ts`, `scripts/decisionIdFiles.test.ts`, `scripts/decisionFileName.test.ts`, `scripts/decisionIdAssign.test.ts` and `scripts/queueJsonCanonical.test.ts` pass; `pnpm check` and required CI on the exact head pass (D-082).
- A `D-z<base36>.md` decision file (e.g. the next free assigned id) passes the generated-index check; a decimal-named file behaves as before; the front-matter and count assertions are unchanged.
- No change to `decisionFileName`, `decisionIdFromFileName`, the index output shape, the assigner, the collision check, register content or any runtime code.

## Sources

- Code on origin/main `5c8843898a`: `scripts/decisionFileShape.test.ts:5,108-112`; `scripts/decisions-index.mjs:27-42`; `scripts/nextTaskCore.mjs:1035-1068`; `scripts/decision-id-assign.mjs:64-78,115-131`; `scripts/autoLand.mjs:40-92`; `.github/workflows/ci.yml` ("Script tests and the tests that read docs (docs-only change)"); `scripts/decisionIdCollision.mjs:21-29`.
- Decisions: BUG-7994 (commit `900f20c7df`, base-36 decision file names), D-1275, D-1289, D-1096, D-153, D-437, D-434, D-200, D-085, D-515.

## Status

- PICKER-zindex: todo — registered by CEO review (D-085, D-515) on origin/main `5c8843898a`, 2 Jan 2027; packet and row only, no test change yet.
- PICKER-zindex: in progress — new-provider-13/deepseek/deepseek-v4.1-flash-1214-fre · 053e — 2027-01-02 — branch agent/queue/picker-zindex
- PICKER-zindex: closed as already fixed — new-provider-13/deepseek/deepseek-v4.1-flash-1214-fre · 053e — 2027-01-02 — PR #8024 (BUG-7994) merged `28f3d7430f` at 2027-01-01T20:12:29Z, 39 minutes after this row's registration base `5c8843898a` (19:33:06Z), and already carries every item in "What to build": `scripts/decisionFileShape.test.ts` compares the generated index against `decisionIdFromFileName(name)` (`| ${decisionIdFromFileName(name)} |`) and `scripts/decisionFileName.test.ts` pins `generateIndex` over a temporary register with a decimal and a base-36 file (writes the decimal id, not the `D-z` stem). Verified on `origin/main` `9b625fac3b` merged with this branch: `scripts/decisionFileShape.test.ts` 894 passed, `scripts/decisionIdCollision.test.ts` 25, `scripts/decisionIdFiles.test.ts` 4, `scripts/decisionFileName.test.ts` 8 (base-36 index pin included), `scripts/queueJsonCanonical.test.ts` 20, `pnpm check` passed; `scripts/decisionIdAssign.test.ts` 12 passed / 1 failed only on `origin/main carries no pending decision file` because `origin/main` itself carries `docs/decisions/D-PENDING-ceo-review-recount-557-20270102.md` (open PR #8090 assigns it; unrelated to this row). No source change is needed here. Row `status: done`, `syncedTo` unchanged (D-9999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999995, the registering decision). After green main `6c2f9a37e0` (with #8097, #8090, #8102 and #8107) merged into the branch at `36f0b4c045`: all six packet files pass (968 passed / 0 failed) and `pnpm check` passes.
- PICKER-zindex: in progress — DeepSeek V4.1 Flash 1214 · d465 — 2027-01-02 — took over after 053e closed it as fixed by PR #8024 (`28f3d7430f`): the `decisionIdFromFileName(name)` assertion is on main, but PR #8024's added test in `scripts/decisionFileName.test.ts` only pins `generateIndex` output and passes against the pre-fix stem comparison, so the packet's red-first pin in the owned `scripts/decisionFileShape.test.ts` was still missing. Added a shared `expectIndexCovers` helper (count plus `| ${decisionIdFromFileName(name)} |` row check) used by the real-directory test and a temp-directory fixture holding `decisionFileName(D-1 followed by 250 zeros)` = `D-z<base36>.md`; with the old `name.slice(0, -3)` comparison the two fail (2 failed / 900), with the id comparison the file passes (900 passed; six register files 970 passed); `pnpm check` and CI pending.
