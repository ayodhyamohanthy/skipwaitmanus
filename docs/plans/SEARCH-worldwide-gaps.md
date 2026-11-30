# SEARCH-worldwide-gaps: universal search reaches every company (D-423)

Owner, Nov 30 2026 ("i told Search for your company should be universal should search for worldwide companies right", then "yes" to the recommended fixes). D-360 and D-363 already say one box takes any company, job title, description or job link, that searching a company returns its jobs careers-page style, and that a seeker can send a request to a company with no referrer yet, which waits free until the first verified referrer there can see it. This packet closes the three gaps a live check found on Nov 30 2026 (live web `24416fdd9`, API `233e505da`).

## Evidence (live `GET /api/search?q=` and `/api/companies/search?q=`)

- Works: company names worldwide (Siemens, Zalando, Tata Steel, Grab, Shopify, Mercado Libre all return their official domain from Wikidata); job titles ("data analyst" returns catalog jobs); websites whose domain equals the Wikidata official site (`siemens.com`, `grab.com`, a Shopify careers link).
- Gap 1: `zalando.com` returns nothing, because Wikidata's official site is `zalando.de` and `server/search.ts` keeps only candidates whose domain matches the typed host exactly.
- Gap 2: a discovered (not-in-directory) company shows no jobs; picking it opens a confirmation that says "No referral door at <Company> yet, so this pick can't start an ask by itself" and asks the seeker to paste a job link (`client/src/pages/Explore.tsx`, `client/src/pages/explore/discoveryHandoff.ts`: the handoff is display-only and never binds a company).
- Gap 3: so a seeker cannot send the D-363 waiting request to most companies in the world without first finding a job link, and the request still needs a company the directory holds.

## Rows (each lands on its own; switches start off where behaviour changes)

### SEARCH-website-brand-match (Tier 2)
In the website branch of `runUniversalSearch` (`server/search.ts`), when no discovered candidate's domain matches the typed host, keep the candidates whose registrable label equals the host's label (`zalando.com` and `zalando.de` share `zalando`), Wikidata order, at most one. The exact-domain rule still wins when it matches; the directory owner still wins over discovery. Tests in `server/search.test.ts`: country-domain match, exact match preferred, no match keeps the empty answer, a different label never matches, degraded discovery unchanged. No client, schema, money or sign-in change.

### SEARCH-worldwide-company-jobs (Tier 2, switch `DISCOVERED_JOBS_ENABLED`, off)
A discovered company lists its open jobs careers-page style. From the official domain, detect a public, keyless job board (Greenhouse, Lever, Ashby, SmartRecruiters; Workday only where a public JSON endpoint exists), read its listings, cache them (same TTL and budget pattern as `server/companyDiscovery.ts`), rate limit per client and per host, and show them on the discovered-company card with "Apply on the careers site". No board found: say so plainly ("No listed jobs we can read yet") and keep the request path. Free sources only (D-031, D-204); no scraping that a site's terms forbid; never invent a job. New server module and route with Zod-validated provider responses, a client component mounted in the discovered card, tests for each provider parser, the cache, failure and the empty state. Captures at 1280 and 390.

### SEARCH-worldwide-open-request (Tier 1, switch `DISCOVERED_REQUEST_ENABLED`, off)
A seeker can send a waiting request to a discovered company. On send, the server re-runs discovery for the pick's official domain (never trusting the client), adds the company to the directory as a server-owned row with that domain and no referrer, then the existing D-363 path applies unchanged: no charge until a verified referrer there can see the request (D-034), delivered when the first one can, reconfirmation after 30 days (D-411). The pick card's copy states the action and the cost plainly and drops "referral door". Guardrails: identity is the official domain (no entity without one), one directory row per domain (unique, race-safe), rate limits on additions, an admin view of auto-added companies, and no public claim that the company takes part (D-176, D-323). Tests: add-once under concurrency, forged client domain refused, no ledger row at send, delivery when a referrer verifies at that domain, copy. QA on the D-393 sandbox before the switch flips.

## Not changed
Prices, money rules, the login rule, employer resolution for job links of directory companies, and legal text.

## Status
- SEARCH-worldwide-gaps: registered by Claude Code · cb1d, 2026-11-30 (D-423); nothing built yet.
- SEARCH-worldwide-company-jobs: in progress — Claude Code · c9d4 — 2026-11-30 — branch agent/queue/search-worldwide-company-jobs
