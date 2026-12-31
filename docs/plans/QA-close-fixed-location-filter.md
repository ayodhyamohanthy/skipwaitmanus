# QA-close-fixed-location-filter: verify the York/Orléans location-filter fix on live and close #7413

**Registration only · 31 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-13753100000.md) · row `docs/plans/rows/13753100000-QA-close-fixed-location-filter.json` · branch `agent/queue/qa-close-fixed-location-filter`.

| Field | Value |
|---|---|
| Task / tier | `QA-close-fixed-location-filter` / Tier 2 |
| Lane / branch | `qa-close-fixed-location-filter` / `agent/queue/qa-close-fixed-location-filter` |
| Depends on | none |
| Tracked issue | #7413 |
| Out of scope | #7438 (picker BUG-7438), #6790/#6791 (D-409 auto-close), #5774, #2935/#2914, any code change |
| Checked | main `375fd8f50c`, live API/web `699d81f35d`, D-13753100000 |

## Why

The open `bug`-labelled issues are each covered (see D-13753100000 (1)); no `incident` or `ux-gap` issue is open. One open labelled issue is fixed on main yet nothing will close it: #7413 ("Location filter: 'York, England' lists 4,266 New York jobs"). Its fix merged as PR #7418 `864b30b373` (fix `de9075561a`, 05:11:03Z), the two location-filter test files pass 82/82 on main `4ce2d28b4f`, and the issue body carries no `live-qa-key` marker, so `scripts/qa-file-bugs.mjs` will never auto-close it (D-409). Live API and web are still `699d81f35d` (before the fix): on 31 Dec 05:49Z `GET /api/jobs/results?location=York, England, United Kingdom` answers `total: 4296` with first-page top locations `New York` 50, and `facets.locations["York, England, United Kingdom"] = 4296`; `GET /api/jobs/results?location=Orléans` answers `total: 10` with top location `New Orleans, LA` 6.

The bug and issue list is what the picker, the owner and the audits read: a fixed-but-unclosed issue reads the same as a live regression.

Evidence checked on main `375fd8f50c`, live `699d81f35d`, 31 Dec 2026 (#7413 OPEN; no row, packet, decision or open PR names its live verification and closure; the issue's `live-qa-key` marker is absent):

| Issue | Open issue | Fix on main / live |
|---|---|---|
| #7413 | Location filter: "York, England" lists 4,266 New York jobs (place word matched inside another place's name) | Merged PR #7418 `864b30b373` (fix `de9075561a`): `server/jobPlaces.ts`, `server/jobPlaceFacets.ts`, tests `server/jobPlaces.test.ts`, `server/jobPlaceFacets.test.ts` (82/82 on main `4ce2d28b4f`). Live still `699d81f35d`: `total 4296` and `facets.locations` 4296 for York, England; Orléans returns New Orleans, LA |

- **Board and pull requests checked 31 Dec 2026:** no open row tracks this closure; #7438 is already a picker bug task (`agent/bug/7438-…` branch and heartbeat on origin); #6790/#6791 are D-409 auto-closing; #5774, #2935 and #2914 are named by existing rows; no open PR is about the location-filter live verification.

## What to do (`owns`)

`docs/qa/fixed-location-filter-verification.md`, `docs/plans/QA-close-fixed-location-filter.md` and `docs/plans/rows/13753100000-QA-close-fixed-location-filter.json`.

1. **Confirm the live canonical release carries the fix.** Read `https://skipwait.me/api/health/ready` (`commitSha`) and `https://skipwait.me/build-info.json` (`targetSha`); both must be `864b30b373…` or a descendant (the API deploy is queued behind main CI — `deploy-api.yml` run 52907575584 on `a4a5d436` was in progress at 05:18Z). If live is still older, wait and re-read; record the sha and the time.
2. **Probe the API as a seeker.** `GET https://skipwait.me/api/jobs/results?location=York, England, United Kingdom` must return `total` far below 4,266 and jobs whose `locations` are York (England/UK), none `New York`; `facets.locations["York, England, United Kingdom"]` must equal the returned `total`. `GET https://skipwait.me/api/jobs/results?location=Orléans` must return no `New Orleans` jobs. Record the exact URLs, commands and measured values.
3. **Probe `/jobs` at 1280 and 390.** The location option shows the new count, and choosing it lists York roles with no New York listing on the first page; capture what was measured.
4. **Record and close.** Write `docs/qa/fixed-location-filter-verification.md` with the URL/command, measured result, live release SHA, time, date and fixing commit; close #7413 with one comment naming the live release SHA, the measured check and the fixing commit (`864b30b373`, fix `de9075561a`). If any check still reproduces, leave #7413 open with the exact failing check and report `blocked`, so a fix row can be registered; never close on code reading alone where a live check was possible.
5. Do not touch #7438, #6790/#6791, #5774, #2935/#2914, `server/jobPlaces.ts`, `server/jobPlaceFacets.ts` or any other code; name them as out of scope in the record.
6. **`docs/plans/QA-close-fixed-location-filter.md`** and its row file **`docs/plans/rows/13753100000-QA-close-fixed-location-filter.json`** — Status line and row state only.

No code, schema, migration, route, switch, environment key, dependency, price, money, login, identity, privacy or legal-text change. Docs-only; required CI.

## 10/10 precheck (D-437)

- Any maintainer reading the issue list can trust that #7413 is either closed with live evidence or named with its failing check; no fixed location-filter issue remains open from this set.
- Truth: the close comment carries the live release SHA, the measured check and the fixing commit; a fix that is not live is never called fixed live.
- Privacy: no personal data, account id, token or employer secret in the verification record or the comment.
- Failure stays honest: an unverifiable or still-reproducing check keeps #7413 open and reports the exact gap.

## Acceptance

- `docs/qa/fixed-location-filter-verification.md` has the check, measured result, live release SHA, time, date and fixing commit; #7413 is closed with one evidence comment, or left open with its failing check and a reported block. Required CI green on the exact head; docs-only.

## Sources

- Issue #7413; PR #7418 (`864b30b373`, fix `de9075561a`); main `375fd8f50c` and `4ce2d28b4f`; live API/web `699d81f35d` (probed 31 Dec 2026 05:49Z); `server/jobPlaces.ts`, `server/jobPlaceFacets.ts`, `server/jobPlaces.test.ts`, `server/jobPlaceFacets.test.ts`; `scripts/qa-file-bugs.mjs`; `scripts/nextTaskCore.mjs`; decision D-13753100000; D-409, D-25000000, D-153, D-437, D-434, D-200, D-085, D-515.

## Status

- QA-close-fixed-location-filter: todo — registered 31 Dec 2026 by D-13753100000 — branch `agent/queue/qa-close-fixed-location-filter`.
