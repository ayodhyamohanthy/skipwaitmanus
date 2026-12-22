# SEARCH-jobs-workday

Status: `done` — retired 22 Dec 2026 by D-1096 under D-469 (Workday is not read; the reader stays on main dark with no tenant admitted; reopen only on new evidence recorded as a new decision).

## What

Read Workday career sites through their own unauthenticated JSON search endpoint, so the India slice of the catalog
stops being thin: Accenture alone has 94 India-located design postings readable over plain HTTP, and five zero-job
employers in the directory (Bank of America, Citi, Target, Visa, Workday) plus Expedia are on the same provider.

## The API, measured 22 Dec 2026

`POST https://accenture.wd103.myworkdayjobs.com/wday/cxs/accenture/AccentureCareers/jobs` with
`{"appliedFacets":{},"limit":20,"offset":N,"searchText":"<term>"}` returns
`{"total":<int>,"jobPostings":[{title, externalPath, postedOn, bulletFields:[reqId, location]}]}`.

Two traps: `total` is a 2000 cap on the whole board rather than a match count, and it is unreliable after the first page
(an empty search at offset 20 reported 0 while returning 20 postings). So the reader pages until a page comes back
short and never stops on `total`.

## The rate limit

The host sits behind Cloudflare and limits a short window per client: six pages at 06:23 were fine, seven in a row
earned the first 429 at 07:01, and single spaced requests still succeeded in between. So the reader holds at least 3s
between requests to one host, spends at most 6 pages per host per read, and reports `budget_exhausted` rather than a
truncated list when the budget runs out.

## Order of work

1. Accenture end to end: the count against the portal, the seeker page, and a posting opening through to Accenture's
   own page with its title and India location from the posting page's JSON-LD (measured: "Product Designer",
   2026-12-11, India, "Bengaluru, BDC10A", req id 14969243).
2. The five zero-job Workday employers already in the directory, each with its own robots read before admission.
3. Expedia last, with its site name read from its own careers page - "search" works on its host and "External" returns
   nothing, so the site is never guessed.

## Acceptance

Nothing is done until the acceptance run passes. A throttled probe is not a failed acceptance and it is not a pass.

## Ruling (D-1096)

Retired under D-469 (22 Dec 2026): Workday job boards are not read by any endpoint, crawler or proxy, and the measured
endpoint is not the new evidence D-469 (4) requires (Workday publishing terms or a documented feed that permits
automated reading, recorded as a new decision). The block report `96e724bba` stands: PR #4548 is superseded by merged
PR #4570 (`5a53adf04`), the reader is on main with `ADMITTED_WORKDAY_TARGETS = []`, and Cloudflare answers
`429 cf-mitigated: challenge` to the Node client (D-452 (4) forbids evading). Do not merge PR #4548. No runtime,
switch, schema, migration, price, money, login, identity, privacy, legal or ranking-order change.
