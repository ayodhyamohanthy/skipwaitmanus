# Distribution, channels and markets — dated baseline (MEASURE-distribution-channels-markets, D-1252)

Measured 2026-12-25 against `https://skipwait.me` with the read-only script
`node scripts/measureDistribution.mjs --date=2026-12-25 --markdown` (public GETs only; no
account, admin session, spend or post). Every claim carries the six fields the owner's
measurement rule requires: metric, our value, the comparable's value, the source, the date
and the sample. A zero is stated as zero; a domain that cannot be measured is recorded as
**unmeasured** with the missing input named.

## Named comparables

The comparison set is named, not ad hoc (owner's measurement rule): the top three in the
category by traffic and the top three by product quality, each with the figure's source.
A peer figure quoted from someone else's benchmark is a lead, not a measurement, until it is
reproduced on our own instrument.

| Set | Comparable | Figure | Source |
|---|---|---|---|
| Traffic (top three in the category) | indeed.com | rank 1 | Similarweb Top Jobs and Career Websites Ranking (ranked by traffic and engagement), https://www.similarweb.com/top-websites/jobs-and-career/, accessed 2026-12-25 |
| Traffic (top three in the category) | hh.ru | rank 2 | Similarweb Top Jobs and Career Websites Ranking, https://www.similarweb.com/top-websites/jobs-and-career/, accessed 2026-12-25 |
| Traffic (top three in the category) | computrabajo.com | rank 3 | Similarweb Top Jobs and Career Websites Ranking, https://www.similarweb.com/top-websites/jobs-and-career/, accessed 2026-12-25 |
| Product quality (top three by interview rate) | Google Jobs | 9.0% interview rate | Huntr board ranking (26 boards, 1.28M tracked applications, Oct 2024–Sep 2026), https://huntr.co/research/best-job-boards, cited in `docs/DESIGN-BENCHMARK-AUDIT.md` |
| Product quality (top three by interview rate) | GovernmentJobs | 7.3% interview rate | Huntr board ranking, https://huntr.co/research/best-job-boards, cited in `docs/DESIGN-BENCHMARK-AUDIT.md` |
| Product quality (top three by interview rate) | Company career pages | 5.0% interview rate | Huntr board ranking, https://huntr.co/research/best-job-boards, cited in `docs/DESIGN-BENCHMARK-AUDIT.md` |

## Distribution

| Metric | Our value | Comparable | Source | Date | Sample |
|---|---|---|---|---|---|
| Sitemap page URLs | 224 | — | https://skipwait.me/sitemap-pages.xml | 2026-12-25 | sitemap XML, 224 `<loc>` entries |
| Sitemap job URLs | 50,000 (cap) | — | https://skipwait.me/sitemap-jobs.xml | 2026-12-25 | sitemap XML, 50,000 `<loc>` entries; `JOB_SITEMAP_MAX_URLS = 50_000` caps the file while the catalog holds 51,557 jobs |
| Directory companies listed | 875 | — | https://skipwait.me/api/companies | 2026-12-25 | GET `/api/companies` JSON, 875 companies |
| Jobs in public catalog | 51,557 | — | https://skipwait.me/api/jobs/results | 2026-12-25 | GET `/api/jobs/results` JSON, `total=51557` |
| Indexed pages on google | **unmeasured** | — | no public index-count API for google | 2026-12-25 | missing input: search-engine index count API (Google Search Console / Bing Webmaster) not available to a read-only public script; pass `--index-counts <file>` |
| Indexed pages on bing | **unmeasured** | — | no public index-count API for bing | 2026-12-25 | missing input: search-engine index count API (Google Search Console / Bing Webmaster) not available to a read-only public script; pass `--index-counts <file>` |
| Indexed pages on duckduckgo | **unmeasured** | — | no public index-count API for duckduckgo | 2026-12-25 | missing input: search-engine index count API (Google Search Console / Bing Webmaster) not available to a read-only public script; pass `--index-counts <file>` |
| Live launch/directory listings | **unmeasured** | — | no live-listing inventory | 2026-12-25 | missing input: a live-listing inventory/verification; the drafts in `docs/skipwait-launch-submission-drafts-2026-08-21.md` are drafts, not live listings (a submission never published is a zero, not an attempt) |
| Live brand profiles | **unmeasured** | — | no public brand-profile list endpoint | 2026-12-25 | missing input: a brand-profile inventory (LinkedIn, Glassdoor, etc.) with live/post status |
| Share of AI answers naming us | **unmeasured** | — | no AI-answer sampling instrument | 2026-12-25 | missing input: a fixed query set and an AI-answer sampling run |

## Channels

| Metric | Our value | Comparable | Source | Date | Sample |
|---|---|---|---|---|---|
| Signups by channel | **unmeasured** | — | GET `/api/admin/signup-attribution` (admin session required) | 2026-12-25 | missing input: admin signup-attribution read requires an admin session; pass `--admin-read <file>` with the `/api/admin/signup-attribution` response |
| Referrer verifications by channel | **unmeasured** | — | GET `/api/admin/signup-attribution` (admin session required) | 2026-12-25 | missing input: the admin signup-attribution read carries signups by channel only; no per-channel referrer-verification attribution exists yet |
| Cost per channel | **unmeasured** | — | no channel cost ledger | 2026-12-25 | missing input: a per-channel cost ledger; free channels are counted as zero cost, not unmeasured, once the channel list is measured |

The channel list named in `docs/GROWTH_STRATEGY.md` (AI assistants and search; communities and
referral DMs; the product's own share moments; the founder's one-to-one outreach) has no
measured reach, signup or referrer-verification number on this date. A channel with no
attribution is recorded as **unattributed**, never credited to whoever wants it.

## Markets

Per named geography, never "global". Jobs covered is the public catalog total for the named
place (`GET /api/jobs/results?location=<market>`); signups, verified referrers and indexed
pages per market have no public read and are recorded as **unmeasured** with the missing input
named.

| Market | Jobs covered | Signups | Verified referrers | Indexed pages |
|---|---|---|---|---|
| India | 8,500 | **unmeasured** | **unmeasured** | **unmeasured** |
| United States | 17,393 | **unmeasured** | **unmeasured** | **unmeasured** |
| United Kingdom | 1,626 | **unmeasured** | **unmeasured** | **unmeasured** |
| Germany | 2,315 | **unmeasured** | **unmeasured** | **unmeasured** |
| Canada | 1,466 | **unmeasured** | **unmeasured** | **unmeasured** |
| Australia | 314 | **unmeasured** | **unmeasured** | **unmeasured** |
| Singapore | 843 | **unmeasured** | **unmeasured** | **unmeasured** |
| United Arab Emirates | 129 | **unmeasured** | **unmeasured** | **unmeasured** |

- Jobs covered source: `https://skipwait.me/api/jobs/results?location=<market>`, date
  2026-12-25, sample: GET JSON `total` for the named place.
- Signups per market missing input: per-market signup split requires an admin read; pass
  `--admin-read <file>` with a `markets` array.
- Verified referrers per market missing input: per-market verified-referrer split requires an
  admin read; pass `--admin-read <file>` with a `markets` array.
- Indexed pages per market missing input: search-engine index counts are not split by market
  in any public API.

## Stated zeros

No measured metric was zero on 2026-12-25. The script states a zero as zero (`status: "zero"`,
`ourValue: 0`) rather than omitting it or calling it fine; `scripts/measureDistribution.test.ts`
pins that rule, including a zero market total.

## What is unmeasured, and what would measure it

| Domain | Missing input |
|---|---|
| Indexed pages per search engine | Google Search Console / Bing Webmaster index-count API (or a supplied `--index-counts` file) |
| Live launch/directory listings | a live-listing inventory/verification |
| Live brand profiles | a brand-profile inventory with live/post status |
| Share of AI answers naming us | a fixed query set and an AI-answer sampling run |
| Signups by channel | an admin session for `GET /api/admin/signup-attribution` (or a supplied `--admin-read` file) |
| Referrer verifications by channel | per-channel referrer-verification attribution (not in the admin signup-attribution read) |
| Cost per channel | a per-channel cost ledger (free channels count as zero cost) |
| Signups and verified referrers per market | an admin read with a per-market split |
| Indexed pages per market | a per-market index-count API |

## Reproduce

```bash
node scripts/measureDistribution.mjs --date=2026-12-25 --markdown
node scripts/measureDistribution.mjs --date=2026-12-25 --index-counts=<file> --admin-read=<file> --markdown
```

The script is read-only: public GETs only, no credentials, no writes. Every metric carries
domain, metric, our value, comparable value, source, date, sample and status; a failed public
read is recorded as unmeasured with the failure named, never as zero.
