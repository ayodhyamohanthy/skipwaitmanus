# SEARCH-worldwide-gaps: universal search reaches every company (D-423)

Owner, Nov 30 2026 ("i told Search for your company should be universal should search for worldwide companies right", then "yes" to the recommended fixes). D-360 and D-363 already say one box takes any company, job title, description or job link, that searching a company returns its jobs careers-page style, and that a seeker can send a request to a company with no referrer yet, which waits free until the first verified referrer there can see it. This packet closes the three gaps a live check found on Nov 30 2026 (live web `24416fdd9`, API `233e505da`).

## Evidence (live `GET /api/search?q=` and `/api/companies/search?q=`)

- Works: company names worldwide (Siemens, Zalando, Tata Steel, Grab, Shopify, Mercado Libre all return their official domain from Wikidata); job titles ("data analyst" returns catalog jobs); websites whose domain equals the Wikidata official site (`siemens.com`, `grab.com`, a Shopify careers link).
- Gap 1: `zalando.com` returns nothing, because Wikidata's official site is `zalando.de` and `server/search.ts` keeps only candidates whose domain matches the typed host exactly.
- Gap 2: a discovered (not-in-directory) company shows no jobs; picking it opens a confirmation that says "No referral door at <Company> yet, so this pick can't start an ask by itself" and asks the seeker to paste a job link (`client/src/pages/Explore.tsx`, `client/src/pages/explore/discoveryHandoff.ts`: the handoff is display-only and never binds a company).
- Gap 3: so a seeker cannot send the D-363 waiting request to most companies in the world without first finding a job link, and the request still needs a company the directory holds.

## Rows (each lands on its own; switches start off where behaviour changes)

### SEARCH-website-brand-match (Tier 2)
In the company-website branch of `runUniversalSearch` (`server/search.ts`), when no discovered candidate's domain matches the typed host, keep the candidates whose registrable label equals the host's label (`zalando.com` and `zalando.de` share `zalando`), Wikidata order, at most one. Use the existing `tldts` public-suffix parser so compound country suffixes and subdomains do not become brand names. The exact-domain rule still wins when it matches; the directory owner still wins over discovery. Focused regressions in `server/search.website.test.ts` cover country-domain match, exact match preferred, no match keeps the empty answer, a different label never matches, degraded discovery unchanged, and no brand inference for job links; existing `server/search.test.ts` remains unchanged. No client, schema, money or sign-in change.

The same label is a search suggestion, not evidence of common ownership or a verified work-email domain. The fallback changes no directory mapping, job-link employer resolution or referral delivery rule. Different businesses may share a label across country domains; returning only the first source-ranked official candidate bounds the suggestion without treating it as identity proof.

Local proof, November 30: the three country-domain regression inputs (`zalando.com`, `www.zalando.co.uk`, `careers.zalando.com`) initially returned no candidate. With the fallback, a real local `GET /api/search?q=zalando.com` using live Wikidata discovery returned HTTP 200, `kind: "company-website"`, `discoveryState: "ok"`, and exactly the official `zalando.de` candidate (`public, max-age=30`). The directory in this isolated smoke was empty; no database or provider writes occurred. Required CI and canonical release acceptance are separate from that local HTTP proof.

Focused validation: `pnpm vitest run server/search.website.test.ts server/search.test.ts --maxWorkers=1` passed 37 tests in two files. `pnpm check`, `pnpm build`, the scope check, all 495 registry rows, design-token audit, migration lint and deploy-trigger coverage passed. The first combined validation exhausted its command deadline during typecheck after the tests; the standalone `pnpm check` then passed. No local full-suite or canonical deployment pass is claimed.

### SEARCH-worldwide-company-jobs (Tier 2, switch `DISCOVERED_JOBS_ENABLED`, off)
A discovered company lists its open jobs careers-page style. From the official domain, detect a public, keyless job board (Greenhouse, Lever, Ashby, SmartRecruiters; Workday only where a public JSON endpoint exists), read its listings, cache them (same TTL and budget pattern as `server/companyDiscovery.ts`), rate limit per client and per host, and show them on the discovered-company card with "Apply on the careers site". No board found: say so plainly ("No listed jobs we can read yet") and keep the request path. Free sources only (D-031, D-204); no scraping that a site's terms forbid; never invent a job. New server module and route with Zod-validated provider responses, a client component mounted in the discovered card, tests for each provider parser, the cache, failure and the empty state. Captures at 1280 and 390.

**As built (D-424, owner's additions the same day: every job, LinkedIn-style filters).**
- `GET /api/discovered-companies/jobs?name=&domain=` (`server/discoveredJobsRoutes.ts`; 404 while the switch is off) with optional `q`, `posted` (day/week/month), `location`, `workMode`, `level` (1-10), `function` and `offset`. It answers one page of 50 matches, `matched`, `total`, facet counts for each filter and `state`: `listed` (a board proved it is the company's), `none` (every board answered, none is the company's) or `degraded` (a board failed or timed out; never cached, never shown as none). Contract: `shared/discoveredJobs.ts`. 30 requests a client a minute.
- SEARCH-worldwide-open-request: takeover — Cline GPT-6 · c22e — 2026-12-01 — branch `agent/queue/search-worldwide-open-request`; latest main merged, implementation not started; tests, end-to-end flow, required CI and sandbox QA unverified.
- `server/discoveredCompanyJobs.ts` tries at most three slugs (the official domain's label, then the name as one word and hyphenated) on Greenhouse, Ashby and Lever (plus Lever EU for the first slug), 12 s deadline, four lookups at once, settled answers cached 6 h for at most 100 companies, every job held up to 2,000. Ownership rule: the board's own website (or Greenhouse job links) on the official domain, or its own company name under the domain-label slug; a namesake board under another slug is never shown. `server/discoveredJobBoards.ts` reads the boards and their evidence (Greenhouse board name; Ashby and Lever hosted pages' own name and website) through the guarded fetch (`fetchGuardedText` added to `server/jobSources/fetch.ts`), with Lever's one-second crawl delay. `server/discoveredJobsPage.ts` filters, counts and pages. Level and function use the catalog's `assignJobLevel` and `classifyJobFunction`.
- SmartRecruiters is not read: `api.smartrecruiters.com/robots.txt` disallows every crawler but LinkedIn's. Workday and in-house systems (Google, Zalando, Grab on Nov 30) answer "No listed jobs we can read yet" with a link to the company's site.
- `client/src/pages/explore/DiscoveredCompanyJobs.tsx`, mounted by `client/src/pages/Explore.tsx` in place of the search results while a discovered company is picked: heading "Jobs at <Company>", the board and its total, keyword box and five filter menus with counts, "Showing N of M jobs", each job with location, work mode, level, team, posted date, "No referrers yet" and "Apply on the careers site", "Load more jobs". While the pick stands the black commit waits with a reason instead of opening another company's keyword match.
- Proof: `server/discoveredCompanyJobs.test.ts` (26), `client/src/pages/explore/discoveredCompanyJobs.test.tsx` (9); live reads on Nov 30: Airbnb 195 jobs (Greenhouse), Palantir 298 (Lever), Notion 175 (Ashby); captures in `design/goal-ui/captures/search-worldwide-jobs/` (local build with the switch flipped locally only).
- Release: set `DISCOVERED_JOBS_ENABLED` to true in `shared/discoveredJobs.ts` on the owner's word; nothing else changes.

### SEARCH-worldwide-open-request (Tier 1, switch `DISCOVERED_REQUEST_ENABLED`; release D-431)
A seeker can send a waiting request to a discovered company. On send, the server re-runs discovery for the pick's official domain (never trusting the client), adds the company to the directory as a server-owned row with that domain and no referrer, then the existing D-363 path applies unchanged: no charge until a verified referrer there can see the request (D-034), delivered when the first one can, reconfirmation after 30 days (D-411). The pick card's copy states the action and the cost plainly and drops "referral door". Guardrails: identity is the official domain (no entity without one), one directory row per domain (unique, race-safe), rate limits on additions, an admin view of auto-added companies, and no public claim that the company takes part (D-176, D-323). Tests: add-once under concurrency, forged client domain refused, no ledger row at send, delivery when a referrer verifies at that domain, copy. QA on the D-393 sandbox before the switch flips.

Execution contract (D-423; checked through D-424): `shared/companies.ts` owns the default-off switch and strict name/domain lookup; the existing referral POST admits the picked company only after sign-in, body/key and owned-resume validation. Discovery must prove the exact official domain; a brand/country-label search suggestion is never ownership proof. Existing listed ownership wins; hidden records stay hidden. Missing descriptors remain empty rather than invented, and official-domain reads do not widen work-email verification.

Admission uses existing tables only: one transaction for the directory row, unique primary domain and `company_referral.company_discovered_added` audit. A user-row lock serializes a durable five-new-companies-per-hour limit; domain replays do not spend it. A losing unique-domain race rolls back before rereading the winner. Administrators see the most recent 100 additions through the gated `/api/admin/companies/discovered` view on `/admin`.

`/explore` carries the pick to `/ask`; no directory mutation occurs before Send. A job link is optional only on this gated path. Sign-in retains the pick, optional link and reasons. The creator stores an explicit open-company request with no fabricated posting URL, using the existing classifier fallback when no job is selected. It reuses the existing wallet, ownership, privacy, delivery and reconfirmation transactions. If coverage becomes available before send, it refuses before spend and links the real company page for explicit price review; it never silently charges a request composed as waiting. No migration, dependency, new legal copy or production activation.

Integration targets extend the original row to the actual request boundary, job-context resolver, `/ask`/prefill/body builder, existing admin overview and focused behavioral/real-MySQL journeys. The release remains separate: D-393 sandbox QA before an owner-approved switch flip.

The separate `SEARCH-worldwide-request-release` branch now sets the source switch true under D-431, preserving verified-domain admission, free waiting and rollback to false. Its sandbox CI, canonical 1280/390 captures and 24-hour Sentry acceptance are recorded in `SEARCH-every-company.md`; implementation evidence below is not that release proof.

### Local verification (December 1, GPT-6.1 Sol · 55b4)

- Two focused Vitest runs cover 400 distinct tests in 22 files: admission/quotas/rollback and admin guards, request boundary, creator waiting/delivery, existing directory/discovery/own-employer and the composer/prefill/quote/pinned-work/job paths. The first run exposed missing MySQL-generated timestamps in the deliberately default-free in-memory fixture; after materializing those schema fields, creation/replay spent zero and verified enrollment produced one keyed debit, unchanged on retry. No production behavior was weakened.
- Actual React controls were exercised at 1280×900 and 390×664 with the switch forced on by a throwaway local Vite transform and fictional auth/API fixtures: pick → optional-link `/ask` → Send → waiting confirmation, plus the real admin additions component in its existing frame. Both viewports had no horizontal overflow or page errors. [Captures](../../design/goal-ui/captures/search-worldwide-request/) retain form, saved and admin states. The temporary preview files/service were removed; source switch remains false. This is UI fixture proof, not a production request or database/provider acceptance.
- Design-token audit, migration lint and deploy-trigger coverage passed; all 507 registry rows validated, and Playwright discovered the new real-MySQL race/quota/delivery journey. No local MySQL/Docker executable was available, so that journey's execution remains unverified pending required CI. No sandbox activation or real payment was attempted.
- `pnpm check` and `pnpm build` passed on the integrated implementation with the switch off. The first typecheck rejected iterating a `Set` under the repository's existing compilation target; the document check now deduplicates while iterating the original array, without changing compiler settings. Build warnings about optional local env values, existing vendor annotations/JSON import attributes and chunk sizes remain warnings, not a failed build. Required CI and real-MySQL execution are not yet claimed.

### CI repair (December 1, GPT-6.1 Sol · 9f4f)

CI [46521028317](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/46521028317)
reproduced two simultaneous additions succeeding with room for only one. The
admission audit uses MySQL `TIMESTAMP(0)`; fractional app timestamps can round
into the next second and fall outside the next transaction's `createdAt <= now`
quota read. Admission now floors its app timestamp to the declared precision
before any write or quota comparison. A deterministic regression models MySQL
rounding between the fifth addition and the sixth attempt; the existing real-MySQL
concurrent-quota and waiting/delivery journey remains unchanged.

The already goal-styled, default-off admin additions component is registered in
both existing import-boundary contracts and the coverage map. No boundary rule,
negative control, UI behavior, schema, feature switch or release gate is weakened.
The current-main system map retains both the admission and bonus rows.

On the composed main `ba77c9397`, six focused suites pass 116 tests, including
the new timestamp-rounding regression, existing admission and request/delivery
controls, both goal import boundaries and the admin list's behavioral states.
`pnpm check`, production build, design-token audit, migration lint and deploy
trigger coverage pass. No local Docker/MySQL executable is available; the
unchanged real-MySQL journey must pass required CI before landing. This repair
changes no rendered UI, so the prior component captures remain its UI evidence,
not a new canonical acceptance claim.

Required [CI 46545160285](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/46545160285)
passes on repair `6bcf9d6f08`: typecheck, production build, all three unit shards
and the aggregate, plus 68 real-server/MySQL journeys. The unchanged
`e2e/discovered-request.e2e.ts` now passes its same-domain race, concurrent quota,
free waiting/replay and once-only first-visibility debit assertions. Migration
application/replay also passed. Protected current-main integration and canonical
release verification remain separate; admission stays off.

## Not changed
Prices, money rules, the login rule, employer resolution for job links of directory companies, and legal text.

## Status
- SEARCH-worldwide-gaps: registered by Claude Code · cb1d, 2026-11-30 (D-423); nothing built yet.
- SEARCH-website-brand-match: in progress — GPT-6.1 Sol · 68ab — 2026-11-30 — branch `agent/queue/search-website-brand-match`, official claim `19cb516eb`; brand fallback, 37 tests, typecheck, build and live-source local HTTP smoke passed; protected CI and canonical release unverified.
- SEARCH-worldwide-company-jobs: done — be444fd41 — Claude Code · c9d4, 2026-11-30: built dark behind DISCOVERED_JOBS_ENABLED (every job, LinkedIn-style filters, D-424); unverified until the owner's release word flips the switch and a live check runs.
- SEARCH-worldwide-open-request: CI green — GPT-6.1 Sol · 9f4f — 2026-12-01 — [PR #1823](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/1823), repair `6bcf9d6f08`, [required CI](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/46545160285), 68 MySQL journeys and 116 local focused tests pass; current-main landing/release acceptance pending; switch off.
