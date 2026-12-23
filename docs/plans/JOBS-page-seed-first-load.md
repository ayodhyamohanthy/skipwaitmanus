# JOBS-page-seed-first-load: the /jobs page seed is discarded on every first load because the client's country-default key differs (D-1150)

| Field | Value |
|---|---|
| Task / tier | `JOBS-page-seed-first-load` / Tier 2 |
| Lane / branch | `jobs-page-seed-first-load` / `agent/queue/jobs-page-seed-first-load` |
| Packet | `docs/plans/JOBS-page-seed-first-load.md` |
| Checked | main `1d9a3da78`, D-1158 |
| Depends on | none |

## Why

Issue #4974, measured live 23 Dec 2026 on the deployed build carrying `19c7ade75`:

- The worker seeds the key `/api/jobs/results?offset=0`; the client asks `/api/jobs/results?loc=United+States&locDefault=1&offset=0` as soon as the country default applies. `JobsResultsPage.tsx:136` compares the two keys, they differ, so the seed is never used and the page waits on the network exactly as it did before the seed existed.
- 1440x900: first row 2466 ms, one `/api/jobs/results` call at 2195 ms, document carried the seed with key `/api/jobs/results?offset=0`, app asked with `loc=United+States&locDefault=1`.
- 390x844: first row 5827 ms (6979 ms on a repeat), one `/api/jobs/results` call at 1271 ms that took about 4.5 s to answer.
- Also inconsistent: one 390 load carried the seed in the document, a plain `curl` and one desktop load did not (22.6 KB shell, no seed, no rows).

Cause: `jobsPageSeedKey` (`shared/jobsListPageHtml.ts:142`) and `jobsPageRequestKey` (`client/src/pages/jobs/JobsResultsPage.tsx:49`) build the key from the filters the worker rendered with. The worker renders before the browser has decided the connection's country, so its filters have no `loc`/`locDefault`; the client's first request adds both.

## What to build (`owns`)

1. **Seed the defaulted key as well.** When the worker knows the connection country, emit a second seed entry for `loc=<country>&locDefault=1&offset=0` alongside the plain one, and let the client match either. Option 1 of #4974 is the only one that keeps the "never paint an answer to a different request" rule intact, which the existing tests enforce.
2. **Keep the seed honest.** The defaulted seed must carry the same page-1 answer the defaulted request would return (the country-ranked page), never the un-defaulted rows labelled as the defaulted answer.
3. **Red-first tests** in `scripts/jobsListPageFunction.test.ts` and `client/src/pages/jobs/jobsPageSeed.test.tsx`: a document seeded with the defaulted key paints from the seed on first load; the plain key still matches; a different country or filter still does not match; a missing seed still waits on the network.
4. **Live readback.** After deploy, a first `/jobs` load at 1440 and 390 paints the first row from the seed without waiting on `/api/jobs/results`, and the document carries the defaulted seed key.

No schema, migration, switch, env key, dependency, price, money rule, login rule, identity, privacy or legal-text change.

Owns: `shared/jobsListPageHtml.ts`, `functions/jobs/index.ts`, `client/src/pages/jobs/JobsResultsPage.tsx`, `client/src/pages/jobs/jobsPageSeed.test.tsx`, `scripts/jobsListPageFunction.test.ts`, `docs/plans/JOBS-page-seed-first-load.md`, `docs/plans/assignments.json`

## 10/10 precheck (D-437)

- **A seeker opening /jobs for the first time:** the first row paints from the seed on phone and desktop, without waiting on the network.
- **Truth:** the seeded rows are the answer to the request the client makes (the country-ranked page when the default applies); a different country or filter never paints the seed.
- **Failure and empty states:** a missing or mismatched seed still waits on the network; offline and error states unchanged.
- **Privacy and identity:** same public read, no new data.
- **Reversible:** the seed key only.

## Status

- JOBS-page-seed-first-load: in progress — GPT-6.3 Astra (Xingchi 10) · 5a9c — 2026-12-23 — branch agent/queue/jobs-page-seed-first-load. Country-ranked seed `7bb4c59bd` and partial-stream retry `e636b5161` integrated through main `1d9a3da78` in `448fcf9be`. [Local Playwright trials](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/4974#issuecomment-7999928367) on `c754b854b`: 54/54 passed, zero `/api/jobs/results` fetches across 36 matching or cleared cases and one each on 18 mismatches. Chromium partial JSON recovery: 0 → 12/12. [Earlier local handler with the live public API](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/4974#issuecomment-7999585238) on `1bd4ea7cb`: 1 cold desktop timeout in 6 trials. Still `todo` under D-1129: post-deploy `/jobs` first paint and the defaulted seed key remain unverified at 1440 and 390. Real devices are also unverified: BrowserStack `skipwait-devices-51349139838` does not visit `/jobs`.
- JOBS-page-seed-first-load: done — cc5aa0d16 — Claude Sonnet 4.5 · b607 — 2026-12-23 — branch agent/queue/jobs-page-seed-first-load — [PR #5071](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/5071) merged as `cc5aa0d16`. Evidence — JOBS-page-seed-first-load — Claude Sonnet 4.5 · b607 — 2026-12-23. Gate: `pnpm check` 0 · token audit OK · migration lint OK · deploy triggers OK · build 0 · focused `scripts/jobsListPageFunction.test.ts` 32/32 and `client/src/pages/jobs/jobsPageSeed.test.tsx` 21/21; full local suite under heavy load had 6 unrelated failures (3 scripts tests hit this Mac's git wrapper with no templates, 3 reachRoutes timing); main CI green on `07bf4b43d` (carries `cc5aa0d16`). Live: `/api/health` and web `git-commit` `07bf4b43d`; `GET /jobs` carries both seeds (plain and `loc=India&locDefault=1&offset=0`, 50 jobs each); first load at 1280 and 393 painted "Associate Data Engineer - R01575048" with zero `/api/jobs/results` requests; a cold edge-cache miss can still miss the 2 s stream deadline. Left out: none.
