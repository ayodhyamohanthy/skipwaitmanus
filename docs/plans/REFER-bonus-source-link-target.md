# REFER-bonus-source-link-target: the employer-bonus source links are 20 px tall on a phone

**Registration only · 28 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-6300.md) · `agent/queue/refer-bonus-source-link-target` · no dependencies. Implementation needs a separate assignment.

**Human:** A referrer on a phone opens `/referrer/impact` (or `/referrer-home` / `/referrer-setup`) and sees their employer's published referral programme with a source host link and, when no payout period is stated, a "Check your employer's referral programme" link. The panels' buttons and inputs meet the owner's 44x44 phone target rule; these three source links are 20px text lines.

## Evidence (28 Dec 2026, origin/main `c46d180dd`; code read)

- **The rule.** `docs/design/DEVICE_PRINCIPLES.md` §1 rule 2 (lines 31-33): every interactive target at least 44x44 CSS px, checked by measuring each target's box on the route. `client/src/index.css:426` sets `--g-touch: 44px`; `:493-494` `.g-hit` gives a 44px `::after` hit area.
- **The misses.** All three are inline `<a>` elements inside `text-g-meta` paragraphs (`text-g-meta` is 13px/20px, `client/src/index.css:378`) with no `g-hit`, `min-h-11` or `max-gdesk:` sizing:
  - `client/src/components/referrer-record/ReferrerRecordSections.tsx:30` — `<a href={bonus.sourceUrl} className="break-all underline decoration-g-control-edge underline-offset-[3px] hover:decoration-g-ink" rel="noopener noreferrer">{bonus.sourceHost}</a>` in `BonusRow`, rendered on `/referrer/impact` (`GoalReferrerImpact.tsx:137,173`).
  - `client/src/components/referrer-record/ReferrerRecordSections.tsx:37` — `<a href={bonus.sourceUrl} className="underline decoration-g-control-edge underline-offset-[3px] hover:decoration-g-ink" rel="noopener noreferrer">{REFERRER_RECORD_BONUS_CHECK_LINE}</a>` ("Check your employer's referral programme") in the same `BonusRow` when `bonus.payableBy` is null.
  - `client/src/components/bonus/referrerBonus.tsx:50` — `<a href={bonus.sourceUrl} className="break-all underline decoration-g-control-edge underline-offset-[3px] hover:decoration-g-ink" rel="noopener noreferrer">{bonus.sourceHost}</a>` in `ReferrerBonusFact`, rendered on `/referrer-home` via `ReferrerBonusTracker` (`GoalReferrerHome.tsx:41,468`, lazy and deferred 400ms) and on `/referrer-setup` via `ReferrerBonusSetup` (`GoalReferrerSetup.tsx:10,262`).
- **Sibling inline links already carry `g-hit`.** For example `GoalReferrerHome.tsx:214` "Open your inbox" and `:378` "Edit referral settings"; `GoalVerifiedHistory.tsx:185` after D-4701.
- **Not covered** (28 Dec 2026, origin/main `c46d180dd`; rows on main and the files of the open pull requests checked): `REFER-journey-touch-targets` (D-1350) measured `/referrer-home`, `/referrer-setup` and `/referrer/impact` on the `refer-queue-phone` harness, but that harness's only fixture (`queue__pending.json`) mocks `/queue` routes only and `measure.mjs` navigates only to `/queue?request=7`; its routes carry no `/api/referrer/record` or `/api/referrer/bonus-tracker`, so on `/referrer/impact` `ReferrerRecordSections` rendered its error state and on `/referrer-home`/`/referrer-setup` the bonus fact did not render — the three bonus links were never measured. `REFER-impact-zero-state` (D-1903) covers the zero-accepted gate only; `REFERRER-why-bonus` (D-099/D-374) built the bonus fact; `RECORD-referrer-home` (D-552) built the record sections; no row, packet, decision or open PR names these three links for target sizes. No open PR touches `ReferrerRecordSections.tsx` or `referrerBonus.tsx`.

## What to build (`owns`)

`client/src/components/referrer-record/ReferrerRecordSections.tsx`, `client/src/components/referrer-record/ReferrerRecordSections.test.tsx`, `client/src/components/bonus/referrerBonus.tsx`, `client/src/components/bonus/referrerBonus.test.tsx`, this packet and its row file.

- In `ReferrerRecordSections.tsx:30` and `:37` and `referrerBonus.tsx:50`, add `g-hit` to the three links (or `max-gdesk:inline-flex max-gdesk:min-h-11 max-gdesk:items-center`) so their phone hit area is 44px, keeping the href, rel, text, `break-all` wrapping and desktop box unchanged.
- Red-first tests: `ReferrerRecordSections.test.tsx` asserts `g-hit` on the source host link and the "Check your employer's referral programme" link (both fail before); `referrerBonus.test.tsx` asserts `g-hit` on the source host link in `ReferrerBonusTracker` and `ReferrerBonusSetup` (fails before); keep the existing tests green.
- **Not in scope:** no change to the server, API shape, copy, routes, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal text or ranking order; no desktop layout change.

## 10/10 precheck (D-437)

- **Truth (D-153):** no copy changes; the links simply gain the phone hit expansion the sibling links already have.
- **Any entry path and account:** `/referrer/impact` with a bonus row, `/referrer-home` with a fresh bonus fact, `/referrer-setup` with a verified account and a fresh bonus fact, at 390, 320 and 1280; the desktop box stays unchanged.
- **Accessibility and phone rules:** each of the three links measures at least 44px tall on a phone after the change, with the same label, role, href and rel.
- **Privacy:** no new link, parameter or read.

## Acceptance

- Red-first tests in `ReferrerRecordSections.test.tsx` and `referrerBonus.test.tsx` fail before (the links have no phone hit-area class) and pass after; the suites stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, focused vitest on both files, `pnpm build` and required CI on the exact head pass (D-082).
- Local fixture probe at 390x844 shows each of the three links at least 44 px tall (box or `g-hit`); a 1280x900 capture shows the desktop layout unchanged (D-547).
- No server, API, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal-text or ranking-order change.

## Sources

- Code on origin/main `c46d180dd`: `client/src/components/referrer-record/ReferrerRecordSections.tsx:23-41`, `client/src/components/bonus/referrerBonus.tsx:42-56`, `client/src/pages/goal/referrer/GoalReferrerImpact.tsx:137,173`, `client/src/pages/goal/referrer-home/GoalReferrerHome.tsx:41,468`, `client/src/pages/goal/referrer-home/GoalReferrerSetup.tsx:10,262`, `client/src/index.css:378,426,493-494`, `docs/design/DEVICE_PRINCIPLES.md` §1 rule 2, `design/goal-ui/captures/refer-queue-phone/fixtures/queue__pending.json` and `measure.mjs`.
- Related rows and decisions: D-064, D-099, D-374, D-552, D-1350, D-1368, D-1193, D-1422, D-1903, D-437, D-153, D-434, D-200, D-085, D-515.

## Status

- REFER-bonus-source-link-target: in progress — DeepSeek V4.1 Flash 1214 · 1a0a — 2026-12-28 — branch agent/queue/refer-bonus-source-link-target
- REFER-bonus-source-link-target: done — c9ebfc765 — DeepSeek V4.1 Flash · d152 — 2026-12-28 — verification re-sync (D-986) of PR #6643 (head `fb6bb2ecb`, 18 checks success, 2 skipped; merged as `c9ebfc765`). Merged code: `g-hit` on the source host link and the "Check your employer's referral programme" link in `client/src/components/referrer-record/ReferrerRecordSections.tsx:30,37` and on the source host link in `client/src/components/bonus/referrerBonus.tsx:50`; red-first assertions in `ReferrerRecordSections.test.tsx` and `referrerBonus.test.tsx` pin the class (both fail without it). Verified on the merged tree: focused vitest on both files 18/18 pass; `tsc --noEmit` clean; `node scripts/design-token-audit.mjs` OK; `bash scripts/lint-deploy-migrations.sh` OK; `node scripts/check-deploy-triggers.mjs` OK; required CI on the exact head and production build green. Local Vite fixture probe (mocked API, `VITE_BONUS_PAGES=true`) at 390x844 and 1280x900: `/referrer/impact` — `www.acme.com` source link box 99.4x16, `::after` hit area 99.4x44; "Check your employer's referral programme" 271x16, hit area 271x44; `/referrer-home` and `/referrer-setup` — `www.wipro.com` source link 99.2x16, hit area 99.2x44; the desktop inline boxes stay 16px (the hit area is the `::after` overlay, no layout shift); 0 horizontal overflow and 0 page errors on every route/size. Diff touches only the two components, their two tests and this packet — no server, API, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal-text or ranking-order change. Live web at verification still served commit `6531094e` (predates `c9ebfc765`; Deploy Web queued while release light 4 is red); the packet's acceptance is the local fixture probe and exact-head CI, both passed.
