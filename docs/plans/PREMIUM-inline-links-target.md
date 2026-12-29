# PREMIUM-inline-links-target: the /premium Back and Terms links are under 44px wide on a phone (D-6101)

**Registration only · 28 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-6101.md) · `agent/queue/premium-inline-links-target` · no dependencies. Implementation needs a separate assignment.

**Human:** A seeker on `/premium` on a phone taps **Back** to leave the page; the link is 32.7x44, under the owner's 44x44 phone target rule. The footer **Terms** link is 41.9x44. The shared `LINK` class gives 44px height but no 44px width and no `g-hit` hit expansion; the same 33x44 shape on `/jobs` Roles was fixed with `g-hit` in `SEEKER-touch-targets` (D-1193).

## Evidence (28 Dec 2026, origin/main `22e3c08b7`; live read on web `74870ff7`)

- **The links.** `client/src/pages/goal/premium/GoalPremium.tsx:14` defines `const LINK = "inline-flex min-h-11 items-center text-g-label text-g-ink underline underline-offset-4";`. `:82` renders `<Link href={back} className={LINK}>Back</Link>` and `:96` renders the footer links `Contact Support`, `Refund policy` and `Terms` with the same `LINK` class. `min-h-11` gives a 44px height; nothing gives a 44px minimum width and there is no `g-hit` class or `::after` hit expansion.
- **Live measurements on 28 Dec 2026 (`https://skipwait.me/premium`, web `74870ff7`, headless Chromium, signed out, 390x844 and 320x640).** At both widths: `Back` is **32.7x44**, `Terms` is **41.9x44**, `Contact Support` is 113x44 and `Refund policy` is 91.5x44; all four have `g-hit` false and `::after` content `none`. `Back` and `Terms` are under 44px wide; the page has no horizontal overflow.
- **The rule and the sibling fix.** `docs/design/DEVICE_PRINCIPLES.md` §1 rule 2 requires every interactive target to be at least 44x44 CSS px on a phone. `SEEKER-touch-targets` (D-1193) fixed the same shape on `/jobs`: the `Roles` link was 33x44 and now carries `g-hit` (`client/src/pages/goal/discovery/DiscoveryFrame.tsx:49` `className="g-hit inline-flex min-h-11 items-center ..."`), which expands the hit area to 44x44 through `.g-hit::after` (`client/src/index.css:493-494`).
- **Existing tests do not pin the hit area.** `client/src/pages/premiumGoal.test.tsx` checks the `Contact Support` href at `:53` and the page's next step, but no assertion names the `LINK` class, `g-hit`, or a 44px width for `Back` or `Terms`.
- **Not covered** (28 Dec 2026, origin/main `22e3c08b7`; `docs/plans/rows/`, `docs/decisions/` and the files of the open pull requests checked): `SEEKER-touch-targets` (D-1193, row 1505, done) covered `/explore` demand links, `/jobs` Roles, the cookie notice Privacy link, `/pricing` links and `/sign-in` Terms/Privacy links; `EXPLORE-results-touch-targets` (D-1368, done) covered `/explore` "See all" and the drawer "How charging works"; `EXPLORE-role-filter-targets` (D-2600, done) covered the company page's role filter input and clear filter button; `PLANS-billing-link` and `BILLING-cancel-renewal-target` are other controls; no row, packet, decision or open pull request names the `/premium` `LINK` class or its Back/Terms links.

## What to build (`owns`)

`client/src/pages/goal/premium/GoalPremium.tsx`, `client/src/pages/premiumGoal.test.tsx`, this packet and its row file.

- In `GoalPremium.tsx:14`, add `g-hit` to the `LINK` class (or give each of the four links a 44px phone hit box), keeping the visual layout, text, hrefs and desktop sizes unchanged.
- Red-first test in `client/src/pages/premiumGoal.test.tsx`: assert the `Back` and `Terms` links carry `g-hit` (or a 44px phone hit class) — fails before (`className` has no `g-hit`); keep every existing premium test green.
- **Not in scope:** no change to copy, routes, prices, money, login rule, identity, privacy, legal text, schema, migration, switch, environment key, dependency or ranking order.

## 10/10 precheck (D-437)

- **Truth (D-153):** no copy changes; the links keep their labels and hrefs.
- **Any phone:** 390 and 320 show the Back and Terms hit areas at least 44x44 through `g-hit::after`; the visual layout is unchanged; no horizontal overflow.
- **Accessibility:** the links keep their roles, names and focus order; `g-hit` only adds a `::after` hit box.
- **Empty, error, offline:** the page's existing states are unchanged; the hit box is CSS only.
- **No money or legal change:** no price, checkout, plan, refund or legal text is touched.

## Acceptance

- Red-first test in `client/src/pages/premiumGoal.test.tsx` fails before (no `g-hit` on `Back`/`Terms`) and passes after; the other premium tests stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, focused vitest on `client/src/pages/premiumGoal.test.tsx`, `pnpm build` and required CI on the exact head pass (D-082).
- Live readback at 390 and 320 on `/premium`: the Back and Terms hit areas are at least 44x44 (via `::after` or box), no horizontal overflow, and the visual layout is unchanged.
- No change to copy, routes, prices, money, login rule, identity, privacy, legal text, schema, migration, switch, environment key, dependency or ranking order.

## Sources

- Code on main `22e3c08b7`: `client/src/pages/goal/premium/GoalPremium.tsx:14,82,96`; `client/src/pages/premiumGoal.test.tsx:53`; `client/src/pages/goal/discovery/DiscoveryFrame.tsx:49`; `client/src/index.css:493-494`.
- Live `https://skipwait.me/premium` (28 Dec 2026, web `74870ff7`): `Back` 32.7x44, `Terms` 41.9x44 at 390 and 320, no `g-hit`, `::after` none.
- D-1193, D-1350, D-1368, D-437, D-153, D-434, D-200, D-085, D-515.

## Status

- PREMIUM-inline-links-target: registered — DeepSeek V4.1 Flash 1214 — 2026-12-28 — branch docs/ceo-review-premium-inline-links-target-20261228
- PREMIUM-inline-links-target: in progress — ZCode DeepSeek · e86c — 2026-12-28 — branch agent/queue/premium-inline-links-target.
