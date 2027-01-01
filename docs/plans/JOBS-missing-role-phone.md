# JOBS-missing-role-phone: a closed or missing job link's "not in these results" message sits ten screens down on a phone

**Registration only · 1 Jan 2027 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-D-100000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000.md) · `agent/queue/jobs-missing-role-phone-message` · no dependencies. Implementation needs a separate assignment.

**Human:** A seeker taps a shared or stale job link on a phone — the role has closed or its unverified source dropped out. `/jobs/<id>-<slug>` answers 404, and the page shows a generic browse list of 55,000+ jobs with no sign the role is gone. The page's own sentence — “This job is not in these results. Choose another role or reset your search.” — renders at document y 8524-8620 on an 8881 px page at 390x844, after 50 result rows and the pager (about ten screens down). On desktop the same sentence sits beside the list at y 594-666.

## Evidence (1 Jan 2027; origin/main `197dc5c771`; live probe ~21:35 UTC; code and tests read)

- **The surface.** `/jobs/<id>-<slug>` is the canonical job path (`shared/jobPath.ts`); `JobsResultsPage` resolves the segment to `nav.selectedId`; a role not in the loaded page is fetched by id (`JobsResultsPage.tsx:389` `fetchJobById`), and `fetchJobById` returns `null` for a 404 (`client/src/pages/jobs/jobsResultsClient.ts:14-20`).
- **Live, `/jobs/999999999-nonexistent` (HTTP 404, title `Job not found — skipwait.me`), signed out, fresh context:**
  - **390x844:** `This job is not in these results. Choose another role or reset your search.` renders at document y **8524-8620** on an **8881 px** page — after 50 result rows and the `1 2 3 … 1112 Next` pager; first screen shows `Browse roles worth a referral.` and `55,556 jobs match this search.` with nothing about the missing role; `scrollY` 0.
  - **1280x900:** the same message renders at y **594-666**, visible on first screen in the right-hand column beside the list.
  - SSR (`functions/jobs/[id].ts:406`) carries a `Job not found` snapshot with “This role is closed or no longer listed. Search open roles or browse companies.”; after hydration the app's own message is the one above.
- **Cause.** `JobsResultsPage.tsx:531` is one responsive grid (`grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gdesk:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]`): the list column (`:532-543`) holds 50 rows + pager; the direct-job block (`:544-551`: `directJob.isError || !online` → “We could not load this role. It may still be open.” + `Try again`; `directJob.data === null` → “This job is not in these results. Choose another role or reset your search.”; else skeleton) is the second grid item, floating right on desktop and stacking after the list on phone. A found job on a phone opens as a fixed inset-0 sheet over the list; a 404/outage has no sheet.
- **Not covered.** `JOBS-single-job-outage-triage` (0991) verified the wording exists on `/jobs?job=999999999`; `SEARCH-sitemap-catalog-jobs` verified 404 keeps the message; neither measures nor fixes its phone placement. Open PR #5092 touches `JobsResultsPage.tsx` for a wall job-marker perf change only. No row, packet, decision or open PR names this phone order.
- **The rule.** D-153: state the actual outcome and next step plainly. D-437: zero dead ends — the next step is visible where the person arrives.

## What to build (`owns`)

`client/src/pages/jobs/JobsResultsPage.tsx`, `client/src/pages/jobs/JobsResultsPage.test.tsx`, this packet and its row file `docs/plans/rows/1000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000-JOBS-missing-role-phone.json`.

- **`client/src/pages/jobs/JobsResultsPage.tsx`** — when `nav.selectedId !== null && !selected`, render the direct-job block (`:544-551`) so it is visible on the first screen on a phone: e.g. on phone (`!desktop`) render it before the results grid/list (between the count line and the list) while keeping the desktop right-hand column, or an equivalent responsive order leaving desktop unchanged; keep every word, `Try again`, the loading skeleton state and the list/pager as they are.
- **`client/src/pages/jobs/JobsResultsPage.test.tsx`** (red first) — phone render of `/jobs/<id>` with `/api/jobs/<id>` 404: `This job is not in these results. Choose another role or reset your search.` precedes the results list in DOM order and is not after the pager; 503 outage shows `We could not load this role. It may still be open.` with `Try again` at the top; desktop keeps the right-column layout. Fails on current main (the block follows the list column).
- **This packet** and its row file.

**Not in scope:** the fetch or API (`/api/jobs/:id`, `jobsResultsClient.ts`), SSR `notFoundDocument`/`unavailableDocument` (`functions/jobs/[id].ts`), any copy, the list, pager, filters, the sheet, ranking, schema, migration, route, switch, environment key, dependency, price, money rule, login, identity, privacy or legal text.

## 10/10 precheck

- **Any user, any device:** phone first screen states the missing role and next step; desktop side column and screen-reader order stay sensible.
- **Empty, error, old answer:** 404, 503/offline retry and loading skeleton all keep their words and actions; list/pager unchanged.
- **Trust and truth:** the page says plainly that the role is not there, on arrival; no new copy or promise.

## Acceptance

- Red first: the new phone-order pin fails before the change and passes after.
- Focused `client/src/pages/jobs/JobsResultsPage.test.tsx`, `JobsResultsStates.test.tsx`, `JobsResultsLayout.test.tsx` pass; `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, `pnpm build` and required CI pass on the exact head (D-082).
- Live readback after the web deploy: `/jobs/999999999-nonexistent` at 390x844 shows `This job is not in these results. Choose another role or reset your search.` on the first screen (above the 50-row list) and 1280x900 keeps the right column; the message text is unchanged.
- No schema, migration, route, switch, environment key, dependency, price, money rule, login, identity, privacy, legal-text or ranking-order change.

## Sources

- Code on origin/main `197dc5c771`: `client/src/pages/jobs/JobsResultsPage.tsx:389,531-551`; `client/src/pages/jobs/jobsResultsClient.ts:14-20`; `functions/jobs/[id].ts:406`; `shared/jobPath.ts`.
- Live probe (1 Jan 2027, ~21:35 UTC): signed-out fresh Chromium `/jobs/999999999-nonexistent` at 390x844 (message at y 8524-8620, page 8881 px, 50 rows) and 1280x900 (y 594-666).
- Related rows and packets: JOBS-single-job-outage-triage (0991), SEARCH-sitemap-catalog-jobs, JOBS-page-fallback-shell (47000, D-47000).
- Decisions: D-153, D-437, D-434, D-200, D-085, D-515.

## Status

- JOBS-missing-role-phone: registered by CEO review (D-085, D-515 stand-in, the seeker journey (search, request, pay) on desktop and phone) on `docs/ceo-review-job-not-found-phone-20270101`, decision D-D-100000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000; `todo`, no implementation yet.
- JOBS-missing-role-phone: in progress — DeepSeek · e4af — 2027-01-01 — branch agent/queue/jobs-missing-role-phone-message (takeover of the quiet claim from ZCode DeepSeek · d241; nothing built yet). Red-first pins in `client/src/pages/jobs/JobsResultsPage.test.tsx`: phone 404 `This job is not in these results. Choose another role or reset your search.` precedes the list and pager in DOM order, phone 503 outage `We could not load this role. It may still be open.` with `Try again` precedes them, and desktop keeps the block as the grid's second column (the two phone pins failed before the change, all three pass after). `JobsResultsPage.tsx` now renders the direct-job block (`directJobPanel`) before the results grid when `!desktop` and the person asked for one role that is not selected; the desktop grid's right-hand column and every word/retry/loading/list/pager stay unchanged. Focused suites `JobsResultsPage.test.tsx`, `JobsResultsStates.test.tsx`, `JobsResultsLayout.test.tsx`, `JobsResultsPage.detailFallback.test.tsx` 122/122 pass on `713334fbc0` merged with main; `pnpm check`, design-token audit, migrations lint, deploy-trigger check and `pnpm build` pass; full `pnpm vitest run` in progress; PR and live readback pending.
