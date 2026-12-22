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

## What to build (`owns`)

- **`e2e/reasons-coach.e2e.ts`**: anchor the composer field's label at the start (`/^Job link/`), which matches
  `Job link` and `Job link (optional)` and never the search box. No product code, no label text, no other test.

## Status

- FIX-e2e-job-link-locator: in progress — Instinct · 23 Dec 2026 — branch
  `agent/queue/FIX-e2e-job-link-locator`; one-line locator fix, e2e shard 1 is the proof.
