# COMPANY-greenhouse-apply-host: the Greenhouse company pages say there are no jobs when the board applies on a regional host, the embed path or the employer's own careers host

**Registration only · 29 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-15000.md) · `agent/queue/company-greenhouse-apply-host` · no dependencies. Implementation needs a separate assignment.

**Human:** A seeker opens `/explore/pinterest` (or `/explore/instacart`, `/explore/lyft`, `/explore/coupang`, `/explore/abbyy`, `/explore/gemini`, … — 23 Greenhouse employers) and reads "Jobs at Pinterest No jobs were returned by these checked careers sources." while the catalog holds Pinterest's 134 jobs, Lyft's 149, Instacart's 69, Coupang's 586 and 2,494 across the 78 empty pages. The page is also left out of the sitemap, because an empty document is not indexable.

## Evidence (29 Dec 2026, origin/main `bc3ca7e19b`; live reads on https://skipwait.me 14:40–15:15 UTC; code read)

- **The sweep.** `GET https://skipwait.me/api/companies` lists 875 companies. Reading `GET /api/company-seo/directory/<slug>` for all 875: 659 are `ready`, 216 are not; `GET /api/companies/<slug>/jobs` returns jobs for 84 of the 216, and 78 still answered `state: "empty"`, `jobs: []`, `total: 0`, `indexable: false` on a re-read after the deploy settled. **23 of the 78 are Greenhouse boards** (`provider: "greenhouse"`, `status: "verified"`), and every one's catalog jobs apply on a URL shape outside the checked board.
- **The page says so to a seeker.** Raw `GET https://skipwait.me/explore/pinterest` (200, `<title>How to get a referral at Pinterest</title>`) carries "Jobs at Pinterest No jobs were returned by these checked careers sources."; `/explore/instacart`, `/explore/lyft`, `/explore/abbyy` likewise (200), the last with "greenhouse careers source". None of the 23 is in `GET https://skipwait.me/sitemap-pages.xml` (457 `<loc>` entries). Pinterest is linked from the landing page footer's Companies list and shown in the hero wordmark row beside Stripe, OpenAI and Coinbase (`sw-logo-pinterest`).
- **The three shapes, all 23 companies:**
  - **Regional Greenhouse host, 15 boards** (`job-boards.eu.greenhouse.io` 14, `job-boards.anz.greenhouse.io` 1), path `/<token>/jobs/…`: ABBYY `https://job-boards.eu.greenhouse.io/abbyy/jobs/5078865101` (30 jobs on the first page), Isar Aerospace (`/isaraerospace/…`, 182 total), Moniepoint 48, Tamara 46, Prolific 38, Raisin 28, Jumia 25, Groupon 19, Mentimeter 17, Flaconi 15, Gymshark 10, Flipdish 9, Wallapop 9, Groww 8, and Quantium 25 on `https://job-boards.anz.greenhouse.io/quantium/jobs/4009692201`. `boardUrlsFor("greenhouse", token)` returns only `job-boards.greenhouse.io/<token>` and `boards.greenhouse.io/<token>` (`server/companySeoSources.ts:158`) and `withinBoard` requires the same origin (`:179`), so every job is dropped.
  - **Greenhouse embed path, 1 board:** Gemini, `https://boards.greenhouse.io/embed/job_app?for=gemini&token=8122744&gh_jid=8122744` (5 jobs) — same origin `boards.greenhouse.io` but the pathname is `/embed/job_app`, not `/gemini/…`.
  - **Employer's own careers host, 7 boards:** Pinterest `https://www.pinterestcareers.com/jobs/?gh_jid=8510441` (134 jobs), Lyft `https://app.careerpuck.com/job-board/lyft/job/9001162002?gh_jid=9001162002` (149), Instacart `https://instacart.careers/job/?gh_jid=8510160` (69), Coupang `https://www.coupang.jobs/en/jobs/?gh_jid=8516997` (586 total), Flix `flix.careers` (163), GoDaddy `careers.godaddy` (16 first page), Kao `kao.voyse.io` (46). The apply links are the board's own postings: on the 50 jobs sampled on Pinterest, Instacart and Lyft, `gh_jid` in the apply URL equals the job's `externalId` (Greenhouse's own job id) — 50/50 on each. This is the same class D-1277/D-1279 fixed for phenom only: `payloadApplyHost` and `const phenomApplyHost = input.provider === "phenom" ? payloadApplyHost(input.jobs) : null` (`server/companySeoSources.ts:198,236,245`) and the matching `shared/companySeo.ts:225,289-298` rule keep `provider === "phenom"` and leave Greenhouse outside it.
- **Code on main `bc3ca7e19b`.** `server/companySeoSources.ts:158` board URLs, `:175` `withinDomain`, `:178-188` `withinBoard` (same origin and path; Workday locale only), `:236,243-246` the phenom-only exemption, `:342-390` `readDirectory` passes the stored catalog jobs to `evidenceFromBoard`. `shared/companySeo.ts:205-218` repeats `withinDomain`/`withinBoard`, `:289-298` applies the same check to the document schema, so a fix must widen both or snapshot validation rejects the ready evidence (the D-1279 follow-up on PR #5702 hit exactly this).
- **Not covered** (29 Dec 2026, origin/main `bc3ca7e19b`; `docs/plans/rows/` (1,828 rows), `docs/decisions/` and every open pull request's changed files checked): no row and no open pull request names a regional Greenhouse board host, the Greenhouse embed path or a Greenhouse employer's own careers host on the company page. `COMPANY-phenom-jobs-empty` (D-1279, done) named phenom only; `COMPANY-workday-seo-source` (D-1291, done) added the Workday locale segment. Open PR #6430 touches `server/companySeoSources.ts` (withdrawing Workday and phenom reads) but changes neither `withinBoard` nor the board-host list.
- **Not tested:** the sweep read public APIs and the SSR HTML of the pages; no signed-in session was needed or used. The live commits moved during the reads (`84190acd9d` → `69667b0de6` → `0823811349`).

## What to build (`owns`)

`server/companySeoSources.ts`, `server/companySeoSources.test.ts`, `shared/companySeo.ts`, `shared/companySeo.test.ts`, this packet and its row file.

- **`server/companySeoSources.ts` — `evidenceFromBoard` / `boardUrlsFor`:**
  - accept a Greenhouse board host under the same Greenhouse domain family (`job-boards.eu.greenhouse.io`, `job-boards.anz.greenhouse.io` — any regional `job-boards.<region>.greenhouse.io`) with the same `/<token>` path as the board; the origin check must not be loosened to a suffix match on an arbitrary host;
  - accept the Greenhouse embed URL `https://boards.greenhouse.io/embed/job_app` whose `for` query equals the board token (and only the board's own token);
  - widen the D-1277 `payloadApplyHost` rule from `provider === "phenom"` to `provider === "greenhouse"` as well: a greenhouse job whose applyUrl host is the host most of that board's own payload applies on is the employer's own apply target, never a suffix match and never a caller link; a job on another host is still dropped.
- **`shared/companySeo.ts` — `createCompanySeoDocumentSchema`:** the same three acceptances in the document schema, so a ready Greenhouse document with those apply URLs validates.
- **Red-first tests:**
  - `server/companySeoSources.test.ts`: a greenhouse board (token e.g. `cedarlabs`) whose jobs apply on `https://job-boards.eu.greenhouse.io/cedarlabs/jobs/1` yields `state: "ready"` with that job (fails on main `bc3ca7e19b`); a board whose jobs apply on `https://boards.greenhouse.io/embed/job_app?for=cedarlabs&token=8122744&gh_jid=1` yields `state: "ready"` and one whose `for` is another token is still dropped; a board whose payload applies on the employer's own careers host (e.g. `https://www.pinterestcareers.com/jobs/?gh_jid=1`) yields `state: "ready"`; a job on an unrelated host or another employer's host is still dropped; the existing Workday locale (`COMPANY-workday-seo-source`) and phenom (`COMPANY-phenom-jobs-empty`) tests and the existing `evidenceFromBoard` containment tests (`server/companySeoSources.test.ts:34-44,186-192`) stay green.
  - `shared/companySeo.test.ts`: a ready document with each of the three Greenhouse apply-URL shapes parses; one whose embed `for` names another token or whose host is unrelated is still rejected; existing cases stay green.
- **Not in scope:** no change to which jobs are read, the catalog, the response schema, UI copy, the sitemap logic, the Ashby path rule (separate row `COMPANY-ashby-apply-path-case`), or any server, API shape, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change.

## 10/10 precheck (D-437)

- **Truth (D-153):** the page lists exactly the jobs the catalog already holds and `/api/companies/<slug>/jobs` already returns; no new job is read or invented.
- **Any reader, any device:** `/explore/<slug>` at 390 and 1280, a search-engine crawler, and the sitemap all get the catalog's own jobs once the document is `ready` and indexable.
- **Containment:** each acceptance is tied to the board's own token or payload host; another token's embed, another employer's host and an unrelated host stay dropped.
- **No secret, price, private surface or employer claim** is added; no sample or invented count.

## Acceptance

- Red-first pins fail before the change (each Greenhouse shape yields `empty`/schema rejection) and pass after; `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, `pnpm vitest run server/companySeoSources.test.ts shared/companySeo.test.ts` and the required CI on the exact head merged with main pass (D-082).
- Live readback after release: `GET /api/company-seo/directory/pinterest` → `state: "ready"`, `total` = Pinterest's open jobs, `jobs` non-empty, `sources` `greenhouse-1`; `/explore/pinterest` shows the jobs list (not "No jobs were returned by these checked careers sources."); the same for a regional board (`abbyy`) and the embed board (`gemini`); `/sitemap-pages.xml` includes them.
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking change.

## Sources

- Live reads 29 Dec 2026 (14:40–15:15 UTC): `GET https://skipwait.me/api/companies` (875 companies), `GET /api/company-seo/directory/<slug>` for all 875, `GET /api/companies/<slug>/jobs` (paged to the end), `GET /api/jobs/results?q=pinterest|instacart|lyft`, raw `GET /explore/pinterest`, `/explore/instacart`, `/explore/lyft`, `/explore/abbyy`, `/sitemap-pages.xml`.
- Code on main `bc3ca7e19b`: `server/companySeoSources.ts:158,175,178-188,198,236,243-246,342,389-390`; `shared/companySeo.ts:205-218,225,289-299`; `server/companySeoSources.test.ts:10,34-44,186-192`; `shared/companySeo.test.ts:27,281-282`.
- Related decisions and rows: D-15000, D-1279, D-1277, D-1291, D-430, D-452, D-437, D-153, D-434, D-200, D-085, D-515; rows COMPANY-phenom-jobs-empty, COMPANY-workday-seo-source, COMPANY-ashby-apply-path-case.

## Status

- COMPANY-greenhouse-apply-host: registered — Claude Sonnet 4.5 · b607 — 2026-12-29 — branch docs/ceo-review-company-greenhouse-custom-domain-jobs-20261229; decision D-15000.
