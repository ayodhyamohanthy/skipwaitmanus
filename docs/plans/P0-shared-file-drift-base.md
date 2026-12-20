# P0-shared-file-drift-base: the shared-file-drift gate compares a pull-request merge ref with a live `origin/main` that moved after the merge ref was built (D-509, D-082, D-370)

| Field | Value |
|---|---|
| Task / tier | `P0-shared-file-drift-base` / Tier 2 |
| Lane / branch | `p0-shared-file-drift-base` / `agent/queue/p0-shared-file-drift-base` |
| Depends on | none |
| Tracked issue | none open (CEO review finding, filed with this packet) |
| Checked | main `c507cf05b` (evidence 2026-12-20), D-920 |

## Why

The shared-file-drift step landed on 20 Dec 2026 in commit `35562a81c` (`scripts/sharedFileDrift.mjs`, run as
the `Shared doc files keep main's lines (D-868)` step inside the `queue gate (branch naming, D-166)` job at
`.github/workflows/ci.yml:88-94`; the comment cites D-868, which is the search decision — no register row records
the gate itself). Its rule: for each shared file a pull request touches (`docs/DECISIONS.md`,
`docs/plans/assignments.json`), every line in main's copy must still be present in the head's copy.

On a `pull_request` event `actions/checkout` checks out the GitHub merge ref `refs/remotes/pull/<n>/merge`, a
merge commit of two parents: the main snapshot GitHub merged into (first parent) and the PR head (second parent).
GitHub builds that merge ref when the PR is pushed or updated; it does not rebuild it because main later gains
commits. The job's checkout also fetches `origin/main` at job start. `checkSharedFiles()` (`scripts/sharedFileDrift.mjs:50-64`)
compares `origin/main` as `base` with `HEAD` as `head`. So whenever main advances between the merge ref's base and
the job's fetch — the normal state while lanes land pull requests every minute or two and CI takes minutes — every
line main added in that gap is reported as a line the pull request "would lose", although the PR reverted nothing
and the merge ref already carries its own base's lines.

Both red rows on the board are red for this reason alone:

- **PR #4005** (`SEARCH-company-work-phrases`, head `478898833a8aefb1422b027f88f0643394894c13`), CI run
  `50629624791`: checkout at 13:19:01Z fetched `refs/remotes/pull/4005/merge` = `035164089b9dd42bed3baf20500f7d0494c2ac5a`,
  created 13:12:12Z with parents `0d2c9b40e51d3dc2147a67aa98db4209f5928cdd` (main) and `478898833` (PR head). Its tree
  equals the head's tree (`git diff 478898833 035164089` is empty) and the head already contains
  `0d2c9b40e5`. At 13:19:01Z `origin/main` was `586901965b8d6e01bbf03f7604c392da69bab479` (PRs #4016 at 13:15:38Z
  and #4017 at 13:16:08Z landed after the merge ref's base). The step failed at 13:19:43Z with
  `shared-file-drift: docs/plans/assignments.json would lose 2 line(s) main carries, e.g. "      \"status\": \"done\","`.
  The two lines are one extra `"status": "done",` and the `REFER-home-public-ref` row note (D-879) merged in #4016.
  Every other check on that head is SUCCESS; the job failed only on this step.
- **PR #4021** (`EXPLORE-company-jobs-more`, head `14b62af5b788b73752ad66bb18bf9f40ec712d85`), CI run
  `50633895004`: the same step failed at 13:56:33Z with
  `shared-file-drift: docs/plans/assignments.json would lose 2 line(s) main carries, e.g. "      \"status\": \"todo\","`.
  It is the only failing check on that head.

Local reproduction (scratch git repository, `scripts/sharedFileDrift.mjs` copied): main@T; a branch from an
earlier base that merges T and adds its own change; the GitHub-style merge commit `merge(T, head)` checked out
detached; then main advances to T′ and `origin/main` is T′. The current script exits 1 naming T′'s line; with the
comparison base set to the merge ref's first parent (T) it exits 0.

Live confirmation: this registration's own docs PR #4044 failed the same step at 15:16:38Z on a newer main (`would lose 1 line(s) main carries, e.g. status: done`) — the race reproduced in production during the same session.

## What to build (`owns`)

- **`scripts/sharedFileDrift.mjs`**: on a GitHub pull-request merge ref, compare against the main snapshot the
  merge ref merged — its first parent — instead of the mutable `origin/main`.
  - Resolve the default base in the check's entry point: when `process.env.GITHUB_REF` matches
    `^refs/pull/\d+/merge$`, use `HEAD^1` when `git rev-parse --verify HEAD^1` resolves; fall back to
    `origin/main` on any failure. On every other run (local, `push`, `workflow_dispatch`) keep `origin/main`
    exactly as today.
  - Do not use `github.event.pull_request.base.sha` as the base: it is the base at event dispatch and can be
    older than the merge ref's first parent when GitHub regenerates the merge ref; `HEAD^1` is the exact
    snapshot that was merged.
  - Keep `lostLines`, the `atBase === headText` skip, the message and the exit codes unchanged.
- **`scripts/sharedFileDrift.test.ts`**: red-first tests:
  - the race passes — main@T, a branch from an earlier base that merges T and adds its own change, the
    GitHub-style merge commit `merge(T, head)` checked out detached, main advanced to T′ and `origin/main` set to
    T′, run the script with `GITHUB_REF=refs/pull/7/merge` → exit 0 (today's script fails, naming T′'s line);
  - a real loss on a merge ref still fails — the merged result drops a line main@T carries → exit 1 naming that
    line;
  - default behaviour unchanged — the same stale checkout without `GITHUB_REF` (or with another ref) still fails
    against `origin/main`; the six existing tests stay green.
- **This packet**: Status line and evidence.
- **`docs/plans/assignments.json`**: row state only.

No other files are in this row. No application runtime, schema, migration, switch, environment key, dependency,
provider call, price, money, login, identity, privacy or legal-text change. `.github/workflows/ci.yml` needs no
change when the base is resolved inside the script from `GITHUB_REF` and `HEAD^1`; if the implementer prefers
passing the base explicitly from the workflow, add `.github/workflows/ci.yml` to `owns` first (one env value) and
keep the local default as `origin/main`.

## 10/10 precheck (D-437)

- **Any author and branch:** a valid PR touching the two shared files passes the gate even when main lands while
  CI runs, and the merge result is still checked against the main snapshot it merged, so the stale-copy revert
  stays refused with the lost line named.
- **Local runs:** `node scripts/sharedFileDrift.mjs` without `GITHUB_REF` keeps comparing with `origin/main`, so a
  stale local branch still fails as documented.
- **Error paths:** an unreadable `HEAD^1` falls back to `origin/main`; a missing `origin/main` still prints the
  existing could-not-compare error.

## Acceptance

- Red-first tests in `scripts/sharedFileDrift.test.ts` fail on the current script and pass after; its six
  existing tests stay green.
- `npx vitest run scripts/sharedFileDrift.test.ts` green; `pnpm check` green on the branch merged with current
  `main`; required CI green on the exact head.
- Both currently red PRs (#4005, #4021) pass the `Shared doc files keep main's lines (D-868)` step after this fix
  lands on main and their CI re-runs (or after they merge main again).
- No application runtime, schema, migration, switch, environment key, dependency, price, money, login, identity,
  privacy or legal-text change.

## Sources

- Main `c507cf05b`, 20 Dec 2026: `scripts/sharedFileDrift.mjs:39-88` (`lostLines`, `checkSharedFiles`,
  `runSharedFileDrift`), `scripts/sharedFileDrift.test.ts`, `.github/workflows/ci.yml:88-94`; commit `35562a81c`
  (the shared-file-drift step); D-082, D-370, D-509, D-200, D-085.
- CI runs 20 Dec 2026: `50629624791` (PR #4005, head `478898833a8aefb1422b027f88f0643394894c13`), checkout
  `refs/remotes/pull/4005/merge` = `035164089b9dd42bed3baf20500f7d0494c2ac5a` (parents
  `0d2c9b40e51d3dc2147a67aa98db4209f5928cdd`, `478898833a8aefb1422b027f88f0643394894c13`, created 13:12:12Z),
  drift step 13:19:43Z; main at 13:19:10Z = `586901965b8d6e01bbf03f7604c392da69bab479`; `50633895004` (PR #4021,
  head `14b62af5b788b73752ad66bb18bf9f40ec712d85`), drift step 13:56:33Z; every other check SUCCESS on both heads.
- Reproduction: scratch git repository with `scripts/sharedFileDrift.mjs` copied; current script exits 1 on the
  merge ref after main advances; base = `HEAD^1` exits 0.

## Status

- P0-shared-file-drift-base: done — 515c49de1 — ZCode · 6ac6 — 2026-12-20 — branch agent/queue/p0-shared-file-drift-base. `resolveBase()` in `scripts/sharedFileDrift.mjs` uses `HEAD^1` when `GITHUB_REF` is `refs/pull/<n>/merge` and falls back to `origin/main` otherwise; red-first tests in `scripts/sharedFileDrift.test.ts` (12/12 pass: the merge-ref race passes, a merged result that drops a main line still fails, the non-merge-ref default still compares with `origin/main`, `resolveBase` fallback covered).

## Follow-up, 21 Dec 2026: the comparison is the merge base, not main's tip

The `HEAD^1` fix above removed the race on pull-request runs only. The same false failure stayed in every other
path, and it kept failing pull requests whose run resolved the base from `origin/main`: a branch that appended
its own row was told it "would lose" a line another lane had added to main after the branch started (PR #4005
on #4016/#4017, PR #4021, PR #4044).

`checkSharedFiles()` now reads the shared file at `merge-base(base, head)` and compares the head against that
copy. A branch is only responsible for what the file held when it started: every line present at the merge base
must still be present in the head, so a branch that drops such a line still fails, naming the file and the line.
A line main gains after the merge base is not this branch's to carry, and git's own three-way merge keeps it;
the branch's own side is the only place a clean merge can delete a line. The pull-request merge-ref path is
unchanged, because there `HEAD^1` is already its own merge base.

Consequence for the acceptance line above: a local or push run no longer fails merely because `origin/main`
advanced after the branch point. That was the same defect in a second code path; the owner approved the change
explicitly on 21 Dec 2026, so it is a decision, not a drift. Red-first tests in `scripts/sharedFileDrift.test.ts`:
four cases fail against the old script and thirteen pass against the new one, including the regression that a
row another lane lands mid-CI is not a lost line, and that dropping a line the file had at the merge base still
fails.
