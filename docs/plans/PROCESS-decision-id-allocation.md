# PROCESS-decision-id-allocation: the id rule cannot see the lanes it is supposed to avoid

**Registration only · 25 Dec 2026 · `todo` · Tier 2 · P3.** [D-1257](../decisions/D-1257.md) · `agent/queue/process-decision-id-allocation` · no dependencies. Implementation needs a separate assignment, and no code is written for it yet.

**Human:** Decision numbers collide whenever two lanes start within the same few minutes. The rule says to take the highest number you can see plus one, but each lane can only see the branches already pushed, so three lanes picked the same number today. The duplicate check catches it, so nothing wrong reaches main - it just costs a CI cycle and a hand renumber each time, on the busiest lane.

## Evidence (25 Dec 2026)

- Reading every open branch at 15:34 IST: `docs/decisions/D-1250.md` on **three** branches (#5568, #5550, and one that had inherited it from main after it landed), `D-1251.md` on **two** (#5562 and the PR the check refused).
- Each lane had followed `docs/decisions/README.md` rule 2: "fetch `main` and every open branch, take the highest existing ID across them plus one, and re-check after a rebase". The rule is correct about what to do and wrong about what can be seen: an unpushed branch does not exist to the read, and a branch pushed seconds earlier is usually not fetched.
- `scripts/decision-id-assign.mjs` already assigns `| D-PENDING |` rows at merge time, and `decisionIdCheck` refuses a placeholder that reaches main (D-1037). The mechanism exists for rows; decision *files* are what collided.

## The choice to make

- **(a) A single server-side counter.** One allocator, every lane asks it. Cost: a writable register every lane can reach, plus a new failure mode when the allocator is unavailable.
- **(b) No id at branch time, assigned at merge.** A branch carries `D-PENDING` in its row and a placeholder decision filename; the merge queue assigns the number. Cost: every lane stops putting a number in its own files, and the placeholder must be refused on main so a forgetful merge is caught. Closer to what already runs.

The decision records both and does not pick one: that is the build's first task, and it needs the owner's word because (b) removes the ability to quote a decision's number from a branch before it merges.

## What to build (`owns`)

- Nothing until the choice in D-1257 is made. Then: extend the existing assign-at-merge mechanism to decision files (or stand up the counter), with a red-first test that two branches opening in the same minute cannot take the same id, and a gate that refuses a placeholder on main.

Not in scope: renumbering any landed decision, changing the register's file-per-decision shape, and any product behaviour.

## Acceptance

- Two lanes opening within the same minute cannot be handed the same id.
- A placeholder cannot reach main.
- `docs/decisions/README.md` rule 2 describes the mechanism that actually runs.
- `pnpm check`, the full test run on the branch merged with latest main, and required CI green on the exact head (D-082) pass.

## Sources

- Open-branch read 25 Dec 2026 (all `refs/remotes/origin/*` at `docs/decisions`).
- `docs/decisions/README.md` rule 2; `scripts/decision-id-assign.mjs`; `scripts/next-task.mjs` `decisionIdCheck`; D-1037.
- D-1257, D-1037, D-085.

## Status

- PROCESS-decision-id-allocation: todo — registered by the D-1257 CEO review (docs only); no build, and no code written.
