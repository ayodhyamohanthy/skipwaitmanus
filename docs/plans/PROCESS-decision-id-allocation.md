# PROCESS-decision-id-allocation: the id rule cannot see the lanes it is supposed to avoid

**Built · 25 Dec 2026 · Tier 2 · P1 (named by D-1257).** [D-1257](../decisions/D-1257.md) · [D-1275](../decisions/D-1275.md) · `agent/queue/process-decision-id-allocation` · no dependencies.

**Human:** Decision numbers collide whenever two lanes start within the same few minutes. The rule says to take the highest number you can see plus one, but each lane can only see the branches already pushed, so three lanes picked the same number today. The duplicate check catches it, so nothing wrong reaches main - it just costs a CI cycle and a hand renumber each time, on the busiest lane.

## Evidence (25 Dec 2026)

- Reading every open branch at 15:34 IST: `docs/decisions/D-1250.md` on **three** branches (#5568, #5550, and one that had inherited it from main after it landed), `D-1251.md` on **two** (#5562 and the PR the check refused).
- Each lane had followed `docs/decisions/README.md` rule 2: "fetch `main` and every open branch, take the highest existing ID across them plus one, and re-check after a rebase". The rule is correct about what to do and wrong about what can be seen: an unpushed branch does not exist to the read, and a branch pushed seconds earlier is usually not fetched.
- `scripts/decision-id-assign.mjs` already assigns `| D-PENDING |` rows at merge time, and `decisionIdCheck` refuses a placeholder that reaches main (D-1037). The mechanism exists for rows; decision *files* are what collided.

## The choice, made (D-1275)

- **(a) A single server-side counter.** One allocator, every lane asks it. Cost: a writable register every lane can reach, plus a new failure mode when the allocator is unavailable.
- **(b) No id at branch time, assigned at merge.** A branch carries a placeholder decision file; the id is assigned where the file lands. Cost: every lane stops putting a number in its own files, and the placeholder must be refused on main so a forgetful merge is caught. Closer to what already runs.

**Ruling: (b)**, recorded in D-1275. It extends the mechanism the repository already runs for table rows (D-1037) and needs no new service, no writable register and no credential. The cost D-1257 named - a lane can no longer quote a decision's number from a branch before it merges - is accepted: the number was never stable before merge anyway.

## What was built (`owns`)

- **`scripts/decision-id-assign.mjs`**: `pendingDecisionFiles(dir)`, `assignPendingFileText(text, id)` and `assignPendingFiles(dir, { table, files })` give each pending decision file (`docs/decisions/D-PENDING-<slug>.md`, `id: D-PENDING`), in stable name order, the next free id above the register (the table plus the numbered files), rewrite its `id:` and rename it to `D-<id>.md`. The CLI assigns table rows and files together; `--check` exits 1 while either a `| D-PENDING |` row or a pending file remains.
- **`scripts/decision-id-check.mjs`**: `decisionIdViolations` takes `mainPendingFiles` and fails when `origin/main` carries a pending decision file; `runDecisionIdCheck` reads them from `origin/main` with `git ls-tree`. A pull request may carry a placeholder and stay green (D-1037 (3)); main may not.
- **`docs/decisions/README.md` rule 2**: describes the assign-at-merge file mechanism that actually runs.
- **`scripts/decisionIdAssign.test.ts`**: red-first tests - a pending file takes the next free id, is renamed and has its `id:` rewritten; two lanes opening in the same minute cannot take the same id (the second is assigned against a register that carries the first's file); a placeholder on main is a violation; a directory with nothing pending is untouched.
- **`docs/decisions/D-1275.md`**: the ruling and its rating.

Not in scope: renumbering any landed decision, changing the register's file-per-decision shape, and any product behaviour.

## Acceptance

- Two lanes opening within the same minute cannot be handed the same id.
- A placeholder cannot reach main.
- `docs/decisions/README.md` rule 2 describes the mechanism that actually runs.
- `pnpm check`, the full test run on the branch merged with latest main, and required CI green on the exact head (D-082) pass.

## Sources

- Open-branch read 25 Dec 2026 (all `refs/remotes/origin/*` at `docs/decisions`).
- `docs/decisions/README.md` rule 2; `scripts/decision-id-assign.mjs`; `scripts/decision-id-check.mjs`; D-1037.
- D-1257, D-1275, D-1037, D-085.

## Status

- PROCESS-decision-id-allocation: in progress — DeepSeek V4.1 Flash 1214 · a706 — 2026-12-28 — branch agent/queue/process-decision-id-allocation-20261228 — verified build (merged PR #5657, `cbe3a5f06`) already recorded; the one failing leg ("a placeholder cannot reach main") is the owner-held dependency `PROCESS-decision-id-assign-push-blocked` (scheduled assign cannot push to main; row at owner, D-1363), whose files are outside this row's owns; no code rebuilt, this session reports review on the dependency and returns to the picker (D-315).
- PROCESS-decision-id-allocation: building — new-provider-20/deepseekv4.1-flash-1214 · 6820 — 25 Dec 2026 — takeover of the quiet claim from new-provider-20/deepseekv4.1-flash-1214 · 5503 on the same branch; D-1275 picks (b) assign-at-merge for decision files; pending-file assignment, the main-side placeholder refusal, README rule 2 and red-first tests written; focused decision-id tests 22/22, `pnpm check` and required CI pending.
- PROCESS-decision-id-allocation: todo — registered by the D-1257 CEO review (docs only); no build, and no code written.
- PROCESS-decision-id-allocation: verification — DeepSeek V4.1 Flash · fa8e — 2026-12-28 — VERIFY re-sync of merged PR #5657 (merge `cbe3a5f06`; its 18 checks passed, 2 skipped): PASS two lanes opening in the same minute cannot take the same id (`scripts/decisionIdAssign.test.ts` "two lanes opening in the same minute cannot take the same id"; focused decision-id tests 473/473 pass); PASS `docs/decisions/README.md` rule 2 describes the assign-at-merge mechanism actually run; PASS `decision-id-check` refuses a placeholder on `origin/main` (unit test "counts pending decision files, and a placeholder on main is a violation") and `origin/main` carries no pending file today; FAIL live "a placeholder cannot reach main": `docs/decisions/D-PENDING-ceo-review-baseline-paid-plans-copy-20261227.md` landed on main by PR #6091 (merged 2026-12-27T23:51:31Z) and was assigned manually as D-1511 by PR #6326 (`f5a29444e`, 2026-12-28T01:11:27Z) because the scheduled `Decision id assign` workflow cannot push to main (GH013, `Required status check "typecheck" is expected`), tracked by row `PROCESS-decision-id-assign-push-blocked` (owner, D-1343); row left open on fresh carrier `agent/queue/process-decision-id-allocation-20261228` with `dependsOn: ["PROCESS-decision-id-assign-push-blocked"]`; next session reports blocked on that owner-held leg instead of rebuilding.
