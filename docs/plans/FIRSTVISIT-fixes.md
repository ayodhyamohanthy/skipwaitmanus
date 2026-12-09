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
- Refuse early: check the link when it is pasted (before the résumé step), never only at send. Owner's live test Dec 9: a real OpenAI link on OpenAI's page took the résumé and was then refused with "This job link is not from OpenAI".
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

## 2b. Signed-in findings (owner's live test, Dec 9 2026; demo seeker and referrer)

### 2.7 `FIRSTVISIT-fit-honest` (Tier 2)
"Referral fit: Strong" showed for a backend engineer's résumé on a sales job: `askStrength` (`server/inboxEnrichment.ts`) only checks link + résumé + three reasons. Until a real fit signal exists, rename it to what it measures ("Request complete") on `GoalReferrerHome.tsx` and `MyCompanyInbox.tsx`, and add a deterministic job-function check: the request's `jobFunction` against the résumé/profile's function where known, shown as "Different field" when they differ, never "Strong". No AI needed; no invented score (D-153).

### 2.8 `FIRSTVISIT-packet-contact` (Tier 1, privacy)
After acceptance the referrer gets a name, three reasons and a PDF, with no email, phone or LinkedIn to paste into their employer's form. The seeker adds contact fields they choose to share (email defaulted to their sign-in email, phone and LinkedIn optional) when sending; they are revealed only to the referrer whose own acceptance is recorded, through the existing accepted-view allow-list (D-019(e)), and copied by `REFER-packet`'s copy buttons. "Mark as referred" asks for the employer's referral confirmation where one exists (still optional). Behind a switch that starts off; erasure removes the fields.

### 2.9 `FIRSTVISIT-money-truth` (Tier 1, money copy and behaviour)
Every money and deadline sentence must match what happens (D-153):
- The sent screen says "once someone picks it up, it stays used" (`client/src/pages/explore/useAskComposer.tsx`), but in the owner's test the referral came back on withdrawal both after a pass and after accept-then-step-back. First establish which is right under D-147 (a decline keeps the charge spent) and D-038 (step-back releases). If code refunds a declined request on withdrawal, that is a money bug: fix the code to D-147 with ledger tests; otherwise fix the copy. Report either way with the ledger rows.
- The step-back notice "If nobody picks it up, your credit comes back" (`server/db.ts` ~3809/3832) is false since no-expiry (D-174/D-411): say what really happens.
- A request waiting since 26 Nov offers only Withdraw: show the honest state ("waiting for the first verified employee at <Company>"), the share-invite action (D-439) and Withdraw; no invented countdown.
- Sync `client/src/content/guides.ts`, `CancellationPolicy.tsx` and `RefundPolicy.tsx` only where they state behaviour, not legal terms (legal text is owner-controlled: flag any needed legal change as an owner question).

### 2.10 `FIRSTVISIT-inbox-alerts` (Tier 2)
- Seeker Inbox lists 89 withdrawn requests under "Waiting on them" (`client/src/pages/goal/inbox/GoalInbox.tsx`): withdrawn and closed requests leave active groups.
- Referrer's empty Inbox says "Find a referrer": role-aware empty states.
- Referrer has 118 unread alerts, mostly for withdrawn requests, and tapping one opens an empty page (`client/src/pages/goal/alerts/GoalAlerts.tsx`, notification writers): when a request is withdrawn, mark its referrer alerts resolved (read) and make a stale alert open a plain "This request was withdrawn" state, never an empty page.
- Every account menu shows "Employer dashboard" and "Internal openings" (`client/src/components/AccountMenu.tsx`): show them only to accounts that can use them (D-153 zero dead links).

### 2.11 `FIRSTVISIT-polish` (Tier 2)
- One name: "Referral request sent to <Company>" everywhere; `client/src/pages/Ask.tsx` still says "Ask sent to" / "See my asks" (D-173/D-180: "ask" is internal).
- My referrals leaves the right half blank on a laptop: fill or centre it per `DESIGN.md`, captures at 1280 and 390.
- The invite page is locked "until your first paid invoice", which a referrer never has (`client/src/components/referrer-home/referrerData.ts`, `client/src/pages/goal/seeker-small/GoalShareHub.tsx`): referrers get the referrer invite, seekers the seeker copy.
- Settings says email covers "Accepts and replies" (`client/src/pages/goal/settings/NotificationsSection.tsx`) but chat replies aren't emailed: make the line true now; `FIRSTVISIT-seeker-email-steps` updates it when reply email ships.

## 3. Owner questions (not rows: frozen decisions)

1. Deadline with automatic return, and no charge when an employee passes: reopens D-147 and D-174/D-411. Rated 7/10.
2. One price instead of three bands: reopens D-219 frozen prices. Rated 5/10.
3. Referrer sign-in with a work Google/Microsoft account: the referrer login rule is founder-locked (D-030, D-408).
4. Turn on the AI model: `OPS-ai-model-on`, already waiting on the owner.
