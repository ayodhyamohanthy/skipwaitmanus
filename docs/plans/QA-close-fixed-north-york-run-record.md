# QA-close-fixed-north-york-run-record: verify the merged North York location fix and job-run record fix on live and close #7547 and #7519

**Registration only · 31 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-50000000000000000000000.md) · row `docs/plans/rows/50000000000000000000000-QA-close-fixed-north-york-run-record.json` · branch `agent/queue/qa-close-fixed-north-york-run-record`.

| Field | Value |
|---|---|
| Task / tier | `QA-close-fixed-north-york-run-record` / Tier 2 |
| Lane / branch | `qa-close-fixed-north-york-run-record` / `agent/queue/qa-close-fixed-north-york-run-record` |
| Depends on | none |
| Tracked issues | #7547, #7519 |
| Out of scope | #7639 (open PRs #7646/#7641), #7490/#7481/#7477 (open PR #7523), #7480 (`live-qa-key`, D-409 auto-close), #5774, #2935/#2914, any code change |
| Checked | main `29ee2ecd04`, live API `e21370c0dd09ed7430c226d80454187b59b8769e`, D-50000000000000000000000 |

## Why

The open `bug`-labelled issues are each covered (see D-50000000000000000000000 (1)); no `incident` issue is open. Two open labelled issues are fixed on main yet nothing will close them: neither carries a `live-qa-key` marker, so `scripts/qa-file-bugs.mjs` (D-409) will never auto-close it, and no row, packet, decision or open pull request names its live verification and closure.

| Issue | Open issue | Fix on main / live |
|---|---|---|
| #7547 | Location filter 'York, England' still lists North York, Ontario jobs (2 of 3): a separate 'North York' location entry names no gazetteer place, so 'york' matches inside it (`bug`, `automated`, 11:33Z) | Merged PR #7550 `b029f94a6efb71de7c2ffc1cc714caad5625bdc9` (12:07:57Z; `server/jobPlaces.ts`, tests). **Already live:** API `e21370c0dd…` contains `b029f94a6e`; live probe 31 Dec 16:25Z / 16:40Z `GET /api/jobs/results?location=York,%20England` → `total: 1`, one job `Field Sales Executive` at `["York, England, United Kingdom"]` (the two North York, Ontario rows are gone) |
| #7519 | job-catalog-sync: eight runs stuck at status=running with 0 processed, and processedCount does not track boards written (`bug` only, not `automated`, so the picker's bug-issue lane does not hand it out) | Merged PR #7596 `585d91f0c88aa13753e3bb5c58dc0d84e2e68a87` (15:36:40Z; fix `509b45cc49`; `OPS-run-record-honest` row done, packet `docs/plans/OPS-run-record-honest.md`): `JobRunStore.abandonExpired` settles expired running rows `failed` with `finishedAt` and an `abandoned:` error, the runner captures them as `stage: "abandoned"`, `dailyOpsCheck` counts abandoned failed rows, bounded `notes` + `scheduled_job.run_notes`, and the catalog sweep records a `publish:` note (boards read / published / unchanged 304 / superseded / failed / closed). **Not yet live:** API `e21370c0dd…` does not contain `585d91f0c8`; the packet's Status records "post-deploy tick readback unverified" |

- **Live API at registration:** `GET https://skipwait.me/api/health/ready` → `e21370c0dd09ed7430c226d80454187b59b8769e`. `git merge-base --is-ancestor b029f94a6e e21370c0dd` succeeds; `git merge-base --is-ancestor 585d91f0c8 e21370c0dd` fails.
- **Board and pull requests checked 31 Dec 2026:** no open row, packet, decision or open PR tracks these closures; #7639 has open PRs #7646/#7641; #7490/#7481/#7477 have the open PR #7523 row `QA-close-fixed-search-terms-york`; #7480 is a D-409 auto-closing issue (fix PR #7540 merged); #5774, #2935 and #2914 are named by existing rows.

## What to do (`owns`)

`docs/qa/fixed-north-york-run-record-verification.md`, `docs/plans/QA-close-fixed-north-york-run-record.md` and `docs/plans/rows/50000000000000000000000-QA-close-fixed-north-york-run-record.json`.

1. **Confirm the live canonical release** for each issue. Read `https://skipwait.me/api/health/ready` (`commitSha`) and the web release identity; record the sha and the time. #7547 needs `b029f94a6e` or a descendant (already true on `e21370c0dd`); #7519 needs `585d91f0c8` or a descendant. If live is still older for #7519, record that and verify #7547 first.
2. **Probe #7547 as a seeker** (record the exact URLs, commands, times and measured values):
   - `GET https://skipwait.me/api/jobs/results?location=York%2C%20England` → only `York, England` rows; no `North York | Ontario, Canada` job; `facets.locations["York, England, United Kingdom"]` equals the returned `total`.
   - `GET https://skipwait.me/api/jobs/results?location=York%2C%20England%2C%20United%20Kingdom` → the same set, no North York row.
   - Check the page at 1280 and 390 if a browser is available; the API probe is the measurement the issue used.
   - Close #7547 with one comment naming the live release sha, the measured totals/URLs, and fixing commit PR #7550 `b029f94a6e`; or leave it open and report the failing check.
3. **Probe #7519 once live carries `585d91f0c8`** (reads only; no production writes):
   - `/api/admin/jobs` as the fixed QA admin demo (Live QA mode, D-542, or an admin readback): no new `job-catalog-sync` row stays `status=running` past its lease; an expired running row is settled `failed` with `finishedAt` and an `abandoned:` error.
   - The next hourly tick's record: a sweep's `publish:` note names boards read, published, unchanged (304), superseded, failed and closed; `scheduled_job.run_notes` is written; `/api/internal/jobs/tick` returns the notes (the OPS packet's post-deploy readback).
   - Close #7519 with one comment naming the live release sha, the measured check and PR #7596 `585d91f0c8`; or leave it open and report the failing check.
4. **Record the evidence** in `docs/qa/fixed-north-york-run-record-verification.md`, update this packet's Status and the row, land the docs change through a pull request with every check green on the exact commit (D-082), then report the outcome. No code, runtime, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal text or ranking-order change.

## Acceptance

- Every tracked issue's live release check is recorded with the sha and time; #7547's probe (York, England filter) and #7519's post-deploy run-record readback pass or the packet records the failing check (with the measured value) and the issue stays open.
- Each closed issue carries one comment naming the live release sha, the measured check and the fixing commit (PR #7550 `b029f94a6e`; PR #7596 `585d91f0c8`); issues still reproducing stay open.
- `required CI` green on the exact head; docs-only change (verification doc, packet Status, row), no code or runtime change.

## Sources

- Issues: #7547 (open, `bug`, `automated`, 31 Dec 11:33Z); #7519 (open, `bug`, 31 Dec).
- Fixes: PR #7550 merge `b029f94a6efb71de7c2ffc1cc714caad5625bdc9` (12:07:57Z); PR #7596 merge `585d91f0c88aa13753e3bb5c58dc0d84e2e68a87` (15:36:40Z, fix `509b45cc49`); `docs/plans/OPS-run-record-honest.md`.
- Decisions: D-50000000000000000000000, D-409, D-150000000000, D-153, D-437, D-434, D-200, D-085, D-515.
- Live reads 31 Dec 16:25Z–16:45Z: `GET https://skipwait.me/api/health/ready` (`e21370c0dd09ed7430c226d80454187b59b8769e`); `GET https://skipwait.me/api/jobs/results?location=York%2C%20England` (`total: 1`, `Field Sales Executive`, `["York, England, United Kingdom"]`).

## Status

- QA-close-fixed-north-york-run-record: todo — registered by CEO review D-50000000000000000000000 (D-085, D-515 stand-in) on origin/main `29ee2ecd04`, 31 Dec 2026; packet and row only, no runtime change.
- QA-close-fixed-north-york-run-record: in progress — DeepSeek · f442 — 2026-12-31 — branch agent/queue/qa-close-fixed-north-york-run-record
- QA-close-fixed-north-york-run-record: verify — DeepSeek · f442 — 2026-12-31 — live API and web `29ee2ecd045983cd54a67fab01e02c06191abbc9` (17:32Z–17:33Z) contains both fixes (`b029f94a6e` PR #7550, `585d91f0c8` PR #7596). **#7547 PASSED and closed** 17:34:41Z: `GET /api/jobs/results?location=York%2C%20England` and `location=York%2C%20England%2C%20United%20Kingdom` both `total: 1` (one `Field Sales Executive` at `["York, England, United Kingdom"]`, facet 1, no North York job). **#7519 NOT PASSED, left open:** live contains the fix and `/api/health/jobs` answers `ok: true` with `job-catalog-sync` not overdue at 17:33Z and 18:02Z (after the 18:00Z tick), but `GET /api/admin/jobs` answers `401 {"error":"Sign in to continue"}` without an administrator session and no existing Live QA mode reads `/api/admin/jobs` or the `scheduled_job.run_notes` activity, so the post-deploy run-record readback (no row stuck `running`, `publish:` note, `scheduled_job.run_notes`) is not verified; evidence in `docs/qa/fixed-north-york-run-record-verification.md`.
- QA-close-fixed-north-york-run-record: done — fec86ec2c3 — DeepSeek · f442 — 2026-12-31 — branch agent/queue/qa-close-fixed-north-york-run-record — #7547 verified live and closed; #7519 left open (admin-gated run-record readback unavailable); evidence `docs/qa/fixed-north-york-run-record-verification.md`.
