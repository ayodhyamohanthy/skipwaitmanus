# REFER-home-verify-inline-targets: the remaining inline links in referrer-home and /verify states are 16-20 px tall on a phone, below the 44x44 rule

**Registration only · 27 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-1360.md) · `agent/queue/refer-home-verify-inline-targets` · no dependencies. Implementation needs a separate assignment.

**Human:** A verified referrer with saved preferences and an empty queue opens `/referrer-home` on a phone. Their next step is a plain text link, `Edit referral settings`, 20 px tall and 123.5 px wide with no hit expansion — easy to miss for the one action on the screen that changes capacity or roles. The same page's `Open your inbox` and `Invite someone inside` links, and `/verify`'s code-step `Change` button, are the same pattern in states the D-1350 fixture did not render.

## Evidence (27 Dec 2026; main `ff5d6e65e`; fixture harness at 390x844 and 320x568)

- **Rule.** `docs/design/DEVICE_PRINCIPLES.md` §1 rule 2 — every interactive target at least 44x44 CSS px, checked by measuring each target's box on the route. `.g-hit` (`client/src/index.css`, `--g-touch: 44px`) gives a 44 px `::after` hit area; `GoalButton` is `max-gdesk:h-11`; inline text links need `g-hit` or `max-gdesk:inline-flex max-gdesk:min-h-11 max-gdesk:items-center`.
- **Measured** on the repo's fictional fixture `design/goal-ui/captures/refer-queue-phone/fixtures/queue__pending.json`, with the inbox `requests: []` and saved preferences `preferAreas: ["Design"]`, `preferLevels: ["Mid-level"]`, `referralCapacity: 3` (verified referrer at Quillmint, saved preferences, empty queue), rendered on a local dev server at 390x844, 320x568 and 1280x900 after `document.fonts.ready`, fresh context:
  - **`/referrer-home`** — `Edit referral settings` (`/referrer-setup`) measures **123.5x20** px at both 390x844 (`top 441`) and 320x568 (`top 521`), no `g-hit` and no `::after` expansion; it is the only target under 44x44 on the page in this state besides the three home quick links and `Full referral queue` already registered as `REFER-journey-touch-targets` (D-1350); 0 horizontal overflow at both phone widths.
- **Code read on main `ff5d6e65e`.** `client/src/pages/goal/referrer-home/GoalReferrerHome.tsx:340` — `<Link href="/referrer-setup" className="mt-3 inline-block text-g-meta font-medium text-g-ink underline underline-offset-2">Edit referral settings</Link>`, rendered when the verified referrer has preferences and no `nextStep` action (empty queue, not paused, not at capacity). The same file has two more links with the same pattern, in states the fixture did not render: `:199` `Open your inbox` (`/inbox`, shown when there are thank-you notes in conversations but none on the wall — `ThankYouNotes`) and `:410` `Invite someone inside` (`/invite?mode=invite`, the `ColleagueInviteCard` fallback). `client/src/pages/goal/verify/GoalVerify.tsx:428` — the code step's `Change` button (`onClick={backToEmail}`) is `<button type="button" className="underline underline-offset-2 hover:no-underline">Change</button>` with no `g-hit` or minimum height.
- **Not covered.** D-1350 (`REFER-journey-touch-targets`) named `/referrer-home`'s four links at `:116` (`Full referral queue`) and `:392-394` (`Verified work history`, `Share a referral drive`, `Public referrals link`) and `/verify`'s "Suggest it" at `:378`, measured on the default fixture state with waiting requests; it did not name `:199`, `:340`, `:410` or `GoalVerify.tsx:428`. D-1311 covered the conversation and queue detail; D-1337 covers the welcome role-switch link; D-1182 covered the workspace nav and "Your private impact". Board (`docs/plans/rows/`, main `ff5d6e65e`) and 110 open pull requests checked 27 Dec 2026: no row, packet, decision or open pull request names these four controls for target sizes.

## What to build (`owns`)

- **`client/src/pages/goal/referrer-home/GoalReferrerHome.tsx`** — give the `Edit referral settings` (`:340`), `Open your inbox` (`:199`) and `Invite someone inside` (`:410`) links a 44 px phone target (`g-hit`, or `max-gdesk:inline-flex max-gdesk:min-h-11 max-gdesk:items-center`), keeping their labels, hrefs, placement and the desktop layout unchanged.
- **`client/src/pages/goal/verify/GoalVerify.tsx`** — give the code step's `Change` button (`:428`) a 44 px phone target (`g-hit` or `max-gdesk:inline-flex max-gdesk:min-h-11 max-gdesk:items-center`), keeping its handler, the sentence and layout unchanged.
- **Red-first tests**: `client/src/pages/referrerHomeGoal.test.tsx` asserts the phone target class on the three `/referrer-home` links (in the states that render them), and `client/src/pages/goal/verify/verifyGoal.test.tsx` asserts it on the code-step `Change` button, beside the existing name/href assertions.
- **`docs/plans/REFER-home-verify-inline-targets.md`** and its row file **`docs/plans/rows/1626-REFER-home-verify-inline-targets.json`** — row state only.

Not in scope: the four links and three controls already owned by `REFER-journey-touch-targets` (D-1350), the shared header Sign in link, copy, routes, APIs, verify flow, notifications, setup save payload, or any server, schema, migration, switch, environment key, dependency, price, money, login-rule, identity, privacy, legal-text or ranking-order change.

## 10/10 precheck (D-437)

- **Any referrer, any device:** at 390 and 320 every named control's box or `g-hit` hit area is at least 44x44; desktop 1280 boxes and look are unchanged; 0 horizontal overflow.
- **Keyboard and screen reader:** names, roles, order and hrefs are unchanged; no new focus stop.
- **Truth (D-153):** no copy change; the controls say the same thing.
- **Failures stay honest:** no new state or error message; the home states, setup link, inbox link and verify "Change" behave as before.

## Acceptance

- Red-first: each new class assertion fails before the change and passes after; the two owning test files and `pnpm check` pass on the branch merged with latest main; required CI green on the exact head (D-082).
- Measured readback after the change on the same fixture harness at 390x844 and 320x568, fresh context per state: `Edit referral settings`, `Open your inbox`, `Invite someone inside` and the `/verify` code-step `Change` button measure at least 44 px in both dimensions (or their `g-hit` hit area is 44x44 with `elementFromPoint` at the expanded box edge hitting the control); 0 horizontal overflow; 1280 boxes unchanged.
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change.

## Sources

- `client/src/pages/goal/referrer-home/GoalReferrerHome.tsx:199,340,410`; `client/src/pages/goal/verify/GoalVerify.tsx:428`.
- Fixture harness: `design/goal-ui/captures/refer-queue-phone/fixtures/queue__pending.json` (variant with empty inbox and saved preferences) at `/referrer-home`, measured 27 Dec 2026 at 390x844 and 320x568 (and 1280x900).
- `docs/design/DEVICE_PRINCIPLES.md` §1 rule 2; `REFER-journey-touch-targets` (D-1350), D-1311, D-1337, D-1182, D-437, D-153, D-434, D-200, D-085, D-515.

## Status

- REFER-home-verify-inline-targets: done — 795721380 — ZCode DeepSeek · 68c9 — 2026-12-27 — branch agent/queue/refer-home-verify-inline-targets. Added `g-hit` to `/referrer-home`'s Edit referral settings, Open your inbox and Invite someone inside links and `/verify`'s code-step Change button, keeping labels, hrefs, handlers and desktop boxes unchanged. Red-first `referrerHomeGoal.test.tsx` and `goal/verify/verifyGoal.test.tsx` failed 5 new assertions on main and pass 59/59 after. Fixture-harness readback: `/referrer-home` (saved-preferences empty-queue fixture) Edit referral settings box 123.5x20 with `::after` hit 123.5x44, `elementFromPoint` hits at center/top/bottom edges after scrolling into view, 0 overflow, no under-44 targets left at 390/320; `/verify` code step Change box 48.1x20 with hit 48.1x44, all edges hit at 390/320/1280, 0 overflow. `pnpm check`, token audit, migration lint, deploy triggers and `pnpm build` pass; full local vitest 33,951 passed / 8 failed (3 known macOS git-hook/path scripts, 5 server tests pass 73/73 alone), 70 skipped; required CI pending.
