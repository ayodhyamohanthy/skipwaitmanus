# EXPLORE-company-touch-targets: the company page's Company dashboard and Verify your work email links are below the 44x44 phone target rule

| Field | Value |
|---|---|
| Task / tier | `EXPLORE-company-touch-targets` / Tier 2 |
| Lane / branch | `explore-company-touch-targets` / `agent/queue/explore-company-touch-targets` |
| Packet | `docs/plans/EXPLORE-company-touch-targets.md` |
| Checked | main `b61c9ccf5`, D-1092 |
| Depends on | none |

## Why

`docs/design/DEVICE_PRINCIPLES.md` §1 rule 2 (owner, 21 Dec 2026) says every interactive target on a
phone is at least 44x44 CSS px, "including chips, icon buttons, the currency toggle and anything
inside a list row", and its check is to measure each target's box on the route and report the count.
On the company page `/explore/:slug` — the seeker journey's company step — two links break that
rule:

- "Company dashboard" (`client/src/pages/ExploreCompany.tsx:219`) is **128x16** at 390x844 and
  320x568.
- "Work at Wipro? Verify your work email" in the same claim row (`ExploreCompany.tsx:219` via
  `ReferrerVerifyLink`) is **235x20** at 390x844 and 320x568.
- The same bare text-link class is used by the demand-line and demand-list verify links
  (`client/src/components/demand/CompanyDemandLine.tsx:28`,
  `client/src/components/demand/CompanyDemandList.tsx:31`), which render when a company has demand
  counts.

Live 22 Dec 2026 (web `55dfa843e`), measured with Playwright on `https://skipwait.me/explore/wipro`
at 390x844 and 320x568:

| route / viewport | target | box |
|---|---|---|
| `/explore/wipro`, 390x844 | Company dashboard | 128x16 |
| `/explore/wipro`, 390x844 | Work at Wipro? Verify your work email | 235x20 |
| `/explore/wipro`, 320x568 | Company dashboard | 128x16 |
| `/explore/wipro`, 320x568 | Work at Wipro? Verify your work email | 235x20 |

No horizontal overflow on either viewport. The second "Work at Wipro? Verify your work email" link
on the page (the SEO loading/fallback block, `CompanySeoLoading.tsx:77`) already uses
`inline-flex min-h-11 items-center` and measures 235x44, so it passes.

Code read (main `b61c9ccf5`): `ExploreCompany.tsx:219` (claim row: `Company dashboard` link and
`ReferrerVerifyLink` with `underline decoration-g-control-edge underline-offset-[3px]
hover:decoration-g-ink`), `CompanyDemandLine.tsx:28` and `CompanyDemandList.tsx:31`
(`ReferrerVerifyLink` with `text-g-ink underline underline-offset-2`). The repo's 44px mechanisms
are `.g-hit` (`client/src/index.css:473-474`, `--g-touch: 44px`) and `min-h-11` /
`inline-flex items-center` (`CompanySeoLoading.tsx:14`).

No open row or pull request covers these company-page links (board and open PRs checked 22 Dec
2026): `REFER-company-verify-return` is the post-verify return target; `COMPANY-claim-referrer-path`
is the claim page's referrer path; `COMPANY-presence-empty-source` is the empty-source presence
line; `ASK-touch-targets` is the `/ask` page; `REFER-signin-touch-targets` (D-1084) and
`REFER-workspace-nav-touch-targets` (D-1092) are referrer surfaces.

## What to build (`owns`)

- **`client/src/pages/ExploreCompany.tsx`**: give the "Company dashboard" link and the claim-row
  `ReferrerVerifyLink` a 44px phone target (`g-hit` or `inline-flex min-h-11 items-center`),
  keeping copy, hrefs, the claim-row layout and the desktop look unchanged.
- **`client/src/components/demand/CompanyDemandLine.tsx`** and
  **`client/src/components/demand/CompanyDemandList.tsx`**: give the `ReferrerVerifyLink` help
  links the same 44px phone target (`g-hit` or `inline-flex min-h-11 items-center`), keeping copy,
  hrefs and behaviour unchanged.
- **`client/src/pages/explore/companyTouchTargets.test.tsx`** (new, red first): assert the
  "Company dashboard" link, the claim-row `ReferrerVerifyLink` and the demand-line/list
  `ReferrerVerifyLink` carry `g-hit` (or the 44px class), keeping the existing company and demand
  suites green.
- **`design/goal-ui/captures/explore-company-touch-targets/`**: the 320x568, 390x844 and 1280x900
  captures, the measurement script and `PROOF.md` with the measured target counts.
- **This packet**, **`docs/plans/tasks/1381-EXPLORE-company-touch-targets.json`** and
  **`docs/plans/assignments.json`**: status and evidence only.

No other files are owned. No server, API shape, schema, migration, route, switch, environment key,
dependency, price, money, login method, identity, privacy, legal-text or ranking-order change.

## 10/10 precheck (D-437)

- **Any seeker on a phone:** the company-page "Company dashboard" link, the claim-row "Work at
  <Company>? Verify your work email" link and the demand-line/list verify links are at least 44x44
  CSS px (box or `g-hit` hit area) at 320x568 and 390x844; the desktop 1280 layout is unchanged.
- **Truth:** no copy changes; labels, hrefs and the referrer-door routing stay word for word.
- **Failure stays honest:** no new error path.
- **No new cost or risk:** CSS/classes and tests only; no new dependency, provider, table, key or
  paid service; no price, legal, login, privacy or ranking-order change.

## Acceptance

- Red-first test fails before the classes and passes after; affected company and demand suites stay
  green; `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build`
  pass; required CI green on the exact head (D-082).
- Captures/measurements at 320x568 and 390x844 of `/explore/wipro` showing "Company dashboard" and
  "Work at Wipro? Verify your work email" >= 44x44 (box or `g-hit`), and a 1280 capture showing the
  desktop layout unchanged (D-547).
- No schema, migration, switch, environment key, dependency, price, money, login method, identity,
  privacy, legal or ranking-order change.

## Sources

- Live 22 Dec 2026 (web `55dfa843e`), Playwright on `https://skipwait.me/explore/wipro` at 390x844
  and 320x568.
- Code read 22 Dec 2026 (main `b61c9ccf5`): `client/src/pages/ExploreCompany.tsx:219`;
  `client/src/components/demand/CompanyDemandLine.tsx:28`;
  `client/src/components/demand/CompanyDemandList.tsx:31`;
  `client/src/pages/explore/CompanySeoLoading.tsx:14,77`; `client/src/index.css:473-474`;
  `docs/design/DEVICE_PRINCIPLES.md` §1 rule 2; D-1084, D-1092, D-437, D-153, D-434, D-200, D-085.

## Status

- EXPLORE-company-touch-targets: done — 606ea47c0 — DeepSeek V4.1 Flash 1214 · 9291 (takeover of new-provider-17/gpt-6.1-sol · f64b) — 2026-12-22 — branch agent/queue/explore-company-touch-targets.
- Implementation: the "Company dashboard" link and the claim-row `ReferrerVerifyLink` in `ExploreCompany.tsx`, and the `ReferrerVerifyLink` help links in `CompanyDemandLine.tsx` and `CompanyDemandList.tsx`, carry `max-gdesk:inline-flex max-gdesk:min-h-11 max-gdesk:min-w-11 max-gdesk:items-center` (44x44 on phone widths below 641px; desktop classes untouched), keeping copy, hrefs, click events and layout unchanged.
- Red-first tests: `client/src/pages/explore/companyTouchTargets.test.tsx` (8 cases) failed 8/8 against the base source files (missing phone classes) and passes 8/8 after; the 19 affected company/demand/explore suites pass 397/397.
- Captures and measured boxes (`design/goal-ui/captures/explore-company-touch-targets/PROOF.md`, `results.json`): at 320x568 and 390x844 on `/explore/wipro` "Company dashboard" is 128.5x44 and "Work at Wipro? Verify your work email" is 234.9x44 (0 failures, 0 overflow); the `/explore` demand-list verify link is 288x44 / 308.1x44; at 1280x900 the boxes stay 128.5x16, 234.9x20 and 308.1x16 (desktop layout unchanged).
- Gate: `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass; full local vitest 31,087 passed / 70 skipped with 7 failed files that are the 4 known macOS script flakes (`branchHygiene`, `classifyCiChange`, `syncClone`, `syncTidy`) and 3 load flakes that pass alone (`explore`, `JobsResultsPage`, `atsEmployerRoutes`, 165/165).
