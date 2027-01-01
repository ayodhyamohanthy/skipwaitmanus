# QA-close-fixed-live-qa-rollout: verify the merged Live QA retry-budget fix and the session-read transient fix, then close #7693

**Registration only · 1 Jan 2027 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-202701010215000000000000000000000000000000000000000000000000000000000000000000000000000000.md) · row `docs/plans/rows/202701010215000000000000000000000000000000000000000000000000000000000000000000000000000000-QA-close-fixed-live-qa-rollout.json` · branch `agent/queue/qa-close-fixed-live-qa-rollout`.

| Field | Value |
|---|---|
| Task / tier | `QA-close-fixed-live-qa-rollout` / Tier 2 |
| Lane / branch | `qa-close-fixed-live-qa-rollout` / `agent/queue/qa-close-fixed-live-qa-rollout` |
| Depends on | none (`dependsOn: []`; the second half waits for the AUTH session-read row from open PR #7742 or #7749 to land and go live) |
| Tracked issue | #7693 (open, `bug`, `automated`, 31 Dec 18:34:21Z) |
| Out of scope | #7490 (open PR #7523, row `QA-close-fixed-search-terms-york`), #5774, #2935/#2914, the AUTH-session-read-transient-503 / AUTH-session-transient-503 build rows themselves, any code change |
| Checked | main `ac22291fdb3cc8a6a1505b6f43a507825b7afdff`, live API/web `9683ebdb8a2249b41038e9b2af068dfae974668c` (web built 20:13:31Z), D-202701010215000000000000000000000000000000000000000000000000000000000000000000000000000000 |

## Why

The open `bug`-labelled issues are each covered (see the decision's (1)); no `incident` or `ux-gap` issue is open. One open labelled issue, #7693, is half fixed on main and its other half is only registered (not built) — yet nothing names the verification of either half or the closure of the issue: the issue body carries no `live-qa-key` marker, so `scripts/qa-file-bugs.mjs` (D-409) will never auto-close it, and no row, packet, decision or open pull request names its verification and closure.

| Issue | Open issue | Fix on main / live |
|---|---|---|
| #7693 | Live QA: a rollout during the run cancels the signed-in walk (retry exceeds 30-min timeout) and signs admin-flow-health out (`bug`, `automated`, 18:34:21Z) — two halves: (1) the signed-in walk retried after a mid-run release change and hit the 30-minute job timeout (run 53009236047, cancelled 18:29:55 with no verdict); (2) `admin-flow-health` showed `signed_out` at 390 and 320 during a container rollout (runs 53006420918, 53008423621; clean rerun 53012344717 on stable `8d3245d6` PASSed) | **Half 1 fixed on main:** merged PR #7694 `c64daa1d76ca4e06a0a725394185bd4d7d2779a3` (31 Dec 19:31:56Z; `scripts/live-qa-signed-in.mjs`, `scripts/liveQaSignedIn.test.ts`, `docs/plans/QA-scheduled-capture-starvation.md`): `SIGNED_IN_RUN_BUDGET_MS = 24 * 60_000` (`scripts/live-qa-signed-in.mjs:170`), a retry starts only when another pass as long as the last one fits (`:174-177`), otherwise the D-848 inconclusive verdict is recorded; **half 2 registered only** by open PRs #7742 (`AUTH-session-read-transient-503`) and #7749 (`AUTH-session-transient-503`): `server/_core/sdk.ts:114-124` `verifySession` catches a `readAccount` error (`:37-40`) into `null`, which becomes signed out |

- **Tests on main `ac22291fdb` (31 Dec 21:07Z):** `./node_modules/.bin/vitest run scripts/liveQa*.test.ts --maxWorkers=2` → 37 files, 1,270 tests passed; `scripts/liveQaSignedIn.test.ts` alone 68 passed.
- **A scheduled Live QA (signed in) run after the merge:** run 53029173914 (31 Dec 19:56:40Z, schedule, head `6028b1a84e`, which contains `c64daa1d76`) completed success.
- **Live release at registration:** `GET https://skipwait.me/api/health/ready` and `https://skipwait.me/build-info.json` answer `9683ebdb8a2249b41038e9b2af068dfae974668c` (web built 20:13:31Z); `git merge-base --is-ancestor c64daa1d76 9683ebdb8a` fails. The retry-budget fix is a workflow script on main, so scheduled `live-qa` runs use it from main without an API deploy; the session-read transient fix is not merged yet.
- **Board and pull requests checked 1 Jan 2027 (origin/main `ac22291fdb`):** no open row, packet, decision or open PR names the verification and closure of #7693; the product half's open PRs #7742 and #7749 register the AUTH build row only; #7490 is carried by open PR #7523 (`QA-close-fixed-search-terms-york`, checks red on `unit tests (shard 1/3)` and `unit + component + route tests`); #5774, #2935 and #2914 are named by existing rows.

## What to do (`owns`)

`docs/qa/fixed-live-qa-rollout-verification.md`, `docs/plans/QA-close-fixed-live-qa-rollout.md` and `docs/plans/rows/202701010215000000000000000000000000000000000000000000000000000000000000000000000000000000-QA-close-fixed-live-qa-rollout.json`.

1. **Verify the first half (PR #7694, the Live QA retry budget) on main.** Confirm `git merge-base --is-ancestor c64daa1d76 origin/main` (or the main head being read) and that `SIGNED_IN_RUN_BUDGET_MS = 24 * 60_000` and `passFits` are in `scripts/live-qa-signed-in.mjs`; run `./node_modules/.bin/vitest run scripts/liveQaSignedIn.test.ts scripts/liveQa*.test.ts --maxWorkers=2` on main and record the file/test counts. Read the `live-qa.yml` "Live QA (signed in)" runs on main commits containing `c64daa1d76` (scheduled and workflow-dispatched, for example 53029173914 at 19:56:40Z on head `6028b1a84e`, completed success) and record each run id, head, conclusion and whether the release changed mid-run: a mid-run release change must now end with the recorded D-848 inconclusive verdict (no 30-minute timeout cancellation) or a retry only when the last pass fit the 24-minute budget.
2. **Verify the second half (the session-read transient fix) once it is merged and live.** The product half is registered by open PR #7742 (`AUTH-session-read-transient-503`) and open PR #7749 (`AUTH-session-transient-503`); whichever lands keeps its id (D-1267) and its build row is its own. Once that row is merged and the live canonical release carries its merge commit or a descendant (`/api/health/ready` `commitSha` and `/build-info.json` `targetSha`), confirm on live that a transient account/session read failure is presented as retryable rather than signed out: `auth.me` and a protected route answer the typed 503 with the closed code, while a genuinely invalid, expired or revoked session and a suspended or missing account still answer null/401; read or run the `live-qa.yml` admin-flow-health check at 1280, 390 and 320 on a live release carrying the fix and record the run id and result. If the AUTH row has not landed yet, record the verified first half and the second half's state, leave #7693 open and report the pending half.
3. **Record and close.** Write `docs/qa/fixed-live-qa-rollout-verification.md` with the commands, URLs, measured results, main and live release shas, times, dates and fixing commits. When both halves pass, close #7693 with one comment naming PR #7694 `c64daa1d76`, the AUTH row's merge commit and the measured checks (run ids, test counts, live release sha); if any check fails or is unverifiable, leave #7693 open and report the failing check with the measured value.
4. **Do not touch** #7490, #5774, #2935/#2914, the AUTH build rows' files or any code; name them as out of scope in the record.
5. Update this packet's Status and the row state only; no code, runtime, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change.

## 10/10 precheck (D-437)

- Any maintainer reading the bug list can trust that #7693 is either closed with measured evidence for both halves or left open naming the failing check; no fixed half sits behind an unowned issue.
- Truth (D-153): a half that is not merged or not live is never called verified; the script fix is verified where it runs (main + scheduled workflow runs), the product fix on the live release carrying its merge.
- Privacy: no personal data, account id, token or employer secret in the verification record or the issue comment.
- Failure stays honest: an unverifiable or still-reproducing check keeps #7693 open and reports the exact gap.

## Acceptance

- `docs/qa/fixed-live-qa-rollout-verification.md` records the main sha and test counts for PR #7694, the `live-qa.yml` run ids/heads/conclusions, the live release sha, and the second half's merge commit and live check; #7693 is closed with one evidence comment naming the fixing commits and measured checks, or left open with the failing check recorded.
- `required CI` green on the exact head; docs-only change (verification doc, packet Status, row), no code or runtime change.

## Sources

- Issue #7693 (open, `bug`, `automated`, 31 Dec 18:34:21Z); fix PR #7694 merge `c64daa1d76ca4e06a0a725394185bd4d7d2779a3` (19:31:56Z); `scripts/live-qa-signed-in.mjs`, `scripts/liveQaSignedIn.test.ts`, `.github/workflows/live-qa.yml:68`.
- Open product-half PRs: #7742 (`AUTH-session-read-transient-503`, decision D-900000000000000000000000000000000000000000000000) and #7749 (`AUTH-session-transient-503`, decision D-2027010102001700000000000000000000000000000000000000000000000000000000000000).
- Main `ac22291fdb3cc8a6a1505b6f43a507825b7afdff`; live API/web `9683ebdb8a2249b41038e9b2af068dfae974668c` (31 Dec 21:05Z).
- Live QA runs: 53009236047 (scheduled, cancelled 18:29:55), 53006420918, 53008423621, 53012344717 (clean rerun PASS), 53029173914 (scheduled 19:56:40Z, head `6028b1a84e`, completed success).
- Decisions: D-202701010215000000000000000000000000000000000000000000000000000000000000000000000000000000, D-409, D-150000000000, D-153, D-437, D-434, D-200, D-085, D-515.

## Status

- QA-close-fixed-live-qa-rollout: todo — registered by CEO review D-202701010215000000000000000000000000000000000000000000000000000000000000000000000000000000 (D-085, D-515 stand-in) on origin/main `ac22291fdb`, 1 Jan 2027; packet and row only, no runtime change.
- QA-close-fixed-live-qa-rollout: verify — DeepSeek · df3c — 2027-01-01 — **half 1 PASSED** on main `82ebecc231`: PR #7694 `c64daa1d76` in main, `SIGNED_IN_RUN_BUDGET_MS = 24 * 60_000` + `passFits` in `scripts/live-qa-signed-in.mjs:170-181`, `scripts/liveQaSignedIn.test.ts` 68 passed and `scripts/liveQa*.test.ts` 37 files / 1,273 passed (04:49Z); scheduled run 53029173914 (head `6028b1a84e`) success and post-fix mid-run release-change runs 53053356181, 53057257373, 53085791242 recorded the D-848 inconclusive verdict ("another full pass … would not fit the run's time budget") and completed success, no 30-minute timeout cancellation. **half 2 PENDING:** AUTH-session-read-transient-503 build branch `agent/queue/auth-session-read-transient-503` (`66787823f2`), open PR #7831, not merged; `AUTH-session-transient-503` registered only; live API/web `3cbd0d767d…` (04:50Z) does not contain `5074aedba8`. #7693 was closed at 22:48:06Z by PR #7759's body keyword (registration, not verification): reopened 1 Jan 2027 and left open with a comment; evidence `docs/qa/fixed-live-qa-rollout-verification.md`; row stays `todo` until half 2 is verified live and #7693 closed.
- QA-close-fixed-live-qa-rollout: done — DeepSeek · df3c — 2027-01-01 — **both halves verified** (evidence `docs/qa/fixed-live-qa-rollout-verification.md`, PR #7841). Half 1 PASSED on main `82ebecc231` (PR #7694 `c64daa1d76`; `liveQaSignedIn.test.ts` 68 + `scripts/liveQa*.test.ts` 37 files / 1,273 passed; scheduled 53029173914 success; mid-run release-change runs 53053356181, 53057257373, 53085791242 recorded the D-848 inconclusive verdict, no timeout cancellation). Half 2 PASSED: PR #7831 `f3b7114cd5` in main and live (API `f3b7114cd5` 05:35Z, web `f3b7114cd5` 05:38Z, later API `036aede3d1`); tests on main `3d3c96aad9` 4 files / 91 passed; live probes keep `auth.me` null and protected routes 401 for absent/invalid sessions and the live client bundle carries the retry notice; `admin-flow-health` run 53095836059 (mode `admin-flow-health`, 05:40–06:04Z) success, PASS at 1280/390/320 on the release carrying the fix (artifact web `f3b7114cd5`). #7693 reopened 04:58Z (closed by PR #7759's body keyword) and closed 06:11Z with the evidence comment naming PR #7694 `c64daa1d76`, PR #7831 `f3b7114cd5` and the measured checks.
