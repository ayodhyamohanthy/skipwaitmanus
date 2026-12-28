# REFER-public-proof-what-link-target: the "What is SkipWait?" link on the public proof pages is 20 px tall on a phone

**Registration only · 28 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-6500.md) · `agent/queue/refer-public-proof-what-link-target` · no dependencies. Implementation needs a separate assignment.

**Human:** A referrer shares their verified work history (`/history/:token`) or referral proof (`/proof/:token`) with a seeker or recruiter. On a phone the page's only link, "What is SkipWait?", is a 20px text line, under the owner's 44x44 phone target rule.

## Evidence (28 Dec 2026, origin/main `5a6a29681`; code read)

- **The rule.** `docs/design/DEVICE_PRINCIPLES.md` §1 rule 2 (lines 31-33): every interactive target at least 44x44 CSS px, checked by measuring each target's box on the route. `client/src/index.css:426` sets `--g-touch: 44px`; `:493-494` `.g-hit` gives a 44px `::after` hit area.
- **The misses.** All three are inline `<a>` elements inside `text-g-meta` paragraphs (`text-g-meta` is 13px/20px, `client/src/index.css:378`) with no `g-hit`, `min-h-11` or `max-gdesk:` sizing:
  - `client/src/pages/goal/verified-history/GoalVerifiedHistoryPublic.tsx:66` — unavailable state: `<p className="mt-4 text-g-meta text-g-ink-2"><a href="/" className="underline underline-offset-[3px] hover:text-g-ink">What is SkipWait?</a></p>`.
  - `client/src/pages/goal/verified-history/GoalVerifiedHistoryPublic.tsx:104` — loaded state: `<a href="/" className="underline underline-offset-[3px] hover:text-g-ink">What is SkipWait?</a>`.
  - `client/src/pages/goal/referral-proof/GoalReferralProofPublic.tsx:104` — loaded state: the same `<a href="/" className="underline underline-offset-[3px] hover:text-g-ink">What is SkipWait?</a>`.
- **Where they mount.** `/history/:token` (`client/src/App.tsx:374`) and `/proof/:token` (`client/src/App.tsx:373`) are the public pages a referrer shares from `/verified-history` (D-553) and `/referral-proof` (D-556/D-558/D-569). The "What is SkipWait?" link is the only link on each page.
- **Sibling inline links already carry `g-hit`.** For example `GoalReferrerHome.tsx:214` "Open your inbox" and `:378` "Edit referral settings"; `GoalVerifiedHistory.tsx:185` after D-4701.
- **Not covered** (28 Dec 2026, origin/main `5a6a29681`; rows on main and the files of the open pull requests checked): `VERIFIED-history` (D-553) built `/history/:token`; `REFERRAL-proof-link` (D-556/D-558/D-569) built `/proof/:token`; `REFER-journey-touch-targets` (D-1350) measured `/verified-history` (the owner page) and `/drives/new` on the `refer-queue-phone` harness, not the public `/history/:token` or `/proof/:token` pages, and its fixture has no public proof routes; `REFER-verified-history-share-link-target` (D-4701) covers the owner page's "Open the shared page" link only; no row, packet, decision or open PR names the "What is SkipWait?" links for target sizes. No open PR touches `GoalVerifiedHistoryPublic.tsx` or `GoalReferralProofPublic.tsx` (PR 6614 touches the owner page `GoalVerifiedHistory.tsx` and its test only).

## What to build (`owns`)

`client/src/pages/goal/verified-history/GoalVerifiedHistoryPublic.tsx`, `client/src/pages/goal/verified-history/verifiedHistory.test.tsx`, `client/src/pages/goal/referral-proof/GoalReferralProofPublic.tsx`, `client/src/pages/goal/referral-proof/referralProof.test.tsx`, this packet and its row file.

- In `GoalVerifiedHistoryPublic.tsx:66` and `:104` and `GoalReferralProofPublic.tsx:104`, add `g-hit` to the three "What is SkipWait?" links (or `max-gdesk:inline-flex max-gdesk:min-h-11 max-gdesk:items-center`) so their phone hit area is 44px, keeping the href, text and desktop box unchanged.
- Red-first tests: `verifiedHistory.test.tsx` asserts `g-hit` on the "What is SkipWait?" link in the public page's unavailable and loaded states (both fail before); `referralProof.test.tsx` asserts `g-hit` on the "What is SkipWait?" link in the public proof page's loaded state (fails before); keep the existing tests green.
- **Not in scope:** no change to the server, API shape, copy, routes, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal text or ranking order; no desktop layout change.

## 10/10 precheck (D-437)

- **Truth (D-153):** no copy changes; the links simply gain the phone hit expansion the sibling links already have.
- **Any entry path and account:** `/history/:token` in the loaded and unavailable states and `/proof/:token` in the loaded state, at 390, 320 and 1280; the desktop box stays unchanged.
- **Accessibility and phone rules:** each of the three links measures at least 44px tall on a phone after the change, with the same label, role and href.
- **Privacy:** no new link, parameter or read.

## Acceptance

- Red-first tests in `verifiedHistory.test.tsx` and `referralProof.test.tsx` fail before (the links have no phone hit-area class) and pass after; the suites stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, focused vitest on both files, `pnpm build` and required CI on the exact head pass (D-082).
- Local fixture probe at 390x844 shows each of the three links at least 44 px tall (box or `g-hit`); a 1280x900 capture shows the desktop layout unchanged (D-547).
- No server, API, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal-text or ranking-order change.

## Sources

- Code on origin/main `5a6a29681`: `client/src/pages/goal/verified-history/GoalVerifiedHistoryPublic.tsx:55-110`, `client/src/pages/goal/referral-proof/GoalReferralProofPublic.tsx:90-110`, `client/src/App.tsx:373-374`, `client/src/index.css:378,426,493-494`, `docs/design/DEVICE_PRINCIPLES.md` §1 rule 2.
- Related rows and decisions: D-064, D-553, D-556, D-558, D-569, D-1350, D-1368, D-1193, D-1422, D-4701, D-437, D-153, D-434, D-200, D-085, D-515.

## Status

- REFER-public-proof-what-link-target: done — 21ad14b4b — DeepSeek V4.1 Flash 1214 · 59e2 — 2026-12-28 — branch agent/queue/refer-public-proof-what-link-target: added `g-hit` to the three "What is SkipWait?" links on `/history/:token` (loaded and unavailable) and `/proof/:token` (loaded); the 44px `::after` hit area measures 44px and hit-tests above/below the text at 390x844 and 1280x900 while the visible box and desktop layout stay unchanged; red-first pins in `verifiedHistory.test.tsx` (loaded and unavailable) and `referralProof.test.tsx` (loaded) fail before (missing `g-hit`), 21/21 pass after; `pnpm check`, design-token audit, migration lint, deploy-trigger check, focused vitest and `pnpm build` pass; required CI, landing and live check follow.
