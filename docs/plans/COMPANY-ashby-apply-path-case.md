# COMPANY-ashby-apply-path-case: the Ashby company pages say there are no jobs because the apply path is the org name in display case

**Registration only · 29 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-15000.md) · `agent/queue/company-ashby-apply-path-case` · no dependencies. Implementation needs a separate assignment.

**Human:** A seeker opens `/explore/elevenlabs` (or any of 55 Ashby employers — Astro Mechanica, GetYourGuide, Snyk, Deepgram, Mapbox, Stepful, …) and reads "Jobs at ElevenLabs No jobs were returned by these checked careers sources." while the catalog holds ElevenLabs' 65 jobs and `GET /api/companies/elevenlabs/jobs` returns them. The page is also left out of the sitemap, because an empty document is not indexable.

## Evidence (29 Dec 2026, origin/main `bc3ca7e19b`; live reads on https://skipwait.me 14:40–15:15 UTC; code read)

- **The sweep.** `GET https://skipwait.me/api/companies` lists 875 companies. Reading `GET /api/company-seo/directory/<slug>` for all 875: 659 are `ready`, 216 are not; `GET /api/companies/<slug>/jobs` returns jobs for 84 of the 216, and 78 still answered `state: "empty"`, `jobs: []`, `total: 0`, `indexable: false` on a re-read after the deploy settled. **55 of the 78 are Ashby boards**, holding 776 jobs on the first page alone (2,494 across all 78): Astro Mechanica 50, ElevenLabs 65 (50 first page), GetYourGuide 76, Arq 41, Juicebox 40, Afterquery 39, Snyk 38, Deepgram 37, Mapbox 35, Stepful 33, Vetcove 28, Kombo 23, Relling 23, Kastle 19, Short Story 18, PointOne 17, ClassDojo 13, Junction 12, Vori 11, Lance 10, Signoz 10, Raindrop 9, AgentMail 8, Blee 8, Cambly 8, DiligenceSquared 8, Recall AI 8, Verne Robotics 8, Anima 7, Agave 7, Dataleap 7, Mutiny 7, DeepL 6, Inscribe 6, SalesPatriot 6, Zensors 6, Dispatch 5, Diode Computers 5, Fleetworks 5, Healthtech-1 5, Hyperbound 5, InfluxData 5, Mintlify 5, CommodityAI 4, Goveagle 4, Greenboard 4, Improbable 4, Kingdom 4, FlutterFlow 3, Upcodes 3, Accord 2, Lightdash 2, Pharos 2, Nango 2, Paragon 1.
- **The page says so to a seeker.** Raw `GET https://skipwait.me/explore/elevenlabs` (200, `<title>How to get a referral at ElevenLabs</title>`) carries "Jobs at ElevenLabs No jobs were returned by these checked careers sources." and "Source 1: ashby careers source"; `/explore/abbyy` the same with "greenhouse careers source". None of the 55 is in `GET https://skipwait.me/sitemap-pages.xml` (457 `<loc>` entries).
- **Every one applies with the org name in display case.** All 55 have `provider: "ashby"` and a lowercase `boardToken` (`elevenlabs`, `deepgram`, `accord`, `astro-mechanica`, …); their catalog jobs apply on `https://jobs.ashbyhq.com/<OrgName>/<uuid>` whose first path segment equals the token only case-insensitively — 55/55 case-insensitive, 0/55 exact: `https://jobs.ashbyhq.com/ElevenLabs/777342d9-9256-4227-8aaa-8bd8e4b6a08b`, `https://jobs.ashbyhq.com/Accord/5f8bd5d9-c96d-4861-bca0-fa1549baf5a9`.
- **Code on main `bc3ca7e19b`.** `server/companySeoSources.ts:159` `boardUrlsFor` for ashby returns `https://jobs.ashbyhq.com/${t}` (the lowercase token); `:178-181` `withinBoard` compares `apply.pathname.startsWith(`${base}/`)` case-sensitively; `:243-246` `evidenceFromBoard` drops a job that is neither `withinDomain` nor on the board path; `:389-390` `readDirectory` passes the stored catalog jobs to it. `shared/companySeo.ts:205-218` repeats `withinDomain`/`withinBoard`, `:297-299` the same check in the document schema (a fix must widen both or snapshot validation rejects the ready evidence). Every Ashby job fails `withinBoard` (`/ElevenLabs/…` does not start with `/elevenlabs/`) and its host `jobs.ashbyhq.com` is not the company domain, so the document is empty.
- **Why a test never caught it.** `server/companySeoSources.test.ts:10` and `:195` use a lowercase apply path (`https://job-boards.greenhouse.io/cedarlabs/jobs/${index}`) for its greenhouse fixtures; no fixture applies on an Ashby display-case path. `shared/companySeo.test.ts` has no ashby apply-path fixture either.
- **Not covered** (29 Dec 2026, origin/main `bc3ca7e19b`; `docs/plans/rows/` (1,828 rows), `docs/decisions/` and every open pull request's changed files checked): no row and no open pull request names the Ashby display-case path or an empty Ashby company page. `COMPANY-phenom-jobs-empty` (D-1279, done) named phenom only; `COMPANY-workday-seo-source` (D-1291, done) added the Workday locale segment; open PR #6430 touches `server/companySeoSources.ts` (withdrawing Workday and phenom reads) but not `withinBoard`.

## What to build (`owns`)

`server/companySeoSources.ts`, `server/companySeoSources.test.ts`, `shared/companySeo.ts`, `shared/companySeo.test.ts`, this packet and its row file.

- **`server/companySeoSources.ts` — `withinBoard`:** when `provider === "ashby"`, compare the board path (the org segment after `jobs.ashbyhq.com`) case-insensitively: an apply URL whose origin is the board's origin and whose first path segment equals the token case-insensitively (and has a path under it) is on the board. Keep the exact-case rule for every other provider and keep the same-origin requirement. No suffix match and no caller-supplied host.
- **`shared/companySeo.ts` — `withinBoard`:** the same Ashby rule in the document schema; the snapshot/document validation must accept an Ashby apply URL in the org's display case.
- **Red-first tests:**
  - `server/companySeoSources.test.ts`: an ashby board token `elevenlabs` with a job applying on `https://jobs.ashbyhq.com/ElevenLabs/777342d9-9256-4227-8aaa-8bd8e4b6a08b` yields `state: "ready"` with that job and `total` = open jobs (fails on main `bc3ca7e19b`); a job on `https://jobs.ashbyhq.com/OtherOrg/<uuid>` and one on `https://jobs.ashbyhq.com.evil.test/ElevenLabs/<uuid>` are still dropped; a non-ashby provider keeps today's exact-case rule (`/ElevenLabs/...` on a greenhouse board is still dropped); every existing `evidenceFromBoard` test stays green.
  - `shared/companySeo.test.ts`: a ready document whose Ashby apply URL is on `https://jobs.ashbyhq.com/ElevenLabs/<uuid>` for token `elevenlabs` parses; one on another org's path or host is still rejected; existing cases stay green.
- **Not in scope:** no change to which jobs are read, the catalog, the response schema, UI copy, the sitemap logic, other providers, or any server, API shape, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change.

## 10/10 precheck (D-437)

- **Truth (D-153):** the page lists exactly the jobs the catalog already holds and `/api/companies/<slug>/jobs` already returns; no new job is read or invented.
- **Any reader, any device:** `/explore/<slug>` at 390 and 1280, a search-engine crawler, and the sitemap all get the catalog's own jobs for these 55 boards once the document is `ready` and indexable.
- **Containment:** the rule stays on the board's own origin and org path; another org's path on `jobs.ashbyhq.com` and lookalike hosts stay dropped.
- **No secret, price, private surface or employer claim** is added; no sample or invented count.

## Acceptance

- Red-first pins fail before the change (a display-case Ashby apply path yields `empty`/schema rejection) and pass after; `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, `pnpm vitest run server/companySeoSources.test.ts shared/companySeo.test.ts` and the required CI on the exact head merged with main pass (D-082).
- Live readback after release: `GET /api/company-seo/directory/elevenlabs` → `state: "ready"`, `total` = ElevenLabs' open jobs, `jobs` non-empty, `sources` `ashby-1`; `/explore/elevenlabs` shows the jobs list (not "No jobs were returned by these checked careers sources."); the same for a second board such as `accord` or `deepgram`; `/sitemap-pages.xml` includes them; `GET /api/company-seo/directory/pinterest` is unchanged by this row.
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking change.

## Sources

- Live reads 29 Dec 2026 (14:40–15:15 UTC): `GET https://skipwait.me/api/companies` (875 companies), `GET /api/company-seo/directory/<slug>` for all 875, `GET /api/companies/<slug>/jobs` (paged to the end for the 78), `GET /api/jobs/results?q=elevenlabs`, raw `GET /explore/elevenlabs`, `/explore/abbyy`, `/sitemap-pages.xml`.
- Code on main `bc3ca7e19b`: `server/companySeoSources.ts:158-159,175,178-188,198,236,243-246,342,389-390`; `shared/companySeo.ts:205-218,225,289-299`; `server/companySeoSources.test.ts:10,34-44,186-192,195`; `shared/companySeo.test.ts:27,281-282`.
- Related decisions and rows: D-15000, D-1279, D-1277, D-1291, D-430, D-452, D-437, D-153, D-434, D-200, D-085, D-515; rows COMPANY-phenom-jobs-empty, COMPANY-workday-seo-source.

## Status

- COMPANY-ashby-apply-path-case: registered — Claude Sonnet 4.5 · b607 — 2026-12-29 — branch docs/ceo-review-company-greenhouse-custom-domain-jobs-20261229; decision D-15000.
- COMPANY-ashby-apply-path-case: in progress — Claude Sonnet 4.5 · b607 — 2026-12-29 — branch agent/queue/company-ashby-apply-path-case.
