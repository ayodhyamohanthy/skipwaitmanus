# SEARCH-every-company: every company, its careers jobs and a referral request (D-431)

> Read `docs/BRIEF.md` first. Three rows, each claimed through the picker. Builds on D-360, D-363, D-423 and D-424.

## Owner's words (Dec 1 2026)

"company search should work all copanies and their career jobs should reflect and seekers can ask for referrals (cta)", after "i want the first experience to be the best experience not a prototype experience . build", and "you build what we have pending. do as automated as possible".

## Live check that opened this (Dec 1 2026, web `55f7eaab0`)

`GET /api/search?q=<name>` and `GET /api/discovered-companies/jobs?domain=&name=` on skipwait.me:

| Query | Search result | Careers jobs |
|---|---|---|
| Stripe | directory company | 8 (directory catalog) |
| Figma | discovered `figma.com` | 138 (Greenhouse) |
| Notion | **none: read as a job title** | 177 on Ashby when asked by domain (`notion.so`) |
| Rippling | **none: read as a job title** | none (own ATS) |
| Zalando, Postman, Razorpay, Swiggy | discovered | **none** (boards the reader does not support) |

On every discovered company the request button is built but off (`DISCOVERED_REQUEST_ENABLED = false`, merged in #1823 with 68 MySQL journeys).

## Rows

### SEARCH-worldwide-request-release (Tier 1, switch `DISCOVERED_REQUEST_ENABLED`)
The owner's release word is D-431. Do the D-393 sandbox acceptance named in `SEARCH-worldwide-gaps.md`:
- a demo seeker picks a discovered company and sends a request with an optional job link from `/ask`;
- the request waits free (no debit, D-034);
- the company joins the directory only from its verified official domain;
- the admin sees the addition.

Add or extend the e2e journey and take captures at 1280 and 390. Then flip the switch in `shared/companies.ts`, change nothing else, and run the live check plus a 24 h Sentry watch. Rollback: false. Copy stays honest: no referrer yet, the request waits free, and no promise of a referral (D-153, D-323).

### SEARCH-find-every-company (Tier 2)
A company name that is also a word or product (Notion, Rippling, Square, Box) still returns the company. When company discovery finds an exact-name match, show the company alongside any job-title results instead of hiding it behind the job-title reading. Add red-first fixtures for Notion and Rippling, keep the existing classification tests, and run a live check after release. No new source or key (D-031).

### SEARCH-jobs-more-sources (Tier 2)
Read more permitted, keyless careers sources with the D-424 (3) ownership proof (the board must prove it is the company's), the same caps, filters and level/function classifiers, and honest states. Robots and terms were checked Dec 1 2026; re-check each at build time and record it here:

| Source | Status |
|---|---|
| Workable (`apply.workable.com`) | robots allows all |
| Personio tenant feed (`<slug>.jobs.personio.de`) | `Allow: /` |
| BambooHR (`<slug>.bamboohr.com`) | allows all |
| Rippling ATS (`ats.rippling.com`) | disallows only `/internal/` |
| Teamtailor career sites | disallows only app paths |
| Recruitee tenant (`<slug>.recruitee.com`) | no robots; `api.recruitee.com` disallows all and is not used |
| schema.org `JobPosting` on the company's own official careers page | only where that site's robots allow, e.g. `jobs.zalando.com` allows |
| BambooHR (`<slug>.bamboohr.com`) | adapter covered by fixtures, live read disabled: BambooHR terms checked Dec 1 forbid automated copying without permission |

| Workday (`myworkdayjobs.com`) | only if its robots and terms permit; the Dec 1 check did not load |

- SmartRecruiters stays unread (D-424 (4)).
- A board that fails answers "couldn't reach" with a retry.
- A company with no readable source answers "No listed jobs we can read yet" with its careers link.
- Every one of those states still offers the referral request (row above).

## Unchanged
No price, money rule, login rule or legal text changes. Nothing is charged before a referrer can see a request (D-034). Free and keyless sources only (D-031, D-204).

## Status
- Dec 1 2026: registered by Claude Code · 77ec (D-431).
- `SEARCH-jobs-more-sources` implements the bounded feed/structured-data readers and official-link ownership checks; `SEARCH-careers-site-detect` separately owns finding careers links from homepages/sitemaps, broader ATS detection and scheduled refresh. No duplicate discovery path is added here.
