# HOME-hero-link-attribution: a job link in the landing bar replaces the Ashby attribution for the 40%/3% figures with the company name

**Registration only · 27 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-1353.md) · `agent/queue/home-hero-link-attribution` · no dependencies. Implementation needs a separate assignment.

**Human:** A seeker on the landing page types or pastes a job link into the one bar. The heading's hidden completion, which normally reads "Ashby, 38 million applications across 93,000 jobs, January 2021 to December 2024. Employer-side figures, not a promise for any one person.", switches to the company's name ("MongoDB."). The big claim stays on screen — "Referred applications reach an interview 40% of the time. Cold ones, 3%." — but its source, sample and date are gone from the page, so a screen-reader visitor hears a striking number with no attribution (D-088, D-153, D-437).

## Evidence (27 Dec 2026; main `9615d3ba5`; live web `d0864f95f`; Playwright signed out at 390x844)

- **The two rules on one span.** `shared/landingContent.ts:254-261` records the owner-approved conversion claim and moves its attribution into `h1Sr`: "the attribution is part of the claim, so it lives in h1Sr - the element that completes the heading - and never in fine print a layout can drop". `client/src/pages/goal/home/GlobalLandingHero.tsx:273` renders `{company ? `${company.label}.` : copy.h1Sr}`, where `company` is built at `:263-264` from `bar.link` through `pickForLink`.
- **The swap is pinned by tests.** `client/src/pages/goal/home/landingBar.test.tsx:256-303`: `:262` initial is `GLOBAL_LANDING.h1Sr`; `:264` after typing a Stripe link is `"Stripe."`; `:275` a Greenhouse look-alike handle is `"stripe."`; `:288` an unlisted company site is `"google.com."`; `:291` a LinkedIn link is `"that company."`; `:301` clearing returns `h1Sr`. `client/src/pages/GoalLandingV9.test.tsx:60-64` pins that the attribution travels with the wording.
- **Live reproduction.** 390x844, signed out: load `https://skipwait.me/explore`; navigate to `/` client-side (`history.pushState` + `popstate`, the path that has no hero island per `client/src/lib/heroIsland.ts:10-16,30-36,37-55`); type `https://www.mongodb.com/careers/jobs/7001` into `landing-bar-input`. The bar reports `data-mode="link"`, the globe card shows MongoDB, and `document.querySelector('h1').innerText` is `Referred applications reach an interview 40% of the time. Cold ones, 3%. MongoDB.` The attribution is absent and a full body-text scan finds `Ashby`, `38 million` and `93,000` nowhere else on the page.
- **Cold load differs.** On a cold load `/` keeps the prerendered island; `scripts/prerender-public-pages.tsx:160-171`'s inline script rewrites only the form action, input name and button label, so the island heading keeps `h1Sr` and never completes with the company name. The React hero is the path that swaps; the two paths disagree.
- **Not covered.** No open row, task row, decision, packet or open pull request names the heading attribution, `h1Sr` or `landing-heading-company` (board and open pull requests checked 27 Dec 2026; PR #4161 and PR #3591 touch the same files for navigation and the account door and leave the line unchanged).

## What to build (`owns`)

- **`client/src/pages/goal/home/GlobalLandingHero.tsx`** — at `:273`, render the company label and the attribution together when a link is in the bar (for example `{company ? `${company.label}. ${copy.h1Sr}` : copy.h1Sr}`), so the heading completes with the company (D-508 (2)) and keeps the source, sample and date. Do not touch `h1Lines`, the globe pick, the bar or the prerendered island.
- **`client/src/pages/goal/home/landingBar.test.tsx`** (red first) — update the four link-mode expectations (`:264,275,288,291`) to require both the company label and `GLOBAL_LANDING.h1Sr`; keep `:262` and `:301` as exactly `h1Sr`; add a case asserting the attribution is never replaced.
- **`client/src/pages/GoalLandingV9.test.tsx`** — extend the heading pin so a rendered React hero with a link in its bar carries the attribution beside the company label.
- **`docs/plans/HOME-hero-link-attribution.md`** and **`docs/plans/rows/1622-HOME-hero-link-attribution.json`** — row state only.

Not in scope: the claim's wording, the `h1Sr` copy, Spanish/Portuguese hero copy, the prerendered island script's heading (it never swaps today), the bar's classification logic, and any API, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order rule.

## 10/10 precheck (D-437)

- **Any seeker, any entry path:** after a job link is typed or pasted, the heading still names the company and still carries the Ashby, sample and date sentence; clearing the bar returns to `h1Sr` exactly; the cold-load island heading is unchanged.
- **Screen reader and keyboard:** the heading's accessible name carries both the completion and the attribution on both paths; no new control or focus stop.
- **Truth (D-153, D-088):** the figure always has its source, sample and date in the heading; no other copy changes.
- **Failures stay honest:** no new state or network read; the behaviour with JavaScript off is unchanged.

## Acceptance

- Red-first: the updated heading assertions fail on main and pass after the change; `pnpm vitest run client/src/pages/goal/home/landingBar.test.tsx client/src/pages/GoalLandingV9.test.tsx` and `pnpm check` pass on the branch merged with latest main; required CI green on the exact head (D-082).
- Live readback after deploy (390x844 and 1280x800, signed out): after a client-side return to `/`, typing `https://www.mongodb.com/careers/jobs/7001` leaves `h1` textContent containing both `MongoDB.` and `Ashby, 38 million applications across 93,000 jobs, January 2021 to December 2024`; a cold load of `/` is unchanged.
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change.

## Sources

- `shared/landingContent.ts:254-261,332`; `client/src/pages/goal/home/GlobalLandingHero.tsx:263-264,273`; `client/src/pages/goal/home/useLandingBar.ts:69-102`; `client/src/pages/goal/home/landingBar.test.tsx:256-303`; `client/src/pages/GoalLandingV9.test.tsx:60-64`; `client/src/lib/heroIsland.ts:10-55`; `scripts/prerender-public-pages.tsx:160-171`.
- Live Playwright reproduction 27 Dec 2026 at 390x844 (web `d0864f95f`), signed out: `/explore` → client-side `/` → `https://www.mongodb.com/careers/jobs/7001` → `h1` textContent ends `MongoDB.` and the Ashby sentence is absent.
- D-508 (2), D-088, D-153, D-437, D-434, D-200, D-085, D-515.

## Status

- HOME-hero-link-attribution: done — DeepSeek V4.1 Flash · bd84 — 2026-12-27 — branch agent/queue/home-hero-link-attribution. `GlobalLandingHero.tsx:273-274` now renders `${company.label}. ${copy.h1Sr}` in link mode, so the heading completes with the company and keeps the Ashby, sample and date sentence; initial and cleared states stay exactly `h1Sr`. Red-first: `landingBar.test.tsx` failed on main with `Expected "Stripe. Ashby, 38 million applications…"`, `Received "Stripe."` (4 tests); after the fix `landingBar.test.tsx` + `GoalLandingV9.test.tsx` 44/44 pass, `home.snapshotParity.test.tsx` + `heroIsland.test.tsx` + `landingGlobalTrust.test.ts` 29/29 pass, `pnpm check` pass; required CI pending exact head. Unverified: live post-deploy readback (web serves the previous build until this lands).
