# SEARCH-board-job-link: a pasted Greenhouse job link finds its catalog job in the one search box (D-763)

| Field | Value |
|---|---|
| Task / tier | `SEARCH-board-job-link` / Tier 2 |
| Lane / branch | `search-board-job-link` / `agent/queue/search-board-job-link` |
| Checked | main `80057a8a4`, D-763 |

## Why

Live 19 Dec 2026 (web/API `7a3c6408f`), the `/explore` search box says "Job title, company or job link" (`client/src/pages/Explore.tsx:391,592`). A seeker pastes a real Greenhouse job link and gets a dead end, even though the catalog holds that exact job:

- `GET /api/search?q=https://boards.greenhouse.io/stripe/jobs/8467511` → `{"kind":"job-link","query":"https://boards.greenhouse.io/stripe/jobs/8467511","companies":[],"discovered":[],"jobLink":null,"jobs":[],"catalogState":"ok"}`.
- Live `/explore?q=https://boards.greenhouse.io/stripe/jobs/8467511` shows "No matching companies yet" and the link "Paste a https://boards.greenhouse.io/stripe/jobs/8467511 job link to request a referral" → `/ask`.
- The catalog holds the job: `GET /api/companies/stripe/jobs` returns `id 491182`, `externalId "8467511"`, `applyUrl "https://stripe.com/jobs/search?gh_jid=8467511"`, source greenhouse boardToken `stripe`.
- `POST /api/job-link/preview` with the same URL answers `{"status":"fresh","companyDomain":"stripe.com","companyName":"Stripe","roleTitle":"Head of Specialist Solutions Architecture, Revenue Suite (Billing)","catalogListed":true,"reason":"This role is listed in our job catalog."}`.
- `/ask?jobUrl=https://boards.greenhouse.io/stripe/jobs/8467511` shows "From the posting: Head of Specialist Solutions Architecture, Revenue Suite (Billing) at Stripe".

The same gap hits the canonical Greenhouse spellings: `https://boards.greenhouse.io/spacex/jobs/8994268002` and `https://job-boards.greenhouse.io/spacex/jobs/8994268002` answer `jobs: 0, companies: []`, while the stored spelling `https://boards.greenhouse.io/spacex/jobs/8994268002?gh_jid=8994268002` answers `jobs: 1`.

Cause: `findCatalogJobByApplyUrl` (`server/search.ts:1119`) matches only the canonical apply URL (`canonicalJobApplyUrl` keeps the query string and host), and `readJobPostingFromPage` (`server/search.ts:1158`) cannot read the board page because Greenhouse redirects cross-site to the company's own site and `permittedCareerRead` follows only same-site redirects (`server/jobSources/careerRead.ts:20-33,63`). The preview route already resolves the same link through `createJobLinkCatalogLookup` by (provider, boardToken, externalId) (`server/jobLinkPreviewRoutes.ts:114-119`, `server/jobLinkCatalogLookup.ts:41`).

## What to build (`owns`)

1. **Catalog lookup by board identity in `/api/search`:** in `server/search.ts`'s job-link path, when the pasted link is a permitted board job URL with `provider`, `boardToken` and `externalId` (`permittedJobBoardFromUrl`), look up the open catalog job by (provider, boardToken, externalId) — the same lookup the preview route uses — and answer with that job hit and company before falling back to the posting read. Keep the exact applyUrl match first; keep forbidden hosts unread and the no-fetch rule unchanged. Reuse `server/jobLinkCatalogLookup.ts` (extend it to return the catalog row or add a sibling lookup over the same verified-source + `(sourceId, externalId)` indexes), not a second query shape.
2. **Honest no-match line for a job-link query:** when the query is a job link, the no-match line must not say "Paste a <url> job link"; carry the link to `/ask?jobUrl=...` (or show the honest "We couldn't read this link" line) so the seeker is never told to paste the link they just pasted.
3. **Red-first tests:** `server/search.test.ts` — a Greenhouse board URL with and without `?gh_jid=`, the `job-boards.greenhouse.io` host, a Stripe-style stored applyUrl (`stripe.com/jobs/search?gh_jid=...`), a SpaceX-style stored board URL, a closed job → no match, an unknown board → unchanged; client tests for the job-link no-match line (`client/src/pages/explore/universalSearch.test.tsx`, `client/src/pages/explore.test.tsx`).
4. **Live readback:** after deploy, `GET /api/search?q=https://boards.greenhouse.io/stripe/jobs/8467511` answers the Stripe job; `/explore?q=https://boards.greenhouse.io/stripe/jobs/8467511` at 390 and 1280 shows the job card and company, not "No matching companies yet".

No schema, migration, switch, env key, dependency, price, money, login, identity, privacy or legal-text change.

Owns: `server/search.ts`, `server/search.test.ts`, `server/jobLinkCatalogLookup.ts`, `server/jobLinkCatalogLookup.test.ts`, `client/src/pages/Explore.tsx`, `client/src/pages/explore/universalSearch.ts`, `client/src/pages/explore/universalSearch.test.tsx`, `client/src/pages/explore.test.tsx`, `docs/plans/SEARCH-board-job-link.md`, `docs/plans/assignments.json`.

## 10/10 precheck (D-437)

- **A person pasting a Greenhouse job link** into the one search box gets the job and its company, with the same card as an Ashby or Lever link.
- **Truth:** the answer comes from the open catalog row for that board and job id; a closed or unknown job still answers honestly.
- **Money and privacy:** no price, credit, plan, consent, login or identity change.
- **Reversible:** one lookup in the search job-link path and one copy fix; no schema or switch.

## Acceptance

- `GET /api/search?q=https://boards.greenhouse.io/stripe/jobs/8467511` (and the SpaceX spellings) answer with the catalog job; `/explore?q=...` at 390 and 1280 shows the job card.
- Focused tests pass; `pnpm check`, token audit, migration lint, deploy triggers and `pnpm build` pass.
- No schema, migration, switch, env key, dependency, price, money, login-rule, identity, privacy or legal-text change.

## Sources

- Live reads 19 Dec 2026 on web/API `7a3c6408f`; `server/search.ts:1119,1158`; `server/jobLinkPreviewRoutes.ts:114-119`; `server/jobLinkCatalogLookup.ts:41`; `server/jobSources/careerRead.ts:20-33,63`; `client/src/pages/Explore.tsx:391,592,679`; `client/src/pages/explore/universalSearch.ts:136`; D-360, D-501, D-754, D-153, D-437, D-434, D-200, D-085.

## Status

- 19 Dec 2026: registered by CEO review D-763 under D-200; docs-only carrier.
- SEARCH-board-job-link: in progress — Claude Code · 7b00 — 2026-12-19 — branch agent/queue/search-board-job-link
- SEARCH-board-job-link: done — Claude Code · 7b00 — 2026-12-19 — branch `agent/queue/search-board-job-link`, [PR #3698](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/3698) (D-763) — `GET /api/search` now looks up a permitted board job URL by (provider, boardToken, externalId) through the same verified-source and (sourceId, externalId) indexes the preview route reads (`createJobLinkCatalogJobLookup` in `server/jobLinkCatalogLookup.ts`, wired in `createUniversalSearchDeps`) and answers with the open catalog job hit and its company before the posting read; the exact applyUrl match stays first, forbidden hosts are never looked up, a closed or unknown job falls back as before and a failed read marks the catalog unavailable and reports once. The job-link no-match line (`searchNoMatchLine` in `client/src/pages/explore/universalSearch.ts`, used by `Explore.tsx`) now carries the pasted link to `/ask?jobUrl=<link>` ("Request a referral with this job link" plus "We couldn’t match this link to an open job in our catalog.") instead of saying "Paste a <url> job link". Proof: red-first 11 server tests (`jobLinkCatalogLookup.test.ts`, `search.test.ts`) and 2 client tests (`universalSearch.test.tsx`) failed before the change; focused search, lookup, preview, MCP and explore suites 360/360 pass; `pnpm check`, design-token audit, migration lint, deploy-trigger check, `pnpm build` and `scope-check` (10 owned paths) green; full local vitest and the live readback of `/api/search?q=https://boards.greenhouse.io/stripe/jobs/8467511` (and the SpaceX spellings) and `/explore?q=...` at 390 and 1280 follow the deploy.
