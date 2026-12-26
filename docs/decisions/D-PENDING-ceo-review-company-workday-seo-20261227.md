---
id: D-PENDING
date: 2026-12-27
status: active
affects: COMPANY-workday-seo-source
---
**Register `COMPANY-workday-seo-source`: every admitted Workday employer's company page (`/explore/salesforce`, `/explore/genpact`, `/explore/postman`, `/explore/expedia`) answers `unavailable / unsupported_source` and tells the seeker "We don't read …'s careers site yet, so we can't say which jobs are open." while the catalogue holds its jobs — because `SAFE_TOKEN` rejects a Workday `host/site` board token before the Workday branch can read it, and the apply-URL checks drop every locale-prefixed Workday posting link (`/en-US/<site>/job/…`) (#5769; changeable; rated 8/10).**

CEO review under D-085, D-515 (stand-in, seeker journey: search, request, pay), D-430, D-437, D-434 and D-153. Registers [COMPANY-workday-seo-source](../plans/COMPANY-workday-seo-source.md) only. Registration is not a release or a change in authority.

No row or open pull request covers it: the board (1,585 rows on main `c45dcb571`) and open pull requests checked 27 Dec 2026 show no row or PR for Workday company-SEO documents, issue #5769 or the Workday token/apply-URL path. `COMPANY-phenom-jobs-empty` (D-1279) is phenom boards whose apply host is Workday, not `provider: "workday"` sources; `JOBS-workday-count-unobservable` is the 2,000-posting count label.

## (1) Evidence, 26-27 Dec 2026 (main `c45dcb571`; live API `922e42d76`)

**The document is deterministically unavailable for the four Workday employers.** `GET https://skipwait.me/api/company-seo/directory/salesforce` → `state: "unavailable"`, `reason: "unsupported_source"`, `jobs: []`, `sources: []`, `checkedAt: null`, `total: null`, `presence: "none"`; `generatedAt` moves on every call (18:45:31Z, 18:49:57Z, 18:50:57Z), so the failure is regenerated, not a stale copy. Same for `genpact`, `postman` and `expedia`. Controls in the same read: `cisco` `ready`, 50 jobs, `total` 1,210; `stripe` `ready`, 50 jobs, `total` 707.

**The catalogue holds the jobs and the source is verified.** `GET https://skipwait.me/api/companies/salesforce/jobs` → 200, 50 jobs, `completeness: "complete"`, `boardCoverage.published: 1162`, `source: {provider: "workday", boardToken: "salesforce.wd12.myworkdayjobs.com/External_Career_Site", status: "verified"}`; first `applyUrl` `https://salesforce.wd12.myworkdayjobs.com/en-US/External_Career_Site/job/Taiwan---Remote/Manager--Tableau_JR371573-1`. `genpact` → `published: 2001`; `postman` and `expedia` → 50 jobs, `completeness: "complete"`, provider `workday`.

**A seeker sees the contradiction on one page.** `/explore/salesforce` raw HTML carries `data-company-seo-state="unavailable"` and the edge copy "We couldn't reach Salesforce's careers board just now, so we can't say yet which jobs it lists." with no job links. The rendered page (browser DOM, signed out, 27 Dec 00:50 IST) shows the company-SEO "Jobs at Salesforce" region with status "We don't read Salesforce's careers site yet, so we can't say which jobs are open." and the `Request this company` (`/invite`) action, then below it a second "Jobs at Salesforce" region with "Request now · goes to Salesforce employees as they join", "Engineering (280)", "9 jobs loaded" and a careers-site list whose first role is "Manager, Technical Consulting" → `https://salesforce.wd12.myworkdayjobs.com/en-US/External_Career_Site/job/India---Bangalore/Manager--Technical-Consulting_JR359325`.

**The two code causes, read on main `c45dcb571`.**

1. `server/companySeoSources.ts:83` defines `SAFE_TOKEN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,119}$/` and `:90` returns `[]` unless it matches, **before** the provider switch. The `case "workday"` at `:111-115` splits a Workday token as `host/site` (for example `salesforce.wd12.myworkdayjobs.com/External_Career_Site`) and says it is "already checked by SAFE_TOKEN above"; the slash fails `SAFE_TOKEN`, so `boardUrlsFor("workday", <real token>)` is `[]` and `readDirectory` (`:288-289`) answers `{status: "unavailable", reason: "unsupported_source"}`. The four Workday seeds are `shared/jobSourceSeed.ts:38-77` (expedia, genpact, salesforce, postman), all `status: "verified"`.
2. `server/jobSources/workday.ts:127-131` builds every Workday posting link with a locale segment: `https://${target.host}/en-US/${target.site}${path}`. `withinBoard` (`server/companySeoSources.ts:138-141`) accepts only a pathname equal to the board path or starting with `${base}/`, so `/en-US/External_Career_Site/job/…` fails against the board path `/External_Career_Site` and `evidenceFromBoard` (`:181`, `:198`) drops every job. The shared document validator (`shared/companySeo.ts:186-189`, `:262`) enforces the same containment rule and would reject a ready Workday document even after the server side is fixed (the same second-layer failure D-1279 records for phenom).

A `tsx` probe on `c45dcb571` confirmed both legs: `boardUrlsFor("workday", "salesforce.wd12.myworkdayjobs.com/External_Career_Site")` → `[]`; `evidenceFromBoard` with a Salesforce Workday job and that board URL → `{state: "empty", total: 0, jobs: 0}`.

`server/companySeoSources.test.ts:197-203,249-254` pins two `provider: "workday"` fixtures as "unsupported" using the default host-only board token `cedarlabs`; no test passes a real `host/site` token and none covers a locale-prefixed Workday apply URL.

**The two directions in issue #5769, decided.** The issue offered a catalogue fallback on the company page or a stored-catalogue fallback in the SEO refresh and did not choose. This row chooses neither: the board resolver cannot build a Workday board URL and the apply-URL checks cannot accept a Workday posting link, so the right fix is those two rules — the existing SEO document then becomes `ready` from the same catalogue read, with no second data source, no new meaning for `unavailable`, and no change to the Workday reader, the sync or the seed.

## (2) Ruling

Register Tier 2 row `COMPANY-workday-seo-source` (lane `company-workday-seo-source`, branch `agent/queue/company-workday-seo-source`, packet `docs/plans/COMPANY-workday-seo-source.md`, task row `docs/plans/tasks/1484-COMPANY-workday-seo-source.json`, `syncedTo: D-1290`, `dependsOn: []`, owns `server/companySeoSources.ts`, `shared/companySeo.ts`, `server/companySeoSources.test.ts`, `shared/companySeo.test.ts`, the packet, its task row file and `docs/plans/assignments.json`):

- **`server/companySeoSources.ts`:** handle `provider === "workday"` before the global `SAFE_TOKEN` gate (as `jobtech` is special-cased at `:89`): split `host/site`, require exactly two parts, validate the host with the existing hostname regex and the site with `SAFE_TOKEN`, return ``[`https://${host.toLowerCase()}/${encodeURIComponent(site)}`]``; keep `SAFE_TOKEN` unchanged for every other provider and keep host-only/extra-segment Workday tokens `[]`. Make `withinBoard` provider-aware: for `workday` only, accept same-origin paths with an optional locale segment (`/en-US`, `/en-GB`, … `^/[a-z]{2}-[A-Z]{2}`) followed by the board path (`${base}` or `${base}/…`); reject a different career site on the same Workday host and any other host; every other provider keeps today's rule.
- **`shared/companySeo.ts`:** apply the same Workday locale-segment rule in the document validator's `withinBoard` and apply-URL check for `source.provider === "workday"` sources only; the document shape and every other provider's rule stay unchanged.
- **Red-first tests:** `server/companySeoSources.test.ts` — real Workday token builds its site URL, bad token shapes return `[]`, a verified Workday source with a fresh read lists its locale-prefixed jobs as `ready` with the true total, another site on the same host is dropped, host-only fixtures stay unsupported; `shared/companySeo.test.ts` — a ready Workday document with `/en-US/<site>/job/…` parses, another site on the same host and another host are rejected.
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change. No change to the Workday reader, the catalog sync, the seeds, the page copy or the client's catalogue fallback.

## (3) Why 8/10, and the case against

Four admitted Workday employers — Salesforce (1,162 published jobs), Genpact (2,001), Postman and Expedia — have a verified source in the catalogue and a company page that tells the seeker SkipWait does not read their careers site, on the same page that lists those jobs, and those pages are excluded from the sitemap as unavailable. The defect is deterministic (`unsupported_source` regenerated on every call) and its cause is two small rules in code with named tests. **Strongest counterargument:** the seeker still sees the jobs in the second region of the same page and can still ask for a referral, so no journey is a dead end and this is why it is 8 and not a P0. Not 10 because the fix needs a live readback on the four company pages after release, and because `shared/companySeoHtml.ts`'s unavailable copy for genuinely unsupported sources stays as it is.

## (4) Unchanged

No scope, branch, status, runtime, switch, schema, price, money, login, identity, privacy, legal-text or ranking-order change beyond registering the row. No report is rewritten; no block is lifted.

Affects tasks: COMPANY-workday-seo-source
