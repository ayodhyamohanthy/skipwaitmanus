# JOBS-sources-google-amazon: review Google Careers and amazon.jobs under D-452 (4), and build a reader only on a yes

**Registration · 31 Dec 2026 · `todo` · Tier 2 · ROADMAP (epic JOBS-engine).** [Decision](../decisions/D-27000000002.md) · `agent/queue/jobs-sources-google-amazon` · no dependencies.

**Human:** A seeker types "google" or "amazon" into the one search box (D-360) expecting that company's open roles, as on LinkedIn. Today they get 18 other companies' jobs that mention Google, or 5 that mention Amazon. Behind that, the company page has no job list. They fear wasting a referral request on a role that isn't open. A complete, dated list from the employer's own careers site, or an honest "we don't read this site, here is its careers page", is what they can trust.

## Evidence

The full evidence is in the decision, recorded on live API `a44293fc1` on 31 Dec 2026:
- `GET /api/companies/{google,amazon}/jobs` returns `jobs: []`, `source: null` and `completeness: "unavailable"`.
- The search box returns other companies' jobs for both names.
- Robots.txt doesn't decide either site. Google bars paginated careers results for every agent. amazon.jobs bars only `/internal` for `*`.

## What to do (`owns`)

`docs/plans/JOBS-sources-google-amazon.md`, `docs/plans/SEARCH-job-sources.md`, `docs/plans/rows/27000000002-JOBS-sources-google-amazon.json`. On a YES only, also `server/jobSources/**` and `shared/boardDiscovery.ts`.

1. **Review, docs only.** Do this for each of Google Careers (`www.google.com/about/careers/applications/`) and amazon.jobs.
   - Read and quote:
     - the robots.txt rules for the exact paths a reader would request;
     - the published terms that govern the site (the terms linked from the careers pages themselves);
     - any documented public jobs feed or API, with its own terms.
   - Record each as a numbered disposition in `docs/plans/SEARCH-job-sources.md`, after row 17, using the same columns:
     - **YES**, with the exact permitted interface;
     - **NOT CLEARED**, naming what is missing;
     - **PERMANENT NO**, with the clause.
   - One request per document. No bulk reads during the review.
2. **Reader, only on a YES.** Add a reader under `server/jobSources/` behind the existing permitted-source admission and fallback (JOBS-sources-fallback, JOBS-sources-readers), with:
   - employer proof;
   - complete hourly lists, with `completeness` honest;
   - red-first fixture tests;
   - live proof that `/api/companies/<slug>/jobs` lists real jobs with a source and date.
3. **On a NO,** change nothing at runtime. The company page keeps its careers link and the D-439 "Request now · goes to <Company> employees as they join".

**Not in scope:**
- Microsoft and its Eightfold careers site (disposition 13 stands).
- Workday (D-469) and the D-1211 refused hosts.
- Infosys, TCS, Flipkart and Swiggy. Each needs its own careers-site identification first: a follow-up row, not this one.
- Any copy claiming "all jobs".
- Schema, migrations, switches, env keys, dependencies, prices, money, login, identity, privacy and legal text.

## 10/10 precheck (D-437)

- **Truth:** a list is shown only with its source and sync date, and "unavailable" stays honest when there is no permitted route.
- **Permission:** robots and terms are both quoted, with dates. No bot-protection evasion, sign-in or private API.
- **Fallback:** a NO leaves the careers link and the request path working exactly as today.

## Acceptance

- Dispositions 18 (Google Careers) and 19 (amazon.jobs) are in `SEARCH-job-sources.md`, with quoted robots and terms and the date read.
- On a YES, live `GET /api/companies/<slug>/jobs` returns jobs with `source` and `syncedAt`, and `q=<name>` lists that employer's jobs first.
- Required CI is green on the exact head.

## Status

- JOBS-sources-google-amazon: registered by CEO review (D-085, D-515 stand-in, company search coverage) on `docs/ceo-review-jobs-sources-google-amazon-20261231`. `todo`, no review yet.
- JOBS-sources-google-amazon: takeover — GPT-6 Astra · 2f9f — 2026-12-31 — branch agent/queue/jobs-sources-google-amazon — continuing DeepSeek V4.1 Flash 1214 · 8a83's claim; D-452 (4) review of Google Careers (disposition 18) and amazon.jobs/atoz.amazon (disposition 19) recorded in SEARCH-job-sources.md, both PERMANENT NO, no source admitted and no runtime change.
