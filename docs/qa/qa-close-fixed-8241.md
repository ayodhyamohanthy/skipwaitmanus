# QA-close-fixed-8241: verification record for issue #8241

Verification record for row `QA-close-fixed-8241` (Tier 2 · ROADMAP · decision `D-4015` · 2 Jan 2027), following [the packet](../plans/QA-close-fixed-8241.md). Verified by session `DeepSeek · 5dd9` on branch `agent/architect/qa-close-fixed-8241`.

## The fix on main

- Issue #8241: P0 — `company-seo-refresh` fails or hangs every hour since the 04:25 API release; live release light 6 red, later jobs starved 05:00–07:00 UTC (`bug,automated`, opened 2027-01-02T08:23:09Z, no `live-qa-key`).
- Merged PR #8261 ("BUG-8241: bound company-seo-refresh by wall clock, fix uninventoried fill limit, move to :30 sweeps tick"), merge commit `c8c34641d822b482e69a25654bc4b995cecd3ff1` (head `f31f3b4f8cb4a3fece70aa59e0190f4b21964134`, 2027-01-02T10:04:43Z). On origin/main `098e766cc1` (checked 18:37 UTC), `git merge-base --is-ancestor c8c34641d8 origin/main` exits 0: `COMPANY_SEO_UNINVENTORIED_LIMIT_MAX = 200` and the named RangeError (`server/companySeoDirectory.ts:114,122`); `COMPANY_SEO_REFRESH_BUDGET_MS = 5 * 60_000` and the bounded note (`server/companySeoRefresh.ts:106,296`); `company-seo-refresh` on the `:30` sweeps tick (`server/scheduledJobRegistry.ts:276-294`, `shared/scheduledJobs.ts:24`, `shared/jobsTick.ts:26`).
- Focused tests on the branch merged with origin/main `ec7ba8d665`: `pnpm vitest run server/companySeoRefresh.test.ts server/scheduledJobsWorker.test.ts --maxWorkers=1` → **2 files, 36 tests passed** (started 18:31:23 UTC).

## Live release and observed `:30` sweeps tick

| UTC time | Evidence |
|---|---|
| 17:34:59Z | Deploy API run [53329257541](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/53329257541) `Assert production serves the commit this run deployed` passes: production serves `383369e7abec6aa334379b590ffddac182b46d0c`, which contains `c8c34641d8` (`git merge-base --is-ancestor c8c34641d8 383369e7ab` exits 0). The 17:30 `:30` tick predates this proof (the deploy step ran 17:25:07–17:34:53), so it is not counted. |
| 17:47:42Z | Deploy API run [53332181270](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/53332181270) deploys `5803e744295b48ea832f736bcb98230c2c43a5e4` ("production serves it (it served `383369e7ab` before this run)"); it contains `c8c34641d8`; `/api/health/ready` read at 18:27:59Z answered that sha. |
| 18:32:04Z | Deploy API run [53335994530](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/53335994530) asserts production serves `5fb584fcb39847c8247f4756ce9a89198c3d0e5a` ("it served `5803e74429` before this run"); it contains `c8c34641d8`. |
| **18:30:30Z → 18:31:35Z** | **The first `:30` sweeps tick after the fixed release was proven live ran `company-seo-refresh` successfully within budget.** Read-only `jobRuns` read (workflow run [53339988816](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/53339988816), `run.at 2027-01-02T18:35:22Z`, `run.readonly true`, `schema.jobRuns ok`) printed `job.company-seo-refresh runs=348 succeeded=342 failed=6 lastStarted=2027-01-02T18:30:30.000Z lastSucceeded=2027-01-02T18:31:35.000Z lastFailed=2027-01-02T16:00:21.000Z`. The 18:00Z hourly window run took 65 s, inside the 5-minute wall-clock budget (`COMPANY_SEO_REFRESH_BUDGET_MS = 5 * 60_000`; worst case `expectedMs` 5 m 20 s, `leaseMs` 25 m), with no failure; `lastFailed` is from 16:00:21Z, before the fixed release was live. |

Live reads after that tick (positive case):

- **18:36:01Z** — `GET https://skipwait.me/api/health/ready` → `ok:true`, `state:"ready"`, `commitSha:"5fb584fcb39847c8247f4756ce9a89198c3d0e5a"`; web `<meta name="git-commit">` → `5fb584fcb39847c8247f4756ce9a89198c3d0e5a`. `GET https://skipwait.me/api/health/jobs` → **`ok: true`**, 43 jobs, **`overdue` names: none** (empty list), `company-seo-refresh` `{"name":"company-seo-refresh","overdue":false}`, `Cache-Control: no-store`.
- **18:37:01Z** — `GET https://skipwait.me/api/health/ready` → `5fb584fcb39847c8247f4756ce9a89198c3d0e5a`; `GET https://skipwait.me/api/health/jobs` → **`ok: true`**, 0 overdue across 43 jobs.

## Device testing

Not applicable: the verification surface is the server job-health endpoint (`/api/health/jobs`) and the `jobRuns` table, not a UI or device surface; no real-device run applies and none is claimed (the packet says the same).

## Outcome

- **Verified on the live release.** Issue #8241 is **CLOSED** (completed, 2027-01-02T18:38:05Z) with one evidence comment: <https://github.com/ayodhyamohanthy/skipwaitmanus/issues/8241#issuecomment-8313888304> (posted 18:37:27Z). No remaining leg.
- Docs-only verification record; no code, test, workflow, schema, switch, environment key, dependency, price, money, login, identity, privacy or legal-text change.

## Sources

- Issue #8241; PR #8261 merge `c8c34641d822b482e69a25654bc4b995cecd3ff1`; Deploy API runs 53329257541, 53332181270, 53335994530; `db-read-jobs` run 53339988816; live reads 18:27:59Z, 18:36:01Z, 18:37:01Z.
- origin/main `098e766cc1`: `server/companySeoDirectory.ts:114,122`; `server/companySeoRefresh.ts:106,296`; `server/scheduledJobRegistry.ts:276-294`; `shared/scheduledJobs.ts:24`; `shared/jobsTick.ts:26`; tests `server/companySeoRefresh.test.ts`, `server/scheduledJobsWorker.test.ts`.
- Decisions: D-409, D-437, D-153, D-434, D-200, D-085, D-515, D-4015.
