# JOBS-1930-location-labels: drop the leftover "in the US" location labels (issue #1930)

| Field | Value |
|---|---|
| Task / tier | `JOBS-1930-location-labels` / Tier 2 |
| Lane / branch | `jobs-1930-location-labels` / `agent/queue/jobs-1930-location-labels` |
| Depends on | none (uses the existing Greenhouse location parser) |
| Tracked issue | [#1930](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/1930) |
| Checked | main `eb712827b`, D-582 |

## Why

Issue #1930 (open; labels `bug`, `ai-tester`) reported broken Location filter fragments on
`/explore/stripe` and `GET /api/companies/stripe/jobs`. PR #1995 (`fefef26d3`, "preserve whole
places around work-mode alternatives") fixed the split fragments, but the live board still shows
the leftover qualifier labels:

- `GET https://skipwait.me/api/companies/stripe/jobs` on API `bd2f4df34` (18 Dec 2026 ~15:05 UTC)
  returns 77 `facets.locations` entries including `"in the US": 12` and `"in the US, Canada": 2`.
- `?location=in+the+US` returns 12 jobs and `?location=in+the+US%2C+Canada` returns 2. The job
  "AI Transformation Lead, Marketing" has rawLocation `Seattle, San Francisco, New York, Chicago,
  Atlanta, Remote in the US, Canada` and `locations: ["Seattle", "San Francisco", "New York",
  "Chicago", "Atlanta", "in the US, Canada"]`.
- `parseGreenhouseLocation` on main `eb712827b` reproduces it directly: `"Remote in the US"` →
  `locations: ["in the US"]`; `"Remote in Canada"` → `["in Canada"]`; `"Remote in the US, Canada"`
  → `["in the US, Canada"]`; `"San Francisco, New York, Seattle, Chicago, Atlanta, Remote in the
  US"` → `[..., "in the US"]`.

Root cause in `server/jobSources/greenhouse.ts` (`parseGreenhouseLocation`): it removes the
work-mode word and then only strips a leading `from` on the whole string and `the` before
`US|USA|United States`. `Remote in the US` leaves `in the US`; the comma-list join then keeps
`in the US, Canada` as one label. `from` is covered (`Remote from the US` → `["US"]`,
`greenhouse.test.ts:223`); `in` is not. `server/jobSources/ashby.ts` and
`server/jobSources/lever.ts` reuse the same parser, so all three sources inherit the defect.

D-543 kept open PR #2052 as the carrier for #1930. That carrier cannot land: PR #2052 (opened
3 Dec 2026, head branch `ccr-d8cb8f50-7h9beo`, no labels) is CONFLICTING with main, its
`typecheck` check is FAILURE, and its branch matches none of D-166's accepted shapes
(`agent/queue/<row>`, `agent/bug/<issue>-<slug>`, docs-only, `dependabot/*` or `owner-direct`).
Its other fix (#2030 price-check lockout) is already on main (`dbb5c8cfb`, D-543). The picker also
lists `BUG-1930` as done from the earlier partial merged fix PR #1995, so the still-open issue is
not handed out. This row gives #1930 a landable carrier.

## What to build (`owns`)

- **`server/jobSources/greenhouse.ts`**: in `parseGreenhouseLocation`, when a remote/hybrid mode
  word is present, treat a leading `in` or `from` after the removed mode as a qualifier and drop
  it together with a following `the` before `US|USA|United States|UK|United Kingdom`; split the
  places left after a qualifier with the existing place/region grouping
  (`Remote in the US, Canada` → `["US", "Canada"]`). Keep every current fixture's output unchanged
  (notably `Remote from the US` → `["US"]`, `Remote` → `["Remote"]`,
  `Germany (Berlin or Hybrid); Remote` → `["Germany (Berlin)"]`, `N/A` placeholders). No change to
  other sources, matching, filters, API shapes or facet computation.
- **`server/jobSources/greenhouse.test.ts`**: red-first cases using the live strings above; assert
  no output label starts with `in `, `from ` or `the ` and none ends with a stray separator; keep
  the existing fixtures.
- **This packet**: status line and evidence.
- **`docs/plans/assignments.json`**: row state only.

No other files are in this row. PR #2052 is not a landable carrier (D-166); reuse its
`server/jobSources/greenhouse.ts` and `server/jobSources/greenhouse.test.ts` diff as input only;
do not land #2052.

## 10/10 precheck (D-437)

- **Any visitor or crawler** on `/explore/stripe` or any Greenhouse, Ashby or Lever company page
  reads whole place labels ("US", "Canada") in the Location filter and on job rows instead of
  "in the US..." fragments, and `?location=US` finds the remote-in-US jobs.
- **Failure stays honest:** only the qualifier after a mode word is dropped; no place is guessed
  and every other string keeps its current output.
- **No new cost or block risk:** no provider read, sync budget or scheduler change.
- **Truth and privacy:** only already-public jobs are shown; no copy, price, legal, login,
  identity, privacy or money rule changes.

## Acceptance

- Red-first `server/jobSources/greenhouse.test.ts` and affected job-source/route suites pass;
  `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass;
  required CI green on the exact head.
- After deploy, a live readback of `GET https://skipwait.me/api/companies/stripe/jobs` shows
  `facets.locations` with no label matching `/^in the /i`, with `US` and `Canada` present, and
  `?location=US` returns the remote-in-US jobs. Issue #1930 closes only on a matching live
  readback (D-547); the PR body carries `Refs #1930` (never a closing keyword).
- No schema, migration, switch, environment key, dependency, price, money, login, identity,
  privacy or legal-text change.

## Sources

- Issue [#1930](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/1930), open PR
  [#2052](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2052), merged PR #1995
  (`fefef26d3`).
- `server/jobSources/greenhouse.ts` (`parseGreenhouseLocation`),
  `server/jobSources/greenhouse.test.ts`, `server/jobSources/ashby.ts`,
  `server/jobSources/lever.ts`.
- Live reads 2026-12-18: `/api/health`, `/api/companies/stripe/jobs`,
  `/api/companies/stripe/jobs?location=in+the+US`.
- D-543, D-547, D-153, D-166, D-409.

## Status

- JOBS-1930-location-labels: done — 2d29366ef — new-provider-11/deepseek/deepseek-v4.1-flash-1214-fre · 5153 — 2026-12-18 — branch agent/queue/jobs-1930-location-labels — parseGreenhouseLocation now drops an in/from qualifier after a removed remote/hybrid mode word and splits the places after it (Remote in the US, Canada → US, Canada); red-first 10 cases in greenhouse.test.ts include live Stripe strings; 178 affected job-source/facet/route tests pass; pnpm check, design-token audit, migration lint, deploy triggers and build pass; exact-head CI, landing and live Stripe facets readback remain pending.
