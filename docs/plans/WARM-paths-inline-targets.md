# WARM-paths-inline-targets: the /warm-paths result-card links and message toggle are 18–28 px tall on a phone

**Registration only · 28 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-9966.md) · `agent/queue/warm-paths-inline-targets` · no dependencies. Implementation needs a separate assignment.

**Human:** A seeker on a phone who reads their own LinkedIn `Connections.csv` on `/warm-paths` and sees matches at companies gets result cards whose four per-company controls are 18–28 px tall, under the owner's 44x44 phone target rule: the company-name heading link (28 px), a person's profile link (18 px), the "Ask for a referral at \<Company\>" (or "Or create a one-time link on My referrals") link (20 px) and the "Show the message" toggle (28 px) — while the card's "Copy a message for \<Company\>" button beside them is a 44 px GoalButton.

## Evidence (28 Dec 2026; origin/main `eb4a770c7`; local Vite probe from origin/main content with mocked API at 390x844 and 1280x900; code read; live production bundle read)

- **The rule.** `docs/design/DEVICE_PRINCIPLES.md` §1 rule 2 (lines 31-33): every interactive target is at least 44x44 CSS px, including chips, icon buttons, the currency toggle and anything inside a list row; the check measures each target's box on the route.
- **The page and the two card components.** `/warm-paths` (`client/src/App.tsx:316`) renders `GoalWarmPaths` while `WARM_PATH_FINDER_ENABLED` is on (`shared/clientRouteFlags.ts:5`: true). A signed-in seeker ticks the consent checkbox, chooses their own LinkedIn `Connections.csv` (read in the browser only, never uploaded), and gets one card per matched company: `MergedCompanyCard` (`GoalWarmPaths.tsx:83-130`, when `WARM_SOURCES_ENABLED` is on, `shared/warmSources.ts:9`: true) or the LinkedIn-only `CompanyCard` (`:35-81`). Both cards carry the same four control kinds with the same classes.
- **Measured on the probe at 390x844** (Vite dev server from origin/main `eb4a770c7` content, `GoalWarmPaths.tsx` sha256 `542ebedb8713`; Playwright routes mocking `auth.me`, `/api/companies` (three fictional companies: Cedar Labs Inc, Kestrel Pay, Northwind Traders), `/api/account/own-employer-domains` `{ domains: [] }` and `/api/company-referrals/mine` `{ requests: [] }`; signed in; consent checkbox ticked; a fictional `Connections.csv` chosen): the three result cards render **10 controls under 44 px**:
  - company-name heading link `<Link href="/explore/<slug>" className="inline-flex min-h-6 items-center underline-offset-[3px] hover:underline">` (`:47`, `:95`): **135.9x28** (Cedar Labs Inc), **102.4x28** (Kestrel Pay), **171.5x28** (Northwind Traders);
  - person profile link `<a href={profileUrl} … className="underline underline-offset-[3px]">` (`:60`, `:108`): **88.9x18** (Ada Lovelace, the one connection with a LinkedIn URL in the file);
  - "Ask for a referral at \<Company\>" `<Link className="text-g-meta text-g-ink-2 underline underline-offset-[3px] hover:text-g-ink">` (`:73`, `:122`): **206.7x20**, **184.2x20**, **229.4x20** (the waiting-request variant "Or create a one-time link on My referrals" at `:72`, `:121` uses the same class);
  - "Show the message" `<summary className="min-h-6 cursor-pointer py-1 text-g-meta text-g-ink-2">` (`:76`, `:125`): **358x28**, **358x28**, **358x28**;
  - every one has `::after` content `none`, no `g-hit` class and no `max-gdesk:` sizing. The card's "Copy a message for \<Company\>" button is a `GoalButton` and measures 44 px on the phone (`max-gdesk:h-11`, `client/src/components/goal/GoalButton.tsx:49`); `scrollWidth` equals `innerWidth` (390) and there are no page errors.
- **Desktop 1280x900.** The same boxes (heading 28, person link 18, Ask link 20, summary 28; the page-level controls are 40 px by design there); the fix must keep them unchanged through `g-hit` or `max-gdesk:` classes.
- **Live in production.** On 28 Dec 2026 `https://skipwait.me/warm-paths` answers **200** (web `git-commit` `c9ebfc765db7b12f91ee8d1ddd0e0217e061ab47`); the production index bundle maps `warm-paths` to `GoalWarmPaths-EJlx8V0u.js`, which carries the same sub-44 class strings (`inline-flex min-h-6 items-center underline-offset-[3px] hover:underline`, `min-h-6 cursor-pointer py-1`, `text-g-meta text-g-ink-2 underline underline-offset-[3px] hover:text-g-ink`), so the live page ships the miss.
- **Not covered** (28 Dec 2026, origin/main `eb4a770c7`; `docs/plans/rows/`, `docs/decisions/` and the changed files of the open pull requests checked): `WARM-ui` (D-475, done) built the page and gave the company link and message toggle 24 px boxes; `WARM-sources` (D-553, D-566) added the college and past-employer lists; `RADAR-inline-link-targets` (D-6400, done) fixed `/radar`'s inline links, not `/warm-paths`; `REFER-journey-touch-targets` (D-1350), `SEEKER-touch-targets` (D-1193), `SEEKER-request-inline-touch-targets` (D-1422) and `EXPLORE-results-touch-targets` (D-1368) are other surfaces; no row, packet, decision or open pull request names `/warm-paths` for target sizes and no open PR touches `GoalWarmPaths.tsx`.

## What to build (`owns`)

`client/src/pages/goal/warm-paths/GoalWarmPaths.tsx`, `client/src/pages/goal/warm-paths/warmPaths.test.tsx`, `client/src/pages/goal/warm-paths/warmSources.test.tsx`, this packet and its row file.

- Give the four result-card control kinds in both `CompanyCard` (`:47` company heading link, `:60` person profile link, `:72-73` one-time-link / Ask link, `:76` Show the message summary) and `MergedCompanyCard` (`:95`, `:108`, `:121-122`, `:125`) a 44 px phone hit area (`g-hit`, the same mechanism D-6400 used on `/radar` and D-3501 on `/alerts`, or `max-gdesk:inline-flex max-gdesk:min-h-11 max-gdesk:items-center`), keeping labels, hrefs, `target`/`rel`, handlers, copy and the desktop boxes unchanged.
- Red-first pins in `client/src/pages/goal/warm-paths/warmPaths.test.tsx` and/or `warmSources.test.tsx`: the matched-company heading link, a person profile link, the Ask-for-a-referral / one-time-link control and the Show-the-message summary carry the phone hit-area class (fails before); keep the existing warm-paths cases green.
- **Not in scope:** no change to copy, routes, matching, CSV parsing, the in-memory-only contact handling, the API, server, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal text or ranking order; no desktop layout change.

## 10/10 precheck (D-437)

- **Truth (D-153):** no copy changes; the result cards simply gain the phone hit expansion the sibling controls already carry.
- **Any entry path and device:** `/warm-paths` signed out and signed in, the LinkedIn-only card and the merged card, at 390, 320 and 1280; the desktop boxes stay unchanged.
- **Accessibility and phone rules:** each control keeps its role (link, anchor, summary) and name; the summary keeps its details behaviour; every one measures at least 44 px tall on a phone after the change; no horizontal overflow at 320, 360 or 390.
- **Empty, error, offline:** the no-match empty state, the employer-check error and retry, the directory error and the offline reason are unchanged; no state added.
- **Privacy:** contacts stay in browser memory only; no new request, storage or analytics.

## Acceptance

- Red-first pins in `warmPaths.test.tsx` / `warmSources.test.tsx` fail before (no phone hit-area class on the four controls) and pass after; both suites stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, focused vitest on the warm-paths test files, `pnpm build` and required CI on the exact head pass (D-082).
- Local fixture probe at 390x844 shows every result-card control at least 44 px (box or `g-hit`); a 1280x900 capture shows the desktop layout unchanged (D-547).
- No API, server, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change.

## Sources

- Code on origin/main `eb4a770c7`: `client/src/pages/goal/warm-paths/GoalWarmPaths.tsx:35-81` (CompanyCard, `:47,60,72-73,76`), `:83-130` (MergedCompanyCard, `:95,108,121-122,125`); `client/src/App.tsx:316`; `shared/clientRouteFlags.ts:5`; `shared/warmSources.ts:9`; `client/src/components/goal/GoalButton.tsx:49`; `docs/design/DEVICE_PRINCIPLES.md` §1 rule 2.
- Local Vite probe 28 Dec 2026 at 390x844 and 1280x900 (origin/main content, `GoalWarmPaths.tsx` sha256 `542ebedb8713`, mocked `/api/*`, fictional `Connections.csv`): 10 controls under 44 px at 390.
- Live production 28 Dec 2026: `https://skipwait.me/warm-paths` (200, web `git-commit` `c9ebfc765db7b12f91ee8d1ddd0e0217e061ab47`); production index bundle → `GoalWarmPaths-EJlx8V0u.js` carrying the sub-44 class strings.
- Related rows and decisions: D-475, D-553, D-566, D-6400, D-1350, D-1368, D-1193, D-1422, D-437, D-153, D-434, D-200, D-085, D-515.

## Status

- WARM-paths-inline-targets: done — 32998de5b — ZCode DeepSeek V4.1 Flash · 5e0a — 2026-12-29 — branch agent/queue/warm-paths-inline-targets — `GoalWarmPaths.tsx`: the company-name heading links in both cards gain `max-gdesk:min-h-11 max-gdesk:min-w-11`; the person profile links, the Ask / one-time-link controls and the Show-the-message summaries gain `g-hit` (44px phone hit area via `::after`, desktop boxes unchanged); red-first pins in `warmPaths.test.tsx` and `warmSources.test.tsx` failed before (missing hit-area class) and pass after (19/19); `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass; local fixture probe at 390x844 shows every result-card control at 44px (0 under 44, no overflow), 1280x900 keeps the heading at 28px and the same desktop boxes; live readback pending deploy (unverified).
