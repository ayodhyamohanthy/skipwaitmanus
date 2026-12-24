# Vibecode export: the link-first front door (owner, Dec 10 2026)

A working prototype of the signed-out landing, built with the owner in a Vibecode session and exported here so every session can read it. It is reference code, not production code: nothing under this folder is compiled, tested or deployed by this repository. Land what is wanted through the queue, the way the earlier Vibecode `webapp/` patterns were landed (D-477).

## What the owner asked for

Owner, Dec 10 2026:

> "let us ask users to paste the job url in which they are interested to get referral directly as we develop this companies and job title search and we are facing trouble fetching all job links as websites are blocking . also let users search by job title or company name but say its in beta and buggy but url works . prioritize url pasting for referral . show in a good experience format."

Owner, Dec 10 2026, on the first version (which replaced the globe with an explanatory panel):

> "previous visual globe design with companies was good  this is full on text i want next to 0 text and visual"

## What it does

- **The hero is the approved globe design, unchanged in look:** the heading "Get referred by / people who work at", the wordmark slot under it, the dotted globe with its six logo cards, the small print beside them and the black band below.
- **One bar does both things.** It starts on "Job link" ("Paste job link"). Plain words switch it to "Search", which carries a BETA tag, and only then shows one line: "Beta: can be buggy. A job link always works."
- **A pasted link is read from its address alone, in the browser.** No request to the careers site is needed, so a site that refuses to be read cannot break the main path. The reader knows a company's own site from a shared applicant system or a job board, and takes the employer from the address where the address carries it.
- **The answer to a pasted link is a picture, not a sentence.** Its company finishes the heading and comes to the middle of the globe, and the six logo cards step back. A link earns a logo only by proven domain, never by a look-alike handle on a shared host.
- **The commit hands over; it sends nothing.** "Request a referral" opens `/ask?jobUrl=<https link>`, the handoff the request form already reads (`shared/extensionHandoff.ts`).
- **Search results are real.** They come from the live `/api/search`. Each job row hands that job's own link to the same request form.
- **The black band is told in pictures:** three small drawings with short captions, then the fair rules as five marks.

## The referrer's door and the fears brief (owner, Dec 10 2026)

> "most are getting scared to sign in because their employer will terminate for referring unknown guys ... we should address the fears both job seekers and referrers have through design"

- **`TRUST.md`** in this folder: what each side fears, which fears are true, how the design answers, and what must never be claimed. Written for every session to read. It builds on `docs/PSYCHOLOGY.md` and `docs/POSITIONING.md`, which win any conflict.
- **`/refer`** (`webapp/src/pages/Refer.tsx`, `webapp/src/components/refer/`): shown before any work email is asked for. A drawn request with Accept and Pass to press; the question "Does your company let you refer someone you haven't worked with?" with Yes, Not sure and No, where No is told to pass and is not offered the way in; spray beside merit as two pictures; the five points of `shared/employerRulesCopy.ts`, word for word, each behind a mark. Its one commit opens the live referrer sign-in.
- **The landing's five fair-rule marks** each show one line when pressed (`webapp/src/components/landing/MarkList.tsx`).
- Checked in the Vibecode preview at desktop and phone width: each of the three policy answers, Accept and Pass on the drawing, a mark's line on both pages, and both links into `/refer`. The 21 earlier browser checks were re-run and passed. Not checked: the sign-in the commit opens (it is the live site's), and whether the page raises sign-ups, which nobody can know until it is measured.
- For a ruling: the policy question and its three answers are new copy, and telling a "No" to pass costs sign-ups on purpose.

## Where things are

| In this export | What it is | Nearest production file |
|---|---|---|
| `webapp/src/lib/jobLink/` | Reads a job link from its address: `completeLink.ts`, `platforms.ts`, `readJobLink.ts`, `pickForLink.ts` | `shared/referralUrl.ts`, `client/src/pages/explore/jobLinkPrefill.ts` |
| `webapp/src/hooks/useSmartBar.ts`, `webapp/src/components/bar/` | The one bar: mode from what is typed, errors, the handoff and its fallback | `LandingSearchForm` in `client/src/pages/goal/home/GlobalLandingHero.tsx` |
| `webapp/src/lib/globeArt.ts`, `webapp/src/components/landing/LandingGlobe.tsx`, `GlobeCard.tsx`, `GlobePick.tsx` | Loads `globe.svg`, reads the card positions from it, draws the earth and orbits as two layers and each card as a link | `client/src/pages/goal/home/LandingGlobe.tsx` |
| `webapp/src/components/landing/HeroHeading.tsx`, `HeroCompanySlot.tsx` | The heading and the slot that a pasted link's company fills | `HeroLogoSlot.tsx`, `GLOBAL_LANDING` in `shared/landingContent.ts` |
| `webapp/src/components/landing/HowItGoes.tsx`, `StepArt.tsx` | The black band in pictures | `GlobalLandingTrust.tsx` |
| `webapp/src/pages/Search.tsx`, `webapp/src/components/search/` | Search results as one-line rows | `client/src/pages/explore/UniversalSearchResults.tsx` |
| `webapp/src/lib/copy.ts` | Every visible word, in one file | `shared/landingContent.ts` |
| `backend/` | Relays two public reads of the live site (its `/api/search` and `/api/job-link/preview`) because the prototype runs on another origin | Not needed in production: the landing is same-origin |

## What was checked

On the prototype, after its last change, in a real headless Chromium and in the Vibecode preview at desktop and phone width:

- A press on "Request a referral" opened `/ask?jobUrl=…` in a new tab, and the live request form showed the link in its field with the heading "Get referred at Stripe."
- A true paste into the bar, a paste anywhere on the page and a link dragged onto the bar were each taken. A link inside other words was lifted out and tidied.
- On a touch screen at 390 by 664 the globe, the heading and the bar fit the first screen, and the paste button filled the bar from the clipboard.
- Plain words moved the bar to Search and showed the Beta line; Enter opened real results; no page scrolled sideways.
- With reduced motion nothing turned and no motion control was shown. Otherwise the wordmark turned, the globe drifted, and the pause control stopped both.
- When the browser refuses the new tab, the bar offers "Open request form" and "Copy link" instead of saying it opened.

Not checked: Safari, Firefox and a physical phone; sending a real request, which needs sign-in.

## What landing it in production needs

These are open on purpose. Each is the owner's or the queue's to decide.

1. **The six logo cards become links.** In production the globe is decoration (`aria-hidden`, not interactive). Here each card opens that company's jobs. That changes illustration into navigation, so it is a product decision, and a card for a company with no listed jobs needs its honest state.
2. **The landing's other pieces are not in the prototype:** the prerendered snapshot (`scripts/prerender-public-pages.tsx`), the Spanish and Portuguese copy (`shared/landingContentEs.ts`, `shared/landingContentPtBr.ts`), the cookie notice, the language consent and the claim-offer pill. The FAQ and the long "How it goes" copy were cut to pictures; that is the builder's reading of "next to 0 text" for the whole page, not yet confirmed by the owner.
3. **The stack differs.** The prototype is React 18, Tailwind 3, React Router and shadcn/ui. The tokens keep the product's `g-*` and `sw-*` names so components move with little change, but nothing here has passed `pnpm check`, the design-token audit or the test suite.
4. **Copy.** `webapp/src/lib/copy.ts` follows D-153, D-173 and D-180 as the builder understood them and marks the product's own lines as such. It has not had the terminology review.
5. **The pasted link's logo and the wordmark slot** use the product's own art and keep its small print beside it ("Illustrative company logos · Referrer availability varies · No employer endorsement."). Whether a pasted link may show a company's logo at all is worth a ruling under D-323's "never name an employer" line.

## Running it

```bash
cd design/vibecode-front-door/backend && bun install && bun run dev      # port 3000
cd design/vibecode-front-door/webapp && bun install
VITE_BACKEND_URL=http://localhost:3000 bun run dev                        # port 8000
```

No keys are needed and none are in this folder. The backend reads only the public search and job-link preview of the live site.

These commands have not been run outside the Vibecode sandbox. The `@vibecodeapp/*` packages they install are public on npm; the Vibecode env files and start scripts are left out of this export on purpose.
