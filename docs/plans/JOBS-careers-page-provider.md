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
