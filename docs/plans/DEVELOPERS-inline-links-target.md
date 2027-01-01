# DEVELOPERS-inline-links-target: the public /developers page's two inline links are 16 px tall on a phone

**Registration only · 28 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-9600.md) · `agent/queue/developers-inline-links-target` · no dependencies. Implementation needs a separate assignment.

**Human:** A developer or assistant user on a phone opens the public `/developers` page to connect an assistant or register an app. The two links that lead there — **Connected assistants** (`/assistants`) and **developer console** (`/developer-console`) — are 16 px-tall inline text links, while the page's two primary buttons already meet the 44 px phone rule.

## Evidence (28 Dec 2026, origin/main `3c5290398`; live `https://skipwait.me/developers` page meta `ba715dc34`, headless Chromium signed out at 390x844, 320x640 and 1280x900; code read)

- **The rule.** `docs/design/DEVICE_PRINCIPLES.md` §1 rule 2 (lines 31-33): every interactive target at least 44x44 CSS px, including chips and anything inside a list row, checked by measuring each target's box on the route and reporting the count.
- **The two links.** `client/src/pages/goal/developers/GoalDevelopers.tsx:22` renders `<Link href="/assistants" className="text-g-ink underline underline-offset-[3px] hover:no-underline">Connected assistants</Link>` inside the "Personal tokens" fact; `:79` renders `<Link href="/developer-console" className="text-g-ink underline underline-offset-[3px] hover:no-underline">developer console</Link>` in the closing "Open platform" paragraph. Neither carries `g-hit`, `min-h-11` or `max-gdesk:` sizing.
- **Measured on the live page** (live `/developers` served `ba715dc34`, headless Chromium signed out):
  - 390x844: `Connected assistants` **131.3x16**, `developer console` **109.1x16** (`display: inline`, `::after` content `none`);
  - 320x640: the same **131.3x16** and **109.1x16**;
  - 1280x900: the same **131.3x16** and **109.1x16** (desktop boxes must stay unchanged by a `max-gdesk:` class);
  - visible-target scan at 390x844 (`a[href],button,input,select,textarea,[role='button'],[tabindex]`, visibility checked with `checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })`, `::after` expansion counted): these two links are the only visible targets under 44x44 on the page — the 4 header links that measure 24 px wide are inside the closed phone menu and `checkVisibility` is false; the page's two primary buttons carry `touch="large"`; no sideways scroll (`scrollWidth === innerWidth`).
- **Existing tests.** `client/src/pages/goal/developers/developersGoal.test.tsx` opens the goal with one black commit, asserts the documented MCP tools/endpoint/approval rule, words, the quick-start code region and the signed-out state; it does not pin the two inline links' target size.
- **Not covered** (28 Dec 2026, origin/main `3c5290398`; `docs/plans/rows/`, `docs/decisions/` and the files of the open pull requests checked): no row, packet, decision or open pull request names these two links or `GoalDevelopers.tsx` target sizes; `A11Y-developers-code-region` (D-566, done) covered the quick-start code block's keyboard reachability and name only; open rows `PREMIUM-inline-links-target`, `PROFILE-inline-controls-target`, `REFER-public-proof-what-link-target` and `INVITE-request-controls-targets` are other pages; no open pull request touches `GoalDevelopers.tsx`.

## What to build (`owns`)

`client/src/pages/goal/developers/GoalDevelopers.tsx`, `client/src/pages/goal/developers/developersGoal.test.tsx`, this packet and its row file.

- Give the `Connected assistants` link at `GoalDevelopers.tsx:22` and the `developer console` link at `:79` a 44 px phone hit area (`max-gdesk:inline-flex max-gdesk:min-h-11 max-gdesk:items-center`, or `g-hit`), keeping their labels, hrefs (`/assistants`, `/developer-console`), surrounding sentences and the desktop boxes unchanged.
- Red-first tests in `client/src/pages/goal/developers/developersGoal.test.tsx`: assert both links carry the phone hit-area class (fail before); keep the existing goal, MCP tools, words, code-region and signed-out cases green.
- **Not in scope:** no change to `GoalDevelopers.tsx` behaviour beyond those two class strings, and no change to copy, routes, API, server, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal text or ranking order; no desktop layout change.

## 10/10 precheck (D-437)

- **Truth (D-153):** no copy changes; the two links simply reach the 44 px phone target the rest of the page's controls already meet.
- **Any entry path and account:** `/developers` at 390x844, 320x640 and 1280x900 signed out or signed in; the desktop boxes stay 16 px.
- **Accessibility and phone rules:** both links measure at least 44 px tall on a phone after the change, with the same labels, hrefs and surrounding sentences.
- **Privacy:** no new link, parameter or read.

## Acceptance

- Red-first tests in `client/src/pages/goal/developers/developersGoal.test.tsx` fail before (neither link carries a phone hit-area class) and pass after; the suite stays green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, focused vitest on the file, `pnpm build` and required CI on the exact head pass (D-082).
- Live or fixture probe at 390x844 shows both links at least 44 px tall; a 1280x900 capture shows the desktop layout unchanged (D-547).
- No server, API, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal-text or ranking-order change.

## Sources

- Live probe 28 Dec 2026 at 390x844, 320x640 and 1280x900 on `https://skipwait.me/developers` (page meta `ba715dc34`; headless Chromium, signed out).
- Code on main `3c5290398`: `client/src/pages/goal/developers/GoalDevelopers.tsx:22,79`; `client/src/pages/goal/developers/developersGoal.test.tsx`; `docs/design/DEVICE_PRINCIPLES.md` §1 rule 2.
- D-1193, D-1422, D-1475, D-1368, D-566, D-1350, D-437, D-153, D-434, D-200, D-085, D-515.

## Status

- DEVELOPERS-inline-links-target: registered — new-provider-11/deepseek/deepseek-v4.1-flash-1214-fre · d02a — 2026-12-28 — branch docs/ceo-review-developers-inline-links-20261228
- DEVELOPERS-inline-links-target: in progress — DeepSeek V4.1 Flash 1214 · 1a0a — 2026-12-29 — branch agent/queue/developers-inline-links-target
- DEVELOPERS-inline-links-target: done — e3893d8e3 — DeepSeek V4.1 Flash 1214 · 1a0a — 2026-12-29 — branch agent/queue/developers-inline-links-target; both inline links in `client/src/pages/goal/developers/GoalDevelopers.tsx` (:22 Connected assistants -> /assistants, :79 developer console -> /developer-console) now carry `g-hit` (44 px `::after` phone hit area), labels, hrefs, surrounding copy and desktop boxes unchanged. Red-first `developersGoal.test.tsx` pin failed before (no `g-hit`) and passes after; focused `developersGoal.test.tsx` 24/24; `pnpm check`, design-token-audit, lint-deploy-migrations, check-deploy-triggers and `pnpm build` pass; full vitest 35,048 passed / 10 failed (5 pre-existing macOS git-template environment failures in scripts tests, 4 parallel-load flakes that pass 107/107 in isolation); local Vite probe at 390x844, 320x640 and 1280x900: both links' `::after` hit area 44 px tall (boxes 131.3x16 and 109.1x16 unchanged), scrollWidth equals innerWidth, 0 page errors; no server, API, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal-text or ranking-order change.
