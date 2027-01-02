# QA-close-fixed-8241: verify the merged company-seo-refresh fix (PR #8261) on the live release and close issue #8241

**Registration only · 2 Jan 2027 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-4015.md) · row `docs/plans/rows/202701021101-QA-close-fixed-8241.json` · branch `agent/queue/qa-close-fixed-8241`.

Refs issue: #8241

| Field | Value |
|---|---|
| Task / tier | `QA-close-fixed-8241` / Tier 2 |
| Lane / branch | `qa-close-fixed-8241` / `agent/queue/qa-close-fixed-8241` |
| Depends on | none (`dependsOn: []`) |
| Tracked issue | #8241 (`bug,automated`, opened 2027-01-02T08:23:09Z, no `live-qa-key`: P0 company-seo-refresh fails or hangs every hour since the 04:25 API release; light 6 red, later jobs starved 05:00-07:00 UTC) |
| Fix | PR #8261, merge `c8c34641d822b482e69a25654bc4b995cecd3ff1` (head `f31f3b4f8cb4a3fece70aa59e0190f4b21964134`, 2027-01-02T10:04:43Z) |
| Out of scope | any other open bug/incident issue (#8211, #8208, #8179, #8058, #8057, #8056, #7876, #7875, #7847, #5774, #2935, #2914), PR #8261's code and tests, the scheduled-job code, any code, test, workflow, schema, switch, environment key, price, money, login, identity, privacy, legal text or ranking change |
| Checked | origin/main `2cd45e47db5bce0e17fdcc94a96e6d9a82025340` (2 Jan 2027, 11:01 UTC); issue #8241; merged PR #8261 (`c8c34641d822b482e69a25654bc4b995cecd3ff1`); `server/companySeoRefresh.ts`, `server/companySeoDirectory.ts`, `server/scheduledJobRegistry.ts`, `shared/jobsTick.ts`, their tests; rows, decisions and open PRs; live `/api/health/ready` and `/api/health/jobs` at 11:00 UTC |

## Why

Issue #8241 records that live release light 6 was red from about 07:00 UTC on 2 Jan 2027: `GET https://skipwait.me/api/health/jobs` answered `ok:false`, 16 jobs were overdue at 07:32 UTC and `company-seo-refresh` alone was overdue at 08:17 UTC. The 06:04 UTC `company-seo-refresh` run recorded no outcome (settled abandoned 06:30:28) and the 08:06:03→08:06:04 run failed with `limit must be 1..25`, so the 14 jobs registered after it did not run in the 05:00/06:00 ticks.

Merged PR #8261 ("BUG-8241: bound company-seo-refresh by wall clock, fix uninventoried fill limit, move to :30 sweeps tick", merge `c8c34641d822b482e69a25654bc4b995cecd3ff1`, 2027-01-02T10:04:43Z) fixes it: `COMPANY_SEO_UNINVENTORIED_LIMIT_MAX = 200` (`server/companySeoDirectory.ts:114`, RangeError at `:122`), `COMPANY_SEO_REFRESH_BUDGET_MS = 5 * 60_000` with the bounded note (`server/companySeoRefresh.ts:53,215`), and `company-seo-refresh` moved onto the `:30` sweeps tick (`server/scheduledJobRegistry.ts:277-283`; `shared/jobsTick.ts:23-28`), pinned by `server/companySeoRefresh.test.ts:75,90,106` and `server/scheduledJobsWorker.test.ts:200`.

The PR carried `Refs #8241` only. The issue has no `live-qa-key`, so `scripts/qa-file-bugs.mjs` (D-409) never auto-closes it, and no row, packet, decision or open PR tracks verifying the fix on the live release and closing the issue. The issue-derived `BUG-8241` row shows `done` when PR #8261 closed.

**Not covered elsewhere** (2 Jan 2027, origin/main `2cd45e47db`; rows, decisions and open PRs checked): `QA-close-fixed-8056`, `QA-close-fixed-8058` and `QA-close-fixed-8113` are other issues; `QA-verify-fixed-bug-issues` names #3329…#2850; open PR #8283 (UNBLOCK CONSENT-320-seeker-gates) and PR #8280 (`QA-account-menu-retry`) are unrelated.

## What to do (`owns`)

`docs/qa/qa-close-fixed-8241.md`, `docs/plans/QA-close-fixed-8241.md` and `docs/plans/rows/202701021101-QA-close-fixed-8241.json`.

1. **Confirm the live release carries the fix.** Read `GET https://skipwait.me/api/health/ready` (`commitSha`) and the web `<meta name="git-commit">`; confirm `git merge-base --is-ancestor c8c34641d8 <live commitSha>`. If live is still before the merge, leave the row open and record the live commit and the missing descent in this packet's Status; do not rebuild and do not close the issue.
2. **Verify the fix on the live release.** Once live contains `c8c34641d8` and at least one `:30` sweeps tick has run `company-seo-refresh` on it, read `GET https://skipwait.me/api/health/jobs`: `ok` is true, no job is `overdue` (especially `company-seo-refresh`), and the run recorded after that tick completed within the 5-minute budget (or records the bounded note `budget: stopped starting new identities after …`). Record the live commit, the UTC time of the read, the `ok` value and every overdue job name in the positive or negative.
3. **Record the proof.** Write `docs/qa/qa-close-fixed-8241.md` with the issue, the fixing merge `c8c34641d822b482e69a25654bc4b995cecd3ff1`, the live commit, the observed ticks/read times and the response fields. The job health endpoint is a server surface, not a UI or device surface, so no real-device run applies; say that instead of claiming one.
4. **Close or leave open.** When the live readback passes, close #8241 with one evidence comment naming PR #8261 `c8c34641d8`, the live commit and the observed healthy ticks. If the job is overdue or fails on the live commit, leave #8241 open naming the failing read and evidence.
5. **Do not touch** any other issue, PR #8261, `server/companySeoRefresh.ts`, `server/companySeoDirectory.ts`, the scheduled-job registry or any test. This row is docs/QA only: no runtime change.
6. **Status and row** — update this packet's Status and the row state only.

**Not in scope:** any code or test change, any other issue, the scheduled-job code, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal text or ranking.

## 10/10 precheck (D-437)

- **Truth (D-153):** the close rests on the live release containing the merge by ancestry and `/api/health/jobs` answering healthy after a real tick on that release; a failing read leaves the issue open with the exact gap.
- **Right proof:** the check is a server job-health read; no UI or device surface changes, and no device pass is claimed or applicable.
- **Privacy and security:** no personal data, account id, token or credential in the verification record or issue comment.
- **No runtime change:** docs/QA only; the fix's code and tests are untouched.

## Acceptance

- `docs/qa/qa-close-fixed-8241.md` records the merge, the live commit containing it, the observed ticks and the `/api/health/jobs` fields; #8241 is closed with one evidence comment or left open naming the failing read.
- Required CI green on the exact head; docs-only change (verification record, packet Status, row), no code or runtime change.

## Sources

- Issue #8241 (open, `bug,automated`, opened 2027-01-02T08:23:09Z, no `live-qa-key`); PR #8261 (merge `c8c34641d822b482e69a25654bc4b995cecd3ff1`, head `f31f3b4f8cb4a3fece70aa59e0190f4b21964134`, 2027-01-02T10:04:43Z); rows `QA-close-fixed-8056`, `QA-close-fixed-8058`, `QA-close-fixed-8113` (same closure shape for other issues).
- Code on origin/main `2cd45e47db`: `server/companySeoDirectory.ts:111-122`; `server/companySeoRefresh.ts:53,69,113,215`; `server/scheduledJobRegistry.ts:277-283`; `shared/jobsTick.ts:23-28`; `server/companySeoRefresh.test.ts:75,90,106`; `server/scheduledJobsWorker.test.ts:200`.
- Live reads 2 Jan 2027 11:00 UTC: `GET https://skipwait.me/api/health/ready` (`commitSha: 5b2cb6eabff9c4207d8f6b41eb8bf94524052576`, `state: ready`), `GET https://skipwait.me/api/health/jobs` (`ok: true`, no overdue jobs); `git merge-base --is-ancestor c8c34641d8 5b2cb6eabf` is false.
- Decisions: D-409, D-437, D-153, D-434, D-200, D-085, D-515, D-4015.

## Status

- QA-close-fixed-8241: todo — registered by CEO review (D-085, D-515 stand-in — open GitHub issues labelled bug or incident that no queue row covers yet) on origin/main `2cd45e47db`, 2 Jan 2027; packet, row and decision D-4015 only, no runtime change.
- QA-close-fixed-8241: done — c8c34641d822b482e69a25654bc4b995cecd3ff1 — DeepSeek · 5dd9 — 2027-01-02 — fixed merge verified on live release `5fb584fcb39847c8247f4756ce9a89198c3d0e5a` (contains `c8c34641d8`): first `:30` sweeps tick after the fixed release was proven live ran `company-seo-refresh` window `2027-01-02T18:00Z` started `18:30:30Z` succeeded `18:31:35Z` (65 s, inside the 5-minute budget; read-only `jobRuns` read run 53339988816), and `/api/health/jobs` answered `ok:true` with 0 overdue of 43 at 18:36:01Z and 18:37:01Z; proof `docs/qa/qa-close-fixed-8241.md`; #8241 closed 18:38:05Z with one evidence comment (issuecomment-8313888304).
