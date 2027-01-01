# FIX-e2e-job-link-locator: the reasons-coach e2e resolves the composer's Job link field unambiguously

| Field | Value |
|---|---|
| Task / tier | `FIX-e2e-job-link-locator` / Tier 2 (test-only) |
| Lane / branch | `fix-e2e-job-link-locator` / `agent/queue/FIX-e2e-job-link-locator` |
| Depends on | none |
| Checked | main `9ffbe6d5`, CI run 51184564051 (23 Dec 2026) |

## Why

`e2e/reasons-coach.e2e.ts` `fillAsk` resolves `page.getByLabel("Job link")`. Playwright's `getByLabel` matches
substrings by default, and the `/explore` page's search box is labelled `Job title, company or job link`, so on
`/explore` the locator resolves to two elements and fails strict mode at both 390 and 1280. Two different,
legitimate controls share the phrase; the product is not duplicated.

## Second red e2e on the same runs

CI run 51184564051 shard 2 also failed `e2e/mobile-v2-release.e2e.ts:153`: `getByLabel("Search companies", { exact: true })`
never resolves, because D-506 renamed that box to "Job title, company or job link" and the typeahead renders it as a
combobox (`client/src/pages/Explore.tsx`, pinned by `client/src/pages/explore.test.tsx:145`). The e2e is stale, not the
page.

## Third red e2e: shard 3 times out on the mobile app shell

Shard 3 hits its 20-minute job timeout on every branch. Its log shows `e2e/mobile-app-shell-release.e2e.ts` failing
every journey at 390x664, 360x780 and 320x568: the fast failures (15.9s) are the same D-506 staleness
(`getByLabel("Search companies", { exact: true })` at 159/219/239 and an `input[aria-label="Search companies"]`
diagnostic at 176), and the 3-minute ones are `sendRequestFromFind` timing out on the same missing field.

## Fourth and fifth stale files, and why shard 3 still timed out

After the first three fixes, shard 3 ran 252 tests instead of dying early, then failed on
`e2e/mobile-install-everyone.e2e.ts` and `e2e/mobile-install-release.e2e.ts`, which carry the same stale
`getByLabel("Search companies", { exact: true })` (four uses in the first, two in the second). Those journeys spend
three minutes each timing out, so the shard still hits its 20-minute limit. The existing todo row
`FIX-red-main-install-bar-outcomes` names this same install-bar e2e area; this fix closes its staleness and leaves
that row's other scope alone.

## What to build (`owns`)

- **`e2e/reasons-coach.e2e.ts`**: anchor the composer field's label at the start (`/^Job link/`), which matches
  `Job link` and `Job link (optional)` and never the search box.
- **`e2e/mobile-v2-release.e2e.ts`**: fill the company search through its current name, inside the visible search
  bar (`[data-testid="goal-search-input"]:visible` → combobox "Job title, company or job link"), and wait for it to
  be visible first so a wrong screen fails in 20s instead of a three-minute fill timeout.
- **`e2e/mobile-app-shell-release.e2e.ts`**: one `searchBox(page)` helper resolving the current name inside the
  visible search bar, used by `sendRequestFromFind` and both visibility assertions; the diagnostic selector follows
  the same name.
- **`e2e/mobile-install-everyone.e2e.ts`** and **`e2e/mobile-install-release.e2e.ts`**: the same `searchBox(page)`
  helper, replacing all six stale label uses.
- No product code, label text, copy, price, money, login or other test changes.

## Status

- FIX-e2e-job-link-locator: done — GPT-6.3 Astra (Xingchi 6) · 3c61, 23 Dec 2026 — #4825 (`47f63a607`) landed all five locator fixes; #4826 (`ac1f69102`) merged without further changes. All four [journey shards](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51207329250) passed; the separate unit suite failed.
