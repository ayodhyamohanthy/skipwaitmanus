# REFER-verified-history-share-link-target: the "Open the shared page" link on /verified-history is 20 px tall on a phone

**Registration only · 28 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-4701.md) · `agent/queue/refer-verified-history-share-link-target` · no dependencies. Implementation needs a separate assignment.

**Human:** A referrer on a phone opens `/verified-history` and creates a share link. The panel shows the link, a Copy link button, a Revoke link button and an "Open the shared page" text link. The buttons and inputs meet the owner's 44x44 phone target rule; the "Open the shared page" link is a 20px text line.

## Evidence (28 Dec 2026, origin/main `58af47bc3`; code read)

- **The rule.** `docs/design/DEVICE_PRINCIPLES.md` §1 rule 2 (lines 31-33): every interactive target at least 44x44 CSS px, checked by measuring each target's box on the route. `client/src/index.css:426` sets `--g-touch: 44px`; `:493-494` `.g-hit` gives a 44px `::after` hit area.
- **The miss.** `client/src/pages/goal/verified-history/GoalVerifiedHistory.tsx:185` renders `<a href={share.url} target="_blank" rel="noopener noreferrer" className="text-g-meta text-g-ink underline underline-offset-[3px]">Open the shared page</a>` — `text-g-meta` is 13px/20px (`client/src/index.css:378`); it carries no `g-hit`, `min-h-11` or `max-gdesk:` sizing.
- **The sibling controls already meet 44px.** The same panel's Copy link (`:181`) and Revoke link (`:182`) buttons are `GoalButton`s (`max-gdesk:h-11`); the share URL input (`:178`) and the expiry select (`:204`) are `min-h-11`; the "Create share link" button (`:209`) is a `GoalButton`. Sibling inline links on referrer pages carry `g-hit` (for example `GoalReferrerHome.tsx:214` "Open your inbox" and `:378` "Edit referral settings").
- **Where the page mounts.** `/verified-history` is a referrer surface (`GoalVerifiedHistory.tsx:1-5`), linked from `/referrer-home` (`GoalReferrerHome.tsx:416`) and the account menu; the "Open the shared page" link renders only when a share link is active (`:169-190`).
- **Not covered** (28 Dec 2026, origin/main `58af47bc3`; rows on main and the files of the open pull requests checked): `VERIFIED-history` (D-553) built the page; `REFER-verify-gate-return` (D-1436) added the returnTo; `REFER-page-header-return` (D-1375) and `REFER-verify-page-links-return` (D-3100) cover return links; `REFER-journey-touch-targets` (D-1350) measured `/verified-history` but its fixture was the empty state (no active share link), so the "Open the shared page" link was not measured; no row, packet, decision or open PR names it for target sizes. No open PR touches `GoalVerifiedHistory.tsx`.

## What to build (`owns`)

`client/src/pages/goal/verified-history/GoalVerifiedHistory.tsx`, `client/src/pages/goal/verified-history/verifiedHistory.test.tsx`, this packet and its row file.

- In `GoalVerifiedHistory.tsx:185`, add `g-hit` to the "Open the shared page" link (or `max-gdesk:inline-flex max-gdesk:min-h-11 max-gdesk:items-center`) so its phone hit area is 44px, keeping the href, target, rel, text and desktop box unchanged.
- Red-first test in `client/src/pages/goal/verified-history/verifiedHistory.test.tsx`: the "Open the shared page" link carries `g-hit` (fails before); keep the existing verified-history tests green.
- **Not in scope:** no change to the server, API shape, copy, routes, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal text or ranking order; no desktop layout change.

## 10/10 precheck (D-437)

- **Truth (D-153):** no copy changes; the link simply gains the phone hit expansion the sibling controls already have.
- **Any entry path and account:** `/verified-history` with an active share link at 390, 320 and 1280; the desktop box stays unchanged.
- **Accessibility and phone rules:** the "Open the shared page" link measures at least 44px tall on a phone after the change, with the same label, role, href and target.
- **Privacy:** no new link, parameter or read.

## Acceptance

- Red-first test in `client/src/pages/goal/verified-history/verifiedHistory.test.tsx` fails before (the link has no phone hit-area class) and passes after; the suite stays green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, focused vitest on the file, `pnpm build` and required CI on the exact head pass (D-082).
- Local fixture probe at 390x844 shows the "Open the shared page" link at least 44 px tall (box or `g-hit`); a 1280x900 capture shows the desktop layout unchanged (D-547).
- No server, API, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal-text or ranking-order change.

## Sources

- Code on origin/main `58af47bc3`: `client/src/pages/goal/verified-history/GoalVerifiedHistory.tsx:169-190,204,209`, `client/src/components/referrer-home/GoalReferrerHome.tsx:214,378,416`, `client/src/index.css:378,426,493-494`, `docs/design/DEVICE_PRINCIPLES.md` §1 rule 2.
- Related rows and decisions: D-064, D-553, D-1350, D-1368, D-1193, D-1422, D-1436, D-1375, D-3100, D-437, D-153, D-434, D-200, D-085, D-515.

## Status

- REFER-verified-history-share-link-target: done — 2cc071919 — new-provider-10/deepseek/deepseek-v4.1-flash-1214-fre · 44da — 2026-12-28 — branch agent/queue/refer-verified-history-share-link-target: added `g-hit` to the `/verified-history` "Open the shared page" link (effective phone hit area 134.4x44 at 390 and 320; visible box unchanged, desktop 1280 unchanged); red-first pin in `verifiedHistory.test.tsx` (fails before on missing `g-hit`, 10/10 after); `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass; fixture probe 390x844/320x700/1280x900; required CI pending.
