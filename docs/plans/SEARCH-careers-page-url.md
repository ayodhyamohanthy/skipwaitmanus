# SEARCH-careers-page-url: a pasted careers page URL ("https://stripe.com/careers") resolves the company but answers no jobs and a blank results body

| Field | Value |
|---|---|
| Task / tier | `SEARCH-careers-page-url` / Tier 2 |
| Lane / branch | `search-careers-page-url` / `agent/queue/search-careers-page-url` |
| Packet | `docs/plans/SEARCH-careers-page-url.md` |
| Checked | main `7830dd953`, D-819 |
| Depends on | none (shares the search files with the open `JOBS-url-any`, `SEARCH-remote-in-place-query`, D-768) |

## Why

D-363 (2): "A pasted company website (for example a careers or home page URL) resolves to that
company, like a typed company name; it is one more input to the single search box, never a separate
mode." D-768 (`SEARCH-website-search-jobs`) made a root-domain website (`stripe.com`) answer the
company's open jobs like a typed company name. A careers page URL with a path
(`https://stripe.com/careers`) is still classified as a `job-link`, resolves the company, and answers
no job link, no jobs and a blank results body.

Live on 20 Dec 2026 (main `7830dd953`, API `4834fab27`):

| Read | Answer |
|---|---|
| `GET https://skipwait.me/api/search?q=https%3A%2F%2Fstripe.com%2Fcareers&typos=1&locationDetails=1&offset=0` | `kind: "job-link"`, `companies: [stripe]`, `jobs: []`, `total: 0`, `jobLink: null`, `catalogState: "ok"` |
| `GET https://skipwait.me/api/search?q=https%3A%2F%2Fwww.google.com%2Fcareers` | `kind: "job-link"`, `companies: [google]`, `jobs: []`, `total: 0`, `jobLink: null` |
| `GET https://skipwait.me/api/search?q=https%3A%2F%2Fnotion.so%2Fcareers` | `kind: "job-link"`, `companies: [notion]`, `jobs: []`, `total: 0`, `jobLink: null` |
| `GET https://skipwait.me/api/search?q=https%3A%2F%2Fstripe.com%2Fjobs` | `kind: "job-link"`, `companies: [stripe]`, `jobs: []`, `total: 0`, `jobLink: null` |
| `GET https://skipwait.me/api/search?q=https%3A%2F%2Fstripe.com%2Fabout` | `kind: "job-link"`, `companies: [stripe]`, `jobs: []`, `total: 0`, `jobLink: null` |
| `GET https://skipwait.me/api/search?q=stripe.com&offset=0` | `kind: "company-website"`, `companies: [stripe]`, 20 jobs, `total` 725, `nextOffset` 20 (D-768 works) |
| `https://skipwait.me/explore?q=https%3A%2F%2Fstripe.com%2Fcareers` (1280, signed out) | combobox option `Stripe`; no company row, no job list, no "See all jobs", no no-match line — a blank results body |

Source on main `7830dd953`:

- `server/search.ts:52-63` — `classifySearchInput` returns `"job-link"` for any URL with a path, so
  `https://stripe.com/careers` is never read as a company website.
- `server/search.ts` job-link branch — `owner` is resolved with `companyForHost` (`companies:
  [stripe]`), but `jobs` is filled only for an exact catalog match or a permitted board job; a
  careers page URL has neither, so `jobLink` is null and `jobs` is empty.
- `client/src/pages/explore/universalSearch.ts:168` — `noMatch` is false while `companies.length > 0`
  (the resolved Stripe suggestion), so `Explore.tsx` shows no no-match line; `searchSpeaks` is true
  (`suggestions.length > 0`), so `directoryBody` is null; `UniversalSearchResults.tsx` returns null
  while `jobs.length === 0` and `jobLink === null`. The page shows only the combobox option.
- `client/src/pages/explore/UniversalSearchResults.tsx:30-42,81-117` — the D-768 `namedCompany` /
  `rankedQuery` / "See all jobs" handling already covers a `company-website` answer with one resolved
  directory company.

No open row or pull request covers a pasted careers page URL: `SEARCH-website-search-jobs` (D-768) is
the root-domain website; `SEARCH-board-job-link` (D-763) is a permitted board's job URL;
`JOBS-url-any` (D-501 §4.6) reads an exact job, a board job, an own-domain `JobPosting` or a forbidden
host's company, and otherwise says "We couldn't read this link" — it does not answer a company
careers index page with the company's jobs; `SEARCH-company-careers-query` (D-765) is a typed company
name plus "careers"/"jobs" words.

## What to build (`owns`)

- **`server/search.ts`**: in the job-link branch, when the URL is on a directory company's own domain
  (`owner` resolved) and no specific job is found (no exact catalog match, no permitted board job,
  and the posting preview yields no job title/role), answer like a company website: the D-768 reading
  — `kind: "company-website"`, `companies: [owner]`, the company's open jobs with `owner.name` and
  `ownCompanyIds: [owner.id]`, `offset`/`total`/`nextOffset`, `location`/`loc` and `locationDetails`
  ranking, `updatedAt`, `locationResult`/`locationMatch`; keep `discovered`, `discoveryState`,
  `jobLink: null`, `catalogState` and the existing failure handling. A specific job URL the preview
  resolves stays a `job-link`; a URL on a domain with no directory company, a forbidden host, a
  permitted board job URL and every existing fixture stay unchanged.
- **`client/src/pages/explore/universalSearch.ts`**, **`UniversalSearchResults.tsx`** and
  **`Explore.tsx`**: prove the D-768 company-website rendering covers the pasted careers page URL —
  the resolved company row, "Jobs at <Company>", the "See all jobs" link with `q=<Company>` (never
  the URL) and the paged list; change only what the tests show is missing.
- **Tests (red first):** `server/search.test.ts` (`https://stripe.com/careers`,
  `https://www.google.com/careers`, `https://notion.so/careers`, `https://stripe.com/jobs`,
  `https://stripe.com/about` answer the company's jobs like a typed company name; a specific job URL
  the preview resolves stays a job-link; an unknown domain, a forbidden host and a board job URL stay
  unchanged), `client/src/pages/explore/universalSearch.test.tsx` and
  `client/src/pages/explore.test.tsx` (the resolved company row, "Jobs at Stripe" and "See all jobs"
  with `q=Stripe` for a pasted careers page URL).
- **`design/goal-ui/captures/search-careers-page-url/`**: 1280/390 captures of
  `/explore?q=https%3A%2F%2Fstripe.com%2Fcareers` with synthetic fixtures, plus `PROOF.md`.
- **This packet**: Status line and evidence.
- **`docs/plans/assignments.json`**: row state only.

Shares `server/search.ts`, `client/src/pages/explore/universalSearch.ts`,
`UniversalSearchResults.tsx` and `Explore.tsx` with the open `JOBS-url-any`,
`SEARCH-remote-in-place-query`, `SEARCH-leading-place-query`, `SEARCH-employment-type-jobs-query`
and `LOC-typeahead` rows; whoever lands second merges current main and keeps both changes. No schema,
migration, switch, environment key, dependency, price, money, login, identity, privacy, legal or
ranking-order change.

## 10/10 precheck (D-437)

- **Any visitor** pasting a company careers page URL (`https://stripe.com/careers`,
  `https://www.google.com/careers`, `https://notion.so/careers`) sees the resolved company row,
  "Jobs at <Company>" with its open jobs and the "See all jobs" link, the same answer a typed company
  name gives.
- **Truth:** the jobs are the company's own open catalog jobs; no invented job or total; a specific
  job URL the preview resolves stays a job link; an unknown domain stays as today.
- **First page and other inputs unchanged:** root-domain websites (D-768), board job links (D-763),
  exact catalog job links, forbidden hosts, company-name, job-title and text answers stay as today.
- **Failure stays honest:** a failed catalog read keeps `catalogState: "unavailable"` and the
  existing error answers; an invalid query keeps its 400.
- **No new cost or risk:** reuses the D-768 company-website read; no new provider, dependency, table,
  key or paid service.

## Acceptance

- Red-first `server/search.test.ts`, `client/src/pages/explore/universalSearch.test.tsx` and
  `client/src/pages/explore.test.tsx`; affected search and explore suites pass; `pnpm check`,
  design-token audit, migration lint, deploy-trigger check and `pnpm build` pass; required CI green
  on the exact head (D-082).
- After deploy, live `GET https://skipwait.me/api/search?q=https%3A%2F%2Fstripe.com%2Fcareers&offset=0`
  answers `kind: "company-website"`, `companies: [stripe]`, 20 jobs, `total` 725, `nextOffset` 20;
  `/explore?q=https%3A%2F%2Fstripe.com%2Fcareers` shows the Stripe company row, "Jobs at Stripe" and
  "See all jobs" with `q=Stripe`; a specific job URL, `stripe.com`, `q=stripe` and `q=engineering`
  are unchanged.
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy,
  legal or ranking-order change.

## Sources

- Live reads 20 Dec 2026 (main `7830dd953`, API `4834fab27`): `GET /api/search?q=https%3A%2F%2Fstripe.com%2Fcareers`,
  `?q=https%3A%2F%2Fwww.google.com%2Fcareers`, `?q=https%3A%2F%2Fnotion.so%2Fcareers`,
  `?q=https%3A%2F%2Fstripe.com%2Fjobs`, `?q=https%3A%2F%2Fstripe.com%2Fabout`, `?q=stripe.com&offset=0`;
  `https://skipwait.me/explore?q=https%3A%2F%2Fstripe.com%2Fcareers` at 1280 signed out.
- `server/search.ts:52-63` and the job-link branch; `client/src/pages/explore/universalSearch.ts:168`;
  `client/src/pages/explore/UniversalSearchResults.tsx:30-42,81-117`;
  `client/src/pages/Explore.tsx:197-201,325`; `docs/plans/JOBS-global-search.md` §4.6.
- D-363, D-768, D-763, D-501, D-765, D-153, D-437, D-434, D-200, D-085.

## Status

- SEARCH-careers-page-url: in progress — DeepSeek V4.1 Flash 1214 · e3ce — 2026-12-20 — branch agent/queue/search-careers-page-url. Built: `server/search.ts` answers a pasted careers page URL on a directory company's own domain (`https://stripe.com/careers`, `/jobs`, `/about`, `www.google.com/careers`, `notion.so/careers`) like a company website (D-768) when no specific job is found (`!jobLink`, no exact catalog match, no permitted board job, not forbidden, preview not failed): `kind: "company-website"`, `companies: [owner]`, the company's own open jobs with total/nextOffset and location ranking, `jobLink: null`; a specific job URL the posting read resolves stays a `job-link`; unknown domains, forbidden hosts and board job URLs stay unchanged. Client D-768 rendering already covers the `company-website` answer; tests prove the resolved company row, "Jobs at Stripe" and "See all jobs" with `q=Stripe` (never the URL). Focused `server/search.test.ts` + `universalSearch.test.tsx` + `explore.test.tsx` 429/429; `pnpm check`, token audit, migration lint, deploy triggers, `pnpm build` green; full local vitest 26,356 passed / 70 skipped with 7 unrelated flakes (4 macOS script tests + 3 parallel-load tests) passing alone; 2 fictional 1280/390 captures + `results.json` + `PROOF.md` in `design/goal-ui/captures/search-careers-page-url/` (0 overflow, 0 page errors, 0 unmocked routes, See all jobs href `/jobs?q=Stripe`). Live readback after deploy remains.
