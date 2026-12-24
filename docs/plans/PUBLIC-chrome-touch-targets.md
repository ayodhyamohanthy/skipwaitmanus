# PUBLIC-chrome-touch-targets: the public site chrome is below the 44x44 phone target rule

| Field | Value |
|---|---|
| Task / tier | `PUBLIC-chrome-touch-targets` / Tier 2 |
| Lane / branch | `public-chrome-touch-targets` / `agent/queue/public-chrome-touch-targets` |
| Packet | `docs/plans/PUBLIC-chrome-touch-targets.md` |
| Checked | main `e623838a9`, D-1121 |
| Depends on | none |

## Why

`docs/design/DEVICE_PRINCIPLES.md` §1 rule 2 (owner, 21 Dec 2026) says every interactive target on a
phone is at least 44x44 CSS px, "including chips, icon buttons, the currency toggle and anything
inside a list row", and its check is to measure each target's box on the route and report the count.
On the public pages — the first surface a seeker sees — the shared chrome breaks that rule on every
page:

- The header logo link "skipwait.me home" (`client/src/components/nav/PublicNav.tsx:104`) is
  **102x16** at 390x844 and 320x568 on `/how-it-works`, `/pricing`, `/privacy`, `/terms`, `/contact`,
  `/what-is-skipwait`, `/how-to-apply-for-jobs`, `/refer` and `/for-companies`.
- The `GoalStaticFrame` footer links (`client/src/components/goal/GoalStaticFrame.tsx:44-48`) are
  **20px tall** at 390 and 320: Terms 38x20, Privacy 45x20, Refunds 51x20, Cancellations 84x20,
  Shipping 55x20, About 39x20, Contact 50x20, Support 51x20, Guidelines 65x20 on `/pricing`,
  `/privacy`, `/terms`, `/contact`, `/refer`, `/for-companies`, `/what-is-skipwait` and the guides.
- The `LandingFooter` links (`client/src/pages/goal/how-it-works/LandingProofSections.tsx:163`) are
  **20px tall** at 390 and 320 on `/` and `/how-it-works`: Explore companies 140x20, Browse roles
  93x20, Pricing 52x20, Plans 40x20, Join as a referrer 120x20, Help 34x20, Contact 60x20, What is
  skipwait.me 147x20, How to apply for jobs 152x20, Job applying platforms 167x20, Referral vs job
  boards 156x20, Job referral platforms 157x20, Terms 46x20, Privacy 53x20, Refunds 61x20,
  Cancellation 92x20.
- The breadcrumb "Home" link (`client/src/pages/goal/policy/GoalPolicyPage.tsx:47`) is **37x20** at
  390 and 320 on `/pricing`, `/privacy`, `/terms`, `/what-is-skipwait` and the guides.
- The guide related-reading links (`client/src/pages/goal/policy/GoalGuidePage.tsx:117`) are
  **18px tall** at 390 and 320 on `/what-is-skipwait` and the other guides: Job referral platforms
  144x18, Referral vs job boards 144x18, How to apply for jobs 140x18, Job applying platforms
  153x18, Refer people at your company 200x18, Choosing a job referral platform 213x18, How
  employees refer candidates 218x18, Referral request message template 235x18, How to ask for a
  referral 157x18, How to get a referral without knowing anyone 303x18, LinkedIn referral message
  examples 240x18, Referral vs cold application 180x18, Job referral platform in India 188x18.
- The phone landing's cookie bar choices (`client/src/components/CookieConsent.tsx:23`
  `BAR_CHOICE_CLASS`) are **32px tall** at 390 and 320 on `/`: Essential only 128x32, Accept all
  100x32. The inline notice already uses `g-hit` for its 32px choices (`INLINE_CHOICE_CLASS`,
  `CookieConsent.tsx:65`), and the bar's own `pt-1.5 pb-[max(0.375rem,...)]` leaves the 6px above
  and below the 44px hit area needs.

No horizontal overflow on any measured route at 390 or 320.

Live 22 Dec 2026 (web `b61c9ccf5`), measured with Playwright on `https://skipwait.me` at 390x844
and 320x568:

| route / viewport | target | box |
|---|---|---|
| `/how-it-works`, `/pricing`, `/privacy`, `/terms`, `/contact`, `/what-is-skipwait`, `/how-to-apply-for-jobs`, `/refer`, `/for-companies`, 390 and 320 | skipwait.me home (header logo) | 102x16 |
| `/pricing`, `/privacy`, `/terms`, `/contact`, `/refer`, `/for-companies`, `/what-is-skipwait`, guides, 390 and 320 | GoalStaticFrame footer links | 20px tall (38-84 wide) |
| `/`, `/how-it-works`, 390 and 320 | LandingFooter links | 20px tall (34-167 wide) |
| `/pricing`, `/privacy`, `/what-is-skipwait`, guides, 390 and 320 | Home (breadcrumb) | 37x20 |
| `/what-is-skipwait` and guides, 390 and 320 | related-reading links | 18px tall (140-303 wide) |
| `/`, 390 and 320 | Essential only / Accept all (cookie bar) | 128x32 / 100x32 |

Code read (main `e623838a9`): `PublicNav.tsx:104` (logo link `inline-flex shrink-0 items-center`);
`GoalStaticFrame.tsx:44-48` (footer links `transition-colors ...`); `LandingProofSections.tsx:163`
(footer links `text-g-small opacity-70 hover:opacity-100`); `GoalPolicyPage.tsx:47` (breadcrumb link
`underline-offset-2 hover:text-g-ink hover:underline`); `GoalGuidePage.tsx:117` (related-reading
link `text-g-label text-g-ink underline ...`); `CookieConsent.tsx:23` (`BAR_CHOICE_CLASS` `h-8 px-3`,
no `g-hit`; `INLINE_CHOICE_CLASS` at line 65 already has `g-hit`). The repo's 44px mechanisms are
`.g-hit` (`client/src/index.css:482-483`, `--g-touch: 44px`) and `min-h-11` /
`inline-flex items-center` (e.g. `PublicNavLinks` at `PublicNav.tsx:50`).

No open row or pull request covers these public-chrome links (board and open PRs checked 22 Dec
2026): `ASK-touch-targets` is the `/ask` page; `REFER-signin-touch-targets` (D-1084) and
`REFER-workspace-nav-touch-targets` (D-1092) are referrer surfaces; `EXPLORE-company-touch-targets`
(D-1120) is the company page's claim row and demand links; `A11Y-public-one-main` is landmarks;
`SCORECARD-nav-shell` is the public header's link set and phone menu, not target sizes.

## What to build (`owns`)

- **`client/src/components/nav/PublicNav.tsx`**: give the header logo link a 44px phone target
  (`inline-flex min-h-11 items-center`; the header is already `min-h-14`, so the desktop look is
  unchanged), keeping the href, aria-label and image unchanged.
- **`client/src/components/goal/GoalStaticFrame.tsx`**: give every `FRAME_FOOTER` link a 44px phone
  target (`inline-flex min-h-11 items-center gdesk:min-h-0`), keeping the link set, order and
  desktop look unchanged.
- **`client/src/pages/goal/how-it-works/LandingProofSections.tsx`**: give every `LandingFooter`
  column link a 44px phone target (`inline-flex min-h-11 items-center gdesk:min-h-0`), keeping the
  columns, copy and desktop look unchanged.
- **`client/src/pages/goal/policy/GoalPolicyPage.tsx`**: give the `GoalBreadcrumbs` Home link a 44px
  phone target (`g-hit`; it is the only link in the trail, so the hit area overlaps no other
  control), keeping the trail and layout unchanged.
- **`client/src/pages/goal/policy/GoalGuidePage.tsx`**: give the related-reading nav links a 44px
  phone target (`g-hit`; each link's hit area may overlap its own non-interactive summary, never
  another link), keeping the list, copy and layout unchanged.
- **`client/src/components/CookieConsent.tsx`**: add `g-hit` to `BAR_CHOICE_CLASS` so the phone
  landing's slim bar choices have a 44px hit area inside the bar's existing padding, matching
  `INLINE_CHOICE_CLASS`; keep the 32px visual height, copy and behaviour unchanged.
- **`client/src/components/nav/publicChromeTouchTargets.test.tsx`** (new, red first): assert the
  header logo link, the `GoalStaticFrame` footer links, the `LandingFooter` links, the
  `GoalBreadcrumbs` Home link, the `GoalGuidePage` related-reading links and the `CookieConsent` bar
  choices carry the 44px class (`min-h-11` or `g-hit`), keeping the existing public nav, static
  frame, footer, guide and cookie suites green.
- **`design/goal-ui/captures/public-chrome-touch-targets/`**: the 320x568, 390x844 and 1280x900
  captures, the measurement script and `PROOF.md` with the measured target counts.
- **This packet**, **`docs/plans/tasks/1382-PUBLIC-chrome-touch-targets.json`** and
  **`docs/plans/assignments.json`**: status and evidence only.

No other files are owned. No server, API shape, schema, migration, route, switch, environment key,
dependency, price, money, login method, identity, privacy, legal-text or ranking-order change.

**Not in this row (named so they are not lost):** inline links inside prose sentences (e.g.
`/pricing` "Shipping & delivery" and "Hire on skipwait.me", `/for-companies` "Claim your company
page", `/privacy` support email, `/sign-in` Terms/Privacy, `/explore` cookie notice Privacy,
`/how-it-works` citation links) are the WCAG 2.5.8 inline exception and would break line spacing if
made 44px tall; the landing globe's SVG company cards (`LandingGlobe.tsx`, 30-35px at 390 and
17-20px at 320) are SVG geometry and need their own row if the owner wants them 44px.

## 10/10 precheck (D-437)

- **Any seeker on a phone:** the public header logo, both public footers, the breadcrumb Home link,
  the guide related-reading links and the landing cookie bar choices are at least 44x44 CSS px (box
  or `g-hit` hit area) at 320x568 and 390x844; the desktop 1280 layout is unchanged.
- **Truth:** no copy changes; labels, hrefs and link order stay word for word.
- **Failure stays honest:** no new error path.
- **No new cost or risk:** CSS/classes and tests only; no new dependency, provider, table, key or
  paid service; no price, legal, login, privacy or ranking-order change.

## Acceptance

- Red-first test fails before the classes and passes after; affected public nav, static frame,
  footer, guide and cookie suites stay green; `pnpm check`, design-token audit, migration lint,
  deploy-trigger check and `pnpm build` pass; required CI green on the exact head (D-082).
- Captures/measurements at 320x568 and 390x844 of `/`, `/how-it-works`, `/pricing`, `/privacy`,
  `/what-is-skipwait` showing the header logo, footer links, breadcrumb Home, related-reading links
  and cookie bar choices >= 44x44 (box or `g-hit`), and a 1280 capture showing the desktop layout
  unchanged (D-547).
- No schema, migration, switch, environment key, dependency, price, money, login method, identity,
  privacy, legal or ranking-order change.

## Sources

- Live 22 Dec 2026 (web `b61c9ccf5`), Playwright on `https://skipwait.me` at 390x844 and 320x568.
- Code read 22 Dec 2026 (main `e623838a9`): `client/src/components/nav/PublicNav.tsx:104`;
  `client/src/components/goal/GoalStaticFrame.tsx:44-48`;
  `client/src/pages/goal/how-it-works/LandingProofSections.tsx:163`;
  `client/src/pages/goal/policy/GoalPolicyPage.tsx:47`;
  `client/src/pages/goal/policy/GoalGuidePage.tsx:117`;
  `client/src/components/CookieConsent.tsx:23,65`; `client/src/index.css:482-483`;
  `docs/design/DEVICE_PRINCIPLES.md` §1 rule 2; D-1121, D-1120, D-1092, D-1084, D-437, D-153,
  D-434, D-200, D-085.

## Status

- PUBLIC-chrome-touch-targets: resumed — GPT-6.3 Astra (Xingchi 8) · 76ff — 23 Dec 2026 — takeover `0d69fae1d` from 65cc; integrating main `e5a663ff5` on `agent/queue/public-chrome-touch-targets`; proof and CI pending.
- PUBLIC-chrome-touch-targets: in progress — GPT-6.1 Sol · 615a — 2026-12-22 — branch `agent/queue/public-chrome-touch-targets`; proof pending.
- PUBLIC-chrome-touch-targets: done — 087986561 — Kimi k3.1 pro · 4000 — 2026-12-23 — verification re-sync (D-986), branch agent/architect/public-chrome-touch-targets. PR #4903 merged as `087986561` (2026-12-23T11:03:36Z) from head `7af437067`, whose 17 checks all read SUCCESS. On main `527287e47` the classes are where the packet puts them (`PublicNav.tsx` logo, `GoalStaticFrame.tsx` footer, `LandingProofSections.tsx` footer, `GoalPolicyPage.tsx` breadcrumb, `GoalGuidePage.tsx` related reading, `CookieConsent.tsx` `BAR_CHOICE_CLASS`); re-run on that tree: `client/src/components/nav/publicChromeTouchTargets.test.tsx` 11/11 and `publicNav.test.tsx` 10/10 pass. Live measured on `https://skipwait.me` (web `/build-info.json` targetSha `2cd4eca17`, built 2026-12-23T21:43Z, which carries `087986561` and is the same commit as the API `/api/health` commitSha) at 390x844 and 320x568 with the merged `measureHitArea`: every named target passes (hit area >= 44x44, single fragment, not clipped, no overlap, all 44x44 centre pixels hit) — `/` 18/18 (16 footer links + 2 cookie-bar choices, 32px visual with 44px hit), `/how-it-works` 17/17, `/pricing` 11/11, `/privacy` 11/11, `/what-is-skipwait` 24/24 (13 related-reading links), 0 horizontal overflow on all ten phone runs. Desktop: the merged captures' 1280 comparison against the pre-fix build reports every target unchanged (16/17/11/11/24, boxesChanged 0, hitChanged 0, textChanged 0, failures []), and the live 1280 rerun measured the same counts with 0 overflow. Acceptance is met; no leg is left open.
