# WALL-quiet-links-target: the /wall quiet links are 16px tall on a phone (D-9950)

**Registration only · 29 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-9950.md) · `agent/queue/wall-quiet-links-target` · no dependencies. Implementation needs a separate assignment.

**Human:** A seeker on `/wall` (Referrals offered, in the main navigation) reads the quiet-links block under the page intro and listings: "Work here? **Share an opening you can refer for**" and "For employers: **sponsor roles**". On a phone both are plain inline anchors 16px tall — **207.4x16** and **81.3x16** at 390 and 320 — under the owner's 44x44 phone target rule; the verified-referrer links in the same block (`Share a referral drive`, `Public referrals link`) use the same class.

## Evidence (28 Dec 2026, origin/main `20bb909c6`; live read on web `c9ebfc765`)

- **The links.** `client/src/pages/goal/discovery/GoalWall.tsx:225-232` defines `quietLinks` as `<div className="mt-6 grid gap-1 text-g-meta text-g-ink-2">`. `:227` renders `Work here? <a href="/post-opportunity" className="text-g-ink underline underline-offset-[3px]">Share an opening you can refer for</a>`; `:228` `{canShareDrive ? <p><a href="/drives/new" className="text-g-ink underline underline-offset-[3px]">Share a referral drive</a></p> : null}`; `:229` `{canShareDrive ? <p><a href="/referrer/wall-link" className="text-g-ink underline underline-offset-[3px]">Public referrals link</a></p> : null}`; `:230` renders `For employers: <a href="/employer" className="text-g-ink underline underline-offset-[3px]">sponsor roles</a>, always shown as a labelled featured listing.` The block is rendered in both wall states — `:277` (empty state) and `:316` (list state) — so every `/wall` visitor sees it. None of the four anchors carries `g-hit`, `min-h-11`, or any other hit-box class.
- **Live measurements on 28 Dec 2026 (`https://skipwait.me/wall`, web `c9ebfc765`, headless Chromium, signed out, 390x844 and 320x568).** At both widths: `Share an opening you can refer for` (`/post-opportunity`) is **207.4x16** (`display: inline`, `getComputedStyle(a, "::after").content` = `none`); `sponsor roles` (`/employer`) is **81.3x16** (`display: inline`, `::after` `none`). Document positions: top 1227 and 1251 at 390; top 1323 and 1347 at 320. No horizontal overflow (`documentElement.scrollWidth` 390/320 = `innerWidth`). Every other visible interactive target on the page meets 44x44 (skip link 168x44, brand 102x44, Pricing/Plans/Roles/Openings 44x44 or wider, Sign in 72x44, Request a referral 149x44, the five share controls 115x44). The two verified-referrer links are absent signed out (`canShareDrive` is false) and carry the same class.
- **The rule and sibling fixes.** `docs/design/DEVICE_PRINCIPLES.md:31` (§1 rule 2): "Every interactive target at least 44x44 … Check: measure each target's box on the route; every one is >= 44x44 CSS px." `.g-hit` (`client/src/index.css:493-494`): `.g-hit { position: relative; }` and `.g-hit::after { content: ""; position: absolute; left: 50%; top: 50%; width: max(100%, var(--g-touch)); height: max(100%, var(--g-touch)); transform: translate(-50%, -50%); }`. Prior rows fixed the same inline-anchor shape with `g-hit`: `SEEKER-touch-targets` (D-1193, `DiscoveryFrame.tsx:49` on `/jobs` Roles), `EXPLORE-results-touch-targets` (D-1368), `REFER-journey-touch-targets` (D-1350) and the `/premium` `LINK` class (D-6101).
- **Existing tests do not pin the hit area.** `client/src/pages/goal/discovery/discovery.goal.test.tsx:97` asserts the `Share an opening you can refer for` href is `/post-opportunity`; `:101-103` checks `Share a referral drive` (`/drives/new`) for a verified referrer and the unverified state beside it; `/referrer/wall-link` follows. No assertion names `g-hit`, a 44px target, or the quiet-links class.
- **Not covered** (28 Dec 2026, origin/main `20bb909c6`; `docs/plans/rows/`, `docs/decisions/` and the files of every open pull request checked): WALL rows 1050 (front), 1633 (header account), 1316/1347/1637 (the `/referrer/wall-link` page and its gates), 1047-1049 (`WALL-refer-from-careers`, `WALL-job-marker`, `WALL-referrer-link`) and 4100/4610 (roles you refer for rows) touch other components and lines; D-1350's `/post-opportunity` fix covers that page's Back and Your openings, not `/wall`'s links; no row, packet, decision or open pull request names `GoalWall.tsx:227-230` or the quiet-links class; no open pull request touches `GoalWall.tsx` or `discovery.goal.test.tsx`.

## What to build (`owns`)

`client/src/pages/goal/discovery/GoalWall.tsx`, `client/src/pages/goal/discovery/discovery.goal.test.tsx`, this packet and its row file.

- In `GoalWall.tsx:227-230`, add `g-hit` to the `className` of all four quiet anchors (e.g. `g-hit text-g-ink underline underline-offset-[3px]`), keeping the labels, hrefs, the `canShareDrive` gates, the surrounding `<p>` and `<div>` layout and every other class unchanged; the centred `::after` box gives the 44x44 phone hit area without moving the text or changing the desktop layout.
- Red-first test in `client/src/pages/goal/discovery/discovery.goal.test.tsx`: assert `Share an opening you can refer for` and `sponsor roles` carry `g-hit` (fails before: the class has no `g-hit`), and assert `Share a referral drive` and `Public referrals link` carry `g-hit` in the verified-referrer state; keep every existing discovery test green.
- **Not in scope:** no change to `/wall` copy, headings, filter bar, listings, headers, shell or hero; no change to `/post-opportunity`, `/drives/new`, `/referrer/wall-link` or `/employer`; no route, API, server, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal text or ranking-order change.

## 10/10 precheck (D-437)

- **Truth (D-153):** no copy changes; the links keep their labels and hrefs.
- **Any phone:** 390 and 320 give each quiet link at least a 44x44 hit area through `g-hit::after`; the visual layout and text position are unchanged; no horizontal overflow.
- **Accessibility:** the links keep their roles, names and focus order; `g-hit` only adds a `::after` hit box.
- **Empty, error, offline:** the quiet-links block renders in both the empty and list states; the tests cover both; this is a CSS-only hit box.
- **No money or legal change:** no price, checkout, plan, refund or legal text is touched.

## Acceptance

- Red-first test in `client/src/pages/goal/discovery/discovery.goal.test.tsx` fails before (no `g-hit` on the quiet links) and passes after; the other discovery tests stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, focused vitest on `client/src/pages/goal/discovery/discovery.goal.test.tsx`, `pnpm build` and required CI on the exact head pass (D-082).
- Live readback at 390 and 320 on `/wall`: each quiet link's hit area (via `::after` or box) is at least 44x44, no horizontal overflow, and the visual layout is unchanged.
- No change to copy, routes, prices, money, login rule, identity, privacy, legal text, schema, migration, switch, environment key, dependency or ranking order.

## Sources

- Code on main `20bb909c6`: `client/src/pages/goal/discovery/GoalWall.tsx:225-232,277,316`; `client/src/pages/goal/discovery/discovery.goal.test.tsx:97,101-103`; `client/src/index.css:493-494`; `docs/design/DEVICE_PRINCIPLES.md:31`.
- Live `https://skipwait.me/wall` (28 Dec 2026, web `c9ebfc765`): `Share an opening you can refer for` 207.4x16, `sponsor roles` 81.3x16 at 390 and 320, no `g-hit`, `::after` none.
- D-1368, D-1350, D-1193, D-6101, D-437, D-153, D-434, D-200, D-085, D-515.

## Status

- WALL-quiet-links-target: done — 41931013f — DeepSeek · 3da6 — 2026-12-29 — branch agent/queue/wall-quiet-links-target; added `g-hit` to the four quiet anchors in `client/src/pages/goal/discovery/GoalWall.tsx` (labels, hrefs, `canShareDrive` gates and layout unchanged); red-first test in `client/src/pages/goal/discovery/discovery.goal.test.tsx` failed before (class list lacked `g-hit`) and passes after (42/42); `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass on the branch merged with main `399771a5b`; local Vite fixture probe at 390x844, 320x568 and 1280x900: `g-hit` present, `::after` content `""`, hit box 217.6x44 and 85.7x44 (44px tall), 0 horizontal overflow, 0 page errors; unverified: live readback on https://skipwait.me/wall after landing (landing held while live release is red).
