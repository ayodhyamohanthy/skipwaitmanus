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
- Refuse early: check the link when it is pasted (before the résumé step), never only at send. Owner's hands-on test (Dec 9, round 3): one listed job per company for 12 companies; 5 recognised (2 with the page title as the role, e.g. "Careers at Nintendo - Join Our Team"), 7 refused with "The link matches several companies. Name the employer's domain". Ask "Which company?" by name, never by domain; a private-link company mismatch is also checked before the form is filled. Owner's live test Dec 9: a real OpenAI link on OpenAI's page took the résumé and was then refused with "This job link is not from OpenAI".
- Tests: OpenAI Ashby link with zero verified referrers resolves to `openai.com` and sends; an unknown board still refuses with the current error; a board token belonging to another company never matches.

### 2.2 `FIRSTVISIT-discovery-ranking` (Tier 2)
Worldwide discovery picks the company a person means.
- In `server/companyDiscovery.ts` / `server/companyDiscoverySources.ts`: rank exact-name candidates by the parent organisation (prefer the Wikidata item that is not a subsidiary/"country branch" of another candidate, the registrable `.com`/global domain, and higher sitelink counts) and drop candidates whose label only shares a word. Deterministic fixtures for Amazon, Meta, Deloitte, Google.
- In `server/discoveredJobBoards.ts`: a board proven only by the domain-label slug (e.g. `apply.workable.com/amazon`) is not shown as `listed` when it returns zero jobs or its name differs from the company; record it as unproven instead (D-424 (3) proof rules unchanged otherwise).
- Never invent data (D-086/D-087): no hand-typed job counts or employees.
- Dec 11 check (`scripts/firstvisit-directory-check.mjs`, [table](../qa/firstvisit-top-employers.md)) adds fixtures: Netflix → `netflix.net`; PayPal and Ola return no candidate at all. Run the script before and after this row.

Execution/evidence (2026-12-12; primary's inspected Wikidata entities; implementation contract for this existing row):
- Keep evidence/ranking server-only in `server/companyDiscoveryRanking.ts`, keeping `server/companyDiscovery.ts` under 300 lines; preserve the `discoverCompanies` export and strict public `discoveredCompanySchema`. Validate English/multilingual (`en`/`mul`) labels and aliases, statement ranks/current `P749`/`P137` links and complete sitelink counts. Apply relevance → ranking → domain deduplication → cap → strict public projection.
- [Amazon Q3884](https://www.wikidata.org/wiki/Q3884) prefers `amazon.com`; country websites have normal rank. [Meta Q380](https://www.wikidata.org/wiki/Q380) has the multilingual alias `Meta` and label `Meta Platforms`. [Deloitte Q491748](https://www.wikidata.org/wiki/Q491748) is a [professional services network Q7248095](https://www.wikidata.org/wiki/Q7248095) (qualifies as an organisation), with preferred `deloitte.com`; regional [Q15805005](https://www.wikidata.org/wiki/Q15805005) and [Q18046528](https://www.wikidata.org/wiki/Q18046528) link to it through `P749`.
- [Netflix company Q116452644](https://www.wikidata.org/wiki/Q116452644) has only `ir.netflix.net`; [service Q907311](https://www.wikidata.org/wiki/Q907311) has preferred `netflix.com` and `P137` operator Q116452644. [PayPal company Q135683185](https://www.wikidata.org/wiki/Q135683185) has a multilingual label but no `P856`; [service Q483959](https://www.wikidata.org/wiki/Q483959) has `P856` `paypal.com` and `P137` Q135683185. Permit same-brand operator-linked website transfer only among already retrieved candidates; use verified `P137`, not unverified `P127` or `P178`.
- [Ola Q19059388](https://www.wikidata.org/wiki/Q19059388) is labelled `Ola Cabs` with English alias `Ola`; the existing company-only pass finds it while the primary first eight results contain no company. Drop word-only label matches while preserving legal forms, validated aliases, in-word typing, spelling-repaired effective queries and explicit regional queries.
- No direct product/service admission, guessed domain, recursive entity fetch or parent enumeration. Preserve the article-recovery one-read limit, existing four-second deadline, caches, budgets, breakers and degraded outcomes; no new source or request expansion, environment/dependency/schema/migration/auth/money/legal change.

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
- The refund rule is one long legal sentence repeated on many screens: product screens get one plain sentence each (what happens to the referral, when), linking to the policy page. The policy pages' legal text is owner-controlled: change it only with his approval.
- Sync `client/src/content/guides.ts`, `CancellationPolicy.tsx` and `RefundPolicy.tsx` only where they state behaviour, not legal terms (legal text is owner-controlled: flag any needed legal change as an owner question).

### 2.10 `FIRSTVISIT-inbox-alerts` (Tier 2)
- "Open requests 0 of 3" shows beside 2 active requests: the count reads the same active set the list shows.
- After a pass the request page still says only "Waiting"; show the pass and the next step on the request itself, not only in alerts.
- Seeker Inbox lists 89 withdrawn requests under "Waiting on them" (`client/src/pages/goal/inbox/GoalInbox.tsx`): withdrawn and closed requests leave active groups.
- Referrer's empty Inbox says "Find a referrer": role-aware empty states.
- Referrer has 118 unread alerts, mostly for withdrawn requests, and tapping one opens an empty page (`client/src/pages/goal/alerts/GoalAlerts.tsx`, notification writers): when a request is withdrawn, mark its referrer alerts resolved (read) and make a stale alert open a plain "This request was withdrawn" state, never an empty page.
- Every account menu shows "Employer dashboard" and "Internal openings" (`client/src/components/AccountMenu.tsx`): show them only to accounts that can use them (D-153 zero dead links).

### 2.11 `FIRSTVISIT-polish` (Tier 2)
- One name: "Referral request sent to <Company>" everywhere; `client/src/pages/Ask.tsx` still says "Ask sent to" / "See my asks" (D-173/D-180: "ask" is internal).
- My referrals leaves the right half blank on a laptop: fill or centre it per `DESIGN.md`, captures at 1280 and 390.
- The invite page is locked "until your first paid invoice", which a referrer never has (`client/src/components/referrer-home/referrerData.ts`, `client/src/pages/goal/seeker-small/GoalShareHub.tsx`): referrers get the referrer invite, seekers the seeker copy.
- Settings says email covers "Accepts and replies" (`client/src/pages/goal/settings/NotificationsSection.tsx`) but chat replies aren't emailed: make the line true now; `FIRSTVISIT-seeker-email-steps` updates it when reply email ships.

## 2c. Fix now (owner's second live audit, Dec 9 2026)

### 2.12 `FIRSTVISIT-signin-landing` (Tier 1, sign-in)
A seeker sign-in landed on the pricing page. Reproduce every entry (landing, /explore, /ask, company page, email link, Google) and make each land where its page asked (PR #2383's `seekerSignInReturnTo`) or on /explore. Login rule unchanged (D-030/D-406).

### 2.13 `FIRSTVISIT-pricing-consistency` (Tier 1, money copy)
/plans shows Buy buttons, /pricing says checkout isn't switched on, /premium says extras are paused; the free tier says "verified card required" while the card switch (D-079) is off; /developers names Land and Concierge plans that no longer exist. Round 3: "Buy" on /plans opens a real $4.49/month cart (banded sales are on, `BANDED_SALES_ENABLED=true`), so /plans is right and /pricing ("Checkout is not switched on yet") and /premium ("extras are paused") are wrong. Billing shows "3 each month" beside "Used this cycle 21" with no per-request history: add the per-request ledger lines the summary already has (`summary.ledger`). Every pricing surface reads one source (`shared/planFamily.ts`, `docs/PRICING.md`, `BANDED_SALES_ENABLED`) and says the same true thing. No price changes (D-219, owner-reserved).

### 2.14 `FIRSTVISIT-job-levels` (Tier 1, money)
1,169 catalog roles are Entry/junior against 7 Mid-level; a Stripe account executive shows Entry/junior. Requests are charged by level, so this misprices. Fix `shared/jobLevel.ts` (title-first rules for non-engineering ladders: account executive, manager, lead, director) and re-level the catalog through the existing sync; publish the before/after level distribution. The quoted level stays the charged level (PR #2383).

### 2.15 `FIRSTVISIT-demo-isolation` (Tier 1, privacy)
The demo referrer's queue says "Verified · Stripe" though its company is reviewer.skipwait.me. Prove with tests and a live check that demo/sandbox logins can never see a real seeker's request and real referrers never see demo requests (D-393), and show the demo account's real company. Round 3: a demo seeker's Stripe request was reported as "It reached verified stripe.com employees" (`client/src/pages/explore/useAskComposer.tsx`) and landed with the demo referrer labelled "Verified · Stripe", whose verified domain is reviewer.skipwait.me, while the public API says Stripe has no referrer. Sandbox-to-sandbox delivery is by design (D-393); the sentence and the label are false. Prove a real seeker's request can never reach a demo login.

### 2.16 `FIRSTVISIT-demo-accounts` (Tier 2)
Demo accounts are buried under 88 withdrawn requests and 99 unread alerts, so a reviewer never sees a successful referral. Reset the sandbox accounts through the seed script (`scripts/seed-test-accounts.ts` family) to one clean, labelled demo journey ending in "Referred"; sandbox only, never real data (D-086/D-087).

### 2.17 `FIRSTVISIT-employer-brands` (Tier 2, positioning)
The employer page lists 38 brands under "Companies on skipwait.me", which reads as endorsement (D-323: name no employer, claim no approval). Replace with a neutral, true statement or a search box; no logos implying partnership.

### 2.18 `FIRSTVISIT-location-facets` (Tier 2)
"Dublin", "Dublin, IE", "Dublin, Ireland" and "LOCATION" appear as separate filter options. Facets group by the gazetteer place (`server/jobPlaces.ts`), drop placeholder values like "LOCATION" at sync, and keep raw text only for unresolved places. Coordinate with `LOC-job-places`.

### 2.18a `FIRSTVISIT-location-facets-worldwide` (Tier 2)
The worldwide company page (`server/discoveredJobsPage.ts`, a company SkipWait reads from its own board at lookup time) still counts raw location text and filters by the exact string, so it shows the same "Dublin" / "Dublin, Ireland" split. Use `jobPlaceFacets` and the resolver's `matcher` there as §2.18 does for `/jobs` and listed company pages; keep its 2,000-job hold and 50-a-page shape.

### 2.19 `FIRSTVISIT-company-cls` (Tier 2, performance)
Company pages shift while loading on phones (CLS 0.275; target under 0.1). Reserve space for the logo, header, job list and optional facts; prove with a throttled-phone Lighthouse run before/after.

## 2d. Build order (owner, Dec 9 2026)

The queue now follows this order after the fix-now rows. Existing rows were moved up, not rewritten.
1. **A reason to join.** `D-099-bonus-release` moved up, then `REFERRER-why-bonus`: the sourced "your employer may pay its own referral bonus" line on referrer sign-up and home, and a private tracker (referred, interview, hired, bonus due) on the referrer's own requests. Never a SkipWait payout (D-055); the tracker reuses `OUTCOME-*` reports when they land.
2. **A one-minute referral.** `REFER-packet`, `REFER-packet-release`, `FIRSTVISIT-packet-contact` moved together, then `REFER-endorsement-draft`: a drafted endorsement note from the seeker's reasons and résumé that the referrer edits and copies; deterministic template now, AI wording once `OPS-ai-model-on` lands.
3. **Who do you already know?** `WARM-ui`, `WARM-path-finder` moved up, then `WARM-sources` (architect): add college and past-employer matches next to LinkedIn connections, same on-device privacy rule.
4. **Surface the AI already built.** `SKIPPY-surface`: link Skippy from the seeker's main screens and turn assistant access on, after its release gates pass (D-201) and `OPS-ai-model-on`.
5. **Public proof.** `OUTCOME-*` moved up, then `PROOF-public`: accept rate, response time, referrals completed and consented stories, each with its live source and date (D-088) and k-anonymity floors (D-426).
6. **Evidence for vouching.** `VOUCH-evidence` (architect): verified past employers (D-057), work samples (existing pinned work), an AI brief of résumé against job, an optional short intro call.
7. **Alerts beyond email.** `PUSH-*` stays; `ALERTS-channels` (architect): Slack/Teams and WhatsApp. WhatsApp's business API is paid, so its spend goes to the owner (D-031, D-428).
8. **Employers pay, seekers don't.** Not a row: it reverses frozen seeker pricing (D-219) and sells to employers, both owner-reserved. Owner question below.

## 2e. Round 3: hands-on flow test (owner, Dec 9 2026; demo seeker and referrer, desktop and phone)

Held up: 79 sitemap pages load with no errors or broken links; private data refused signed out; admin data refused to a normal account; no name, email or file reaches the referrer's browser before acceptance; sign-out is immediate; fake PDF rejected; chat escapes markup; a double click sends one request; jobs filters correct; layout holds at 320/390/820. Outcome tracking exists (Interviewing, Offer, Hired, thank-you, pay it forward), so `REFERRER-why-bonus` reuses it rather than waiting for `OUTCOME-*`.

### 2.20 `FIRSTVISIT-accept-confirm` (Tier 1, privacy)
Pressing "A" on the referrer queue accepts at once with no confirmation, revealing both names and the résumé (`client/src/components/goal/GoalDecisionBar.tsx`, `client/src/pages/MyCompanyInbox.tsx`). Acceptance needs an explicit confirm step (keyboard included: a shortcut may open the confirm, never complete it); pass stays one step. Tests for click, keyboard and screen reader.

### 2.21 `FIRSTVISIT-credit-refund-bugs` (Tier 1, money, highest priority)
A completed referral ended free (balance back to 3 of 3) and a withdrawal after a pass refunded. Reproduce both on the real ledger, compare with D-034 (spent at first visibility), D-147 (decline keeps it spent) and D-038 (referred within 5 days), fix the code where it breaks the decision, and add ledger tests for referred, passed-then-withdrawn and accepted-then-stepped-back. Report the affected production rows by count, never by person. Coordinates with `FIRSTVISIT-money-truth`, which owns the copy.

### 2.22 `FIRSTVISIT-hired-ending` (Tier 2)
After the seeker marks Hired, the referrer's thread shows "This thread isn't available" and their alert says "Referral progress: Closed", never "Hired"; a thank-you sent without the wall option is readable only in that thread. Keep the thread readable for both people after a terminal outcome, name the outcome truthfully in the alert, and show the thank-you on the referrer's home.

Status: FIRSTVISIT-hired-ending: done — 1c1703739, 4ac6d2642, 8aba6204a — Claude Fable 5.2 · 7f9b — 2026-12-09. `GET /api/company-referrals/:id` serves a closed request to the referrer whose own acceptance is recorded (never after a pass, never on an assignment alone); the résumé stays closed, D-019(e) rule untouched. The progress alert says "Hired". The home's thank-you card counts notes kept off the wall and links to the inbox without quoting them. A hire stays in the referrer's private record instead of dropping every count to zero (`getPrivateReferrerImpactSummary`). Evidence: branch agent/queue/firstvisit-hired-ending @ 8aba6204a, pull request #2394. Red first: in `server/hiredEnding.test.ts` the detail read and both Hired-alert cases failed before the change; 3 of 6 in `client/src/pages/referrerHomeThankYous.test.tsx`; the hire case in `server/db.referrerImpact.test.ts`. Gate (this branch together with this session's other two FIRSTVISIT branches, merged with origin/main 1e842a15): check 0 · token audit OK · migration lint OK · deploy triggers OK · vitest 1,095 files passed / 16,228 tests passed / 28 skipped / 0 failed · build 0. CI on e9c71ba0b (this branch merged with main 54bc01e40): typecheck, unit + component + route tests, production build and e2e journeys green ([run 48263181170](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/48263181170)). Browser: none (no local database). Live: UNVERIFIED (not deployed when this line was written). Left out: the seeker's own lists and thread still label a hire "Closed" (`client/src/components/requests/askView.ts`, `requestModel.ts`, `statusHelp.ts`); that wording is shared with other closed states and needs its own row or the owner's word.

### 2.23 `FIRSTVISIT-chat-live` (Tier 2)
A message didn't appear on the other person's open conversation within 45 s, either direction, until reload. Poll the open thread (React Query `refetchInterval`, a few seconds while visible, paused when hidden) or use the existing worker; no new dependency without approval.

Status: FIRSTVISIT-chat-live: done — 0a669a34f, 685b42c03 — Claude Fable 5.2 · 7f9b — 2026-12-09. An open thread asks for new messages every 5 s while the page is visible and online (`client/src/pages/conversation/useLiveMessages.ts`, no new dependency); the refresh carries `?poll=1`, the same authorised read that skips only the conversation-viewed activity row. A refresh never undoes a message just sent. Evidence: branch agent/queue/firstvisit-chat-live @ 09ceea763, pull request #2395. Red first: the activity-row case in `server/conversationPoll.test.ts` failed before the change, and both appears-while-open cases in `client/src/pages/referralConversation.live.test.tsx` fail without the page change. Gate (this branch together with this session's other two FIRSTVISIT branches, merged with origin/main 1e842a15): check 0 · token audit OK · migration lint OK · deploy triggers OK · vitest 1,095 files passed / 16,228 tests passed / 28 skipped / 0 failed · build 0. CI on 151d43684 (this branch merged with main 54bc01e40): typecheck, unit + component + route tests, production build and e2e journeys green ([run 48263183235](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/48263183235)). Browser: none (no local database). Live: UNVERIFIED (not deployed when this line was written). Left out: a status change (Accepted to Referred, and later ones) still reaches the other person's open page only on reload; this row covers messages.

### 2.24 `FIRSTVISIT-language-switch` (Tier 2)
With español chosen, five screens stayed English. Offer only languages whose translations exist (D-093 language row stays the owner's), or hide the switch; never a setting that does nothing (D-153).

### 2.25 `FIRSTVISIT-invite-links` (Tier 2)
Free users see "Your personal link is unavailable" until a first paid invoice (`client/src/pages/goal/seeker-small/GoalShareHub.tsx`), and the referrer's "personal" invite link is the generic skipwait.me/verify. Give every account an attributed link (existing invite/BYOR machinery), with no credit or reward attached unless a decision says so (D-457).

### 2.26 `FIRSTVISIT-drafts-keep` (Tier 2)
Drafts drop the résumé and the private link. A saved draft keeps the selected résumé reference and the private-link code (never file bytes in local storage); the phone request sheet gives the form more than 478 of 844 px by collapsing the refund paragraph into one line and a link.

### 2.27 `FIRSTVISIT-referrer-settings-truth` (Tier 2)
The referrer's screen says "3 / 3 capacity remaining" while account data says 28 used and at capacity (`GoalReferrerHome.tsx`); clearing the work function says "SETTINGS SAVED" but keeps the old value (`client/src/pages/goal/referrer/GoalReferrer.tsx`). Both read and write the server's truth.

Status: FIRSTVISIT-referrer-settings-truth: done — f585e5757, d7a73d87a — Claude Fable 5.2 · 7f9b — 2026-12-09. Choosing no work function saves an empty list and the select shows what the server kept. The home bundle carries the monthly read model in a `home` section (still one request) and the home shows its total, used, left and at-capacity state; like `/queue`, a used-up month never hides a waiting request. Evidence: branch agent/queue/firstvisit-referrer-settings-truth @ 761e122e9, pull request #2396. Red first: the three new cases in `client/src/components/referrer/capacitySettings.test.tsx` and the three new cases in `server/referrerHomeBundle.test.ts` failed before the change. Gate (this branch together with this session's other two FIRSTVISIT branches, merged with origin/main 1e842a15): check 0 · token audit OK · migration lint OK · deploy triggers OK · vitest 1,095 files passed / 16,228 tests passed / 28 skipped / 0 failed · build 0. CI on addc496c9 (this branch merged with main 54bc01e40): typecheck, unit + component + route tests, production build and e2e journeys green ([run 48263202545](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/48263202545)). Browser: none (no local database). Live: UNVERIFIED (not deployed when this line was written). Left out: the at-capacity sentence ("Review open referral requests before taking on more") was written for the open-load meaning and now also shows for a used-up month with nothing waiting; "used this month" keeps its interim definition (`server/referrerHome.ts`), which still awaits the owner's confirmation; and the `home` section re-reads the new-requests list once per home load, which a follow-up can fold into the bundle's own read.

### 2.28 `FIRSTVISIT-speed-a11y` (Tier 2)
Every page but the landing takes 3.3–4.0 s to show anything on a simulated slow phone (landing 2.0 s, target 2.5 s); company and plans pages scroll sideways at about 680 px; 15 accessibility rule failures across 58 page views and no skip link. Prerender or ship the shell's first paint like the landing, fix the overflow, add a skip link and fix the axe failures; prove with throttled Lighthouse and axe before/after.

Not a row: recruiting referrers at five companies is outreach, which the owner put after product. The public API shows referrers at 3 of 39 companies.

## 3. Owner questions (not rows: frozen decisions)

1. Deadline with automatic return, and no charge when an employee passes: reopens D-147 and D-174/D-411. Rated 7/10.
2. One price instead of three bands: reopens D-219 frozen prices. Rated 5/10.
3. Referrer sign-in with a work Google/Microsoft account: the referrer login rule is founder-locked (D-030, D-408).
4. Turn on the AI model: `OPS-ai-model-on`, already waiting on the owner. Build items 2 and 4 depend on it.
5. Employers pay, seekers don't: a referral programme sold to companies that files accepted referrals into their hiring system. It reverses D-219 seeker pricing and needs D-323 positioning; rated 8/10 on the evidence that it removes the policy fear stopping employees, against the risk that employer sales are slow and SkipWait has no employer pipeline today.
6. WhatsApp alerts: paid business API; approve a budget or skip.

## Status
- FIRSTVISIT-job-levels: in-progress — GPT-6.1 Sol · ded3 — 2026-12-11. Branch: `agent/queue/firstvisit-job-levels`.
- FIRSTVISIT-discovery-ranking: done — ef3745b0c — DeepSeek V4.1 Flash · 82c9 — 2026-12-16 — red baseline 29 failed/99 passed preserved; ranking module server/companyDiscoveryRanking.ts + en/mul alias/rank/P749/P137/sitelink evidence in server/companyDiscoverySources.ts + wiring in server/companyDiscovery.ts (242 lines); guessed domain-label boards stay unproven when empty or name-mismatched (server/discoveredCompanyJobs.test.ts). Focused 4 files 128/128 pass; related 12 files 307/307 pass; pnpm check 0, token audit OK, migration lint OK, deploy triggers OK, build 0; full vitest 18,704 pass/45 skipped with 3 unrelated macOS path/parallel flakes (2 pass alone, 1 temp-dir cleanup race), no owned-file failure; CI/live proof pending.
- FIRSTVISIT-job-link-company: in progress — GPT-6.1 Sol · 73c8 — 2026-12-12 — fixed two stale hosted-job-link copy expectations that failed PR #2538 unit shard 1; focused Vitest: 4 files, 126 tests passed. Full typecheck/build/e2e on the current head, MySQL integration and live acceptance remain unverified — branch [agent/queue/firstvisit-job-link-company](https://github.com/ayodhyamohanthy/skipwaitmanus/tree/agent/queue/firstvisit-job-link-company).
- FIRSTVISIT-accept-confirm: done — c35043149 — Claude Code · a6eb — 2026-12-09. Evidence: branch agent/queue/firstvisit-accept-confirm @ 274d69d72, merged with origin/main 7c809a4cf. Red first: 7 of 8 new tests failing before the change in `client/src/pages/myCompanyInbox.acceptStep.test.tsx`, then the into-view assertion. Gate: check 0 · token audit OK · migration lint OK · deploy triggers OK · vitest 1,091 files passed / 16,207 tests passed / 28 skipped / 0 failed · build 0. Browser (mocked API, production build): the A key and the button open the accept step and post nothing; one decision with the confirmation after the tick, at 1280×800, 390×664 and 320×568 ([captures](../../design/goal-ui/captures/firstvisit-accept-confirm/README.md)). CI e2e on 274d69d72: 327 journeys passed, the four updated queue journeys among them ([run 48256578865](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/48256578865)). Live: UNVERIFIED (no signed-in session outside the pipeline). Left out: none; pass stays one step.
- FIRSTVISIT-directory-top-employers: done — Claude Code · db76 (took over GPT-6.1 Sol · b7e2's quiet claim) — 2026-12-11. The curated seed itself landed as `JOBS-index-seed-global` (#2490, e12251107, D-503 (6)): 411 employers, 204 whose own Greenhouse, Ashby or Lever board passed the D-424 (3) proof, admitted by the jobs-index sweep at its daily cap; no directory row typed by hand (D-086). Employers with no readable board are answered by the worldwide lookup at their official domain with the waiting request (D-503 (3)). Evidence: `scripts/firstvisit-directory-check.mjs` (50 most-searched employers, India and global, signed out; tests in `scripts/firstvisitDirectoryCheck.test.ts`) on live at 03:02 UTC: 43 of 50 answer with the right company (12 listed, 31 worldwide on the official domain), against the Dec 9 state in §0 (39 listed; Google, Microsoft, Flipkart and others absent). Wrong company: Amazon → amazon.it, Meta → meta.org, Netflix → netflix.net, Deloitte → Deloitte Deutschland; not found: PayPal, Ola; all handed to `FIRSTVISIT-discovery-ranking` (§2.2). Listed with no open jobs: IBM, Accenture, KPMG, Capgemini, TCS, Infosys, Wipro, Cognizant (systems SkipWait does not read; Workday stays the owner's, D-503 (4)). Full table: [docs/qa/firstvisit-top-employers.md](../qa/firstvisit-top-employers.md). Rerun the script to measure the sweep's admissions.
- FIRSTVISIT-location-facets: done — Claude Code · db76 (took over GPT-6.1 Sol · 81c9's quiet claim) — 2026-12-11. One location option per place on `/jobs` (`server/jobExplorerStore.ts`: each distinct stored list read once, `GROUP BY SHA2(j.locations, 256), j.workMode`) and on listed company pages (`server/jobCatalogRoutes.ts`), grouped by `server/jobPlaceFacets.ts` and counted with the location filter's own `compile`, so an option's count is what choosing it shows (Remote now counts every remote job, as the filter always did). `server/jobPlaces.ts` gives each source location its option: a gazetteer place labelled as the location box labels it ("Dublin, Ireland" and "Dublin, IE" → "Dublin, Leinster, Ireland"); a name several real places share, with no qualifier, stays one shared-name option that takes in its own cities ("Dublin"), never a guessed parent (D-464); unresolved text kept as written. It now also reads postal region codes ("Austin, TX", "Vancouver, BC"), "Country - City" and "US-CA-City" forms, a trailing country with no comma ("London UK", "London-UK"), everyday country names (UK, Korea, UAE, Czech Republic) and a city inside its same-named region as one place ("Seoul"). Sync drops board placeholders ("LOCATION", "TBD", "n/a"; `isPlaceholderLocation`), keeping `rawLocation` as sent. Evidence: red-first tests in `server/jobPlaces.test.ts`, `server/jobPlaceFacets.test.ts` (brute-force equality with the filter), `server/jobExplorerStore.test.ts`, `server/jobCatalogRoutes.test.ts`, `server/jobSources/sync.test.ts` and `server/jobSources/locationFiltering.test.ts`; real-MySQL `e2e/jobs-results.e2e.ts`; run offline over the live `/jobs` vocabulary (18,154 jobs, Dec 11): 1,751 raw options → 1,078, 75 ms cold and 40 ms warm, "LOCATION" gone, the Dublin spellings one option (411). Left as text by design: multi-office lists ("CA | New York City"), regions like AMER/EMEA, office names. Worldwide company page: §2.18a.
