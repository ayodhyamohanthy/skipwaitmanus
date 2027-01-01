# Job-source block ledger

JOBS-source-block-ledger (owner, 25 Dec 2026): "one line per tenant saying which of the four reasons applies … a coverage map
someone can read without rediscovering it." Every row here was measured on 25 Dec 2026 against the live endpoint named, not
inferred from a status column. When a board is asked about again, read this first.

The four reasons, and what each one means for what we do next:

- **Board gone** — the employer publishes no roles at that board any more. The source is marked dead and nothing retries it.
- **Challenge-gated for our client** — the board is real and answers 200 with postings to other clients, but Cloudflare
  challenges our node/undici read. No admission change fixes it; see the decision below.
- **Unreachable by anyone** — an interactive challenge or a hard block stands in front of the whole site. No reader of ours can pass it.
- **Served empty** — the page loads 200 and carries no postings to parse. A reader cannot tell an empty board from a wrong URL.

## Challenge-gated for our client

| Tenant | Target | Measured | Our client | curl, same UA |
| --- | --- | --- | --- | --- |
| Barclays | `barclays.wd3.myworkdayjobs.com/External_Career_Site_Barclays` | 4 of 4 attempts 429 `cf-mitigated: challenge` | blocked | 200, total 409, first "VP, Technology & Operations Executive Re…" |
| BrowserStack | `browserstack.wd3.myworkdayjobs.com/External` | 4 of 4 attempts 429 `cf-mitigated: challenge` | blocked | 200, total 19, first "Account Manager - Commercial Sales" |
| Nvidia | `nvidia.wd5.myworkdayjobs.com/NVIDIAExternalCareerSite` | 429 twice, then 200 total 2000 twice | passes about half the time | 200, total 2000 |

The request in each case was the reader's own: `POST /wday/cxs/<tenant>/<site>/jobs`, `accept: application/json`,
`user-agent: skipwait.me job catalog (+https://skipwait.me/contact)`, body
`{"appliedFacets":{},"limit":20,"offset":0,"searchText":""}`, no redirects, 20 s timeout, from node's `fetch` (undici, the
client the server uses).

The discriminator is the client fingerprint (TLS/HTTP2), not a header: node fetch with a Chrome user-agent got the same
429/challenge, and curl with our own skipwait user-agent got 200. Their admissions stay — the tokens are right, and a
header change would not have helped anyway.

**Decision (owner, 25 Dec 2026):** we do not make our client look like something it is not to get past a challenge. A
fingerprint spoof would work today and would be the wrong thing to build: it evades a control the host put there on purpose
and breaks whenever Cloudflare changes. The honest options are to accept the gap, or to read these boards through a browser
at low frequency; the second is a separate decision, not taken. No row exists for any of the three — the create itself was
refused — which is the clean state.

## Unreachable by anyone

| Tenant | Target | Measured |
| --- | --- | --- |
| SAP | `jobs.sap.com` (SuccessFactors) | 403 with `cf-mitigated: challenge` and `<title>Just a moment...</title>` on both our user-agent and a Chrome one — an interactive challenge in front of the whole site |

## Served empty

| Tenant | Target | Measured |
| --- | --- | --- |
| HCLTech | `careers.hcltech.com` (SuccessFactors) | 200, 136 KB of page shell, zero postings to parse — `invalid_payload`, not a throttle and not a missing page |

## Board gone

| Tenant | Source id | Board | Measured 25 Dec 2026 | Row |
| --- | --- | --- | --- | --- |
| Coursera | 45 | greenhouse/`coursera` | `GET /api/companies/coursera/jobs` 500 while the row was dead; board answers 404 | dead, reason in `lastFailure` |
| Deel | 53 | ashby/`deel` | `GET /api/companies/deel/jobs` 500 while the row was dead; board answers 404 Not Found | dead, reason in `lastFailure` |
| Infinite | 592 | ashby/`infinite` | `GET /api/companies/infinite/jobs` 500 while the row was dead; board answers 404 Not Found | dead, reason in `lastFailure`; **still served 3 stale postings** (published 2025-06 to 2026-10, `completeness: partial`, synced 24 Dec 13:00Z) |

Each row is written through `POST /api/admin/job-sources/:id/status` with `{"status":"dead","reason":"…"}`; the action
answers `{"changed":true,"from":"…"}` and the reason lands in `lastFailure`, the column the reader's own failure strings
use (#5500).

Three things this taught, all of them defects rather than notes:

- **A dead mark was overwritten.** Three rows marked dead at 09:0x read back as `failing` at 11:22 carrying the reader's
  own `lasting: http_error (status 404)`. The sweep had selected them before the mark landed and its failure write won.
  The mark is now a write a background pass cannot undo: `markFetchFailed` and `noteFetchFailure` return early on a
  locked row that is `dead` (OPS-dead-source-holds), so the two writers cannot race to a different answer.
- **A dead row answered its company's public page with a 500.** `dead` was added to the row, the admin route and the
  migration, and left out of `jobSourceStatusSchema`, which is the shape the PUBLIC response serialises: the route read
  the row, built the body, and failed its own parse, so `coursera`, `deel` and `infinite` answered 500 on their job
  pages. The lesson is a rule: an enum that can be set must be checked against every schema that serialises it, not only
  the ones that store it.
- **Dead stopped the reads but did not close the rows a board already had.** Infinite still advertised three postings
  for a board that answers 404, and the absence-by-pass machinery cannot retire them because it only runs on a read and
  a dead row is never read. The mark now carries the consequence: marking a source dead closes the postings it
  published, and a dead source serves none even before they are closed (OPS-dead-source-retire). That distinction -
  between a status and a consequence - is the sentence worth keeping.

## Earned, for contrast

| Tenant | Source id | Evidence |
| --- | --- | --- |
| Bosch | 776 | `GET /api/companies/bosch/jobs` answers `source: {provider: smartrecruiters, boardToken: BoschGroup, evidenceUrl: https://jobs.bosch.com/en/, status: verified}`, `completeness: "complete"`, `syncedAt: 2026-12-25T04:31:43Z`, apply links on `jobs.smartrecruiters.com`. The endpoint serves 50 postings a page with a `nextCursor`, which is the public route's page size and not the read's size: `?cursor=50` returns 50 different postings, and the SmartRecruiters API behind it honours `limit=100` with non-overlapping offsets at `totalFound 4344`, so the board is read whole through the 45-page override. |
