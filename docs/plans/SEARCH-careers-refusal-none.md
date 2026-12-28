# SEARCH-careers-refusal-none: a careers site that answers 403 to our crawler (Meta's robots-listed sitemap, Uber's careers link) keeps the company's board lookup degraded forever, so its public door answers 503 on every visit

| Field | Value |
|---|---|
| Task / tier | `SEARCH-careers-refusal-none` / Tier 2 |
| Lane / branch | `search-careers-refusal-none` / `agent/queue/search-careers-refusal-none` |
| Depends on | none |
| Tracked issue | none (measured live on 21 Dec 2026; D-500, D-452 (4), D-834, D-430) |
| Checked | main `73a547c5d`, live API `d9d5eb90d`, live web `1bec87b3a`, 21 Dec 2026; D-974 |

## Why

D-452 (4) and D-500: a host that answers 429 or 403 is left alone for an hour and never retried
around, and a page a company's site refuses our crawler with (401, 403, 451; or 404 and 410) is
"nothing to read here", not a failed read. `server/jobSources/officialCareers.ts:8`
`REFUSED_OR_MISSING = new Set([401, 403, 404, 410, 451])` with `nothingToReadHere` (`:15-18`)
already implements that ruling, and `server/careersSite.ts` already settles `none` when `robots.txt`
refuses our crawler (existing test `server/careersSite.test.ts:238-249`).

`server/careersSite.ts:116-118` `transientRead` still treats `http_error` 403 as transient:

```
const transientRead = (result: GuardedFetchFailure) =>
  result.reason === "network_error" || result.reason === "over_cap"
  || (result.reason === "http_error" && (result.status === undefined || result.status >= 500 || result.status === 429 || result.status === 403));
```

Every `read()` in `detectCareersSite` sets `transient = true` for such a read (`:181`), `:264`
turns that into `state: "degraded"` when no careers page or board was found, and a degraded check
is never remembered (`:318`; `server/discoveredCompanyJobs.ts:166`), so every door visit runs the
full detection again. After the first 403 `backoffIo` (`:73-96`) puts the host on a one-hour
backoff and its `refusedNow` answers the same synthetic 403 with no request, which `transientRead`
still calls transient. `lookupDiscoveredCompanyJobs` (`server/discoveredCompanyJobs.ts:251-253`)
then answers `state: "degraded"`, and `server/companySeoSources.ts:274` maps that to
`{ status: "unavailable", reason: "read_failed" }`: the public door answers 503 with the
"We couldn't reach ... just now ... Try again" copy (`shared/companySeoHtml.ts:61-63`, D-834)
instead of the honest empty state "We can't read <Company>'s job list yet. Its jobs may be on its
own careers site." (`:64`). Since `SEARCH-top-employer-first` (D-797) sends a "Meta" search to
Meta Platforms (meta.com) first, that top-employer door is the one a seeker opens.

Live reads, 21 Dec 2026 (API `d9d5eb90da9d8a0d5356e5fbb7339b7af5721f92`, web
`1bec87b3a29da86596e3085d0322b3ff0c1e2241`, main `73a547c5d`):

| Read | Answer |
|---|---|
| `GET https://skipwait.me/api/careers-site?name=Meta%20Platforms&domain=meta.com` | `{"company":{"name":"Meta Platforms","domain":"meta.com"},"careersUrl":null,"checkedAt":null}` (degraded, not settled) |
| `GET https://skipwait.me/api/discovered-companies/jobs?name=Meta%20Platforms&domain=meta.com` | `state: "degraded"`, `source: null`, `jobs: []`, `total: 0` |
| `GET https://skipwait.me/api/company-seo/worldwide/meta.com` | 503, `state: "unavailable"`, `indexable: false`, `checkedAt: null`, `sources: []` |
| `GET https://skipwait.me/companies/meta.com` | 503; server HTML "We couldn’t reach Meta Platforms’s careers board just now, so we can’t say yet which jobs it lists." |
| `GET https://skipwait.me/api/careers-site?name=Uber&domain=uber.com` | `{"company":{"name":"Uber","domain":"uber.com"},"careersUrl":null,"checkedAt":null}` |
| `GET https://skipwait.me/api/company-seo/worldwide/uber.com` | 503, `state: "unavailable"`, `checkedAt: null` |
| `GET https://skipwait.me/companies/uber.com` | 503; server HTML "We couldn’t reach Uber’s careers board just now, so we can’t say yet which jobs it lists." |

Reproduced with the repository's own detector on main `73a547c5d` (`detectCareersSite` with a
logging wrapper around `careerIo`, real public reads, no fixtures):

| Company | `detectCareersSite` | Reads that set `transient = true` |
|---|---|---|
| `meta.com` | `state: "degraded"`, `careersUrl: null`, `board: null` (8.7 s) | `https://www.meta.com/sitemap/www_meta_com_sitemap.xml.gz` (the robots.txt sitemap) → `http_error 403`; `meta.com/careers` → 301 → `www.meta.com/careers` → 301 → `www.metacareers.com/...` is `redirect_refused` (nothing to read since D-834); `www.meta.com/jobs/` → 404 |
| `uber.com` | `state: "degraded"`, `careersUrl: null`, `board: null` | `https://jobs.uber.com/en/` (the homepage's careers link) → `http_error 403`; `https://www.uber.com/sitemap.xml` → ok |

`D-834`'s `SEARCH-careers-redirect-none` kept 403 transient in `transientRead`. This finding
supersedes that one clause for 403, matching `nothingToReadHere` and D-452 (4).

Source on main `73a547c5d`:

- `server/careersSite.ts:116-118` `transientRead`; `:181` `if (transientRead(page)) transient = true`;
  `:264` `const state = found ? ... : transient ? "degraded" : "none"`; `:318`
  `if (site.state !== "degraded") remember(...)`; `:73-96` `backoffIo`.
- `server/jobSources/officialCareers.ts:8,15-18` `REFUSED_OR_MISSING` and `nothingToReadHere`.
- `server/discoveredCompanyJobs.ts:166,251-253` degraded is never cached and makes `unsure` true.
- `server/companySeoSources.ts:274-275` degraded → `unavailable` `read_failed`; `none` → `noBoard` → `empty`.
- `shared/companySeoHtml.ts:61-64` unavailable and empty door copy.

## Steps

1. In `server/careersSite.ts` `transientRead` (`:116-118`), stop treating `http_error` 403 as
   transient: keep `network_error`, `over_cap`, status `undefined`, status `>= 500` and status `429`
   transient. Keep `backoffIo`'s one-hour host backoff after a 403/429 unchanged (no request is made
   to a blocked host). Do not edit `nothingToReadHere`, the same-site redirect following or any
   other caller.
2. Red-first tests in `server/careersSite.test.ts` (the `world(pages)` fixture at `:18-36`):
   - a homepage that answers, no careers page, and a `robots.txt`-listed sitemap that answers 403
     answers `state: "none"` (not `degraded`) — the Meta case — and `lookupDiscoveredCompanyJobs`
     with `careersSite: true` answers `state: "none"`, not `"degraded"`;
   - a homepage whose careers link answers 403 answers `state: "none"` — the Uber case;
   - a 500, a 429 and `network_error` still answer `state: "degraded"`;
   - the existing `robots.txt` 403 test (`:238-249`) and host backoff test (`:303-313`) keep passing.
3. Live readback after deploy (record in the row report):
   - `GET /api/careers-site?name=Meta%20Platforms&domain=meta.com` answers a non-null `checkedAt`
     with `careersUrl: null`;
   - `GET /api/discovered-companies/jobs?name=Meta%20Platforms&domain=meta.com` answers
     `state: "none"`;
   - `GET /api/company-seo/worldwide/meta.com` answers 200 `state: "empty"`;
   - `GET /companies/meta.com` answers 200 with "We can’t read Meta Platforms’ job list yet. Its
     jobs may be on its own careers site.";
   - the same five reads for `Uber` / `uber.com`.

## Acceptance

- The new red-first tests fail before the predicate change and pass after; `server/careersSite.test.ts`,
  `server/discoveredCompanyJobs.test.ts` and the other careers-site suites pass; `pnpm check` and
  `pnpm build` pass; required CI is green on the exact head (D-082/D-370).
- The live readback above is recorded in the row report.
- No schema, migration, switch, environment key, dependency, provider, price, money, login,
  identity, privacy, legal or ranking-order change; no new source is read and no blocked host is
  retried around (D-452 (4) holds).

## 10/10 precheck (D-437)

- **Any seeker on desktop or phone** searching Meta or Uber opens that company's door and gets the
  honest empty screen with the Request a referral CTA and the official website link, not a
  repeating "couldn't reach … just now, Try again" 503.
- **Truth:** the page no longer promises a retry that cannot succeed; it says the job list cannot be
  read yet and its jobs may be on the company's own careers site (D-153).
- **Unchanged:** 429, 5xx, timeouts and over-cap reads still answer degraded and are not cached; a
  host that refused us is still left alone for an hour; every found careers page or board keeps its
  current answer.
- **Free, reversible, no side effects:** in-memory classification only; no new fetch, field, route
  or dependency; rollback is the predicate itself.

## Status

- SEARCH-careers-refusal-none: done — 2290fe0ff — DeepSeek V4.1 Flash · a9d5 — 2026-12-21 — branch agent/queue/search-careers-refusal-none. Built: `server/careersSite.ts` `transientRead` drops the HTTP 403 clause (keeps `network_error`, `over_cap`, status undefined, >= 500 and 429 transient); `backoffIo`'s one-hour host backoff is unchanged and no blocked host is retried around.
- Evidence: red-first tests in `server/careersSite.test.ts` (robots.txt-listed sitemap 403 settles `none` and `lookupDiscoveredCompanyJobs` answers `none`; careers-link 403 settles `none`; 500/429/network_error still `degraded`; 2 failed before the change and 3 controls passed), and the superseded D-834 403 expectation in `server/careersSite.release.test.ts` updated to D-991 (403 `none` and remembered; 429 still `degraded`, uncached through the one-hour host backoff). Related suites (`careersSite*`, `discoveredCompanyJobs*`, `companySeoSources`, `companySeoService`, `companySeoRoutes`) 11 files / 275 tests pass; `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass on the branch merged with main `6d2f2a349`. Live readback unverified until the deploy completes.
