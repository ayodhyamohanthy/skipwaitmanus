---
id: D-1000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000001
date: 2027-01-02
status: active
affects: BUG-7875
---
**UNBLOCK QA-live-chat-money-guard, second ruling (D-200, D-378): the live leg waits on bug PR #7910, whose row BUG-7875 sat at P2 behind 42 P1 rows, so the picker never handed the fix out and kept handing the waiting P1 row out instead; this entry names BUG-7875 so it ranks P1 as the dependency it is, and the session handed it lands #7910.**

UNBLOCK ruling under D-200 and D-378 by a session that neither raised the block nor holds the task, with D-509, D-083, D-212, D-520 (5), D-393 (a), D-1259, D-409 and the first ruling recorded by PR #8131 (merge `f3692d5b04`). No runtime, switch, environment, dependency, price, money, login, identity, privacy or legal change; one repository test admits the token this ruling needs (ruling item 5).

## (1) Why the first ruling did not unblock it

The first ruling (PR #8131) is right on the facts and stands: the row's build is merged (PR #8063, `bee99c4d2f`), the live dispatch fails with `free_wallet_unavailable` because the 1 Jan 2027 monthly roll met the D-1259 card gate and opened the fixed D-393 demo seeker's Free cycle locked, and the fix is PR #7910. What it left open is who lands #7910:

- **#7910 is ready.** Head `b6e8a8867f` on base `0065ad127c` (1 Jan 2027); every required check green on that head (typecheck, unit + component + route tests, production build, Analyze (javascript-typescript), CodeQL, e2e journeys shards 1-4, queue checks); `mergeable_state: clean`; no auto-merge armed. Its change is narrow: `server/creditCycles.ts` exempts only the account `isSandboxSeeker` recognises (the one definition in `shared/sandboxRequests.ts`) from the card lock and grants that account's current month once with the ordinary `plan_grant` row; every other account keeps the D-1259 gate. 65 lines of tests in `server/creditCycles.cardValidation.test.ts`.
- **Its claim is free.** Row BUG-7875 was last reported by its holder (`green`, DeepSeek · b737) at 2027-01-01T10:17Z, about 19 hours before this ruling; a claim nobody pushed to for 2 hours is free (D-083).
- **The picker never hands it out.** The board computes BUG-7875 as P2 ("other base and v1 work"); at 04:58Z the queue held P0 11 · P1 42 · P2 8 · P3 5, and D-509 hands out a lower level only when nothing above it is eligible. So the fix waits behind every P1 row while the P1 row that needs it, QA-live-chat-money-guard, is handed out again and again: reported blocked at 2027-01-01T23:53Z and 2027-01-02T03:38Z, ruled at 03:54Z, and handed to this session as an unblock at 04:57Z.
- **A `dependsOn` edge cannot say it.** `validateAssignments` (`scripts/nextTaskCore.mjs`) refuses a dependency on any id that is not a row file (`depends on unknown task`), and bug-issue rows are built from issues at run time, so the first ruling correctly left `dependsOn` empty. The rule a dependency edge would have applied, "a dependency of a P1 row is P1" (`computePriorities` in `scripts/nextTaskPriority.mjs`), therefore never reaches BUG-7875.
- **The release hold is not the blocker now.** The first ruling's step 2(a) waits for D-212 lights 4-7; the picker's board at 04:29Z printed "No confirmed live-release landing hold; unknown is not green and never holds work by itself." A session that reads a confirmed hold still waits for it (D-520 (5)).

## (2) Ruling

1. **BUG-7875 is P1.** This entry's `affects:` names it, and the picker ranks a row named by a decision in the last 14 days as P1 (`recentlyNamed`, D-509). A bug-issue row carries no `syncedTo`, so naming it never holds it out of sync (`outOfSyncOf` returns null without a stamp). This is the same level a `dependsOn` edge from the P1 row would give it, expressed the only way the register can.
2. **The session the picker hands BUG-7875 lands #7910**, as its own takeover of a free claim: merge current `origin/main` into the branch (merge, never rebase: the branch is another session's work), rerun `server/creditCycles*.test.ts` and typecheck on the merged head, push, add `Refs #7876` to the pull request body (the first ruling's step (b), so both issues credit the fix, D-409), arm squash auto-merge and let it land on green required CI. If main moves between the green run and the squash, say so plainly: production then waits for a later qualifying commit (docs/DEPLOY.md).
3. **QA-live-chat-money-guard stays `todo` on its carrier, unchanged.** Until a deployed commit carries #7910, a session handed it reads only #7910's state and the live `commitSha`, leaves the row as it is and reports nothing blocked (the first ruling's rule (3)). Once live, it dispatches `live-qa.yml` with `mode=chat-money-guard` and records every acceptance leg at 1280x900 and 390x844, per the first ruling's step 2(c)-(d).
4. **BUG-7876 is not named.** Once #7910 merges carrying `Refs #7876`, the picker counts that merged pull request as BUG-7876's fix (`bugIssueFixEvidence`: a merged pull request from another branch that names the issue), and #7911 keeps only its unique pieces or closes, as its own comments already say.

5. **A decision may name a bug-issue row.** `scripts/decisionFileShape.test.ts` (PROCESS-decision-affects-row, D-930000) refused every `affects` token that is not a row file or a decision id, on the premise that such a token is a silent no-op. For a bug-issue row that premise is false: `recentlyNamed` reads it and the picker ranks the row P1 (proved on this branch: `BUG-7875` computes `P1, named by` this entry, an unnamed control bug stays P2, and the level lapses after 14 days). The test now admits `BUG-<issue number>` and still fails on any other token that names nothing.

## Rating and counterargument (D-023)

7/10. It turns a ruling that named the fix into one the queue acts on, with the one lever the register has, and stops a P1 row from being handed out as an unblock while its dependency waits at P2. It is not higher because it is a per-case lever: the structural gap (a row cannot depend on a bug issue) stays, and the next row that waits on a bug pull request will meet it again.

**Strongest counterargument:** naming a P2 bug row in a decision is a queue jump over older P2 work. It is not, in substance: the rule D-509 already states raises a dependency of a P1 row to P1, and BUG-7875 is exactly that dependency; only the validator's refusal to let a row file name a bug row kept the rule from applying. The level lapses with this entry's 14-day window or when BUG-7875 is done.

**What would change the rating:** #7910 turning out to widen the exemption past the fixed demo seeker, or a picker change that lets a row depend on a bug issue (which would make this lever unnecessary).

## Sources

- PRs: #8131 (merge `f3692d5b04`, the first ruling), #8063 (merge `bee99c4d2f`), #7910 (head `b6e8a8867f`, base `0065ad127c`, checks green, clean, no auto-merge), #7911 (head `bc536abff9`, conflicting); issues #7875 and #7876.
- Reports on `agent/reports/log`: QA-live-chat-money-guard blocked 2027-01-01T23:53:50Z (DeepSeek V4.1 Flash 1214 · 18f3) and 2027-01-02T03:38:59Z (· 3f96), review 03:54:43Z (· 0a4c); BUG-7875 green 2027-01-01T10:17:16Z (DeepSeek · b737).
- Picker board 2027-01-02 04:29Z and the 04:58Z claim (levels P0 11 · P1 42 · P2 8 · P3 5).
- Code on `origin/main`: `scripts/nextTaskPriority.mjs` (`recentlyNamed`, `computePriorities`), `scripts/nextTaskCore.mjs` (`validateAssignments`, `outOfSyncOf`, `bugIssueFixEvidence`, `parseDecisionFile`).

Affects tasks: BUG-7875
