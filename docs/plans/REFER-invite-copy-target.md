# REFER-invite-copy-target: the /invite?mode=invite Copy/Share invitation link button is 38x44 on a phone

**Registration only · 28 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-1470.md) · `agent/queue/refer-invite-copy-target` · no dependencies. Implementation needs a separate assignment.

**Human:** A signed-in referrer on a phone opens `/invite?mode=invite` ("Send your personal link.") and taps the icon-only copy/share button beside their personal invite link. Its box is 38x44 — 6px under the 44x44 phone target rule — so the quick copy/share tap is smaller than the standard every other control on the page now meets.

## Evidence (28 Dec 2026, main `83e578262`; local e2e server `dist/index.js` on the current client, seeded verified referrer `qa.referrer@acme.example`, signed in, 390x844 and 1280x900)

- **The control.** `client/src/pages/goal/invite/GoalInvite.tsx:138`: `<GoalButton variant="ghost" size="xs" aria-label={canShare ? "Share invitation link" : "Copy invitation link"} onClick={() => { void shareOrCopy(); }}>` with a single `h-4 w-4` icon child (`Share2`/`Copy`/`Check`), inside the invite link field row (`:135-139`).
- **Why it is 38px wide.** `client/src/components/goal/GoalButton.tsx`: `SIZES.xs = "h-8 px-2.5"`, phone height `max-gdesk:h-11` (44px), no minimum width; `px-2.5` = 10px each side plus a 2px border over a 16px icon = 38px wide. No `g-hit` class and no `max-gdesk:min-w-11`.
- **Measured** (headless Chromium has no `navigator.share`, so the button's label is "Copy invitation link"): `38x44` at 390x844 (width 38 < 44, `g-hit` false) and `38x32` at 1280x900 (desktop box unchanged).
- **The rule.** `docs/design/DEVICE_PRINCIPLES.md` §1 rule 2: "**Every interactive target at least 44x44**, including chips, icon buttons, the currency toggle and anything inside a list row. Check: measure each target's box on the route; every one is >= 44x44 CSS px. Report the count."
- **Why it matters.** `/invite?mode=invite` is the referrer-network page whose one next step is "Send your personal link." (`GoalInvite.tsx:126-130`); the icon-only copy/share control beside the link is the quick way to copy or share the personal invite on a phone. `D-1364` already gave the page's Back link (`:160`) a 44px phone target; this is the remaining sub-44px box on the page.
- **Not covered** (28 Dec 2026, main `83e578262`; `docs/plans/rows/` and open pull requests checked): no row, packet, decision or open PR names the invite copy/share button's target size. `REFER-setup-controls-targets` (D-1364) fixed `/invite?mode=invite`'s Back to referrer home link only; `REFER-journey-touch-targets` (D-1350) names other pages; `REFER-invite-mode-shell-entry` (D-1391) is the shell header/give links on the same route; `REFER-invite-claim-next-step` is the `/r/:token` claim outcome; `REFER-home-verify-inline-targets` (D-1360) is referrer-home and `/verify`.

## What to build (`owns`)

- **`client/src/pages/goal/invite/GoalInvite.tsx`** — give the icon-only invite copy/share `GoalButton` (`:138`) a minimum 44x44 phone box, for example `max-gdesk:min-w-11` (keeping `max-gdesk:h-11` height) or `max-gdesk:size-11 max-gdesk:px-0`; `g-hit` is acceptable if the expanded box is proven; keep the 1280 desktop 38x32 box, the `aria-label` (Share/Copy by capability), the icon states, `shareOrCopy` behaviour and every other control unchanged.
- **`client/src/pages/goal/invite/goalInvite.test.tsx`** — red-first pin: the copy/share button carries the phone target class (`max-gdesk:min-w-11` or the chosen equivalent); fails before the change and passes after; keep existing tests unchanged and green.
- **`docs/plans/REFER-invite-copy-target.md`** and its row file **`docs/plans/rows/1680-REFER-invite-copy-target.json`** — row state only.

**Not in scope:** no change to copy, links, routes, API, server, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal text or ranking order.

## 10/10 precheck (D-437)

- **Any referrer, any device:** on a phone (390, 320) the copy/share button's box is at least 44x44; the 1280 desktop box is unchanged; the surrounding link field and Email invite button are unchanged.
- **Accessibility and phone rules:** the button stays an icon-only button with its existing accessible name and pressed/copied feedback (`Copied` status); no layout overflow added; the hit box meets DEVICE_PRINCIPLES §1 rule 2.
- **Empty, error, offline:** unchanged (`invite.isPending`/`isError` states and the copy failure path are not touched).
- **Truth (D-153):** no copy change.

## Acceptance

- Red-first class assertion in `client/src/pages/goal/invite/goalInvite.test.tsx` fails before the change and passes after.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, `pnpm vitest run client/src/pages/goal/invite/goalInvite.test.tsx`, `pnpm build` and required CI on the exact head pass (D-082).
- Measured readback after the change at 390x844 and 320x568 signed in on `/invite?mode=invite`: the copy/share button box is >= 44x44 in both dimensions (or its `g-hit` expanded box hits at the 44px edge); 1280 box unchanged; 0 horizontal overflow.
- No copy, route, API, server, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change.

## Sources

- Main `83e578262`: `client/src/pages/goal/invite/GoalInvite.tsx:126-140,160`; `client/src/components/goal/GoalButton.tsx` (`SIZES.xs`, `max-gdesk:h-11`); `docs/design/DEVICE_PRINCIPLES.md` §1 rule 2.
- Local probe: built `dist/index.js`, seeded verified referrer `qa.referrer@acme.example`, `/invite?mode=invite` signed in at 390x844 and 1280x900; measured button box + class.
- Related rows: D-1350 (`REFER-journey-touch-targets`), D-1364 (`REFER-setup-controls-targets`), D-1360 (`REFER-home-verify-inline-targets`), D-1391 (`REFER-invite-mode-shell-entry`), D-437, D-153, D-434, D-200, D-085, D-515.

## Status

- REFER-invite-copy-target: in progress — new-provider-13/deepseek/deepseek-v4.1-flash-1214-fre · 7c3d — 2026-12-28 — branch agent/queue/refer-invite-copy-target
- REFER-invite-copy-target: done — new-provider-13/deepseek/deepseek-v4.1-flash-1214-fre · 7c3d — 2026-12-28 — PR #6288; the icon-only copy/share `GoalButton` in `GoalInvite.tsx:138` carries `className="max-gdesk:min-w-11"` (phone box 44x44, desktop 38x32, `max-gdesk:h-11` already from GoalButton); red-first test 515424266 failed (`max-gdesk:min-w-11` absent, 14 pass), fix 71be94dd2; focused goalInvite 15/15, `pnpm check`, token audit, migration lint, deploy triggers and `pnpm build` pass; measured signed-in readback (local `dist/index.js`, seeded verified referrer, `/invite?mode=invite`): 390x844 box 44x44, 320x568 box 44x44, 1280x900 box 38x32 (unchanged), 0 horizontal overflow at all three; live readback pending release.
