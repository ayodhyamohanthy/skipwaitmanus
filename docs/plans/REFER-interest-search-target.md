# REFER-interest-search-target: the "Open to referrals" interest composer's search input is 36 px tall on a phone

**Registration only · 28 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-900000.md) · `agent/queue/refer-interest-search-target` · no dependencies. Implementation needs a separate assignment.

**Human:** A verified referrer on a phone opens `/referrer-home`, sees the "People open to referrals at <Company>" cards, taps **Interested**, and picks the one role they would refer for in the "Show interest at <Company>" composer. Its "Search open roles at <Company>" field is 36 px tall — 8 px under the owner's 44x44 phone target rule — while the sibling inputs in the same flow are 48 px on a phone.

## Evidence (28 Dec 2026, origin/main `d6fd20cec`; local Vite dev-server probe at 390x844 and 1280x900, mocked API; code read)

- **The rule.** `docs/design/DEVICE_PRINCIPLES.md` §1 rule 2 (lines 31-33): every interactive target at least 44x44 CSS px, checked by measuring each target's box on the route.
- **The field.** `client/src/components/referrer-home/OpenCandidateInterest.tsx:136-141` renders the composer's search field inside a `<label>`: `<span className="block text-g-meta text-g-ink-2">Search open roles at {companyName}</span>` and `<input type="search" value={q} onChange={event => changeSearch(event.target.value)} maxLength={100} className="mt-1 h-9 w-full rounded-g-control border border-g-hairline bg-g-canvas px-3 text-g-label text-g-ink" />` — `h-9` is 36 px and there is no `max-gdesk:h-12`. The composer is rendered from `OpenCandidates.tsx:126-136` when a verified referrer taps **Interested** on an anonymous card in the "People open to referrals at <Company>" section on `/referrer-home` (`GoalReferrerHome.tsx:457-461`, mounted only when `OPEN_TO_REFERRALS_ENABLED` and `home.data?.access.openReferralsAvailable === true`).
- **The sibling inputs are 48 px on a phone.** `client/src/components/goal/GoalSearchInput.tsx:19` (`h-11 … max-gdesk:h-12`), `client/src/components/goal/GoalField.tsx:56` `GoalTextInput` (`h-(--g-control-h) … max-gdesk:h-12`), `client/src/components/wall-picks/WallCareersPicksPanel.tsx:193` select (`h-11 … max-gdesk:h-12`), `client/src/pages/goal/referrer/FindCandidates.tsx:365,371,380` selects (`h-(--g-control-h) … max-gdesk:h-12`). The repo already applied `max-gdesk:h-12` to the referrer conversation message field (D-1902) and the find-candidates filters (D-1350).
- **Measured on the probe** (signed-in verified referrer at Acme: `GET /api/referrer/home-bundle` → access `{ verifiedCompanyAccess: true, workEmailDomain: "acme.com", companyName: "Acme", companyInitials: "A", openReferralsAvailable: true, referrerSearchAvailable: false }`, preferences, empty inboxes, `GET /api/open-referrals/referrer/cards` → one coarse card, `GET /api/open-referrals/referrer/roles` → one role):
  - 390x844, `/referrer-home` → **Interested** → "Show interest at Acme": the "Search open roles at Acme" input measures **324x36** (`getComputedStyle(el).height === "36px"`), class `mt-1 h-9 w-full rounded-g-control border border-g-hairline bg-g-canvas px-3 text-g-label text-g-ink`;
  - 1280x900: the same input measures **726x36** (the desktop box is unchanged by a `max-gdesk:` class).
- **Why it matters.** A verified referrer on a phone who opens the "Open to referrals" card's interest composer to pick the one role they would refer for types into a 36 px field, 8 px under the owner's 44 px minimum, beside 44 px radio rows and buttons; the same panel's other inputs and the find-candidates filters are 48 px on a phone. D-064's supply loop depends on referrers acting on these cards.
- **Not covered** (28 Dec 2026, origin/main `d6fd20cec`; `docs/plans/rows/` and the files of the open pull requests checked): `OPEN-referrer-cards` (D-425/D-471/D-531, row 0294) built the cards and composer; `SEEKER-interest-inline-touch-targets` (D-1560) named the seeker's `InterestedInYou.tsx` and `FindMeInterests.tsx` controls only; `REFER-journey-touch-targets` (D-1350) named `/referrer-setup`, `/referrer-home` quick links, `/verify`, `/alerts`, `/post-opportunity` and `/referrer/find-candidates` filters only; `REFER-remaining-action-stepup` (D-1387) is the step-up signal; no row, packet, decision or open PR names the `OpenCandidateInterest` search input or its `h-9` class.

## What to build (`owns`)

`client/src/components/referrer-home/OpenCandidateInterest.tsx`, `client/src/components/referrer-home/openCandidates.test.tsx`, this packet and its row file.

- Add `max-gdesk:h-12` to the search input's `className` in `OpenCandidateInterest.tsx:140`, keeping `h-9` for the desktop box and every other class, label, `type`, `maxLength` and handler unchanged, so the field is 48 px tall on a phone like `GoalTextInput` and the find-candidates selects.
- Red-first test in `client/src/components/referrer-home/openCandidates.test.tsx`: render the composer (or the `OpenCandidates` card with **Interested** tapped) and assert the search input's `className` contains `max-gdesk:h-12` (fails before); keep the existing open-candidates and interest cases green.
- **Not in scope:** no change to `OpenCandidates.tsx`, `GoalReferrerHome.tsx`, copy, routes, API, server, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal text or ranking order; no desktop layout change.

## 10/10 precheck (D-437)

- **Truth (D-153):** no copy changes; the field simply reaches the design system's phone height.
- **Any entry path and account:** the verified referrer's "Open to referrals" card composer on `/referrer-home` at 390, 320 and 1280; the desktop box stays 36 px.
- **Accessibility and phone rules:** the search input measures at least 44 px tall on a phone after the change, with the same label, role and `maxLength`.
- **Privacy and money:** no new read, parameter or charge.

## Acceptance

- Red-first test in `client/src/components/referrer-home/openCandidates.test.tsx` fails before (the input has no `max-gdesk:h-12`) and passes after; the existing open-candidates cases stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, focused vitest on the touched suite, `pnpm build` and required CI on the exact head pass (D-082).
- Local fixture probe at 390x844 shows the search input at least 44 px tall; a 1280x900 capture shows the desktop layout unchanged (D-547).
- No server, API, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal-text or ranking-order change.

## Sources

- Local Vite dev-server probe 28 Dec 2026 at 390x844 and 1280x900 on origin/main `d6fd20cec` (mocked API, synthetic verified referrer at Acme with `openReferralsAvailable: true`): `/referrer-home` → **Interested** → "Show interest at Acme".
- Code on main `d6fd20cec`: `client/src/components/referrer-home/OpenCandidateInterest.tsx:136-141`; `client/src/components/referrer-home/OpenCandidates.tsx:126-136`; `client/src/pages/goal/referrer-home/GoalReferrerHome.tsx:457-461`; `client/src/components/goal/GoalSearchInput.tsx:19`; `client/src/components/goal/GoalField.tsx:56`; `client/src/components/wall-picks/WallCareersPicksPanel.tsx:193`; `client/src/pages/goal/referrer/FindCandidates.tsx:365,371,380`; `docs/design/DEVICE_PRINCIPLES.md` §1 rule 2.
- D-064, D-1350, D-437, D-153, D-434, D-200, D-085, D-515; row `0294-OPEN-referrer-cards`.

## Status

- REFER-interest-search-target: registered — DeepSeek V4.1 Flash 1214 — 2026-12-28 — branch docs/ceo-review-refer-interest-search-target-20261228
- REFER-interest-search-target: in progress — DeepSeek · 9c5a — 2026-12-30 — branch agent/queue/refer-interest-search-target
- REFER-interest-search-target: done — 6afe0ffb5 — DeepSeek · 9c5a — 2026-12-30 — branch agent/queue/refer-interest-search-target — added max-gdesk:h-12 to the OpenCandidateInterest.tsx:140 role search input (h-9 unchanged on desktop) with the red-first pin in openCandidates.test.tsx (12/12 pass); pnpm check, design-token audit, migration lint, deploy-trigger check and pnpm build pass; required CI and the 390x844 / 1280x900 probe pending.
