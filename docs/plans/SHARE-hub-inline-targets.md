# SHARE-hub-inline-targets: the Share Hub's X share button is 40 px wide and two footer links are 40 px / 16 px tall on a phone

**Registration only · 29 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-10050.md) · `agent/queue/share-hub-inline-targets` · no dependencies. Implementation needs a separate assignment.

**Human:** A seeker on a phone opens `/share` to invite a friend. The **X** share button is 40 px wide, and the two links at the bottom — **See who you already know at companies on SkipWait** (`/warm-paths`) and **Back to my requests** (`/requests`) — are 40 px and 16 px tall, while the page's other controls already meet the 44 px phone rule.

## Evidence (29 Dec 2026, origin/main `7b4b3891e`; local Vite dev server from main `5b81ae642`, mocked API and synthetic signed-in seeker at 390x844, 320x640 and 1280x900; code read)

- **The rule.** `docs/design/DEVICE_PRINCIPLES.md` §1 rule 2 (lines 31-33): every interactive target at least 44x44 CSS px, including chips and anything inside a list row, checked by measuring each target's box on the route and reporting the count.
- **The page and its targets.** `client/src/pages/goal/seeker-small/GoalShareHub.tsx` renders the signed-in Share Hub. The share-channel row (`:151-157`) renders `<GoalButton variant="ghost" … onClick={() => share("x")}>X</GoalButton>` (`:152`, single-letter label) beside Facebook/LinkedIn/Telegram/Medium; `:159` renders `<Link href="/warm-paths" className="text-g-meta text-g-ink-2 underline underline-offset-[3px] hover:text-g-ink">See who you already know at companies on SkipWait</Link>` (shown while `WARM_PATH_FINDER_ENABLED`, `shared/clientRouteFlags.ts:5`); `:160` renders the same link class for `Back to my requests` to `/requests`. None carries `g-hit`, `min-h-11`, `min-w-11` or `max-gdesk:` sizing.
- **Measured on the probe** (local Vite dev server from main, mocked `/api`: `/api/trpc/auth.me` synthetic signed-in seeker, `/api/personal-invites/me` `{ invite: { inviteCode: "r11-abcdef01" } }`):
  - 390x844: `X` share button **40x44** (width 40 < 44), `See who you already know at companies on SkipWait` **261.6x40** (wraps to two lines, 4 px under 44), `Back to my requests` **122.2x16** (`display: inline`, `::after` content `none`);
  - 320x640: the same **40x44**, **243.3x40** and **122.2x16**;
  - 1280x900: the same **40x40**, **318.8x16** and **122.2x16** (desktop must stay unchanged by `max-gdesk:` classes);
  - visible-target scan at 390x844 and 320x640 (`a[href],button,input,select,textarea,[role='button'],[tabindex]`, visibility checked with `checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })`, `::after` expansion counted): exactly these three targets are under 44x44 on the page; the other share-channel buttons and the primary `Copy link` meet the rule; no sideways scroll (`scrollWidth === innerWidth`).
- **Existing tests.** `client/src/pages/goal/seeker-small/shareHubGoal.test.tsx` covers the goal copy, the per-party message, the X share intent, link-ready timing, retry and sign-in gating; it pins no target size for the X button or the two links.
- **Not covered** (29 Dec 2026, origin/main `7b4b3891e`; `docs/plans/rows/`, `docs/decisions/` and the files of the open pull requests checked): no row, packet, decision or open pull request names the X share button or these two Share Hub links for target sizes. `RADAR-inline-link-targets` (D-6400, done) covered the same-text link on `/radar` (`GoalRadar.tsx`, owns `GoalRadar.tsx` and its test only) not `GoalShareHub.tsx`; `ASK-conversation-coverage-invite` (D-2950, done) only cites the Share Hub links as existing paths; `PROFILE-inline-controls-target`, `SETTINGS-inline-controls-targets`, `PREMIUM-inline-links-target` and `WARM-paths-inline-targets` are other pages. Open PR #4866 (opened 23 Dec) touches `GoalShareHub.tsx` only to remove the company-invitation reward section and its link and does not change the X button or the two footer links' target sizes.

## What to build (`owns`)

`client/src/pages/goal/seeker-small/GoalShareHub.tsx`, `client/src/pages/goal/seeker-small/shareHubGoal.test.tsx`, this packet and its row file.

- Give the **X** share button at `GoalShareHub.tsx:152` a 44 px phone width (`max-gdesk:min-w-11`), keeping its label, `onClick={() => share("x")}` handler, the other share-channel buttons and the desktop 40x40 box unchanged.
- Give the `See who you already know at companies on SkipWait` link at `:159` and the `Back to my requests` link at `:160` a 44 px phone hit area (`max-gdesk:inline-flex max-gdesk:min-h-11 max-gdesk:items-center`, or `g-hit`), keeping their labels, hrefs (`/warm-paths`, `/requests`), surrounding paragraphs and the desktop boxes unchanged.
- Red-first tests in `client/src/pages/goal/seeker-small/shareHubGoal.test.tsx`: assert the X button class carries `max-gdesk:min-w-11` and both links carry the phone hit-area class (fail before); keep the existing share-hub cases green.
- **Not in scope:** no change to `GoalShareHub.tsx` behaviour beyond those three class strings, and no change to copy, routes, API, server, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal text or ranking order; no desktop layout change.

## 10/10 precheck (D-437)

- **Truth (D-153):** no copy changes; the three controls simply reach the 44 px phone target the rest of the page already meets.
- **Any entry path and account:** `/share` signed in at 390x844, 320x640 and 1280x900; the desktop boxes stay 40x40 and 16 px.
- **Accessibility and phone rules:** the X button measures at least 44x44 on a phone after the change; both links measure at least 44 px tall, with the same labels, roles, hrefs and handlers.
- **Privacy:** no new link, parameter or read.

## Acceptance

- Red-first tests in `client/src/pages/goal/seeker-small/shareHubGoal.test.tsx` fail before (none of the three carries a phone sizing class) and pass after; the suite stays green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, focused vitest on the file, `pnpm build` and required CI on the exact head pass (D-082).
- Local fixture probe at 390x844 shows the X button at least 44x44 and both links at least 44 px tall; a 1280x900 capture shows the desktop layout unchanged (D-547).
- No server, API, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal-text or ranking-order change.

## Sources

- Local Vite dev server probe 29 Dec 2026 at 390x844, 320x640 and 1280x900 on origin/main `5b81ae642` (mocked API, synthetic signed-in seeker; `GoalShareHub.tsx` unchanged on `7b4b3891e`).
- Code on main `7b4b3891e`: `client/src/pages/goal/seeker-small/GoalShareHub.tsx:151-160`; `client/src/pages/goal/seeker-small/shareHubGoal.test.tsx`; `docs/design/DEVICE_PRINCIPLES.md` §1 rule 2.
- D-6400, D-2950, D-1193, D-1422, D-1475, D-1368, D-1350, D-437, D-153, D-434, D-200, D-085, D-515; PR #4866.

## Status

- SHARE-hub-inline-targets: registered — new-provider-11/deepseek/deepseek-v4.1-flash-1214-fre · d02a — 2026-12-29 — branch docs/ceo-review-share-hub-inline-targets-20261229
