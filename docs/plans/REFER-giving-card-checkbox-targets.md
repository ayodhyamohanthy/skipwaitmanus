# REFER-giving-card-checkbox-targets: the giving card settings checkboxes are 16-20 px tall on a phone

**Registration only · 28 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-4602.md) · `agent/queue/refer-giving-card-checkbox-targets` · no dependencies. Implementation needs a separate assignment.

**Human:** A referrer opens `/referrer/impact` on a phone and turns on their giving card or picks where it shows. The four checkboxes in the giving card settings panel are 16x16 with a 20px label line, under the owner's 44x44 phone target rule, while the panel's Save button and the sibling "Show my first name" checkbox label already meet 44px.

## Evidence (28 Dec 2026, origin/main `990435741`; code read)

- **The rule.** `docs/design/DEVICE_PRINCIPLES.md` §1 rule 2 (lines 31-33): every interactive target at least 44x44 CSS px, checked by measuring each target's box on the route. `client/src/index.css:426` sets `--g-touch: 44px`; `:493-494` `.g-hit` gives a 44px `::after` hit area.
- **The four checkboxes.** `client/src/components/giving-card/GivingCardSettings.tsx:25-32` `Checkbox` renders `<label className="flex items-start gap-2 text-g-label text-g-ink"><input type="checkbox" className="mt-0.5 size-4 accent-g-ink" … /><span>{label}</span></label>` — `size-4` is 16x16; `text-g-label` is 14px/20px (`client/src/index.css:377`); the label carries no `min-h-11`, `g-hit` or `max-gdesk:` sizing. `:127` renders "Share my giving card publicly" and `:131` renders the three placements ("On my referral link and public page", "In my LinkedIn share line", "Beside my name for seekers at my company") — four checkboxes.
- **Where the panel mounts.** `client/src/pages/goal/referrer/GoalReferrerImpact.tsx:138,174` renders `GivingCardSettings` on `/referrer/impact` in both the zero and the full view.
- **The sibling controls already meet 44px.** The panel's Save button is a `GoalButton` (`GivingCardSettings.tsx:136`, `max-gdesk:h-11`); the "Show my first name" checkbox label in `WallCareersPicksPanel.tsx:202` is `flex min-h-11 items-center`; the "Show my first name" label in `GoalPostOpportunity.tsx:158` is `p-4` (44px+). The giving card's four checkboxes are the controls left out.
- **Not covered** (28 Dec 2026, origin/main `990435741`; rows on main and the files of the open pull requests checked): `GIVING-card` (D-557) built the card and settings; `REFER-giving-card-copy-failure` (D-3502, row 3800) is the copy failure, not target sizes; `REFER-impact-zero-state` (D-1903) is the zero-state gate; `REFER-journey-touch-targets` (D-1350) measured `/referrer/impact` but its fixture did not include the giving card settings panel (the panel loads `/api/giving-card/me` and renders only on success); no row, packet, decision or open PR names the giving card settings checkboxes for target sizes. No open PR touches `GivingCardSettings.tsx`.

## What to build (`owns`)

`client/src/components/giving-card/GivingCardSettings.tsx`, `client/src/components/giving-card/givingCard.test.tsx`, this packet and its row file.

- In `GivingCardSettings.tsx` `Checkbox`, give the label a 44px phone target — `flex min-h-11 items-center gap-2` (or `max-gdesk:min-h-11` to keep the desktop boxes unchanged) — keeping the checkbox `size-4`, the label text, the checked/disabled state and the `onChange` handler unchanged; the four checkboxes (enabled + three placements) then meet 44px on a phone.
- Red-first tests in `client/src/components/giving-card/givingCard.test.tsx`: the four checkbox labels carry `min-h-11` (or `max-gdesk:min-h-11`) (fails before); keep the existing giving card tests green.
- **Not in scope:** no change to the server, API shape, copy, routes, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal text or ranking order; no desktop layout change.

## 10/10 precheck (D-437)

- **Truth (D-153):** no copy changes; the checkboxes simply gain the phone hit expansion the sibling controls already have.
- **Any entry path and account:** the giving card settings panel on `/referrer/impact` at 390, 320 and 1280; the desktop boxes stay unchanged.
- **Accessibility and phone rules:** each of the four checkbox labels measures at least 44px tall on a phone after the change, with the same label, role, checked state and handler.
- **Privacy:** no new link, parameter or read.

## Acceptance

- Red-first tests in `client/src/components/giving-card/givingCard.test.tsx` fail before (the checkbox labels have no phone hit-area class) and pass after; the suite stays green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, focused vitest on the file, `pnpm build` and required CI on the exact head pass (D-082).
- Local fixture probe at 390x844 shows each checkbox label at least 44 px tall (box or `g-hit`); a 1280x900 capture shows the desktop layout unchanged (D-547).
- No server, API, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal-text or ranking-order change.

## Sources

- Code on origin/main `990435741`: `client/src/components/giving-card/GivingCardSettings.tsx:25-32,127,131,136`, `client/src/pages/goal/referrer/GoalReferrerImpact.tsx:138,174`, `client/src/components/wall-picks/WallCareersPicksPanel.tsx:202`, `client/src/pages/goal/post-opportunity/GoalPostOpportunity.tsx:158`, `client/src/index.css:377,426,493-494`, `docs/design/DEVICE_PRINCIPLES.md` §1 rule 2.
- Related rows and decisions: D-064, D-557, D-3502, D-1903, D-1350, D-1368, D-1193, D-1422, D-437, D-153, D-434, D-200, D-085, D-515.

## Status

- REFER-giving-card-checkbox-targets: registered — DeepSeek V4.1 Flash 1214 · 7857 — 2026-12-28 — branch docs/ceo-review-refer-giving-card-checkbox-targets-20261228
- REFER-giving-card-checkbox-targets: in progress — DeepSeek V4.1 Flash 1214 · 5c2c — 2026-12-28 — branch agent/queue/refer-giving-card-checkbox-targets
- REFER-giving-card-checkbox-targets: done — 1282a2f4e — DeepSeek V4.1 Flash 1214 · 5c2c — 2026-12-28 — branch agent/queue/refer-giving-card-checkbox-targets — `GivingCardSettings.tsx:27` Checkbox label gains `max-gdesk:min-h-11 max-gdesk:items-center` (44px phone target; desktop layout unchanged); red-first `givingCard.test.tsx` new test failed before (label had no phone min-height) and 18/18 pass after. Gate on merged head `d68fce15c`: `pnpm check`, token audit, migration lint, deploy triggers, `pnpm build` pass, focused givingCard 18/18. Local Vite fixture probe (mocked API): 390x844 each of the four checkbox labels 316x44; 1280x900 each 606x20 (desktop unchanged); no page errors.
- REFER-giving-card-checkbox-targets: takeover — new-provider-14/deepseek/deepseek-v4.1-flash-1214-fre · 99c0 — 2026-12-28 — branch agent/queue/refer-giving-card-checkbox-targets: took over from DeepSeek V4.1 Flash 1214 · 5c2c (quiet since 14:50Z); merged origin/main `44ef364a5` into the branch (two-parent merge `48404d009`) so required CI runs on the exact head; fix unchanged (GivingCardSettings checkbox labels 44px phone target).
