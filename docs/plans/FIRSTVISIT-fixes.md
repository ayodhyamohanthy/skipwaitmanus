# FIRSTVISIT-fixes: basics that break on a first visit (Dec 9 2026 audit)

Status: packet registered by a Claude session (Dec 9 2026, owner instruction "push the works for agents to build"). Rows live in `docs/plans/assignments.json` directly after `PROCESS-git-stdout-bounds`, ahead of other open work, because each is a broken basic under D-019. Synced to D-480.

## 0. Evidence (live, signed out, Dec 9 2026; main `54d05259`, live API `f8ef9af5`)

- `GET /api/search?q=Amazon` returns no listed company and one discovered match, `amazon.it`. `q=Meta` lists `meta.org` first; `q=Deloitte` returns "Deloitte Deutschland" (`www2.deloitte.com`). The listed directory (`GET /api/companies`) holds 39 companies; Amazon, Google, Meta, Microsoft, Nvidia and Flipkart are not among them.
- `GET /api/discovered-companies/jobs?domain=amazon.it&name=Amazon` answers `listed` from `apply.workable.com/amazon/` with 0 jobs: a slug-only board proof accepted a board that is not Amazon's.
- A real OpenAI job link (`jobs.ashbyhq.com/openai/<id>`) returns `employerConfidence: "unreachable"`, `companySlug: null`, although `openai` is listed and 1,891 catalog jobs come from that same Ashby board (`companyJobSources`).
- `client/src/pages/explore/findModel.ts:48` says "We'll confirm it's a OpenAI role when you send." The send then fails with `CompanyLinkMismatchError` (`server/db.ts` `resolveEmployerDomainFromTargetUrl`, ~1680-1701) whenever no verified openai.com referrer exists, because a pasted link is never checked against `companyJobSources` or the selected company's directory domains.

## 1. Already fixed in this packet's pull request (no row)

- **P0:** a D-363 company request with no job link could never be delivered with `BANDED_SALES_ENABLED=true` (production). Delivery now spends at the stored `askCosts.jobLevel` (`server/db.ts`, tests in `server/db.askCostStored.test.ts`).
- **Sign-in return:** seekers now return to the page that asked for sign-in (draft on `/ask`, `/explore/:slug?open=1`), `/premium` still gated on `VITE_ONE_TAP_PAY_SIGNIN` (`client/src/pages/goal/sign-in/seekerReturnTo.ts`).

## 2. Rows (each finishes alone; Tier per D-200, landing on green required CI, D-370)

### 2.1 `FIRSTVISIT-job-link-company` (Tier 2)
A pasted job link resolves to its listed company when the host/board is one we already know.
- In `resolveEmployerDomainFromTargetUrl` and `server/employerRouting.ts`, before the page fetch: match an ATS URL's provider + board token against `companyJobSources` (verified rows) and return that company's primary directory domain; when the composer sent `selectedCompany`, also accept a direct link whose registrable domain is one of that company's `companyDomains`.
- `findModel.ts:48`: "a/an" article helper, and only promise "we'll confirm" when the send can actually succeed; otherwise say plainly what happens.
- Tests: OpenAI Ashby link with zero verified referrers resolves to `openai.com` and sends; an unknown board still refuses with the current error; a board token belonging to another company never matches.

### 2.2 `FIRSTVISIT-discovery-ranking` (Tier 2)
Worldwide discovery picks the company a person means.
- In `server/companyDiscovery.ts` / `server/companyDiscoverySources.ts`: rank exact-name candidates by the parent organisation (prefer the Wikidata item that is not a subsidiary/"country branch" of another candidate, the registrable `.com`/global domain, and higher sitelink counts) and drop candidates whose label only shares a word. Deterministic fixtures for Amazon, Meta, Deloitte, Google.
- In `server/discoveredJobBoards.ts`: a board proven only by the domain-label slug (e.g. `apply.workable.com/amazon`) is not shown as `listed` when it returns zero jobs or its name differs from the company; record it as unproven instead (D-424 (3) proof rules unchanged otherwise).
- Never invent data (D-086/D-087): no hand-typed job counts or employees.

### 2.3 `FIRSTVISIT-directory-top-employers` (Tier 2)
List the employers people search first. Use the existing admin directory write path (`/api/admin/companies*`) or the D-423 add-once transaction with each company's official domain(s) and verified `companyJobSources` where a public board exists; no seed migration with guessed data. Start from REACH/search demand when available, otherwise the 50 most-searched global employers by public sources, each domain checked live. Evidence: before/after `GET /api/search` for the Section 0 queries.

### 2.4 `FIRSTVISIT-seeker-email-steps` (Tier 1, privacy/notifications)
Email at every step that needs the person (D-060: one transactional email per pending action, at most one such email per person per day, preferences respected).
- Seeker email when marked "Referred" (`server/privateReferralRoutes.ts` notify path).
- Drain `directMessageNotificationOutbox` (written in `server/db.ts`, read by nothing): a scheduled job sending one digest per recipient per day, idempotent per row, Sentry on failure.
- Referrer review page `/email-review/:token`: show the allow-listed pre-acceptance view (`shared/referrerAskView.ts`: role, company, note, locked file count) before Accept/Decline. Never the seeker's name or files before acceptance (D-019(e)).
- Behind one switch that starts off; release proof with real inbox captures.

### 2.5 `FIRSTVISIT-preference-routing` (Tier 1, routing)
Use the referrer's saved `preferAreas`/`preferLevels` (stored, never read). At creation, notify the verified employees whose preferences match the request's `jobFunction` and level first; if none match, notify everyone as today (no request may become undeliverable). Waiting-request hand-off prefers a matching referrer before capacity. Behind a switch that starts off; tests for match, no-match fallback, blocked pairs, first look (D-220) unchanged. Metric: time to first claim; review after 14 days live.

### 2.6 `FIRSTVISIT-reverify-enforce` (Tier 1, identity)
`server/workEmailReverifySweep.ts` only logs a dry run. Build enforcement behind a switch that starts off: a referrer whose work email was verified more than 90 days ago gets one email with a code link; until re-verified they receive no new requests (existing claims and history untouched). Tests for grandfathering, the notice, and that a re-verified referrer is routed again.

## 3. Owner questions (not rows: frozen decisions)

1. Deadline with automatic return, and no charge when an employee passes: reopens D-147 and D-174/D-411. Rated 7/10.
2. One price instead of three bands: reopens D-219 frozen prices. Rated 5/10.
3. Referrer sign-in with a work Google/Microsoft account: the referrer login rule is founder-locked (D-030, D-408).
4. Turn on the AI model: `OPS-ai-model-on`, already waiting on the owner.
