# QA-device-search-locator: the real-device journey's company-search step never finds the /explore typeahead field

| Field | Value |
|---|---|
| Task / tier | `QA-device-search-locator` / Tier 2 |
| Lane / branch | `qa-device-search-locator` / `agent/queue/qa-device-search-locator` |
| Packet | `docs/plans/QA-device-search-locator.md` |
| Checked | main `e8237a84c`, issue #5446, D-1217, D-437, D-153 |

## Why

- `e2e/devices/journeys.ts:558-559` (`company-search` step) finds the /explore search field with `page.getByPlaceholder(/job title, a company/i).or(page.getByRole("searchbox")).or(page.locator('input[type="search"]')).first()`.
- Production builds with `VITE_COMPANY_TYPEAHEAD: "true"` render the typeahead input from `client/src/pages/Explore.tsx`: `type="text"`, `role="combobox"`, placeholder and accessible name "Job title, company or job link".
- The regex looks for "a company" but the placeholder reads "Job title, company or job link"; the role is `combobox`, not `searchbox`; the type is `text`, not `search`. So every recent device run (51604127899, 51614083673, 51620725969, 51622198256) reads `search.field=absent` on both ios-large and the Galaxy S23 Ultra, and the search step never runs.
- Measured live 28 Dec 2026 on `https://skipwait.me/explore?q=Wipro` at 390x844: the field is `type="text"`, `role="combobox"`, accessible name "Job title, company or job link", value "Wipro"; `getByRole("combobox", { name: /job title, company or job link/i })` finds 1; `getByRole("searchbox")` finds 0; `input[type="search"]` finds 0.
- Why it matters: `SEARCH-universal`'s last acceptance leg is this device evidence (D-1217); it cannot pass while the journey never sees the field. The real-device pass is the proof of record for user-facing checks (AGENTS.md, 23 Dec 2026).

## What to build (`owns`)

`e2e/devices/journeys.ts`, `scripts/deviceSearchLocator.test.ts`, this packet and its row file.

- In `e2e/devices/journeys.ts`, extract the company-search field locator into an exported helper (e.g. `exploreSearchField(page)`) that returns `page.getByRole("combobox", { name: /job title, company or job link/i }).or(page.getByRole("searchbox")).or(page.locator('input[type="search"]')).first()`, and use it in the `company-search` step at `:558-559`. Keep `searchbox` and `type=search` as fallbacks for the non-typeahead build; keep the rest of the step (typing, readback, result wait) unchanged.
- Red-first tests in `scripts/deviceSearchLocator.test.ts` (following the fake-page pattern of `scripts/deviceReviewerSignInForm.test.ts`): the helper asks for the combobox by accessible name `/job title, company or job link/i` first and falls back to `searchbox` and `input[type="search"]`; the `company-search` step in `journeys.ts` calls the helper (source pin or fake page) so the old placeholder-only locator cannot return.

**Not in scope:** no product change, no change to `client/src/pages/Explore.tsx`, the search API, the device lane's other steps, the BrowserStack workflow, QA-device-cloud's owner-parked work, or any schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order rule.

## 10/10 precheck (D-437)

- **Truth (D-153):** the journey reads the field the product actually renders; no product copy changes.
- **Any device:** the locator matches the typeahead combobox on both phones and keeps the non-typeahead fallbacks.
- **Empty, error, offline:** the step's existing `fieldUp` guard and failure reporting stay unchanged.
- **Keyboard and screen reader:** the accessible name is the product's own label; no new focus stop.
- **Privacy:** no data change.

## Acceptance

- Red-first `scripts/deviceSearchLocator.test.ts` fails before the change (the helper/locator does not match the combobox) and passes after; existing device journey tests stay green.
- `pnpm check`, `pnpm vitest run scripts/deviceSearchLocator.test.ts` and the existing `scripts/device*.test.ts` suites pass; required CI on the exact head passes (D-082).
- The next real-device run records `search.field=visible` instead of `absent` (or state plainly it is unverified until that run).

## Sources

- Issue #5446; `e2e/devices/journeys.ts:543-568`; `client/src/pages/Explore.tsx` typeahead input; live probe 28 Dec 2026 on `https://skipwait.me/explore?q=Wipro` at 390x844.
- Decisions and packets: D-1217, D-437, D-153, D-434, D-200, D-085, D-515, D-1275.

## Status

- QA-device-search-locator: done — DeepSeek V4.1 Flash · 9a1b — 2026-12-28 — branch agent/queue/qa-device-search-locator — `e2e/devices/journeys.ts` now exports `exploreSearchField(page)` (role `combobox` with accessible name `/job title, company or job link/i` first, then `searchbox` and `input[type=search]` fallbacks, `.first()`) and the `company-search` step calls it instead of the placeholder-only locator. Red-first `scripts/deviceSearchLocator.test.ts` 7/7, device suites 66/66, `pnpm check`, design-token audit, migration lint, deploy triggers and `pnpm build` pass. Full local vitest on the merged branch 34,676 passed / 11 failed across 10 unrelated files: 6 pass alone; 3 are the macOS `/private/var` path flakes (`branchHygiene`, `syncClone`, `syncTidy`) and `server/configContract.test.ts` fails on the pre-existing main `VITE_JOIN_COVERAGE_NOTICE_ENABLED` `.env.example` gap (open fix PRs #6498/#6503/#6505). The next real-device run's `search.field=visible` remains unverified until BrowserStack runs.
- QA-device-search-locator: in progress — DeepSeek V4.1 Flash · 9a1b — 2026-12-28 — branch agent/queue/qa-device-search-locator
