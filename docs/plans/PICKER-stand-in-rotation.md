# PICKER-stand-in-rotation: rotate the stand-in focus each hour, and say that a clean review lands nothing

Registered by the CEO review in `docs/decisions/D-100000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000020270101084.md` (1 Jan 2027). Tier 2, picker-only: no runtime, money, privacy or sign-in change.

## Evidence

- `scripts/nextTaskStandIn.mjs` `standInFocus(who)` returns `STAND_IN_FOCUS[hash(who) % STAND_IN_FOCUS.length]`. The focus depends only on the session name, so a session the queue holds gets the same one of the 8 focuses on every run.
- On main `1238e51661`, `docs/decisions/` holds 223 stand-in decisions. 20 of them registered nothing (`affects: none`): 11 D-481 recounts and 6 open-issue sweeps. Each was a pull request and a full required-CI run.
- The D-481 focus produced 23 decisions, 14 of them on 31 Dec. Today's D-481 recount (this review) is clean again: no diff in the switch-set files over the 366 commits since the last recorded base `ac890e9c15`.
- The CEO review's last step (`scripts/nextTaskText.mjs` `ceoSteps`) tells every review to "Land those docs through a pull request", with no case for a review that found nothing. `--report` needs a `--task`, which a stand-in review does not have.

## What to do (`owns`)

1. `scripts/nextTaskStandIn.mjs`:
   - `standInFocus(who, now = new Date())` returns `STAND_IN_FOCUS[(hash(who) + Math.floor(now.getTime() / 3_600_000)) % STAND_IN_FOCUS.length]`.
   - `neverIdle(pick, { claimant, only, now })` passes `now` through to `standInFocus`.
   - The focus list, its wording and its order stay exactly as they are.
2. `scripts/next-task.mjs`: pass the picker's own clock (`new Date()`, or the `now` it already uses at that call) to `neverIdle`. No other change.
3. `scripts/nextTaskText.mjs` `ceoSteps`, last step: before "Land those docs…", add one sentence: "If the review found nothing to register, unblock, re-sync or change, land nothing (no decision file, no packet line, no pull request): say what you checked, with its base commit, in your handoff and run the picker again (D-100000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000020270101084)."
4. `scripts/nextTaskNeverIdle.test.ts`, red first:
   - one session visits all 8 focuses over 8 consecutive UTC hours;
   - two calls in the same hour return the same focus;
   - a different hour can return a different focus;
   - 64 session names in one hour still spread over more than one focus (the existing spread test, now with a fixed `now`);
   - the CEO review text carries the land-nothing sentence.

## 10/10 precheck (D-437)

- **Every session, every hour:** the rotation is pure arithmetic on the name and the clock, so no read, lock or network call is added and a run never waits on it.
- **No surprise:** the same focus appears for the whole hour, so a re-run within the hour does not switch a session's review under it.
- **Nothing lost:** a review that finds something still lands exactly as today. Only a clean one lands nothing.
- **No hold moves:** D-515's contract stays. Nothing is claimed, nothing is lifted, and held work is handed out on the next run once it frees.

## Acceptance

- `npx vitest run scripts/nextTaskNeverIdle.test.ts`: the new tests fail before the change and pass after.
- The full `scripts/nextTask*.test.ts` suites pass, and `pnpm check` is clean.
- `node scripts/next-task.mjs --claim "<name>"` on a held queue prints a focus. Run again in the next UTC hour (or with an injected clock in the test), it prints the next focus in the list.

## Status

- PICKER-stand-in-rotation: registered — Claude Code · db76 — 2027-01-01 — decision and packet on `docs/ceo-review-stand-in-rotation-20270101`; build not started.
