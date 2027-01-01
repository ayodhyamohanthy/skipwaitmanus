# SEEKER-touch-targets: the seeker journey's remaining text links (explore demand, jobs Roles, cookie notice Privacy, pricing inline links, sign-in Terms/Privacy) are below the 44x44 phone target rule

| Field | Value |
|---|---|
| Task / tier | `SEEKER-touch-targets` / Tier 2 |
| Lane / branch | `seeker-touch-targets` / `agent/queue/seeker-touch-targets` |
| Packet | `docs/plans/SEEKER-touch-targets.md` |
| Checked | main `4a35aa638`, D-1193 |
| Depends on | none |

## Why

`docs/design/DEVICE_PRINCIPLES.md` §1 rule 2 (owner, 21 Dec 2026) says every interactive target on a
phone is at least 44x44 CSS px, "including chips, icon buttons, the currency toggle and anything
inside a list row", and its check is to measure each target's box on the route and report the count.
On the seeker journey (search, request, pay) signed out, these text links still break that rule:

- `/explore` demand list (`client/src/components/demand/CompanyDemandList.tsx:17,53`): the demand
  entry link "A few people are asking for a referral at Sigmoid." is **350x20** at 390x844, and the
  "Request a referral with a job link from its careers site." link is **358x36** at 390x844 and
  **272x36** at 320x568. The same file's `EmployeeLine` (`:31`) already carries
  `max-gdesk:inline-flex max-gdesk:min-h-11 max-gdesk:min-w-11 max-gdesk:items-center` from
  `REFER-company-verify-link`; the seeker links were missed.
- `/jobs` "Roles" nav link (`client/src/pages/goal/discovery/DiscoveryFrame.tsx:34`): **33x44** at
  390x844 and 320x568 — 44 tall, 33 wide (`inline-flex min-h-11 items-center`, no `min-w-11`).
- `/` cookie notice "Privacy" link (`client/src/components/CookieConsent.tsx:29`): **40x15** at
  390x844 and 320x568 (`className="underline"`).
- `/pricing` inline links (`client/src/pages/goal/pricing/GoalPricing.tsx:34,109,115`, `LINK`):
  "Shipping & delivery" **350x36** at 390x844 and **116x16** at 320x568; "Hire on skipwait.me"
  **117x16** at 390x844 and 320x568.
- `/sign-in` Terms and Privacy Policy links (`client/src/pages/goal/sign-in/GoalSignInPage.tsx:62,163,213`,
  `LINK`): "Terms" **36x15** and "Privacy Policy" **79x15** at 390x844 and 320x568.

Live 24 Dec 2026 (web `922ef22b`), measured with Playwright on `https://skipwait.me` signed out at
390x844 and 320x568:

| route / viewport | target | box |
|---|---|---|
| `/explore`, 390x844 | A few people are asking for a referral at Sigmoid. | 350x20 |
| `/explore`, 390x844 | Request a referral with a job link from its careers site. | 358x36 |
| `/explore`, 320x568 | Request a referral with a job link from its careers site. | 272x36 |
| `/jobs`, 390x844 and 320x568 | Roles | 33x44 |
| `/`, 390x844 and 320x568 | Privacy (cookie notice) | 40x15 |
| `/pricing`, 390x844 | Shipping & delivery | 350x36 |
| `/pricing`, 320x568 | Shipping & delivery | 116x16 |
| `/pricing`, 390x844 and 320x568 | Hire on skipwait.me | 117x16 |
| `/sign-in`, 390x844 and 320x568 | Terms | 36x15 |
| `/sign-in`, 390x844 and 320x568 | Privacy Policy | 79x15 |

No horizontal overflow on any measured route at 390 or 320. The `/plans` "Sign in" anchor wraps a
72x44 button, so the button is the tap target and needs no change; the `/ask` AI-summary checkbox
sits inside a 324x122 `<label>`, so the label is the tap target.

Code read (main `b1b224ea4`): `client/src/components/demand/CompanyDemandList.tsx:17,53`;
`client/src/pages/goal/discovery/DiscoveryFrame.tsx:34`; `client/src/components/CookieConsent.tsx:29`;
`client/src/pages/goal/pricing/GoalPricing.tsx:34,109,115`;
`client/src/pages/goal/sign-in/GoalSignInPage.tsx:62,163,213`. The repo's 44px mechanisms are `.g-hit`
(`client/src/index.css:482-483`, `--g-touch: 44px`) and `min-h-11` / `min-w-11`.

No open row or pull request covers these links (board and open PRs checked 24 Dec 2026):
`PUBLIC-chrome-touch-targets` (done, PR #5124) covered the public header logo, `GoalStaticFrame`
footer, `LandingFooter`, breadcrumb, guide related-reading links and the cookie bar choices, not the
cookie notice's Privacy link, the pricing inline links, the sign-in Terms/Privacy links, the demand
links or the Roles nav; `ASK-touch-targets` (done, PR #4666) is `/ask`;
`EXPLORE-company-touch-targets` (done) is the company page; `REFER-workspace-nav-touch-targets`
(done) is the referrer nav.

## What to build (`owns`)

- **`client/src/components/demand/CompanyDemandList.tsx`**: give the `SplitLine` link and the demand
  entry link a 44px phone target (`g-hit` or `max-gdesk:inline-flex max-gdesk:min-h-11
  max-gdesk:min-w-11 max-gdesk:items-center`), keeping copy, hrefs and behaviour unchanged.
- **`client/src/pages/goal/discovery/DiscoveryFrame.tsx`**: give the "Roles" link a 44px phone
  target (`max-gdesk:min-w-11 max-gdesk:justify-center` or `g-hit`), keeping copy, href, `aria-current`
  and the underline unchanged.
- **`client/src/components/CookieConsent.tsx`**: give the cookie notice "Privacy" link a 44px phone
  target (`g-hit` or `max-gdesk:inline-flex max-gdesk:min-h-11 max-gdesk:min-w-11
  max-gdesk:items-center`), keeping copy and href unchanged.
- **`client/src/pages/goal/pricing/GoalPricing.tsx`**: give the `LINK` inline links ("Shipping &
  delivery", "Hire on skipwait.me") a 44px phone target (`g-hit` or `max-gdesk:inline-flex
  max-gdesk:min-h-11 max-gdesk:min-w-11 max-gdesk:items-center`), keeping copy, hrefs and the
  desktop layout unchanged.
- **`client/src/pages/goal/sign-in/GoalSignInPage.tsx`**: give the `LINK` Terms and Privacy Policy
  links a 44px phone target (`g-hit` or `max-gdesk:inline-flex max-gdesk:min-h-11 max-gdesk:min-w-11
  max-gdesk:items-center`), keeping copy, hrefs and the desktop layout unchanged.
- **`client/src/components/demand/companyDemand.test.tsx`**,
  **`client/src/pages/goal/discovery/discovery.goal.test.tsx`**,
  **`client/src/components/CookieConsent.test.tsx`**, **`client/src/pages/pricingGoal.test.tsx`** and
  **`client/src/pages/signInGoal.test.tsx`**: red-first assertions that each link carries `g-hit` (or
  the 44px class), keeping the existing tests green.
- **`design/goal-ui/captures/seeker-touch-targets/`**: the 320x568, 390x844 and 1280x900 captures, the
  measurement script and `PROOF.md` with the measured target counts.
- **This packet**, **`docs/plans/tasks/1429-SEEKER-touch-targets.json`** and
  **`docs/plans/assignments.json`**: status and evidence only.

No other files are owned. No server, API shape, schema, migration, route, switch, environment key,
dependency, price, money, login method, identity, privacy, legal-text or ranking-order change.

## 10/10 precheck (D-437)

- **Any seeker on a phone:** the named links are at least 44x44 CSS px (box or `g-hit` hit area) at
  320x568 and 390x844; the desktop 1280 layout is unchanged.
- **Truth:** no copy changes; labels, hrefs and behaviour stay word for word.
- **Failure stays honest:** no new error path.
- **No new cost or risk:** CSS/classes and tests only; no new dependency, provider, table, key or
  paid service; no price, legal, login, privacy or ranking-order change.

## Acceptance

- Red-first tests fail before the classes and pass after; affected suites stay green;
  `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass;
  required CI green on the exact head (D-082).
- Captures/measurements at 320x568 and 390x844 of `/explore`, `/jobs`, `/` (cookie notice),
  `/pricing` and `/sign-in` (signed out) showing every named link >= 44x44 (box or `g-hit`), and a
  1280 capture showing the desktop layout unchanged (D-547).
- No schema, migration, switch, environment key, dependency, price, money, login method, identity,
  privacy, legal or ranking-order change.

## Sources

- Live 24 Dec 2026 (web `922ef22b`), Playwright on `https://skipwait.me` at 390x844 and 320x568.
- Code read 24 Dec 2026 (main `b1b224ea4`): `client/src/components/demand/CompanyDemandList.tsx:17,53`;
  `client/src/pages/goal/discovery/DiscoveryFrame.tsx:34`; `client/src/components/CookieConsent.tsx:29`;
  `client/src/pages/goal/pricing/GoalPricing.tsx:34,109,115`;
  `client/src/pages/goal/sign-in/GoalSignInPage.tsx:62,163,213`; `client/src/index.css:482-483`;
  `docs/design/DEVICE_PRINCIPLES.md` §1 rule 2; D-437, D-153, D-434, D-200, D-085.

## Status

- SEEKER-touch-targets: todo — registered by CEO review (D-1193) — 2026-12-24.
- 24 Dec 2026: re-synced to D-1193 (DeepSeek V4.1 Flash 1214 · aa13): D-1193 is the CEO review that registered `SEEKER-touch-targets` and this packet, and the packet matches it (same live measurements, `owns`, acceptance and no runtime change); D-1192 (device-journey cleanup, affects none) does not touch this row. `syncedTo: D-1193`.
- SEEKER-touch-targets: done — 95b0b5058 — DeepSeek V4.1 Flash 1214 · b88a — 2026-12-24 — branch agent/queue/seeker-touch-targets.
- Implementation: `g-hit` (the repo's 44px hit area, `client/src/index.css`) added to the /explore demand entry and seeker help links (`CompanyDemandList.tsx`), the /jobs phone app-shell Roles nav link (`DiscoveryFrame.tsx`), the cookie notice Privacy link (`CookieConsent.tsx`), the /pricing `LINK` inline links (`GoalPricing.tsx`) and the /sign-in `LINK` Terms and Privacy Policy links (`GoalSignInPage.tsx`); copy, hrefs and layout unchanged.
- Red-first tests: new cases in the five owned test files failed before the classes (missing `g-hit`) and pass after (5/5 files, 138 tests); 17 related suites 313/313 pass.
- Captures and measured boxes (`design/goal-ui/captures/seeker-touch-targets/PROOF.md`, `results.json`): local production build with synthetic API fixtures at 320x568, 390x844 and 1280x900 — all 15 rows clean, 0 phone failures, 0 overflow, no page errors; Roles 33.5x44 + g-hit -> 44x44, Privacy 40x15 -> 44x44, Terms 36.1x15 -> 44x44, Privacy Policy 79.8x15 -> 79.8x44, Shipping & delivery 117x16 -> 117x44, Hire on skipwait.me 118x16 -> 118x44; demand links 282x44 and 271.6x36 -> 44 tall at 320, 350.2x20 and 357.6x36 -> 44 tall at 390; 1280 boxes unchanged.
- Gate on merged head: `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass; full local vitest 32,407 passed / 70 skipped, 11 failed in 10 files — 3 macOS script flakes (`branchHygiene`, `syncClone`, `syncTidy`), 2 pre-existing main failures reproduced on a clean main checkout (`jobAsk`, `goalPostOpportunity`), and 6 load flakes that pass alone (`explore.drawerBack`, `postOpportunity.stepUp`, `postOpportunity`, `groupPlanCheckoutRoutes`, 2 in `seekerAgentOpenReferrals`).
