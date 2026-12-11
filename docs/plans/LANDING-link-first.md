# LANDING-link-first and REFER-door: the Vibecode front door, built into the product (D-508)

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

## December 11 carrier recovery (D-513; D-373 (6), D-504 precedent)

The owner, Dec 11 2026: "i want the globe design on main. i want the design to be live immediately".

[#2482](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2482) (merge `f743ca32`) landed only the reference export under `design/vibecode-front-door/` and a status line; its body leaves the runtime, its checks, the captures and the live check open. Because its carrier merged, the board read `LANDING-link-first` as done, yet `client/src/pages/goal/home/GlobalLandingHero.tsx` on main still renders the "Search companies" form and the live page shows it. The remaining output, which is all of §1, moves to the fresh carrier `agent/queue/front-door-link-first-runtime-20261211` (checked absent on origin). The row's ID, order, lane, tier, `todo`, dependencies and every acceptance item above are unchanged. It is P0 by D-513 (`D-509` (3)).

- The export is already on `main`: port from `design/vibecode-front-door/webapp/`, never re-import it.
- `owns` gain the files the bar changes with it: `client/src/index.css` (the landing's styles), the landing copy tests, the prerender tests, `e2e/mobile-v2-release.e2e.ts` and `e2e/mobile-app-shell-release.e2e.ts` (both press the landing's "Search" button, which becomes "Request a referral" on the default tab), `client/public/llms.txt`, and the real name of `client/src/pages/GoalLandingV9.test.tsx`.
- No runtime, copy, route, money or switch change in the recovery itself; a normal picker claim builds it.

## Status

- `LANDING-link-first`: carrier recovered — Claude Code (Vibecode) — 2026-12-11 — #2482/`f743ca32` merged the reference export only; fresh carrier `agent/queue/front-door-link-first-runtime-20261211` returns all of §1 to the queue (`todo`), P0 by D-513; nothing of §1 is built, captured or accepted yet.
- `REFER-door`: todo
