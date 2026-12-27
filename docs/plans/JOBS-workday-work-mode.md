# JOBS-workday-work-mode: Workday jobs advertise a located role in `JobPosting` while Workday's own detail endpoint says remote

**Registration only · 27 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-PENDING-workday-work-mode.md) · `agent/queue/jobs-workday-work-mode` · `syncedTo: D-1293` · no dependencies. Implementation needs a separate assignment.

**Human:** A job seeker reads a SkipWait job page for a Workday role. The page says "Work mode not stated", while the page's `JobPosting` structured data tells Google the role is located in Malaysia — a role whose own Workday detail endpoint says `Remote Home-Based`. SkipWait is making a claim about the job that neither its own page nor the employer supports.

## Evidence (27 Dec 2026 01:35–01:45 IST; main `91dc60d58`)

Issue [#5730](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/5730) (filed 26 Dec 2026 07:27Z, labels `bug`, `seo`): `server/jobSources/workday.ts` stores every Workday posting with `workMode: "unknown"`, and `functions/jobs/[id].ts` emits `jobLocation` and no `jobLocationType` for anything that is not `"remote"`, so a remote Workday role whose location resolves to a country is published to Google as a located, onsite job — the same false claim #5728 removed from the Ashby path, arriving through a different reader.

Live reads, 27 Dec 2026:

- **The catalogue stores every Workday posting as unknown.** `GET https://skipwait.me/api/companies/genpact/jobs` → 200, 50 jobs, all 50 `workMode: "unknown"`; job `751651` "Associate - Trust & Safety 5A", `rawLocation` `1702-HS Malaysia: Sunway Geo Tower Jalan, Selangor, Malaysia`, `applyUrl` `https://genpact.wd108.myworkdayjobs.com/en-US/External_Careers/job/1702-HS-Malaysia-Sunway-Geo-Tower-Jalan-Selangor-Malaysia/Associate---Trust---Safety-5A_JR10039654`. `GET https://skipwait.me/api/companies/salesforce/jobs` → 200, 50 jobs, all 50 `workMode: "unknown"`, including job `748707` "Manager, Tableau" with `rawLocation` `Taiwan - Remote`.
- **The live job page publishes a located `JobPosting` for that posting.** `GET https://skipwait.me/jobs/751651-associate-trust-safety-5a` → 200 and embeds `<script type="application/ld+json" data-skipwait-jsonld="job-posting">` with `"@type":"JobPosting"`, `"jobLocation":[{"@type":"Place","address":{"@type":"PostalAddress","addressLocality":"1702-HS Malaysia: Sunway Geo Tower Jalan","addressCountry":"MY"}}]` and no `jobLocationType`. The page's own facts list renders "Work mode not stated" (`WORK_MODE_LABELS`, `functions/jobs/[id].ts:49-51`).
- **Workday's own detail endpoint says that posting is remote.** `GET https://genpact.wd108.myworkdayjobs.com/wday/cxs/genpact/External_Careers/job/1702-HS-Malaysia-Sunway-Geo-Tower-Jalan-Selangor-Malaysia/Associate---Trust---Safety-5A_JR10039654` (the Workday CXS detail endpoint) → 200, `jobPostingInfo.remoteType: "Remote Home-Based"`, `jobLocation` Malaysia.
- **The detail endpoint carries the mode per posting.** Same endpoint, Salesforce: `Manager, Tableau` (JR371573, `Taiwan - Remote`) → `jobPostingInfo.remoteType: "Remote Home-Based"`; `Enterprise Account Executive - Mulesoft - Amsterdam` (JR373465, `Netherlands - Amsterdam`) → `jobPostingInfo.remoteType: "Office - Flexible"`.
- **The posting page's JSON-LD is not a source for the mode.** `GET https://salesforce.wd12.myworkdayjobs.com/en-US/External_Career_Site/job/Netherlands---Amsterdam/Enterprise-Account-Executive---Mulesoft---Amsterdam_JR373465` embeds a `JobPosting` block with `jobLocationType: "TELECOMMUTE"` and `applicantLocationRequirements` Netherlands for an Amsterdam office role; the Genpact and other Salesforce posting pages checked do the same. Workday stamps `TELECOMMUTE` on the page JSON-LD regardless of the posting's mode.
- **The list payload the reader uses carries no mode.** `POST /wday/cxs/<tenant>/<site>/jobs` returns `title`, `externalPath`, `locationsText`, `postedOn`, `bulletFields` (`server/jobSources/workday.ts:3-10`).
- **Same reader, opposite error for dash-labelled remote rows.** `/jobs/748707-manager-tableau` (Salesforce `Taiwan - Remote`) embeds no JobPosting block at all, because `postalAddress("Taiwan - Remote")` is a single label with no comma-separated country part and resolves no country. The reader under-claims for dash-labelled remote roles and over-claims for comma-labelled ones.

Code read on main `91dc60d58`:

- `server/jobSources/workday.ts:188` — `workdayJobOf` returns `workMode: "unknown"` by construction (the list payload has no mode); `:214` `parseWorkdayPostingJsonLd` and `:244` `fetchWorkdayPostingFacts` read only title, datePosted, country, locality, reqId from the posting page JSON-LD (and have no caller today).
- `functions/jobs/[id].ts:173-210` — `jobPageJsonLd`: `:174` `const addresses = postalAddresses(job.locations)`, `:183` returns null only when no country resolves, `:196` emits `jobLocation: addresses.map(...)`, `:207-209` adds `jobLocationType: "TELECOMMUTE"` and `applicantLocationRequirements` only when `job.workMode === "remote"`. Any `unknown` (and `hybrid`/`onsite`) is emitted with a located `jobLocation` and no `jobLocationType`.
- `server/jobSources/catalogSyncStore.ts:334,342,360` — `reparseStoredLocations` re-parses a stored location label on every re-read; only Ashby's and Lever's stored modes (`BOARD_STATES_MODE`) are protected, so a Workday mode sourced from the detail endpoint must be protected the same way.
- Rate rules the detail read must respect: `WORKDAY_MIN_HOST_INTERVAL_MS = 3_000` (`workday.ts:47`), `WORKDAY_SWEEP_PAGE_BUDGET = 6` (`:48`), a 429 ends the read at once and the wait is kept per host (`:26-36`). A third-party comment on the issue (26 Dec 17:47Z) reports eager per-job detail hydration triggers 429 quickly — their measurement, not ours.

**Not covered:** the board (1,599 rows on main `922e42d76`) and open pull requests checked 27 Dec 2026 show no row or PR for issue #5730, the Workday `workMode` store or the `JobPosting` unknown-mode path. `JOBS-workday-count-unobservable` (D-1283) is the Workday board count; `SEO-remote-jobposting` (owner, 26 Dec 2026; PR #5827, merge `3b2761dc1`) emits TELECOMMUTE for rows already stored `remote` and keeps Ashby's stated country — it does not touch Workday's `unknown`.

## What to build (`owns`)

- **`functions/jobs/[id].ts`** — in `jobPageJsonLd` (`:173`), emit no block when `job.workMode === "unknown"` (all sources, not only Workday): a block with `jobLocation` and no `jobLocationType` claims the role is onsite at that place, which `unknown` does not support. `remote` keeps its existing TELECOMMUTE shape (`:207-209`); `onsite`/`hybrid` keep the located block.
- **`server/jobSources/workday.ts`** — add the CXS detail read for a posting: build `https://<host>/wday/cxs/<tenant>/<site><externalPath>` from the target (`workdayTargetOf`) and the posting's `externalPath` (or the apply URL without its locale segment), parse `jobPostingInfo.remoteType` with a pure exported mapper over an explicit table of observed values (`Remote Home-Based` → `remote`; an office/on-site value → `onsite`; a value whose own words state hybrid → `hybrid`; `Office - Flexible` and any unrecognised value stay `unknown` unless the employer's own posting text names the mode). Route the read through the existing guarded fetch so the per-host interval, the 429 stop and the sweep budget still apply; a failure or 429 leaves the row `unknown` and is not retried in the same read.
- **`server/jobExplorerRoutes.ts`** — when `GET /api/jobs/:id` serves a Workday job whose stored mode is `unknown`, trigger the detail resolution in the background (single-flight per job, cached per row with a TTL, per-host spaced) and persist the sourced mode so later reads carry it; the response itself never waits on Workday (serve the unknown mode — the page then emits no block — and let the next read carry the sourced mode). Reuse the existing fetch guard rather than a second rate limiter.
- **`server/jobSources/catalogSyncStore.ts`** — protect a Workday mode sourced from the detail endpoint from the 304 re-parse (`BOARD_STATES_MODE` at `:334` or the same rule for a sourced mode), so a re-read never writes `unknown` back over a sourced `remote`/`onsite`/`hybrid`.
- **Tests (red first):** `server/jobPageJsonLd.test.ts` — unknown mode with a country-resolving location emits no block; `onsite` emits the located block; `remote` keeps TELECOMMUTE and `applicantLocationRequirements`; `server/jobSources/workday.test.ts` — the detail mapper maps each observed `remoteType` value and leaves an unrecognised one `unknown`; a 429 or malformed detail answer leaves the row `unknown` and triggers no retry in the same read.
- **`docs/plans/JOBS-workday-work-mode.md`**, **`docs/plans/tasks/1487-JOBS-workday-work-mode.json`**, **`docs/plans/assignments.json`** — row state only.

Design notes (recommended, not prescriptive): keep the detail read off the synchronous page path — a job page must not wait on Workday (the page is on the public LCP budget); prefer persisting the sourced mode on the catalog job row over an in-memory-only cache so every API instance and the sync see it; sample `remoteType` across two or three Workday tenants before fixing the mapping table, and put the observed values in the packet.

Not in scope: changing the label-driven readers' onsite default (`parseGreenhouseLocation` at `server/jobSources/greenhouse.ts:767`, `careerJson.ts:20-23`) — that design decision moves many rows to `unknown` and is separate; any new source, the Workday list/sweep payload, any schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change (D-006/D-040: relevance only, never a paid rank).

## 10/10 precheck (D-437)

- **Any seeker or crawler:** a Workday job page never publishes a located role for an unknown mode; once the mode is sourced, the block matches the employer's own `remoteType` (`remote` → TELECOMMUTE plus applicant countries; `onsite`/`hybrid` → located).
- **Any device and language:** no visible layout change; the page still renders the role with "Work mode not stated" until a mode is known.
- **Empty, error, offline, rate-limited:** a 429, timeout or malformed detail answer leaves the row `unknown` (no block) and never blocks the page; no retry inside the same read.
- **Truth (D-153):** structured data never states a mode or a located role the employer does not state; the visible page and the markup agree.
- **Cost:** no board-wide hydration of Workday detail pages; the per-host spacing and 429 rule are unchanged; the loss of unknown-mode blocks is measured and named before any win is claimed.

## Acceptance

- Red-first `server/jobPageJsonLd.test.ts` and `server/jobSources/workday.test.ts` fail before the change and pass after; the focused suites pass.
- Live after deploy: a Workday job page known to be remote (for example Genpact 751651) stops publishing a located JobPosting; once its mode is sourced, its page emits `jobLocationType: "TELECOMMUTE"` with the employer's country and no false located claim; an `onsite` Workday page keeps a located block; a page whose mode stays `unknown` emits no JobPosting block.
- Catalog counts by source and `workMode` before and after, and JobPosting block presence on a named sample of Workday job pages before and after, are recorded in the packet (D-437).
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, `pnpm build` and the full test run on the branch merged with latest main pass; required CI green on the exact head (D-082).
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change.

## Sources

- Issue [#5730](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/5730) (registered 26 Dec 2026 07:27Z; live reads 27 Dec 2026 01:35–01:45 IST on live web/API, main `91dc60d58`).
- Live: `https://skipwait.me/api/companies/genpact/jobs` (job 751651); `https://skipwait.me/jobs/751651-associate-trust-safety-5a`; `https://genpact.wd108.myworkdayjobs.com/wday/cxs/genpact/External_Careers/job/1702-HS-Malaysia-Sunway-Geo-Tower-Jalan-Selangor-Malaysia/Associate---Trust---Safety-5A_JR10039654`; `https://skipwait.me/api/companies/salesforce/jobs` (jobs 748707, 717006); `https://salesforce.wd12.myworkdayjobs.com/wday/cxs/salesforce/External_Career_Site/job/Taiwan---Remote/Manager--Tableau_JR371573-1`; `https://salesforce.wd12.myworkdayjobs.com/wday/cxs/salesforce/External_Career_Site/job/Netherlands---Amsterdam/Enterprise-Account-Executive---Mulesoft---Amsterdam_JR373465`; the posting pages for JR371573, JR373465 and JR10039654.
- Code: `functions/jobs/[id].ts:49-51,173-210`; `server/jobSources/workday.ts:3-10,26-48,188,214,244`; `server/jobSources/catalogSyncStore.ts:334,342,360`; `server/jobExplorerRoutes.ts:96-114`.
- D-871, D-153, D-437, D-434, D-1283, D-1293, D-200, D-085.

## Status

- JOBS-workday-work-mode: todo — registered by CEO review (decision file `D-PENDING-workday-work-mode`, 27 Dec 2026) — DeepSeek V4.1 Flash · c861 — no implementation yet.
