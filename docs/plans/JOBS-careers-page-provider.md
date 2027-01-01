# JOBS-careers-page-provider: a listing that needs rendering

Status: todo. Lane `jobs-careers-page-provider`. Owner instruction 01:48, 22 Dec 2026 (relayed by Main):
fold HCLTech, Wipro and SAP into this row instead of building a separate browser client for each.

## What this row is for

The SuccessFactors adapter (D-1033, `server/jobSources/successFactors.ts`) reads a board whose listing is in the
served HTML. Deloitte proved the reader sound and the page was the only obstacle: 25 rows a page, paginated by
`startrow`, stating its own total, 2,487 India roles. Three employers are refused today for the same reason, and the
reason is recorded here rather than in a row that pretends they are covered.

## Acceptance (explicit, because this row carries more than one employer)

A host is **covered** when its listing renders and the catalog serves its roles **with a count compared against the
portal's own total**. Not "a request succeeded", not "some rows came back": the number the portal states, and the
number we serve, side by side.

## The reader is reusable - do not rewrite the parser

The parsing half is not the per-host problem. `parseSuccessFactorsJobs` reads `tr.data-row`, the `a.jobTitle-link`
`href` shape `/job/<Slug>/<JobId>/`, `td.colLocation span.jobLocation` and `span.jobDate`, and it dedupes the desktop
(`hidden-phone`) and mobile (`visible-phone`) copies of a row by posting id. The pagination, the total, the admission
check (`ADMITTED_SUCCESS_FACTORS_HOSTS`, host-keyed, D-1033), the identity clamp and the publication path are shared
too.

**What varies per host is only how the listing is obtained.** A row that rewrites the parser for a new host has taken
the wrong path: add the way in, reuse everything after it.

## The three hosts, each with its measured reason (22 Dec 2026, our bot user agent)

| host | what answers | what it means |
|---|---|---|
| `careers.hcltech.com` | `/jobs.rss` 200, 136,934 bytes of **HTML**, 19 `<item>` blocks that are marketing banners (background image, `<btn>` to YouTube and an offer-verification page), zero postings; `/search/?q=&startrow=0` 200 titled "HCLTech Jobs" with 0 `data-row`, 0 `jobTitle-link`, 0 `/job/` links, 0 `Results` label | client-rendered. robots.txt allows `/search/` and `/job/` and disallows only apply/talent-community/subscribe/reset paths, and it is a SuccessFactors tenant (`hcm55.sapsf.eu`), so admission and provider are right and the page is the obstacle |
| `careers.wipro.com` | `/search/` returns the shell with zero job links; `jobs.rss` returns HTML | client-rendered, same shape |
| SAP | 403 to a plain fetch | not readable at all until a browser-shaped client is used; its total is not even known yet |

## What has to be true before a host is admitted

The rules that already hold for every read stay: listing and posting pages only, no apply, no talent community, no
subscribe, nothing behind a login, no form submission (D-1033), and a host's admission is withdrawn rather than
grandfathered if its robots or terms change.

## Out of scope

- Registering directory rows for these three before their sources work.
- A separate browser client per employer: one rendering path, used by whichever hosts need it, is the point of folding
  them together.

## Ruling (D-1211, 24 Dec 2026): none of the three is read

- **Rendering is ruled out by robots.txt.** Both portals fill the listing from `/services/…`, which both robots.txt files disallow for every agent. A rendered `/search/` would fetch it.
- **The robots-allowed sitemaps exist.** HCLTech lists 13,332 postings and Wipro 6,216. But the employers' own terms forbid reading the sites at all:
  - HCLTech's terms of use forbid "manual or automated software … to 'crawl' or 'spider' any web pages";
  - Wipro's disclaimer forbids copying or republishing "in any form without prior written permission".
- **SAP's postings** (1,596 in its own jobs sitemap) all answer our client with a Cloudflare challenge. We do not defeat bot protection.
- **What changed in code.** `REFUSED_CAREER_HOSTS` and `refusedCareerHost()` in `server/jobSources/sourceAdmission.ts`. `fetchCareersPageJobBoard` refuses `hcltech.com`, `wipro.com` (and every host under them) and `jobs.sap.com` before any request, naming the evidence. Pinned in `server/jobSources/careersPage.test.ts`.
- **What would reopen it.** Written permission from the employer. Asking is the owner's call; it is asked in the board report. The sitemap reader the permission would need is described in D-1211.
- **The careers-site probe** still visits these domains to find a careers link: #5381.

## Status

- JOBS-careers-page-provider: todo — verification re-sync (D-986) — deepseek-v4.1-flash · 27e4 — 2026-12-24 — [PR #5364](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/5364) — against main `41c619ecf` and live web/API `435bda8ee` (`GET /api/health` `commitSha`; `build-info.json` `targetSha`), both containing PR [#4433](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/4433) (merged as `b73125711`, an ancestor of main and of live): the merged PR only registered this packet (+48) and the task row (+21) — two docs files, no runtime file. Passed live (12:33–12:40 UTC): `GET https://skipwait.me/api/companies` returns 875 rows and includes the slugs `hcltech`, `wipro` and `sap`; the packet's three measured reasons still reproduce with `skipwait.me job catalog (+https://skipwait.me/contact)`: `careers.hcltech.com/search/?q=&startrow=0` → 200, 136,959 bytes, `<title>HCLTech Jobs</title>`, 0 `data-row`, 0 `jobTitle-link`, 0 rendered job links (the "Results" matches are JS identifiers `navToSearchResults`/`SearchResultsUnify`, and the one `/job/` string is inside a script); `careers.wipro.com/search/` → 200, 123,191 bytes, `<title>Wipro Limited Jobs</title>`, 0 `data-row`, 0 `jobTitle-link`, 0 `/job/` links; `jobs.sap.com/` → 403, 5,280 bytes, a Cloudflare "Just a moment..." challenge; `careers.hcltech.com` and `careers.wipro.com` robots.txt (200, 252 bytes each) allow `/search/` and `/job/` and disallow only applybutton/talentcommunity/subscribe/services/preapply/error/unsubscribe/reset; `jobs.sap.com` robots.txt allows `/` except search/query paths and lists its sitemap. Failed live: the acceptance — no host is covered: `GET https://skipwait.me/api/companies/<hcltech|wipro|sap>/jobs` answers `{"jobs":[],"source":null,"completeness":"unavailable"}` and `GET https://skipwait.me/api/company-seo/directory/<slug>` answers `state: "empty"`, `total: 0`, `jobs: []`, `sources: []` for all three, so the catalog serves 0 roles and there is no portal total to compare; main has no rendering reader for `careers_page` and `ADMITTED_SUCCESS_FACTORS_HOSTS` is only `southasiacareers.deloitte.com`, so the listing-render leg is unbuilt. Row stays `todo` with the rendering leg open: fold HCLTech, Wipro and SAP into `careers_page` with one rendering path, host-keyed admission, and a catalog role count against each portal's own total. D-1209 carrier move (2026-12-24): the row's `branch` is now `agent/queue/jobs-careers-page-provider-20261224` so the picker does not hand this verification out again; no other row owns the rendering leg — it is this row's own build — so `dependsOn` stays empty and the row is not waiting on the owner or a held release. No runtime, server, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy or legal-text change.
- JOBS-careers-page-provider: done — Claude Code · db76 — 2026-12-24 — ruled by D-1211. No host can be covered within its own terms or bot protection. The refusal is enforced before any request and pinned by 21 new tests. careersPage, sourceAdmission, successFactors and careerSources tests pass 76/76; `tsc --noEmit` is clean. Reopens only on an employer's written permission (an owner question).
