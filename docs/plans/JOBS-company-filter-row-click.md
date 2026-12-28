# JOBS-company-filter-row-click: clicking a company row in the /jobs Company filter closes the dropdown without selecting it (D-914)

| Field | Value |
|---|---|
| Task / tier | `JOBS-company-filter-row-click` / Tier 2 |
| Lane / branch | `jobs-company-filter-row-click` / `agent/queue/jobs-company-filter-row-click` |
| Depends on | none |
| Tracked issue | none open (CEO review finding, filed with this packet) |
| Checked | main `1e43dadc8` (live reads 2026-12-20), D-914 |

## Why

On `/jobs`, the Company filter is a multi-select dropdown (`CompanyMultiSelect` in
`client/src/pages/jobs/JobsResultsFilters.tsx:56-184`). Each company row is a `<label>` wrapping a
checkbox (`:153-171`), and the dropdown wrapper closes on blur (`:99-100`:
`onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false); }}`).
Clicking or tapping the visible company name (the label text, not the small checkbox) blurs the
focused element with `relatedTarget` null, so `setOpen(false)` removes the panel before the
label's click toggles the checkbox: the dropdown closes and the company is not selected.

Live 20 Dec 2026 (web `1210a3618`, API `0b1be7b9c`), signed out, at 1280 and 390:

- `/jobs?q=engineer&location=India` shows 545 jobs. Open the Company filter (`Company: Any
  company`), click/tap the "Okta" row text: the `Company options` panel closes and the URL stays
  `/jobs?q=engineer&location=India` with 545 jobs.
- Clicking the small checkbox beside "Okta" works: URL
  `/jobs?q=engineer&company=okta&location=India`, 47 jobs.
- On a phone (390, touch), tapping the "Okta" row closes the dropdown without selecting; tapping
  the checkbox selects.

The existing tests click the checkbox directly (`client/src/pages/jobs/JobsResultsPage.test.tsx:229,231`
`fireEvent.click(screen.findByRole("checkbox", ...))`), so the row-click path is untested. A
seeker who taps the company name — the natural target on a phone — sees the dropdown close and
nothing change.

## What to build (`owns`)

- **`client/src/pages/jobs/JobsResultsFilters.tsx`**: make the company row click/tap select the
  company without the blur closing the panel first. Keep the checkbox, the label, the filter
  input, the keyboard Escape/close behavior, the "Clear companies" button and the `onBlur` close
  for clicks outside the dropdown. E.g. handle the row's `onMouseDown`/`onPointerDown` to prevent
  the blur close (or keep focus inside the panel when a row is pressed), or move the toggle to
  the row's `onClick` with the checkbox `onChange` kept for keyboard/screen readers; ensure
  clicking the row toggles once (never twice).
- **Tests (red first)**:
  - `client/src/pages/jobs/JobsResultsPage.test.tsx` (or a focused
    `JobsResultsFilters.test.tsx`): clicking the company row label text (not the checkbox)
    selects the company and keeps the panel open for a second pick; clicking the checkbox still
    selects; clicking outside closes the panel; Escape closes it; "Clear companies" clears.
- **`design/goal-ui/captures/jobs-company-filter-row-click/**`**: 1280 and 390 captures of the
  Company dropdown with a row selected by clicking the row text (D-437).
- **This packet**: Status line and evidence.
- **`docs/plans/tasks/0002-JOBS-company-filter-row-click.json`** and
  **`docs/plans/assignments.json`**: row state only.

No other files are in this row. No schema, migration, switch, environment key, dependency, price,
money, login, identity, privacy, legal-text or ranking-order change.

## 10/10 precheck (D-437)

- **Any seeker, keyboard and screen-reader users included:** the row is a `<label>` with a
  checkbox; clicking/tapping the row and pressing Space on the focused checkbox both toggle once;
  the panel stays open for multi-select; Escape and clicking outside close it.
- **Any device and entry path:** desktop and phone filter drawer both use the same
  `CompanyMultiSelect`; the row is the natural tap target on a phone.
- **Truth:** the filter applies the company the person picked; counts and URL match the results.
- **Empty, error and offline states:** unchanged; "No matching companies." and the filter input
  stay as they are.
- **Trust:** the filter does what the row says; no dead click.

## Acceptance

- Red-first test fails before the fix (clicking the row label closes the panel without selecting)
  and passes after; affected suites (`JobsResultsPage`, `JobsResultsLayout`, `JobsResultsStates`,
  `JobsResultsReach`, `JobsResultsPagination`) stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`,
  `node scripts/check-deploy-triggers.mjs` and `pnpm build` pass on the branch merged with
  current `main`.
- Required CI green on the exact head; after deploy, live readback at 1280 and 390: clicking/tapping
  the "Okta" row in the Company filter selects it (`company=okta`, 47 jobs) and keeps the panel
  open; clicking the checkbox still works.
- No schema, migration, switch, environment key, dependency, price, money, login, identity,
  privacy, legal-text or ranking-order change.

## Sources

- Main `1e43dadc8`, 20 Dec 2026: `client/src/pages/jobs/JobsResultsFilters.tsx:56-184,99-100,153-171`;
  `client/src/pages/jobs/JobsResultsPage.test.tsx:229,231`; D-432, D-503, D-437, D-434, D-200,
  D-085.
- Live reads 20 Dec 2026 (API `0b1be7b9c`, web `1210a3618`):
  `/jobs?q=engineer&location=India` 545 jobs; Company filter row click closes the panel with URL
  unchanged; checkbox click → `/jobs?q=engineer&company=okta&location=India` 47 jobs; `GET
  https://skipwait.me/api/health` commitSha `0b1be7b9cc0004521e0134b6add5b69ec90ffea0`.

## Status

- JOBS-company-filter-row-click: done — 66328c3c8 — new-provider-10/deepseek/deepseek-v4.1-flash-1214-fre · b3af — 2026-12-21 — branch agent/queue/jobs-company-filter-row-click. Built: `CompanyMultiSelect` row label calls `preventDefault` on `mousedown` when the target is not the checkbox input, so pressing the row text no longer blurs to the body and closes the panel, and the label click toggles once while keeping the panel open for a second pick; Clear companies returns focus to the Company button so Escape still closes. Red-first `JobsResultsFilters.test.tsx` covers row-label click, checkbox click, outside click, Escape and Clear; 6 jobs suites 114/114; `pnpm check`, design-token audit, migration lint, deploy triggers and `pnpm build` OK on the branch merged with main `79e7e98f6`; 1280/390 captures and `local-proof.json` re-run on the merged head (row click selects and keeps the panel open, zero page errors, no serious/critical axe findings); required CI and live check pending.
