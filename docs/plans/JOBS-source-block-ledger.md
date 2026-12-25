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

| Tenant | Source id | Measured |
| --- | --- | --- |
| Coursera | 45 | board answers no roles (employer merged its listing); source marked dead 25 Dec |
| Deel | 53 | board answers no roles; source marked dead 25 Dec |
| Infinite | 592 | board answers no roles; source marked dead 25 Dec |

These three were changed from failing to dead through `POST /api/admin/job-sources/:id/status` and the action returned
`{"changed":true,"from":"failing"}` for each. At the time the action stored a status only, which is why this ledger
exists. It now takes an optional reason and writes it to `lastFailure` (#5500), so the three rows can carry their reason
as soon as someone sends it; until then the reason above lives here and nowhere else.

## Earned, for contrast

| Tenant | Source id | Evidence |
| --- | --- | --- |
| Bosch | 776 | `GET /api/companies/bosch/jobs` answers `source: {provider: smartrecruiters, boardToken: BoschGroup, evidenceUrl: https://jobs.bosch.com/en/, status: verified}`, `completeness: "complete"`, `syncedAt: 2026-12-25T04:31:43Z`, apply links on `jobs.smartrecruiters.com`. The endpoint serves 50 postings a page with a `nextCursor`, which is the public route's page size and not the read's size: `?cursor=50` returns 50 different postings, and the SmartRecruiters API behind it honours `limit=100` with non-overlapping offsets at `totalFound 4344`, so the board is read whole through the 45-page override. |
