# ADMIN-header-links-target: the admin goal frames' header links are below 44px on a phone and the money-ops door labels break mid-label

**Registration only · 28 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-7000.md) · `agent/queue/admin-header-links-target` · no dependencies. Implementation needs a separate assignment.

**Human:** An administrator on a phone opens `/admin/flow-health` or `/admin/money-check` and taps a header door link (or the skipwait.me brand link). The brand link is a 26px box, the flow-health doors are 20px, and the four money-ops door labels wrap mid-label into 40px two-line boxes.

## Evidence (28 Dec 2026, origin/main `c9ebfc765`; code read + local fixture probe)

- **The rule.** `docs/design/DEVICE_PRINCIPLES.md` §1 rule 2 (lines 31-33): every interactive target at least 44x44 CSS px, checked by measuring each target's box on the route. §2: "the 44px rule and the safe-area rule stay global." `client/src/index.css:426` sets `--g-touch: 44px`; `:493-494` `.g-hit` gives a 44px `::after` hit area.
- **The misses.** Both admin goal frames render a brand home link `<a href="/" aria-label="skipwait.me home" className="inline-flex shrink-0 items-center">` (`client/src/pages/goal/admin/AdminGoalFrame.tsx:23`; `client/src/pages/goal/admin-money/AdminMoneyGoalFrame.tsx:16`) and a non-wrapping door nav (`AdminGoalFrame.tsx:26-33`, `ADMIN_DOORS` at `:8-13`; `AdminMoneyGoalFrame.tsx:19-26`, `MONEY_DOORS` in `adminMoneyCopy.ts:5-10`), each link rendered with `className={door.href === current ? "text-g-ink underline decoration-g-ink underline-offset-[6px]" : "hover:text-g-ink"}` — no `g-hit`, `min-h-11` or `max-gdesk:` sizing (`text-g-meta` is 13px/20px, `client/src/index.css:378`).
- **Measured in a local fixture probe** (Vite dev server from main `c9ebfc765`, mocked admin session and admin API, 28 Dec 2026):
  - `/admin/flow-health` 390x844 (`AdminGoalFrame`): skipwait.me home 165x26; Overview 57x20; Review queue 84x20; Feedback 60x20; Open to referrals 102x20. At 320x700: Review queue 61x40 (two lines); Open to referrals 74x40 (two lines).
  - `/admin/money-check` 390x844 (`AdminMoneyGoalFrame`): skipwait.me home 165x26; Payment reviews 93x40, Catalog sync 71x40, Token recovery 84x40, Money check 74x40 — each a `display: block` anchor squeezed by the nav (`flex` without `flex-wrap`) into two line boxes (for Payment reviews, 54x16 at y48 and 46x16 at y68), so every money-ops door label breaks mid-label on a phone. At 320x700 the same four are 40px two-line boxes (Payment reviews 73x40, Catalog sync 56x40, Token recovery 66x40, Money check 58x40).
  - **Sibling controls meet 44px.** On the same routes at 390x844: "Skip to main content" 167.5x44; GoalButtons `Run money check now` 180.1x44, `Send test alert` 128.5x44, `Preview what would close` 201.8x44. No horizontal scroll (390/390, 320/320).
  - **The intended phone wrap.** Commit `0603b95d6` (D-048-p3-admin-money) gave the money frame header `flex-wrap` on a phone ("Three long door labels need a second row on a phone (gdesk keeps the one-row bar)"), but the inner nav has no phone wrap, so its labels shrink mid-label instead of wrapping as whole links.
- **Where they mount.** `AdminGoalFrame`: `/admin/flow-health` (`GoalAdminFlowHealth.tsx:23`), `/admin/activity`, `/admin/schema`, `/admin/smoke`, `/admin/partners`, `/admin/skippie`. `AdminMoneyGoalFrame`: `/admin/payments`, `/admin/catalog-sync`, `/admin/token-recovery`, `/admin/money-check` (`GoalAdminMoneyCheck.tsx:111,121`).
- **Sibling inline links already carry `g-hit`.** For example `GoalReferrerHome.tsx:214` "Open your inbox" and `GoalVerifiedHistory.tsx:185` after D-4701.
- **Not covered** (28 Dec 2026, origin/main `c9ebfc765`; rows on main and the files of the open pull requests checked): `D-048-p3-admin` (`b20c89840`) and `D-048-p3-admin-money` (`22de5f67d`, `0603b95d6`) built the frames; `D-048-admin-ops-mobile-width` and `A11Y-admin-ops-scroll-region` cover horizontal scroll; the `ADMIN-*` rows cover counts, copy and access; `REFER-journey-touch-targets` (D-1350) measured referrer pages and its fixture has no admin routes; the `-target` rows (D-1350, D-1368, D-4701, D-6500, `LANDED-inline-buttons-target`) cover seeker, referrer and public surfaces; no row, packet, decision or open PR names the admin frames' header links for target sizes; no open PR touches `AdminGoalFrame.tsx` or `AdminMoneyGoalFrame.tsx`.

## What to build (`owns`)

`client/src/pages/goal/admin/AdminGoalFrame.tsx`, `client/src/pages/goal/admin/adminGoalFrame.test.tsx`, `client/src/pages/goal/admin-money/AdminMoneyGoalFrame.tsx`, `client/src/pages/goal/admin-money/adminMoneyGoalFrame.test.tsx`, this packet and its row file.

- In both frames: add `g-hit` to the brand home link; add `max-gdesk:inline-flex max-gdesk:min-h-11 max-gdesk:items-center max-gdesk:whitespace-nowrap` to every door link so on a phone each door is a real ≥44px tall box and its label never breaks mid-label; add `max-gdesk:flex-wrap max-gdesk:gap-y-1` to the nav so a door that does not fit wraps as a whole label to the next phone row. Keep the href, label, `aria-current` logic and the desktop box and classes unchanged.
- Red-first tests: `client/src/pages/goal/admin/adminGoalFrame.test.tsx` and `client/src/pages/goal/admin-money/adminMoneyGoalFrame.test.tsx` render each frame and assert the brand home link carries `g-hit`, every door link carries `max-gdesk:min-h-11` and `max-gdesk:whitespace-nowrap`, and the nav carries `max-gdesk:flex-wrap` (all fail before); keep the existing admin tests green.
- **Not in scope:** no change to the server, API shape, copy, routes, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal text or ranking order; no desktop layout change.

## 10/10 precheck (D-437)

- **Truth (D-153):** no copy changes; the links simply gain the phone hit box and whole-label wrapping the sibling controls already have.
- **Any entry path and account:** the default admin account on `/admin/flow-health` and `/admin/money-check` at 390, 320 and 1280; the desktop box stays unchanged.
- **Accessibility and phone rules:** each header link measures at least 44px tall on a phone after the change with the same label, role, href and `aria-current`; no door label breaks mid-label; no horizontal scroll at 320 and 390.
- **Privacy:** no new link, parameter or read.

## Acceptance

- Red-first tests in `adminGoalFrame.test.tsx` and `adminMoneyGoalFrame.test.tsx` fail before (the links/nav have no phone hit-area or wrap classes) and pass after; the admin suites stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, focused vitest on both files, `pnpm build` and required CI on the exact head pass (D-082).
- Local fixture probe at 390x844 and 320x700 shows every header link at least 44px tall with no mid-label wrap; a 1280x900 capture shows the desktop header unchanged (D-547).
- No server, API, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal-text or ranking-order change.

## Sources

- Code on origin/main `c9ebfc765`: `client/src/pages/goal/admin/AdminGoalFrame.tsx:8-35`, `client/src/pages/goal/admin-money/AdminMoneyGoalFrame.tsx:9-27`, `client/src/pages/goal/admin-money/adminMoneyCopy.ts:5-10`, `client/src/pages/goal/admin-ops/GoalAdminFlowHealth.tsx:23`, `client/src/pages/goal/admin-money/GoalAdminMoneyCheck.tsx:111,121`, `client/src/index.css:378,426,493-494`, `docs/design/DEVICE_PRINCIPLES.md` §1 rule 2 and §2, commit `0603b95d6`.
- Related rows and decisions: D-018, D-054, D-065, D-1350, D-1368, D-1193, D-1422, D-4701, D-6500, D-437, D-153, D-434, D-200, D-085, D-515.

## Status

- ADMIN-header-links-target: done — 437166bc4 — DeepSeek V4.1 Flash 1214 · 5b73 — 2026-12-28 — branch agent/queue/admin-header-links-target. Built: `AdminGoalFrame.tsx` and `AdminMoneyGoalFrame.tsx` add `g-hit` to the brand home link, `max-gdesk:inline-flex max-gdesk:min-h-11 max-gdesk:items-center max-gdesk:whitespace-nowrap` to every door link and `max-gdesk:flex-wrap max-gdesk:gap-y-1` to the nav; href, label, `aria-current` logic and the desktop classes are unchanged. Evidence: red-first `adminGoalFrame.test.tsx` and `adminMoneyGoalFrame.test.tsx` (new target tests failed before, desktop pins stayed green; after, 70/70 across the two new and three existing admin suites); `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs` and `pnpm build` pass; fixture probe at 390x844 and 320x700 shows every door 44px tall and single-line (brand 165x26 with a 44px `::after`), 0 horizontal overflow and no page errors, while the 1280x900 desktop boxes stay unchanged (20px door height). Live readback after release unverified.
