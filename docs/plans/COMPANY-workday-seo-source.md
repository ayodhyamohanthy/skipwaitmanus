# COMPANY-workday-seo-source: Workday employers' company pages say SkipWait does not read their careers site while the catalogue lists their jobs

**Registration only · 27 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-1291.md) · `agent/queue/company-workday-seo-source` · no dependencies. Implementation needs a separate assignment.

**Human:** A seeker opens `/explore/salesforce` (or `/explore/genpact`, `/explore/postman`, `/explore/expedia`) to see the company's open roles and ask for a referral. The page tells them "We don't read Salesforce's careers site yet, so we can't say which jobs are open." — while the same page lists the catalogue's 1,162 published Salesforce jobs below it. The first statement is false: SkipWait reads the Salesforce Workday board and the catalogue holds its jobs.

## Evidence (26 Dec 2026 19:00Z / 27 Dec 00:30 IST; main `c45dcb571`, live API `922e42d76`)

Public reads:

- **The company SEO document is unavailable for every admitted Workday employer.** `GET https://skipwait.me/api/company-seo/directory/salesforce` → `state: "unavailable"`, `reason: "unsupported_source"`, `jobs: []`, `sources: []`, `checkedAt: null`, `total: null`, `presence: "none"`; `generatedAt`/`validUntil` move on every call (18:45:31Z, 18:49:57Z, 18:50:57Z …), so this is a regenerated failure rather than a stale document. Same result for `genpact`, `postman` and `expedia`. Controls in the same read: `cisco` → `state: "ready"`, 50 jobs, `total: 1210`; `stripe` → `ready`, 50 jobs, `total: 707`.
- **The catalogue holds the jobs and reports the Workday source verified.** `GET https://skipwait.me/api/companies/salesforce/jobs` → 200, 50 jobs, `completeness: "complete"`, `boardCoverage.published: 1162`, `source: {provider: "workday", boardToken: "salesforce.wd12.myworkdayjobs.com/External_Career_Site", status: "verified"}`; the first posting's `applyUrl` is `https://salesforce.wd12.myworkdayjobs.com/en-US/External_Career_Site/job/Taiwan---Remote/Manager--Tableau_JR371573-1`. Same read on `genpact` → `published: 2001`; `postman` and `expedia` → 50 jobs, `completeness: "complete"`, provider `workday`.
- **The page says two contradictory things to a seeker.** Raw `GET https://skipwait.me/explore/salesforce` carries `data-company-seo-state="unavailable"` and the edge copy "We couldn't reach Salesforce's careers board just now, so we can't say yet which jobs it lists." with no job links. The rendered page (browser DOM, signed out, 27 Dec 00:50 IST) shows the "Jobs at Salesforce" region from the company SEO document carrying status "We don't read Salesforce's careers site yet, so we can't say which jobs are open." with "Request this company" (`/invite`) and "Open Salesforce's website"; below it a second "Jobs at Salesforce" region renders "Request now · goes to Salesforce employees as they join", "Engineering (280)", "9 jobs loaded" and a careers-site jobs list (for example "Manager, Technical Consulting" → `https://salesforce.wd12.myworkdayjobs.com/en-US/External_Career_Site/job/India---Bangalore/Manager--Technical-Consulting_JR359325`).

Code read on main `c45dcb571`:

- **`SAFE_TOKEN` blocks every real Workday board token before the Workday branch can read it.** `server/companySeoSources.ts:83` — `const SAFE_TOKEN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,119}$/;`; `:90` runs `if (!SAFE_TOKEN.test(token)) return [];` before the provider switch. The `case "workday"` at `:111-115` splits a `host/site` token (for example `salesforce.wd12.myworkdayjobs.com/External_Career_Site`) and advertises itself as "already checked by SAFE_TOKEN above", but the slash fails `SAFE_TOKEN`, so `boardUrlsFor("workday", <real token>)` returns `[]`. `readDirectory` (`:288`) then gets `boardUrls.length === 0` and answers `{status: "unavailable", reason: "unsupported_source"}`.
- **Every admitted Workday company carries a `host/site` token.** `shared/jobSourceSeed.ts:38-77` seeds four `provider: "workday"`, `status: "verified"` sources: expedia (`expedia.wd108.myworkdayjobs.com/search`), genpact (`genpact.wd108.myworkdayjobs.com/External_Careers`), salesforce (`salesforce.wd12.myworkdayjobs.com/External_Career_Site`), postman (`postman.wd108.myworkdayjobs.com/careers`).
- **Workday posting links carry a locale segment, so the path containment check drops them.** `server/jobSources/workday.ts:127-131` — `workdayPostingUrl` returns `https://${target.host}/en-US/${target.site}${path}`. `withinBoard` at `server/companySeoSources.ts:138-141` accepts only a pathname equal to the board path or starting with `${base}/`; `/en-US/External_Career_Site/job/…` does not start with `/External_Career_Site/`, so `evidenceFromBoard` (`:181`, `:198`) skips every Workday job. A `tsx` probe on this main confirmed both legs: `boardUrlsFor("workday", "salesforce.wd12.myworkdayjobs.com/External_Career_Site")` → `[]`; feeding a Salesforce job to `evidenceFromBoard` with a board URL returns `{state: "empty", total: 0, jobs: 0}`.
- **The shared document validator applies the same containment rule.** `shared/companySeo.ts:186-189` (its own `withinBoard`) and `:262` (the apply-URL check) would reject a ready Workday document whose jobs apply on `/en-US/<site>/job/…` even after the server evidence is fixed — the same second-layer failure `COMPANY-phenom-jobs-empty` hit in `shared/companySeo.ts` (D-1279, PR #5702 follow-up).
- `server/companySeoSources.test.ts:197-203,249-254` pins two `provider: "workday"` fixtures as "unsupported" using the default host-only board token `cedarlabs`; no test passes a real `host/site` Workday token, and no test covers a locale-prefixed Workday apply URL.

**Not covered:** the board (1,585 rows on `c45dcb571`) and open pull requests checked 27 Dec 2026 show no row or pull request for Workday company SEO documents, issue #5769, or the Workday token/apply-URL path. `COMPANY-phenom-jobs-empty` (D-1279) fixes phenom boards whose apply host is Workday, not `provider: "workday"` sources; `JOBS-workday-count-unobservable` is the 2,000-posting count label.

## What to build (`owns`)

- **`server/companySeoSources.ts`**:
  - handle `provider === "workday"` before the global `SAFE_TOKEN` gate (the way `jobtech` is special-cased at `:89`): split the token as `host/site`, require exactly two parts, validate the host with the existing hostname regex and the site with `SAFE_TOKEN`, and return ``[`https://${host.toLowerCase()}/${encodeURIComponent(site)}`]``; keep `SAFE_TOKEN` unchanged for every other provider; host-only or extra-segment tokens stay `[]`;
  - make `withinBoard` provider-aware (pass `input.provider` from `evidenceFromBoard` at `:198`): for `provider === "workday"` only, accept the same origin and a pathname consisting of an optional Workday locale segment (`/en-US`, `/en-GB`, … `^/[a-z]{2}-[A-Z]{2}`) followed by the board path (`${base}` or `${base}/…`); never accept a different career site on the same Workday host (such as `/en-US/Slack/…`) or another host. Every other provider keeps today's rule.
- **`shared/companySeo.ts`**: the document validator's own `withinBoard` (`:186-189`) and apply-URL check (`:262`) must apply the same Workday locale-segment rule for `source.provider === "workday"` sources only; every other provider's rule and the document shape stay unchanged.
- **`server/companySeoSources.test.ts`** (red first): `boardUrlsFor("workday", "salesforce.wd12.myworkdayjobs.com/External_Career_Site")` returns `["https://salesforce.wd12.myworkdayjobs.com/External_Career_Site"]`, and host-only, extra-segment and bad-character tokens return `[]`; a verified `workday` source with fresh `lastFetchedAt` and a stored Salesforce job applying on `/en-US/External_Career_Site/job/…` yields `{status: "healthy", evidence: {state: "ready", total: 1}}`; a job on another site on the same Workday host or another host is still dropped; the existing host-only workday fixtures stay `unsupported_source`.
- **`shared/companySeo.test.ts`** (red first): a ready document with `provider: "workday"`, `boardUrl: "https://salesforce.wd12.myworkdayjobs.com/External_Career_Site"` and a job applying on `https://salesforce.wd12.myworkdayjobs.com/en-US/External_Career_Site/job/…` parses; the same host on another site (`/en-US/Other_Site/job/…`) and another host are rejected.
- **`docs/plans/COMPANY-workday-seo-source.md`**, **`docs/plans/tasks/1484-COMPANY-workday-seo-source.json`**, **`docs/plans/assignments.json`** — row state only.

**Decision on the two directions in issue #5769.** The issue offered a catalogue fallback on the company page (show `/api/companies/:slug/jobs` when the SEO document is unavailable) or a stored-catalogue fallback in the SEO refresh, and did not choose. This row chooses neither: the root cause is that the board resolver cannot build a Workday board URL and the apply-URL checks cannot accept a Workday posting link, so every Workday employer gets `unsupported_source` deterministically. Fixing those two rules makes the existing SEO document `ready` from the same catalogue read, with no second data source and no new meaning for `unavailable`.

Design notes (recommended, not prescriptive): keep the locale rule narrow to Workday same-origin board paths — `myworkdayjobs.com` hosts many employers' sites and one host can carry several sites (Genpact has `campussite` beside `External_Careers`), so a suffix wildcard or a host-only match is not acceptable.

Not in scope: changing the Workday reader, the catalog sync, the seed, the client copy or the catalogue fallback; `shared/companySeoHtml.ts`'s unavailable copy for genuinely unsupported sources; any schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-fairness change (D-006/D-040: relevance only, never a paid rank).

## 10/10 precheck (D-437)

- **Any seeker on search:** `/explore/salesforce`, `/explore/genpact`, `/explore/postman` and `/explore/expedia` list the jobs the catalogue holds and stop claiming SkipWait does not read the careers site; a company whose source really is unsupported keeps the honest client copy and the `Request this company` action.
- **Every employer type:** greenhouse/lever/ashby/workable/personio/teamtailor/recruitee/successfactors/smartrecruiters/careers_page/phenom/jobtech boards keep their current containment rule; only a Workday source gets the locale-segment allowance.
- **Truth (D-153):** the page says jobs exist exactly when they do, and the contradiction ("we don't read" above a job list) is gone.
- **Empty, error, offline, accessibility:** no new UI state; existing copy and landmarks unchanged; a Workday document renders the same job list as the catalogue view.

## Acceptance

- Red-first tests fail before the change and pass after; `pnpm vitest run server/companySeoSources.test.ts shared/companySeo.test.ts` and `pnpm check` pass on the branch merged with latest main; required CI green on the exact head (D-082).
- Live readback after release: `GET /api/company-seo/directory/salesforce` → `state: "ready"` with the day's total (about 1,162) and 50 jobs, `sources[0].boardUrl` `https://salesforce.wd12.myworkdayjobs.com/External_Career_Site`; same for `genpact`, `postman` and `expedia`; `/explore/salesforce` shows one jobs region with no "We don't read Salesforce's careers site yet" line and no "couldn't reach" alert; a control greenhouse employer (`cisco`) is unchanged.
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change.

## Sources

- Live reads 26 Dec 2026 19:00Z (API `922e42d76`, main `c45dcb571`): `/api/company-seo/directory/salesforce|genpact|postman|expedia|cisco|stripe`, `/api/companies/salesforce|genpact|postman|expedia/jobs`, `/explore/salesforce` raw HTML and rendered browser DOM, issue #5769.
- `server/companySeoSources.ts:83,85-90,111-115,138-141,181-210,288-289`; `shared/companySeo.ts:186-189,262`; `server/jobSources/workday.ts:127-131`; `shared/jobSourceSeed.ts:38-77`; `server/companySeoSources.test.ts:197-203,249-254`; `shared/companySeo.test.ts:235-259`.
- D-1279, D-452, D-430, D-537, D-437, D-153, D-434, D-200, D-085.

## Status

- COMPANY-workday-seo-source: todo — registered by CEO review (decision file `D-1291`, 27 Dec 2026) — DeepSeek V4.1 Flash 1214 · 56ba — no implementation yet.
