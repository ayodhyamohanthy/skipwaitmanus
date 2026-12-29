# EXPLORE-how-it-goes-copy: /explore's "How it goes" first step still says "Find your company" and "Search companies …"

**Registration only · 29 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-16100.md) · `agent/queue/explore-how-it-goes-copy` · no dependencies. Implementation needs a separate assignment.

**Human:** On `/explore`, the block that explains the flow still starts "Find your company — Search companies where verified employees can review requests.", while the search box right above it takes a job title, a company or a job link. A seeker who scrolls to learn how this page works reads that the page is a company lookup, and that a title or a pasted link is not how you start.

## Evidence (29 Dec 2026; origin/main `d234c8b52f`; live https://skipwait.me web `8db69ddd45defef0150514f588a55a57a69c57ed`, signed out, Playwright at 390x844 and 1280x900; code read)

- **The block, as rendered on live `/explore` at 390x844 and 1280x900.** The section `aria-label="How it goes"` renders three list items:
  1. `01` · **Find your company** · "Search companies where verified employees can review requests."
  2. `02` · **Paste the job link and say why you fit** · "One link and three short reasons. Your name and resume stay private until an employee accepts."
  3. `03` · **A verified employee accepts and refers** · "You see their answer in My referrals. No referral is guaranteed."
  The string "Search companies" appears once in the page's body text, in step 1.
- **The rest of the same page.** The search input reads `aria-label="Job title, company or job link"` (placeholder identical) and the next-step reason reads "Search a job title, a company or paste a job link." The page's own action and its How-it-goes first step therefore describe two different searches.
- **Where it is decided.** `client/src/pages/Explore.tsx:607-624` renders the section; the array at `:610-614` carries step 1 at `:611`: `["Find your company", "Search companies where verified employees can review requests."]`. Two tests pin the copy: `client/src/pages/explore.test.tsx:803-807` (the three step titles, including "Find your company") and `:897-907` (the N4 test; `:903` asserts the "Search companies where verified employees can review requests." sentence).
- **How visible it is.** The section starts at y=2,795 of a 3,200 px page at 390x844 and y=2,127 of a 2,424 px page at 1280x900; it follows the directory list and the demand block, and the same markup is in the static HTML.
- **Why it matters.** D-506 named "Search companies" as the regression wording that hid what the universal box takes; D-463 and D-503 make one search box for job titles, companies and job links with jobs first; D-153 says names and CTAs state the actual action. Step 1 is the only sentence in that block that describes the search itself, and it names one of the three inputs.
- **Not covered** (29 Dec 2026, origin/main `d234c8b52f`; `docs/plans/rows/` and `docs/decisions/` searched for explore, How it goes, Find your company and Search companies, and the open pull requests listed): `EXPLORE-results-change-search` (D-14000) adds a Change search control in the results and leaves this copy alone; `SEARCH-universal-acceptance` (D-1130, done) named the commit button, input name, next step, link length and captures only; `EXPLORE-directory-chunk` (D-590/D-1081) moved the section's position but not its words; `SEARCH-dual-bar-chips` (D-477) is the box itself. No row, packet or decision names this copy, and no open pull request edits it (the in-progress `EXPLORE-results-change-search` branch owns `Explore.tsx` for its results control, a disjoint line from `:610-614`).

## What to build (`owns`)

`client/src/pages/Explore.tsx`, `client/src/pages/explore.test.tsx`, this packet and its row file.

- In `client/src/pages/Explore.tsx:610-614`, rewrite step 1's title and body so it names the three inputs the box takes, in the words the page's next step already uses, and stops calling the page a company search. Suggested copy: title **"Search a job title, a company or paste a job link"**; body **"One box takes any of the three, and the results say whether a verified employee is at the company yet."**
- Keep steps 2 and 3 unchanged (their claims stay true: three short reasons, name and resume private until an employee accepts, the answer in My referrals, no referral guaranteed), and keep referral-only words (no "asks", no "credits", no "verified employers"; D-180, N4 at `explore.test.tsx:897-907`).
- Update the two pins in `client/src/pages/explore.test.tsx` (`:803-807`, `:897-907`) to the new step-1 copy and add an assertion that the How-it-goes block contains neither "Search companies" nor "Find your company"; the new expectation fails before the `Explore.tsx` change and passes after.
- **Not in scope:** no change to the box, placeholder, aria-label, next step, results, directory, demand block, other steps, layout, routes or counts; no API, server, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal-text or ranking-order change.

## 10/10 precheck (D-437)

- **Truth (D-153):** the new step 1 says what the box actually takes (job title, company, job link); no claim about results, availability or guarantees is added; steps 2 and 3 keep their existing truthful copy.
- **Any entry path and device:** signed out and signed in, `/explore` at 320, 390/393 and 1280; the section's layout, position and order are unchanged.
- **Accessibility and phone rules:** plain list text, no new control or target; no horizontal overflow at 320/360/390.
- **Empty, error, offline:** the section is static copy and renders in every state as today.

## Acceptance

- Red-first tests in `client/src/pages/explore.test.tsx` fail before and pass after; those files stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, focused vitest on `explore.test.tsx`, `pnpm build` and required CI on the exact head pass (D-082).
- Readback on `/explore` at 390x844, 320x568 and 1280x900: the How-it-goes block shows the three-input step 1, contains neither "Search companies" nor "Find your company", and steps 2 and 3 are unchanged.
- No API, server, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change.

## Sources

- Code on origin/main `d234c8b52f`: `client/src/pages/Explore.tsx:607-624,610-614`; `client/src/pages/explore.test.tsx:802-807,897-907`.
- Live https://skipwait.me/explore (web `8db69ddd45`), Playwright signed out at 390x844 and 1280x900: the How-it-goes steps quoted above; the section at y=2,795/3,200 and y=2,127/2,424; input aria-label "Job title, company or job link"; next step "Search a job title, a company or paste a job link."; `git diff 8db69ddd45 origin/main` empty for `Explore.tsx` and `explore.test.tsx`.
- Related decisions and rows: D-16100, D-463, D-503, D-506, D-153, D-180, D-437, D-434, D-200, D-085, D-515; EXPLORE-results-change-search (D-14000), SEARCH-universal-acceptance (D-1130).

## Status

- EXPLORE-how-it-goes-copy: done — 603acee210 — DeepSeek V4.1 Flash 1214 · 79a2 — 2026-12-29 — branch agent/queue/explore-how-it-goes-copy. Built: `Explore.tsx` How-it-goes step 1 now reads "Search a job title, a company or paste a job link" / "One box takes any of the three, and the results say whether a verified employee is at the company yet."; steps 2 and 3 unchanged. Tests red-first in `explore.test.tsx` (2 failed on the old copy, then 93/93 pass); `pnpm check`, design-token audit, `pnpm build` and scope-check pass; required CI on the exact head to run; live readback at 390x844, 320x568 and 1280x900 pending deploy (evidence in the landed report, D-520 (4)).
