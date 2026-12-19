# Packet PICKER-read-allowance: a spent GitHub read allowance no longer stops every agent

Row `PICKER-read-allowance` (Tier 2, picker only) · lane `picker-read-allowance` · branch `agent/queue/picker-read-allowance` · epic D-212. Ruling: D-470 (3)(d).

## Why

Owner, Dec 5 2026: "let agents pick taks dont make them wait . have no limits in giving agents their tasks".

Measured Dec 5 2026 on main `85e668496`:

| Measurement | Value |
|---|---|
| GitHub REST reads in one preview run (`node scripts/next-task.mjs`) | 75 (`rate_limit` used 642 -> 717) |
| Time for that run | 28 s |
| Allowance | 5,000 reads an hour, counted per GitHub account, shared by every session that uses the owner's token |
| Runs an hour the whole team can make before it is spent | about 66 |
| What happened | spent at 11:35 UTC; every picker read answered 403, the picker printed STOP, and no session could take a task until the hour reset |
| Six repeat reads of `/pulls?state=open&per_page=100&page=1` with `If-None-Match` | five answered 304 and `x-ratelimit-used` stayed at 1640; the sixth answered 200 (the list had changed) and counted one |
| GraphQL allowance at the same moment | 16 of 5,000 used (a separate allowance from REST) |

Cause: `github()` in `scripts/next-task.mjs` sends no conditional header, keeps nothing between runs, and treats a 403 as final. Most of a run's reads return exactly what the previous run read seconds earlier.

## What stays

D-085: every GitHub read is known or unknown, and an unknown one stops the picker. Nothing here guesses. A saved answer is used only when GitHub itself confirms it is unchanged (a 304 on this run's request). No claim, eligibility, review, landing, product, settings or money rule changes.

## Changes

1. **Conditional reads.** `github()` keeps each GET's `ETag` and JSON body in a shared cache, `<git common dir>/skipwait-next-task/github-read-cache/` (one file per request path, written atomically with a temp file and rename). The next read of the same path sends `If-None-Match`; a 304 returns the saved body and costs nothing against the allowance. A 200 replaces the entry. Every linked worktree and session of the clone shares it, like `merged-pulls.json`.
2. **Never trust the cache alone.** No answer is served without this run's own 200 or 304. An unreadable, partial or wrong-shape cache file is ignored and the read is made in full. The cache holds only what GitHub returned for a public repository read; it holds no token and no header other than `ETag`.
3. **Keep it small.** Entries are keyed by repository and path with its query; an entry not read for 7 days is removed, and the folder is capped (suggested 2,000 entries, oldest first). Paths that can never repeat (a run id that is finished and already recorded elsewhere) may skip the cache.
4. **A spent allowance is named, not a bare 403.** When a read answers 403 or 429 with `x-ratelimit-remaining: 0` (or a `retry-after` header), the picker:
   (a) retries the needed reads through GraphQL, which has its own allowance, where an equivalent query exists (open pull requests with their head SHA, draft flag and check state; `graphqlOrRest` in `scripts/autoLand.mjs` is the existing pattern);
   (b) otherwise, when the reset is 10 minutes away or less, waits inside the same command until the reset and continues;
   (c) otherwise exits 2 with one plain line: the allowance is spent, the reset time in UTC and minutes from now, and "this is the shared GitHub account's hourly read limit, not a task block; rerun after the reset". It is never reported as a `blocked` task.
5. **Show the cost.** `--status` prints one line: REST reads made, reads answered from cache (304), and the allowance remaining with its reset time.
6. **Words.** `docs/BUILD_CONTINUITY.md` gains a short "GitHub read allowance" paragraph (what the STOP line means, that it is account-wide, that separate tokens from one account share it).

## Acceptance

- A second run within a minute of the first, with nothing changed on GitHub, makes at most 10 counted REST reads (today 75). Paste both runs' counts from change 5 in the pull request.
- With the allowance spent in a fixture (every REST read answers 403 with `x-ratelimit-remaining: 0`), a claim still returns `NEXT:` through the GraphQL path when its query answers, and otherwise prints the reset line; it never prints an unexplained 403.

## Tests (red first, `scripts/nextTaskReadAllowance.test.ts`)

- First read stores `ETag` and body; second read sends `If-None-Match`; a 304 returns the stored body; a 200 replaces it.
- A 304 with no stored body, and a corrupt or partial cache file, each make a full read and never return stale or empty data.
- Two processes writing one entry at once leave a valid file.
- 403 with `x-ratelimit-remaining: 0`: the GraphQL fallback is used for open pull requests and its result equals the REST shape the picker expects; reset in 5 minutes waits and continues (clock injected); reset in 40 minutes exits 2 with the reset line.
- A 403 that is not a rate limit (bad token, missing permission) is unchanged: STOP as today.
- Pruning removes entries older than 7 days and holds the cap.
- `nextTaskNetworkRetry.test.ts`, `nextTaskOpenPrPagination.test.ts`, `nextTaskBugIssues.test.ts` and `nextTaskClaimCost.test.ts` stay green.

## Verification

`pnpm check`, the new suite, every `scripts/nextTask*.test.ts` suite, `pnpm build`; exact-head required CI is the landing gate (D-370).

## Owns

`scripts/githubReadCache.mjs` (new), `scripts/next-task.mjs` (the `github()` reader, its callers' error text and the `--status` line only), `scripts/nextTaskText.mjs` (the one board line), `scripts/nextTaskReadAllowance.test.ts` (new), `scripts/nextTaskNetworkRetry.test.ts`, `docs/plans/PICKER-read-allowance.md`, `docs/BUILD_CONTINUITY.md`, `docs/plans/assignments.json` (this row).

Shares `scripts/next-task.mjs` with `PICKER-run-queue`, which touches only the run-lock helpers and the entry point: different functions, so both build in parallel (D-309) and the second to land merges main first. `PICKER-claim-cost` measures Git-side scan time and does not cover GitHub reads; never duplicate its work.

## Owner action that this does not replace

Every session uses one GitHub account, so the hourly ceiling is shared however many tokens exist. A GitHub App installed on the repository (its own allowance) or a second account for the agents raises the ceiling. This row makes the existing ceiling last many times longer; it does not raise it.

## Status

- PICKER-read-allowance: done — Claude Code · bc3f — 2026-12-05 — branch `agent/queue/picker-read-allowance`: conditional ETag cache in `<git common dir>/skipwait-next-task/github-read-cache/` (measured consecutive `--status` runs: 54 counted REST / 2 304s -> **0 counted REST / 56 304s**), GraphQL fallback tested live with REST remaining = 0 (returned `NEXT:` in 29 s), <=10m reset wait, plain UTC reset message, and `--status` cost line.
