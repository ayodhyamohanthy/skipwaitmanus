# QA-close-fixed-8291: verify the merged sync.test.ts flake fix (PRs #8295, #8285) on main and close issue #8291

**Registration only · 3 Jan 2027 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-4027.md) · row `docs/plans/rows/202701030040-QA-close-fixed-8291.json` · branch `agent/queue/qa-close-fixed-8291`.

Refs issue: #8291

| Field | Value |
|---|---|
| Task / tier | `QA-close-fixed-8291` / Tier 2 |
| Lane / branch | `qa-close-fixed-8291` / `agent/queue/qa-close-fixed-8291` |
| Depends on | none (`dependsOn: []`) |
| Tracked issue | #8291 (`bug,P1`, opened 2027-01-02T11:14:27Z, no `live-qa-key` or `automated` label: CI unit shard 1 fails `server/jobSources/sync.test.ts:477` "reads different providers at the same time and never one provider twice at once" under a loaded runner and holds the deploy gate; failure CI run 53281361356, job `unit tests (shard 1/3)` 165004618424 on `e01aa684c3`) |
| Out of scope | #8211 (open PR #8226), #8208 (open PR #8214), #8179 (row `QA-close-fixed-8179`, open PR #8359), #8058 (row `QA-close-fixed-8058`), #8057 (open PR #8078), #8056 (row `QA-close-fixed-8056`), #7847 (open PR #7895), #5774, #2935/#2914 (owner row `QA-verify-fixed-bug-issues`; PRs #7454/#7523), workflows, provider/plan settings, credentials or spending, any code or test change, prices, money, login, identity, privacy, legal text or ranking |
| Checked | origin/main `ad6a46bcc0` (3 Jan 2027 00:15 IST); issue #8291; merged PRs #8295 (`8fa5ece83d`) and #8285 (`4d6f21f17d`); `server/jobSources/sync.test.ts`; `server/jobSources/sync.ts`; main CI runs 53335486206 and 53333688034; rows, decisions and open pull requests |

## Why

Issue #8291 records the red-main unit shard 1 failure on `e01aa684c3` (CI run 53281361356, job 165004618424): `server/jobSources/sync.test.ts > one lane a provider (JOBS-catalog-sync-scale, D-452 (4)) > reads different providers at the same time and never one provider twice at once` answered `AssertionError: expected false to be true` at `sync.test.ts:477:36` (1 failed of 13,832 tests), holding the deploy gate on Deploy API run 53281456556 while production stayed on `5b2cb6eabf`.

The cause is recorded in the merged fix PR #8295: PR #8234 added `crawlDelayMs` with a production default that fetches each lane host's `robots.txt` before its first board; `sync.test.ts` had not been updated, so every test made live robots calls, and per-host timing staggered the greenhouse/ashby/lever lanes until the 5 ms mocked reads no longer overlapped. PR #8295 (`8fa5ece83d`, merged 12:27:05Z) injects `noStatedDelay` (`const noStatedDelay = async () => null; const createSync = … createJobCatalogSync(store, enabled, { crawlDelayMs: noStatedDelay, ...deps })`, `sync.test.ts:47-50`); PR #8285 (`4d6f21f17d`, merged 12:26:34Z, `server/jobSources/sync.ts`) skips the default live robots read when a caller injects `read`. Both merge commits are ancestors of origin/main `ad6a46bcc0`; the seam is present; the issue is still OPEN because it carries no `live-qa-key` or `automated` label so `scripts/qa-file-bugs.mjs` never closes it, and no row, packet, decision, branch or open pull request names it.

## What to do (`owns`)

`docs/qa/qa-close-fixed-8291.md`, `docs/plans/QA-close-fixed-8291.md`, `docs/plans/rows/202701030040-QA-close-fixed-8291.json`.

1. **Verify the fix on main.** Confirm `git merge-base --is-ancestor 8fa5ece83d origin/main` and `git merge-base --is-ancestor 4d6f21f17d origin/main`; confirm `server/jobSources/sync.test.ts:47-50` defines `noStatedDelay` and `createSync` passing `crawlDelayMs: noStatedDelay` and no test in the file sends a live `robots.txt` fetch; run `pnpm vitest run server/jobSources/sync.test.ts server/jobSources/crawlDelay.test.ts --maxWorkers=1` and record the test count.
2. **Read post-fix CI.** Read a main CI run on a main commit containing `8fa5ece83d` whose `unit tests (shard 1/3)` job completed success (run id, head sha, job id) — e.g. run 53335486206 on `5fb584fcb3` — and confirm `server/jobSources/sync.ts` keeps the lane robots pacing off the live network when `read` is injected. Note that the test's overlap assertion still uses a 5 ms timer; the flake's cause is gone but the assertion is not a controlled barrier.
3. **Record and close.** Write `docs/qa/qa-close-fixed-8291.md` with the issue, main sha checked, fixing merges, the focused test command and count, and the CI run read. When the focused test passes and a post-fix main shard 1 run is green, close #8291 with one evidence comment naming PR #8295 `8fa5ece83d`, PR #8285 `4d6f21f17d`, the main commit/run id and the test count. If the focused test fails or a post-fix main shard 1 run fails on `sync.test.ts`, leave #8291 open naming the run and step.
4. **Do not touch** #8211, #8208, #8179, #8058, #8057, #8056, #7847, #5774, #2935/#2914, the workflows, provider/plan settings, credentials or spending, any code or test, prices, money, login, identity, privacy, legal text or ranking. This row is docs/QA only: no runtime change.
5. **Status and row** — update this packet's Status and the row state only.

**Not in scope:** any code, test or workflow change; the other open bug issues; provider/plan settings, credentials or spending; prices, money, login, identity, privacy, legal text or ranking.

## 10/10 precheck (D-437)

- **Proof with numbers:** the close rests on merge ancestry, the focused test command with its count, and a named post-fix main CI run/job, never a code reading alone.
- **Truth (D-153):** the test's remaining wall-clock overlap assertion is recorded as it is; a failing focused test or a red post-fix shard leaves #8291 open naming the run and step.
- **Privacy and security:** no personal data, account id, token or credential in the verification record or issue comment.
- **No runtime change:** docs/QA only; code and tests untouched.

## Acceptance

- `docs/qa/qa-close-fixed-8291.md` records the merge ancestry, focused test command and count, and the post-fix main CI run/job read; #8291 is closed with one evidence comment or left open naming the failing check.
- Required CI green on the exact head; docs-only change (verification record, packet Status, row), no code or runtime change.

## Sources

- Issue #8291 (open, `bug,P1`, opened 2027-01-02T11:14:27Z; CI run 53281361356, job 165004618424, commit `e01aa684c3eb439f34d7a0547024604146c1a753`); PR #8295 (merge `8fa5ece83d`, 2027-01-02T12:27:05Z); PR #8285 (merge `4d6f21f17d`, 2027-01-02T12:26:34Z); PR #8234; main CI runs 53335486206 (`5fb584fcb3`) and 53333688034 (`221d60d90e`); Deploy API run 53281456556.
- Code on origin/main `ad6a46bcc0`: `server/jobSources/sync.test.ts:47-50,469-483`; `server/jobSources/sync.ts` (`createJobCatalogSync`, `statedDelayFor`, `runLane`).
- Decisions: D-409, D-437, D-153, D-434, D-200, D-085, D-515.

## Status

- QA-close-fixed-8291: todo — registered by CEO review (D-085, D-515 stand-in — open GitHub issues labelled bug or incident that no queue row covers yet) on origin/main `ad6a46bcc0`, 3 Jan 2027; packet and row only, no runtime change.
