# COMPANY-seo-expired-named: an expired company SEO publication drops the page from the index silently

**Registration only · 1 Jan 2027 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999920270101172500.md) · `agent/queue/company-seo-expired-named` · no dependencies. Implementation needs a separate assignment.

**Human:** a seeker who finds a company through search lands on its `/explore/<slug>` page. When the stored publication behind that page has passed its `validUntil`, the page is still served (HTTP 200, marked stale) but carries `noindex,follow` and is dropped from the sitemap until a refresh succeeds. Today the refresh job reports only an item-failure count and the sitemap log only an omitted count — nothing names the company — and an already-expired copy waits its place in the ordinary due order. The operator should be able to see which company lapsed, and a lapsed copy should be retried first.

## Evidence (1 Jan 2027; origin/main `a97fbd5a4e3dc362efecf212774e2517617be030`; code, tests and issue #7913 read)

- **Issue #7913 (open, 1 Jan 2027, unlabelled), live on build `19993d3475`:** `GET /api/company-seo/directory/crowdstrike` answered `{"state":"ready","indexable":false,"total":120,"presence":"none","sources":1,"generatedAt":"2027-01-01T04:30:03.888Z","validUntil":"2027-01-01T06:47:03.000Z"}` — expired for 2h35m at read time (09:21-09:22 UTC), the same pair on a second read two minutes later; `/explore/crowdstrike` served `<meta name="robots" content="noindex,follow">` (HTTP 200), was absent from `sitemap-pages.xml` and from the 287 sitemap company slugs; 12 of 12 other sampled companies had `validUntil` 15:00Z-15:18Z, generated within the previous fifteen minutes. Of 899 companies in `/api/companies`, 766 were `ready` with `indexable:true` and at least one job, 132 `empty`/`unavailable`, and crowdstrike the only `ready` row with `indexable:false`. The issue also records an audit constraint: these pages must not be bulk-fetched at high concurrency (a 12-way sweep measured the thin-shell fallback; 20 URLs at 2 at a time returned `index,follow` for 18).
- **Why the page is noindex.** `server/companySeoService.ts:110-116` `documentFromSnapshot` sets `indexable: !stale && snapshot.payload.state === "ready"` and adds `listingsStale: true` when stale; `currentSnapshot` (`:262-275`) returns the stored snapshot with `stale: read.status === "expired"` inside the 24h `COMPANY_SEO_STALE_MAX_AGE_MS` bound (`shared/companySeo.ts:29`, COMPANY-seo-stale-copy, owner 27 Dec 2026, `:16-29`). An expired publication is therefore served as `state:"ready"`, `listingsStale:true`, `indexable:false`.
- **The refresher reports counts, not identities.** `server/companySeoRefresh.ts:138,154,158,162` counts `itemFailures` and returns `{ processed, failed: 0, itemFailures, ...(firstError === undefined ? {} : { firstError }) }` — `firstError` is one error object, never a domain. A failed or skipped identity keeps its earlier evidence and its reservation moves it behind older work (`:7-10`), and `orderRefreshQueue` (`:88-96`) ranks the 200-row candidate window (`:40`) by live request demand then oldest `updatedAt` (`server/companySeoStore.ts:180-189,267-269`).
- **The sitemap logs only a count.** `server/sitemapRoutes.ts:269-281` takes only current, indexable, directory-visible publications and logs `[sitemap] company SEO omitted ${omitted} of ${publications.length} publication(s) as expired or invalid` (`:281`).
- **A place for names already exists.** `JobRunOutput.notes` (`server/scheduledJobRunner.ts:20-22`, D-707, `jobRunNotes` `:61-66`: at most 20 lines of 300 characters) is recorded by `server/scheduledJobsRoutes.ts:164-165` as a `scheduled_job.run_notes` activity row, readable in the admin activity and jobs readbacks. `company-seo-refresh` publishes no notes today.
- **Capacity changed, visibility did not.** SEO-company-capacity (owner, 1 Jan 2027; merged as #7991, `8fd3b357cc`) raised `COMPANY_SEO_REFRESH_BATCH` to 180 with a 25-minute lease so the 899-company directory fits one six-hour validity window (`server/companySeoRefresh.ts:19-41`; `server/scheduledJobRegistry.ts:275-281`). It did not change the queue order, the run output or the sitemap log.
- **Not covered** (1 Jan 2027; `docs/plans/rows/`, `docs/decisions/` and open pull request changed files checked): no row, decision or open PR names #7913 or names expired company SEO identities. Distinct done rows: `SEO-company-stuck-backoff` (per-domain backoff in `companySeoService.ts`), `P0-company-seo-still-current`, `P0-company-seo-directory-cache`, `COMPANY-presence-freshness`, `SEO-company-backend`, `JOBS-seo-refresh-demand`, `SEO-company-edge`. Open PR #7072 touches `server/companySeoService.ts`, `server/companySeoSources.ts` and `shared/companySeo.ts`, not the owned files.

## What to build (`owns`)

`server/companySeoRefresh.ts`, `server/companySeoRefresh.test.ts`, `server/companySeoStore.ts`, `server/companySeoStore.test.ts`, this packet and its row file.

- **`server/companySeoStore.ts` — `listRefreshExpired(limit, nowMs)`**: add an optional adapter scan `scanRefreshExpired(now: Date, limit: number)` over rows with `expiresAt <= now` ordered `expiresAt ASC, domain COLLATE ascii_bin ASC`, limit bounded 1..25 (a `COMPANY_SEO_REFRESH_EXPIRED_MAX` constant), skipping corrupt rows the same way `listRefreshDue` does, and validating inputs before any adapter access. The MySQL adapter implements it beside `scanRefreshCandidates` (`:267-269`) with the same `selection`.
- **`server/companySeoRefresh.ts` — expired first**: read `listRefreshExpired` (when the store provides it, so existing fakes keep working), put those domains at the front of the batch (deduplicated against the demand-ranked candidates, which fill the remaining slots of the 180), and refresh them first. A copy that has already lapsed is then re-attempted every run until it is current again, whatever its reservation time.
- **`server/companySeoRefresh.ts` — name the identities in `notes`**: record each domain's result in `one()` and return `notes` (D-707 bounds: at most 20 lines of 300 characters) naming (a) domains whose stored publication is still expired at the end of the run (`expired: <domain> ...`) and (b) domains that failed this run with their result or error class (`failed: <domain> (<result>) ...`); a clean run emits no notes. `processed`, `failed`, `itemFailures` and the scheduler verdict keep their meaning.
- **Red-first pins**: `server/companySeoRefresh.test.ts` — expired domains run before due candidates even with a recent `updatedAt`, dedupe against the candidate list, respect the 180 cap, and notes name the expired and failing domains while a clean run returns none; `server/companySeoStore.test.ts` — `listRefreshExpired` selects only `expiresAt <= now`, skips corrupt rows, rejects out-of-range limits and sanitizes adapter failures; existing off-switch, demand-order, hidden/alias, deferred and capacity tests stay green.
- **This packet** and its row file.

**Not in scope:** `server/companySeoService.ts`, `server/companySeoSources.ts`, `shared/companySeo.ts`, `server/sitemapRoutes.ts`, the public JSON shape or copy, the sitemap, the admin UI, the hourly schedule and 25-minute lease, API shape, schema, migration, switch, environment key, dependency, price, money rule, login rule, identity, privacy, legal text, ranking order or new copy.

## Red-first check (fails before the change)

Before the change the refresh has no expired-first read and returns no `notes`, so the expired-before-due pin and the notes pins fail; the store has no `listRefreshExpired`, so its pins fail. After the change they pass, and the existing batch, concurrency, off-switch, hidden/alias, deferred and demand tests stay green.

## 10/10 precheck (D-437)

- **Any operator and any seeker:** a seeker who lands on a company page keeps it indexable as soon as a refresh succeeds; an operator reading the admin jobs/activity record sees which company's publication is expired or failing instead of a bare count.
- **Truth (D-153):** the notes name the actual expired or failed domain from the same store and refresh result the page uses; a clean run says nothing.
- **Privacy and fairness:** notes carry only public company domains and a bounded result class, no email, person or secret; public payloads, indexability rules and ranking are unchanged.
- **No new cost or risk:** one bounded indexed store read (at most 25 rows) and a bounded notes array per hourly run; no schema, migration, switch, dependency or new route.

## Acceptance

- Red-first pins fail before the change and pass after; `server/companySeoRefresh.test.ts`, `server/companySeoStore.test.ts`, `server/companySeoRefreshDemand.test.ts` and `server/scheduledJobsContract.test.ts` are green; `pnpm check` and required CI on the exact head pass (D-082).
- An expired publication's domain is scheduled ahead of due candidates and re-attempted every run until it is current; the run notes name expired and failing domains, bounded, and a clean run emits none; the store's expired read is bounded and skips corrupt rows.
- No change to the public JSON shape or copy, the sitemap, the admin UI, the hourly schedule and lease, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal text or ranking order.

## Sources

- Code on origin/main `a97fbd5a4e3dc362efecf212774e2517617be030`: `server/companySeoService.ts:110-116,262-275`; `server/companySeoRefresh.ts:7-10,19-41,88-96,138,154,158,162`; `server/companySeoStore.ts:60-62,161-189,236,267-269`; `server/sitemapRoutes.ts:269-281`; `shared/companySeo.ts:16-29`; `server/scheduledJobRegistry.ts:275-281`; `server/scheduledJobRunner.ts:20-22,61-66`; `server/scheduledJobsRoutes.ts:164-165`.
- Issue: #7913 (live reads and scope measurement).
- Tests: `server/companySeoRefresh.test.ts` (`:42-146`), `server/companySeoRefreshDemand.test.ts`, `server/companySeoStore.test.ts` (`:187-241`).
- Decisions: D-999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999920270101172500, D-153, D-437, D-434, D-200, D-707, D-430, D-537, D-452 (8), D-085.

## Status

- COMPANY-seo-expired-named: todo — registered by CEO review (D-085) on origin/main `a97fbd5a4e3dc362efecf212774e2517617be030`, 1 Jan 2027; packet and row only, no runtime change yet.
- COMPANY-seo-expired-named: in progress — DeepSeek · d399 — 2027-01-02 — branch agent/queue/company-seo-expired-named
