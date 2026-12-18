# RSEARCH-release proof (D-460, D-475, D-526)

**Session:** ZCode · 7a9f · **Branch:** `agent/queue/rsearch-release` · **Date:** Dec 18 2026
**Task:** Turn on referrer candidate search after signed-in seeker and referrer journeys on desktop and phone, publish the owner-approved Privacy sentence in the same pull request, and leave the 24-hour Sentry watch as monitoring after the flip.

## What changed

- **Source switch:** `shared/referrerSearch.ts` sets `REFERRER_SEARCH_ENABLED = true` (source-only constant; `false` is the one-line rollback). No Worker or container variable is added; `.env.example` documents `REFERRER_SEARCH_ENABLED=true`.
- **Privacy Policy §05:** `client/src/pages/TrustPrivacy.tsx` publishes the D-526 sentence word for word after the near-me paragraph and before the provider paragraph, with `updated` set to **18 Dec 2026**. `client/src/pages/trustPrivacy.test.tsx` pins the exact sentence, the date and the placement between those neighbours. The sentence stays on `/privacy` if the switch is rolled back (D-526).
- **Seeker surface:** `FindMeToggle` in Settings → Privacy is now live: off by default, approved profile snapshot preview, company exclusions, and the Interests list with the exact quote and resume choice before Accept.
- **Referrer surfaces:** `/referrer/find-candidates` is mounted behind the switch at 1280 and 390, with page title and shell metadata; `FindCandidatesEntry` shows the k = 3 company count and a working link on `/referrer-home` (below the request-list and capacity anchors so the phone performance-budget readiness layout is unchanged) and in the verify done state. Candidate cards remain anonymous (no name, photo, email, current employer or resume); job-function and notice-period facts stay filter-only.
- **No new migration:** the additive `0153` schema is already on main (`RSEARCH-migration`). No price, payment, refund, login, identity or new legal wording change (the only Privacy text change is the owner-approved D-526 sentence; the Azure clause from D-527 remains as merged).
- **Inbox company-name fix:** `referrerSearchInterestSchema.companyName` now validates the server-derived directory name with control-character refusal only (`directoryCompanyName`), not the user free-text contact detector, so real names containing seven or more digits (for example a fictional `Cedar Search <digits>`) cannot turn `/api/referrer-search/interests/mine` into a 503. `shared/referrerSearch.test.ts` pins `3M 1234567`, and the real-server journey's fictional company names exercise the path.

## Automated checks (this branch, Dec 18 2026)

| Check | Result |
| --- | --- |
| `pnpm check` | pass |
| `shared/referrerSearch.test.ts`, `server/referrerSearch.test.ts`, `server/referrerSearchRoutes.test.ts`, `client/src/pages/trustPrivacy.test.tsx`, `client/src/components/offers/findMe.test.tsx`, `client/src/pages/goal/referrer/findCandidates.test.tsx` | **89/89** passed (shared 38, server service 26, routes 8, Privacy 3, Find-me UI 6, candidate UI 8) |
| `client/src/pages/verifyGoal.test.tsx` | **30/30** passed |
| `scripts/goalUiCoverage.test.ts`, `client/src/test/goalPagesBoundary.test.ts`, `server/scheduledJobRegistry.test.ts`, `server/configContract.test.ts`, `scripts/briefContract.test.ts`, `scripts/seoRouteCoverage.test.ts` | **187/187** passed |
| `node scripts/design-token-audit.mjs` | pass (no legacy/off-brand colors) |
| `bash scripts/lint-deploy-migrations.sh` | pass |
| `node scripts/check-deploy-triggers.mjs` | pass (workflow path filters cover build inputs) |
| `pnpm build` | pass (client PWA, prerender and server bundle) |

The Pages middleware route table (`functions/_middleware.ts`) lists `/referrer/find-candidates` so the signed-in page answers 200 rather than a misleading 404 status; `docs/BRIEF.md` stays under its 10 KB cap (10,239 bytes) with the released line. Full local `pnpm vitest run`: 1,509 files, 23,750 passed, 59 skipped; the brief/route failures found in that run were fixed and pass 70/70, the four server tests that failed under parallel load pass 75/75 alone, and the three process tests (`branchHygiene`, `syncClone`, `syncTidy`) are the known macOS-only local failures.

## Real-server browser journey (1280 and 390)

Test: `e2e/referrer-search-release.e2e.ts` — **pass** (four consecutive local runs after fixing the test's first-page cap; latest runs 36.0 s, 34.6 s, 29.6 s, 30.7 s; **pass 27.4 s on a freshly prepared local MySQL database** that reproduced the CI inbox failure before the company-name fix; **pass 30.3 s** after moving the referrer-home entry below the readiness anchors). The phone Slow 4G performance-budget test `e2e/perfBudget.e2e.ts` also **passes** locally after that placement (`55.5 s`), keeping `referrer-home` a valid measured route.

Environment and isolation:

- `pnpm build` output served as `dist/index.js` on an ephemeral loopback port with `NODE_ENV=test`, `TZ=UTC`, `DATABASE_URL` pointing at the local e2e MySQL `skipwait` database, `BILLING_ENV=test`, `BANDED_SALES_ENABLED=true` (the production sales path), `SKIPPIE_AGENT_ENABLED=true`, `SKIPPIE_AGENT_USER_IDS=all` and placeholder Chargebee values. No real provider, payment, email, R2 object or person is reached.
- Every run creates fictional `.example` accounts and a fictional listed company/job with a unique suffix; assertions read only that run's rows. Sign-in uses the existing dev-auth route and the referrer step-up uses the existing `e2e/openReferralsStepUp.ts` helper.
- The local non-UTC MySQL test clears its own `stepup-%` rate-limit rows between the two emulated devices so the per-IP rate window does not cross widths; CI uses UTC and this does not change product code (the rate limiter has its own unit suite).

Journey proved at both widths:

1. A fictional seeker signs in, opens Settings → Privacy, sees the switch **off** (`aria-checked="false"`), fills the approved role/function/level/years/notice/skills/location/open-to/pitch fields and turns **Let verified employees find me** on. The database gains one active consent and the UI shows the exact "Never shown: your name, photo, email, current employer or resume." line.
2. `/privacy` §05 shows the exact D-526 sentence (checked via the section's `aria-labelledby="policy-05"` locator).
3. Two more fictional seekers opt in through the real `PUT /api/referrer-search/visibility` route, meeting the k = 3 aggregate floor.
4. A verified referrer with a seeded fast-track link signs in through the real work-email step-up. `/referrer-home` shows the live `FindCandidatesEntry` with the opted-in count (checked as `Math.min(activeConsentCount, 50)` for the bounded first page) and the `/referrer/find-candidates` link. The candidate page lists the anonymous cards, returns zero occurrences of Ada's name or email, filters to the unique role (one card), fills the job link at their own company plus a one-line note, and sends one interest. The database row is `state="sent"`, bound to the right seeker and referrer people.
5. The seeker returns to Settings → Privacy and sees only the company name and role (`A verified employee at <Company> is interested in referring you for product designer`) plus the note. `Accept & review cost` loads the real quote (`This request uses 1 referral.`), the resume picker shows `Ada_Resume.pdf`, the seeker adds a note and accepts. The interest becomes `state="accepted"`, a normal pending `referralRequests` row exists with the seeker and the interested referrer, and the browser lands on `/conversation/<id>`.
6. The referrer returns to `/referrer/find-candidates` and sees `Accepted — referral request created` and the request link `/conversation/<id>`.

Per-state checks in `results.json`: **14 handled states** across 1280/390, **0 horizontal overflow**, **0 axe WCAG 2.2 AA violations** (uses the existing `remeasureBottomBarTargets` helper for #2014).

## Captures

`design/goal-ui/captures/rsearch-release/` (full-page or element captures, animations disabled):

- `seeker-optin-{1280,390}.png` — Settings Privacy find-me section before/after opt-in.
- `privacy-05-{1280,390}.png` — the exact Privacy §05 section containing the D-526 sentence.
- `referrer-home-{1280,390}.png` — count-only entry on referrer home.
- `referrer-candidates-{1280,390}.png` — anonymous candidate list and filters.
- `referrer-sent-{1280,390}.png` — sent-interest confirmation.
- `seeker-interest-{1280,390}.png` — company-only interest card.
- `seeker-quote-{1280,390}.png` — exact quote and resume choice before Accept.
- `seeker-accepted-{1280,390}.png` — accepted request conversation.
- `referrer-accepted-{1280,390}.png` — accepted interest with the request link.
- `results.json` — machine-readable overflow and axe results for the 14 handled states.

## Gauge, Human and Agent

Gauge: intent 2 · win 2 · trust 2 · return 2 = 8/8 for this release slice (count and next step on referrer home/verify; anonymous search → interest → quote → accept journey completed on both widths in `e2e/referrer-search-release.e2e.ts`; exact approved Privacy sentence, hidden identity and own-employer exclusions pinned by tests and captures; weekly count-only note and interest inbox give return hooks, service-tested in `server/referrerSearch.test.ts`). Automated checks do not claim a manual screen-reader pass.

Human: an employed seeker considering discovery wants useful opportunities, fears exposure and expects control; a referrer wants a low-effort, private way to find people they can help. Explicit opt-in, the exact profile preview, exclusions, the free-text caveat and a quote before acceptance apply autonomy (Ryan & Deci 2000) and uncertainty reduction (Hirsh, Mar & Peterson 2012), cited in `docs/PSYCHOLOGY.md`. Neither side is pressured; a decline is silent and an interest unlocks no name or resume before the employee accepts the request.

Agent: read 2 · act 2 = 4/4 for the signed-in seeker paths exposed to a D-141 agent grant in `server/referrerSearchRoutes.ts` (visibility, interests, quote and accept under the seeker's own grant; no public candidate directory and no referrer candidate search by agents, matching D-443/D-460). Controls have accessible names and the browser test uses real roles/labels.

## Not yet claimed here

- Required CI on the exact PR merge result, protected merge and exact-SHA live deployment verification are recorded in the PR and picker report.
- The 24-hour Sentry watch follows the flip as monitoring and keeps no work open (D-497); this local proof makes no production-provider assertion.
