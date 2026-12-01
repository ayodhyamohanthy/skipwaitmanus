# XP-first-experience: what stands between today's site and a 10/10 first visit (D-430)

Owner, Dec 1 2026 (D-430): nobody is pitched until each audience's first experience is 10/10. This packet holds the fixes found by walking the live site and by the signed-in Live QA runs. Each row lands alone on green required CI with captures at 1280 and 390, and changes no price, money rule, login rule or legal text.

## The bar (D-430 (1))
Each audience's core journey passes end to end on the live site with demo accounts; every screen on it is captured at 1280 and 390 with no open live-QA bug or "10/10 gap" issue; search to a sent request in under 2 minutes; work-email code to a referrer's first decision in under 2 minutes; no dead ends; nothing promises what does not work (D-153).

## Walk, Dec 1 2026 (signed out, live, 390 x 844)
- `/` is 8.4 screens. The cookie notice covers half the first screen, including the search; a large black section below the fold is mostly empty in a full-page capture.
- `/explore/stripe` is 25 screens: every careers-site job carries a paragraph of description, the three filters take a full screen, an empty "Open roles from verified employees" section sits above the real jobs, and the actions read "Ask for a referral" and "Request a referral" on the same page.
- The request sheet, the referrer sign-in dialog and `/jobs` behave; no console errors.

## Rows

### XP-company-jobs-scannable (Tier 2)
Make a company's jobs read like a careers page or LinkedIn's job list. Owns `client/src/pages/explore/CompanyJobs.tsx`, `client/src/pages/explore/companyJobs.test.tsx`, `client/src/pages/ExploreCompany.tsx`, `design/goal-ui/captures/xp-company-jobs/`.
- Each job shows title, locations, level and posted date; the description is not in the list (it stays one tap away on the posting).
- A keyword box ("Title or team") and the filters fit one compact row on desktop and a single "Filters" control on phones; counts shown like the worldwide list (D-424).
- One wording for the action everywhere: "Ask for a referral" (the page's own commit and the search results already use it).
- The empty "Open roles from verified employees" section is hidden while empty; its "Work at <Company>? Share a role" link moves below the jobs.
- Acceptance: at 390 x 844 the first screen shows the commit and the start of the job list; 50 jobs fit in at most 8 screens; red-first tests for the hidden empty section, the single action wording, and no snippet in the list; captures at 1280 and 390 before and after.

### XP-cookie-notice (Tier 2)
The cookie notice never covers the page's primary action. Owns `client/src/components/CookieConsent.tsx`, its test, the existing `/explore` page mount and mount regression test, and captures. A slim bar pinned to the bottom edge on phones (above the tab bar where one shows), the same two choices and the same privacy link and words, no layout shift of the search. Consent behaviour, storage and the analytics gate are unchanged. Acceptance: at 390 x 844 on `/` and `/explore` the search box and black commit are fully visible with the notice open; existing consent tests still pass; captures.

### XP-landing-mobile (Tier 2)
The phone landing's first screen holds one promise, the search and one commit, and the page is at most 3 screens. Owns `shared/landingContent.ts` (`MOBILE_LANDING_V2` only), `client/src/pages/GoalLanding.tsx` and its tests, captures. First run the D-414 rule 6 comparison of the live landing against the built `MOBILE_LANDING_V2` version at 390 x 844 and 320 x 568 (first-screen content, page height, time to the search) and record it in this packet; release the version that meets this row's bar. On Nov 30 the owner chose not to release `MOBILE_LANDING_V2` (D-421 (2)); D-430 (4) lets this row release it only if the recorded comparison shows it meets the bar and the live page does not. Check whether the empty black block is a lazily loaded image that fails to render; fix the cause, not the capture.

## Signed-in journeys, Dec 1 2026 (Live QA run 46585235290, journeys mode, web and API at the live SHAs)
Every step passed: seeker and referrer sign-in, a free-only wallet, the sandbox company page at 1280 and 390, a request with a document, the referrer's queue and locked preview, claim, accept, reveal and document access, the seeker's accepted view, cross-role and non-owner refusals (403/404), step back and withdraw. The captures show two first-experience gaps:
- The referrer's queue and both sides of the conversation name the request "Role from shared job link", not the role, so a referrer cannot judge it at a glance.
- The referrer queue and the conversation still say "ask" ("Read next ask", "My asks"); the open D-180 pull request owns that wording, so no row here.

### XP-request-role-title (Tier 1; migration-first packet ready)
A referral request carries the real role title wherever it is shown: the referrer's queue and preview, the conversation, My referrals and the review email. Sources in order: the picked catalog job's title (`catalogJobId`), else the job-link preview's `roleTitle` (`server/jobLinkPreview.ts`), trimmed and length-bounded; the placeholder only when neither exists. Constraint: `"Role from shared job link"` is also the marker that identifies a request's private `jobs` row (`server/db.ts` and `server/privateReferralRoutes.ts` match on that title or on the private description), so the packet must persist the title without breaking that identification (for example a separate column, or matching on the description alone first), with a migration-first plan, a backfill decision for existing rows and tests that private job rows still never appear publicly.

The executable [title packet](XP-request-role-title.md) keeps display metadata separate from billing inputs and private-job visibility. Its [migration-only child](XP-request-role-title-migration.md) must be applied and verified before schema-dependent runtime lands. Existing unknown titles are not fetched or guessed in a backfill. Both rows remain unfinished until their own verification; this architecture does not repair or release the feature.

## Signed-in pages, Dec 1 2026 (Live QA run 46585250879, navigate mode)
All 54 signed-in routes (seeker 16, referrer 7, employer 3, at 1280 and 390) answered 200 with no page, console, request or client errors and no sideways scroll. The phone captures show one first-experience gap across both sides: the word "ask" ("Get your asks answered", "New ask", "View ask", "Open asks", "My asks", "Read next ask", "No asks right now"), while D-173/D-180 make the user-facing unit a referral request. `D-180-referral-words` owns the money copy, the nav and My referrals' titles but waits on a long dependency chain and has not started.

### XP-referral-words-surfaces (Tier 2)
Replace the user-facing word "ask" with "referral request" (or "request" where the context already says referral) on the request list, the referrer queue and home, and both conversation views; IDs, routes, request stages, analytics names and money copy stay as they are (money copy stays with `D-180-referral-words`). Owns `client/src/pages/MyRequests.tsx` (non-title strings), `client/src/pages/MyCompanyInbox.tsx`, `client/src/pages/conversation/SeekerConversation.tsx`, `client/src/pages/conversation/ReferrerConversation.tsx`, `design/goal-ui/content.json` (the strings above), their tests, and captures under `design/goal-ui/captures/xp-referral-words/`. Acceptance: a render test per surface finds no whole word "ask" or "asks" in visible text; pinned tests updated with a `test-integrity` trailer naming D-180; captures at 1280 and 390.

## Status
- XP-cookie-notice: in progress — GPT-6.1 Sol · 836d — 2026-12-01 — compact phone bar and Explore mount; 89 focused tests, typecheck, token audit and 390/1280 captures pass ([PR #1868](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/1868)). Local DB unavailable; enabled Explore commit, exact-head CI and live acceptance remain unverified.
- XP-first-experience: registered by Claude Code · c9d4, 2026-12-01 (D-430); signed-in Live QA findings are added below when the runs finish.
- XP-company-jobs-scannable: in progress — GPT-6.1 Sol · 7d71 — 2026-12-01 — branch `agent/queue/xp-company-jobs-scannable`; 84 focused tests, typecheck/token/migration/trigger checks pass; [local captures and measurements](../../design/goal-ui/captures/xp-company-jobs/receipt.json): first job 608px, 50 jobs end at 5898px on 390×844; full suite/build and canonical release acceptance pending.
- XP-company-jobs-scannable: made green — Claude Code · 77ec — 2026-12-01 — took over the quiet claim. The jobs e2e still clicked "Request a referral" after the single wording became "Ask for a referral" (test label updated). The compaction had also folded "This list is partial and may omit openings." into the collapsed source details. A partial list is a material caveat (D-174 honest completeness, D-153), so that line stays visible above the jobs, and only the routine "covers this source only" note stays folded. Red-first unit tests for both; 67 unit tests, typecheck and token audit pass; e2e on required CI. Third e2e cause: inside the new wrapping `<label>`, a real browser names each filter dropdown with its selected option ("Location All locations"), so exact label lookups failed; each control now has an `aria-label` equal to its label (main's names restored), and on phones the e2e first opens the "Filters" button (the compact design). jsdom names them correctly either way, so the browser e2e on required CI is the proof; 68 unit tests pass.
- GPT-6.1 Sol · a581 — 2026-12-01 — XP-request-role-title packet and Base migration prerequisite specified (architect claim `58ef5c3a0`); runtime, production migration and live acceptance unverified.
