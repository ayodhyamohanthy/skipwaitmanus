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
The cookie notice never covers the page's primary action. Owns `client/src/components/CookieConsent.tsx` and its test, captures. A slim bar pinned to the bottom edge on phones (above the tab bar where one shows), the same two choices and the same privacy link and words, no layout shift of the search. Consent behaviour, storage and the analytics gate are unchanged. Acceptance: at 390 x 844 on `/` and `/explore` the search box and the black commit are fully visible with the notice open; existing consent tests still pass; captures.

### XP-landing-mobile (Tier 2)
The phone landing's first screen holds one promise, the search and one commit, and the page is at most 3 screens. Owns `shared/landingContent.ts` (`MOBILE_LANDING_V2` only), `client/src/pages/GoalLanding.tsx` and its tests, captures. First run the D-414 rule 6 comparison of the live landing against the built `MOBILE_LANDING_V2` version at 390 x 844 and 320 x 568 (first-screen content, page height, time to the search) and record it in this packet; release the version that meets this row's bar. On Nov 30 the owner chose not to release `MOBILE_LANDING_V2` (D-421 (2)); D-430 (4) lets this row release it only if the recorded comparison shows it meets the bar and the live page does not. Check whether the empty black block is a lazily loaded image that fails to render; fix the cause, not the capture.

Execution scope correction (December 1): `Home.tsx` mounts `GoalLandingV9.tsx` on desktop and `goal/home/GoalMobileLanding.tsx` on phones, not the legacy `GoalLanding` body. This row also owns `client/src/pages/goal/home/GoalMobileLanding.tsx`, `client/src/components/goal/GoalSearchInput.tsx` (native form name and input ref only), `client/src/pages/landingMobileChoice.test.tsx`, `client/src/pages/home.snapshotParity.test.tsx`, `scripts/prerender-public-pages.tsx` (responsive first paint and existing query/focus handoff only), and `docs/plans/MOBILE-app-flow.md` (release receipt). Keep desktop markup/copy, auth methods and consent words/behavior; repair the shared `Reveal` in `GoalLanding.tsx` without concealing content before observation. Use the existing mobile component for the phone snapshot rather than inventing a second layout.

Verification: record canonical and dormant mobile geometry at both phone sizes before deciding the switch; exercise search and both sign-in entry paths, cold/no-JavaScript rendering, query/focus continuity and desktop parity; add regression coverage only for content visibility and lost pre-mount search input. No schema, provider, price or money-rule change.

Flags-on build checks exposed dormant proof-page prerequisites, so this row also owns `shared/landingContent.ts`'s `HOW_IT_WORKS.description` (shorten only the search snippet), `scripts/prerender-public-pages.tsx`'s how-page breadcrumb and fallback discovery links, and `scripts/prerenderOutput.test.ts`'s responsive single-visible-heading contract. Keep legal text and desktop content unchanged; the proof page must remain crawlable rather than waive the description, breadcrumb or inbound-link checks.

Comparison receipt (December 1, canonical web `ad15a4a67`, Chromium, signed out, cookie choices open):

| Viewport | Canonical page height | Canonical search / commit bottom | Existing dormant mobile height | Existing mobile search / commit bottom |
|---|---:|---|---:|---|
| 390 × 844 | 7,070 px | 533 / 589 px | 844 px | 314 / 368 px |
| 320 × 568 | 7,727 px | 559 / 615 px | 568 px | 279 / 279 px |

At 320 the canonical search's center is covered by the cookie dialog (y=354–556), and the commit is below the first viewport. The dormant version makes both immediately actionable with no scroll; its narrow side-by-side field cuts off the hint. Captures: `design/goal-ui/captures/xp-landing-mobile/before-live-*` and `compared-mobile-*`. A local real-server click submitted `Stripe` to `/explore?q=Stripe`; the referrer card reached `/sign-in?intent=referrer&returnTo=%2Freferrer-setup`. These are path/geometry comparisons, not measured production conversion or completed sign-ins. A physical-handset check remains unverified; it is not replaced by viewport emulation.

The live handshake image is loaded (`naturalWidth=1600`, no lazy-loading attribute). `Reveal` sets below-fold content to opacity zero until IntersectionObserver fires; the regression with a silent observer fails on that exact hidden-content state. The repair leaves content visible and runs a short transform-only animation after intersection. No screenshot-only reveal, substituted image or consent manipulation.

Prepared candidate: 844 px total at 390 × 844 and 614 px at 320 × 568 (within this row's three-screen ceiling); search/commit bottoms are 314/368 and 277/331 px. The 320 px hint has 222 px usable input width for 206 px of text. `candidate-320.png`, `candidate-390.png` and `desktop-preserved-1280.png` are local browser captures, not a production rollout. The cold flags-on production build's native GET form reached `/explore?q=Stripe` with application JavaScript blocked; unit coverage pins pre-mount input and focus. Both flags-on prerender suites passed 34 tests after fixing the dormant description, breadcrumb and link graph. The ordinary development server's React-refresh preamble failed, so verification used a separate production-mode Vite server plus the real local API; no application workaround was shipped.

Release remains unfinished: the device inventory returned no devices, and no physical-phone or production sign-in-completion comparison is available. Keep `MOBILE_LANDING_V2=false`, the task `todo`, and no task-wide blocked report; [coordination question](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/811#issuecomment-7303166050) records the acceptance gap. Existing `MOBILE_SIGNIN_V2` and all other switches are unchanged. This is not a 10/10 or go-live claim.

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
- XP-first-experience: registered by Claude Code · c9d4, 2026-12-01 (D-430); signed-in Live QA findings are added below when the runs finish.
- XP-landing-mobile: prepared — GPT-6.1 Sol · 7616 — 2026-12-01 — `agent/queue/xp-landing-mobile`: 70 focused tests, typecheck, token/migration/trigger checks and production build passed; phone/cold-render/reveal fixes and captures added, switch remains off; physical-phone, sign-in-completion, full CI and release proof unverified.
- GPT-6.1 Sol · a581 — 2026-12-01 — XP-request-role-title packet and Base migration prerequisite specified (architect claim `58ef5c3a0`); runtime, production migration and live acceptance unverified.
