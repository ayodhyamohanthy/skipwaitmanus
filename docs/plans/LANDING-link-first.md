# LANDING-link-first and REFER-door: the Vibecode front door, built into the product (D-508)

## LANDING-unified-job-input (D-617, Dec 19, 2026)

The owner replaced the original tab choice in §1. A visitor can start with a job title or paste a posting in one field. No Job link / Search BETA selector or search warning remains. Keep the header and the referral flow as approved.

- Start with Search. Titles, dotted skills and company names go to `/explore?q=`. A direct link switches the action to Request a referral and opens `/ask?jobUrl=` with the cleaned posting. Keep the company preview, refusals, keyboard, paste and drop support. Clearing restores search.
- Match the initial HTML and mounted page in English, Spanish and Brazilian Portuguese on desktop and phone. Keep text and focus through load. Check Enter, button, invalid input, long URLs, mobile width and the referrer link.
- Verify with landing, snapshot, locale and performance-readiness tests, mobile journeys, typecheck, build and required CI. The implementation ships separately. Revert its commit to restore the previous control.

## Original D-508 design (historical where superseded)

**Source:** the Vibecode export at `design/vibecode-front-door/` on branch `vibecode/link-first-front-door` (read it with `git show origin/vibecode/link-first-front-door:design/vibecode-front-door/README.md`). Read its `README.md` and the fears brief `docs/TRUST.md` first. `LANDING-link-first` carries the export onto `main` under `design/vibecode-front-door/` in its own pull request, as reference. It is a working prototype in its own stack (React 18, Tailwind 3, React Router, shadcn/ui), built with the owner on Dec 10 2026. It is reference code: port the behaviour and the look into the product's own files, never copy its build setup, packages or `backend/` (production is same-origin and needs no relay).

**The owner, Dec 10 2026:** "let us ask users to paste the job url in which they are interested to get referral directly as we develop this companies and job title search and we are facing trouble fetching all job links as websites are blocking . also let users search by job title or company name but say its in beta and buggy but url works . prioritize url pasting for referral . show in a good experience format." Then: "previous visual globe design with companies was good this is full on text i want next to 0 text and visual". Then, on the homepage: "actually this was build by another vibecode session but its not pushed to our homepage".

## 1. `LANDING-link-first` (Tier 2): the homepage bar

**Who and when.** A job seeker arrives with one posting in mind, usually from a job board or a careers page. They want a referral for that job and fear another dead end. A pasted link is the one path that works even when the careers site refuses to be read.

**Build (desktop and phone, en, es, pt-BR):**
1. Keep the approved globe hero as it is on live today: header, the heading "Get referred by / people who work at" and its wordmark slot, the globe with its six logo cards, and the small print "Illustrative company logos · Referrer availability varies · No employer endorsement."
2. One bar replaces the current "Search companies" form in `GlobalLandingHero.tsx` and `GoalMobileLanding.tsx`. It has two tabs: **Job link** (the default: link icon, placeholder "Paste job link", a Ctrl/⌘ V hint on desktop, a Paste button on touch screens) and **Search** with a **BETA** tag. When Search is chosen, or the person types plain words, show one line: "Beta: can be buggy. A job link always works." The commit is a black **Request a referral** in Job link mode and **Search** in Search mode.
3. Read a pasted link from its address alone, in the browser, as `webapp/src/lib/jobLink/` does (complete the link, recognise the applicant system or board, and take the employer from the address where the address carries it). Reuse `shared/referralUrl.ts` and `client/src/pages/explore/jobLinkPrefill.ts` first; add only what is missing, under `client/src/lib/jobLink/`. Accept a paste anywhere on the page, a drop on the bar, and a link inside other words. Accept links up to 2,048 characters untruncated; the current `maxLength={120}` goes.
4. **Request a referral** opens `/ask?jobUrl=<https link>` (`shared/extensionHandoff.ts` already admits it). If a new tab is refused, offer "Open request form" and "Copy link" in place of claiming it opened. Search goes to `/explore?q=` and its real `/api/search` results.
5. A pasted link's company fills the heading slot as the company's name in text. It shows a logo only when that company is already in the landing's logo set and the link's domain is proven to be the company's own, never by a look-alike handle on a shared host (D-508 (2)).
6. The six globe cards become links to the company's page `/explore/<slug>`, each with an accessible name ("<Company> jobs"). A card is a link only for a company in the directory; any other card stays decoration (D-508 (3)).
7. The black band below says "How it goes" in three small drawings with short captions and the fair rules as five marks, each showing one true line when pressed (`HowItGoes.tsx`, `StepArt.tsx`, `MarkList.tsx`). The FAQ stays on the page as closed questions under the band, so people and agents can still read every answer (D-443, D-508 (4)).
8. Keep what the prototype lacks: the prerendered snapshot (`scripts/prerender-public-pages.tsx`), the Spanish and Portuguese copy, the cookie notice, language consent and the claim-offer pill.

**Never.** Claim "all jobs", a referral, an interview or any speed. Name an employer as approving. Send a request from the landing: the commit only hands over.

**Proof.** Focused tests for link reading (job board, careers site, shared applicant system, a link inside words, a 300-character link), tab switching and the handoff URL. Captures at 320, 390 and 1280 with reduced motion on and off, and keyboard and screen-reader passes. A live check after the deploy: paste a Greenhouse link, land on `/ask` with the link filled in. `pnpm check`, the design-token audit and required CI. The PR carries `Gauge:`, `Human:` and `Agent:` lines.

**Supersedes for the landing:** D-506's single "Job title, company or job link" box. `/explore` keeps D-506's wording and stays with `SEARCH-universal`.

## 2. `REFER-door` (Tier 2): the referrer's door before the work email

**Who and when.** An employee who might refer, on "Give a referral". Their main fear is losing their job over a stranger's referral. The live link goes straight to a work-email field, the scariest thing we ask for (`docs/TRUST.md`).

**Build.** A `/refer` page before any work email is asked for, ported from `webapp/src/pages/Refer.tsx` and `webapp/src/components/refer/`:
- a drawn request with Accept and Pass the visitor can press;
- the question "Does your company let you refer someone you haven't worked with?" with Yes, Not sure and No. Yes carries on to sign-in. Not sure is told to check their company's policy first. No is told to pass and is not offered sign-in;
- spray beside merit as two pictures;
- the five points of `shared/employerRulesCopy.ts`, word for word, each behind a mark;
- one commit that opens the existing referrer sign-in through `referrerSignInHref()`.

Point the landing's "Give a referral" and "I can refer at my company" at `/refer`. Record each policy answer as a consent-gated, field-free count (`refer_door.answer` with yes, unsure or no), so the first real numbers on this fear exist.

**Never.** Offer personal email, social or password sign-in here (the login rule, D-030). Say an employee is safe from their employer's rules, call a policy a myth, or name an employer. Pressure a referrer.

**Proof.** Tests for each answer's path and for the sign-in link going through `referrerSignInHref()`. The login-rule pins (`client/src/pages/loginRule.test.tsx`) stay green and gain `/refer`. Captures at 320, 390 and 1280. `Gauge:` and `Human:` lines.

### Implementation and integration scope (`REFER-door`, D-508/D-511)

- Register the exact public `/refer` route in the app, Pages middleware, public routes and Goal UI inventory and coverage. Preserve `/refer/:companySlug/:vanityAlias` and `/referrer`. Prerender the policy question, answer guidance and five rules in plain HTML with matching metadata and JSON-LD so people and agents can read them without JavaScript. Include `/refer` in the sitemap and `llms.txt` and test the generated HTML.
- Link both landing actions ("Give a referral" and "I can refer at my company") to `/refer`. Update the existing mobile landing journey only where it assumes a direct jump to work email. Follow Yes through `referrerSignInHref()` without changing the sign-in method.
- In `client/src/content/guides.ts`, give only `/for-employees` and `/how-employees-refer-candidates` one policy-first `/refer` link each. Render it in plain HTML via `client/src/pages/goal/policy/GoalGuidePage.tsx`. Use `client/src/pages/trustCluster.test.tsx` to check both employee guides and keep referrer policy copy off seeker pages. Verify all four links in prerendered HTML. The two homepage links count as one source, so `/` and the two guides meet the three distinct inbound sources required by `scripts/prerenderOutput.test.ts`.
- With analytics consent only, use separate field-free first-party counters for the three `refer_door.answer` choices (yes, unsure, no) and for work-email sign-in starts and successful finishes from `/refer`. Use fixed event names with no event attributes. Collect no identity, employer or policy details. Test consent and path boundaries. Review at 200 answers.

## December 11 carrier recovery (D-513; D-373 (6), D-504 precedent)

The owner, Dec 11 2026: "i want the globe design on main. i want the design to be live immediately".

[#2482](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2482) (merge `f743ca32`) landed only the reference export under `design/vibecode-front-door/` and a status line; its body leaves the runtime, its checks, the captures and the live check open. Because its carrier merged, the board read `LANDING-link-first` as done, yet `client/src/pages/goal/home/GlobalLandingHero.tsx` on main still renders the "Search companies" form and the live page shows it. The remaining output, which is all of §1, moves to the fresh carrier `agent/queue/front-door-link-first-runtime-20261211` (checked absent on origin). The row's ID, order, lane, tier, `todo`, dependencies and every acceptance item above are unchanged. It is P0 by D-513 (`D-509` (3)).

- The export is already on `main`: port from `design/vibecode-front-door/webapp/`, never re-import it.
- `owns` gain the files the bar changes with it: `client/src/index.css` (the landing's styles), the landing copy tests, the prerender tests, `e2e/mobile-v2-release.e2e.ts` and `e2e/mobile-app-shell-release.e2e.ts` (both press the landing's "Search" button, which becomes "Request a referral" on the default tab), `client/public/llms.txt`, and the real name of `client/src/pages/GoalLandingV9.test.tsx`.
- No runtime, copy, route, money or switch change in the recovery itself; a normal picker claim builds it.

## December 11 build record (`LANDING-link-first`, Claude Code · 9d6c)

**Built (§1).**

| Item | Where |
|---|---|
| 1. The approved globe hero kept | `GlobalLandingHero.tsx`: header, heading, wordmark slot, globe, small print and motion control unchanged. The eyebrow, the two support lines and "Explore before signing in." are gone, as in the approved reference ("next to 0 text"). |
| 2. One bar, two tabs | `client/src/pages/goal/home/LandingBar.tsx`, `useLandingBar.ts`. Job link is the default ("Paste job link", Ctrl/⌘ V keys on a keyboard, a Paste button on a touch screen). Search carries BETA and, only while chosen, "Beta: can be buggy. A job link always works." The commit is "Request a referral" or "Search". |
| 3. A link read from its address | `client/src/lib/jobLink/`. Reuses `completeTargetRoleUrl`; a link is ready only when `extensionJobUrlSchema` admits it. A paste anywhere on the page, a drop on the bar and a link inside other words are taken. Up to 2,048 characters, whole. No package added. |
| 4. The handover | A same-tab move to `/ask?jobUrl=<https link>`, through a real GET form, so it also works before the bundle loads. There is no new tab, so no "new tab refused" state. Search goes to `/explore?q=`. |
| 5. The company in the heading | `HeroLogoSlot.tsx`, `linkPick.ts`. Text by default; a wordmark only for one of the landing's illustrative companies and only on that company's own domain. |
| 6. The six cards as links | `LandingGlobe.tsx` wraps each drawn card in a link to `/explore/<slug>` named "<Company> jobs". `shared/landingGlobalTrust.test.ts` pins the six to the directory seed. |
| 7. The band in pictures, FAQ closed | `GlobalLandingTrust.tsx`, `StepArt.tsx`, `FairRuleMarks.tsx`, `LandingFaq.tsx`. Marks and questions are native `<details>`: closed, in the HTML, usable without the bundle. |
| 8. Kept | The prerendered snapshot (typed text, focus and the picked tab carry into the mounted page), es and pt-BR, the cookie notice, the language consent and the claim pill. |

**Where the new pieces live.** Beside the rest of the landing in `client/src/pages/goal/home/` (the bar, its hook, `linkPick.ts`, `useGlobalPaste.ts`, `StepArt.tsx`, `FairRuleMarks.tsx`), not in `client/src/components/landing/` as the row's `owns` suggested: `scripts/goalUiCoverage.test.ts` wants every file under `client/src/components/` listed in `docs/plans/GOAL_UI_COVERAGE.md`, which this row does not own.

**Two wording choices, both to keep an existing guard as it is.** The fifth mark reads "Not guaranteed" and opens on "Employees choose whether to refer. A request is not a guaranteed referral.", and the careers-page hint ends "works better": `shared/landingGlobalTrust.test.ts` forbids "guarantee" (other than "guaranteed") and "best" anywhere in the landing copy, and the reference's "No guarantee" and "works best" would have needed that guard loosened. Every mark's line is a sentence the landing or its FAQ already said; the money line is `REFERRER_MONEY_SENTENCE`.

**Not built, on purpose.** The reference asks the live preview route for a company's proper name and the role after a paste. Here the address alone decides what is shown, so a Greenhouse link for Stripe finishes the heading as "stripe", not "Stripe". The ask form still resolves the employer. `client/public/llms.txt` is unchanged: its test allows only public pages, and `/ask` is not one.

**Checked on this branch.** Captures and measurements: `design/goal-ui/captures/landing-link-first/README.md` (1280, 390 and 320, motion on and reduced; first screen, pasted links, a refusal, Search, the whole page, Spanish). In the same run: axe found no violations; the Tab order, the arrow keys on the tabs and Enter on a link, a search and a card were walked; the accessibility tree's names for the hero were read. Unit and component tests: the link reader, the bar, the heading slot, the card links, the band, snapshot parity and the copy in three languages. `pnpm check`, the design-token audit and `scope-check` pass.

**Not checked.** Safari, Firefox and a physical phone. The two phone journeys that press the landing's bar (`e2e/mobile-v2-release.e2e.ts`, `e2e/mobile-app-shell-release.e2e.ts`) were changed to the new bar and were not run locally; CI's `e2e journeys` job runs them.

## Status

- `LANDING-link-first`: takeover GPT-6.1 Sol · 0639 2026-12-11, home perf readiness corrected to actual GET /ask jobUrl form; red-first 152 focused tests/typecheck passed; PR #2497; current-main integration, final CI, canonical paste-to-/ask still unverified.
- `REFER-door` — takeover GPT-6.3 Astra · f96f, 2026-12-13, at `f3c438325` integrating main `9f75d22a842e2ab747b09c83558e74f78357adc4`; `8a8554bbf` scoped the handoff and PR #2497 merged as `aad762a7f`; no pre-existing REFER-door implementation or PR. Runtime, tests, captures and live proof remain pending.
- `REFER-door` — build DeepSeek V4.1 Flash · 5f8f, 2026-12-16, at `704a61634`: `/refer` on the goal frame — the policy question with Yes/Not sure/No and all three guidance lines in plain HTML, the drawn Accept/Pass request, the five `shared/employerRulesCopy.ts` points — routed, prerendered, in `publicRoutes`/sitemap/Pages middleware/`llms.txt`, linked from both landing actions and the two employee guides; fixed field-free counts for the three answers and a sign-in start. Captures `design/goal-ui/captures/refer-door/README.md` (1280/390/320, no sideways scroll, commit on the first screen). Not yet a "sign-in finished" count: the completion screen is in `REFER-fears-signin`'s `owns`, so that count lands there. PR #2586 merged as `2c6218be4`; **done — `2c6218be4`**, live on the Pages deploy of that commit: `https://skipwait.me/refer` answers 200 with the policy question and the five rules, the landing entry reads `href="/refer"` and lands on it, Yes gives `/sign-in?intent=referrer&returnTo=%2Freferrer-setup`, No removes the commit and shows the pass line, no sideways scroll at 1280 or 390, commit at 425 of 664 on a 390 phone (`design/goal-ui/captures/refer-door/live-*.png`).

**REFER-door read receipt (2026-12-16).** Read `docs/BRIEF.md`, `AGENTS.md`, `docs/PRD.md`, `docs/DECISIONS.md` (D-508, D-511 through D-517), this packet §2 and Status, `docs/TRUST.md`, the reference `design/vibecode-front-door/webapp/src/pages/Refer.tsx` and its `components/refer/`, `docs/DELEGATION.md`, `docs/KIT_V4_BUILD_PLAN.md` §3b and `docs/BUGFREE_GATE.md` headings. D-512 (checkout host), D-513 (landing P0), D-514 (location), D-515 (picker stand-in) and D-517 (referrer post rules) leave this row's scope unchanged; new main read at `6ee97a4a1` and merged into this branch before any edit.

**REFER-door read receipt (2026-12-13).** Read this packet §2 and status, `docs/BRIEF.md`, `docs/PRD.md`, `AGENTS.md`, `docs/DECISIONS.md` D-508 and D-511 through D-515, `docs/TRUST.md` and `COLLABORATION.md`. D-508 and D-511 were checked through D-515; D-514 (location) and D-515 (picker-only) leave this scope unchanged. At takeover, `f3c438325` is integrating main `9f75d22a842e2ab747b09c83558e74f78357adc4`; `8a8554bbf` scoped the handoff and PR #2497 merged as `aad762a7f`, with no pre-existing REFER-door implementation or PR. Runtime, tests, captures and live proof remain pending.
- LANDING-unified-job-input — done (D-911, CEO review, 20 Dec 2026): carrier PR #3422 merged 2026-12-18T22:43:05Z; live web `194643ed1` serves the single field on `/` ("Job title or job link"), `/es` ("Puesto o enlace") and `/pt-br` ("Cargo ou link da vaga") with zero "Job link" tab text; headless Chromium 1280 and 390: "software engineer" -> Search -> `/explore?q=software+engineer`, Greenhouse link -> Request a referral -> `/ask?jobUrl=https%3A%2F%2Fboards.greenhouse.io%2Fstripe%2Fjobs%2F123456`; D-617 acceptance met.
