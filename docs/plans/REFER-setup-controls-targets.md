# REFER-setup-controls-targets: the referrer setup selects, capacity sliders and two links are under the 44x44 phone rule

**Registration only · 27 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-1364.md) · `agent/queue/refer-setup-controls-targets` · no dependencies. Implementation needs a separate assignment.

**Human:** A verified referrer on a phone opens "Setup & capacity" (`/referrer?view=setup`) to change their work function or monthly limit: the Company and Work function dropdowns are 40 px tall and the capacity slider's touch box is 16 px. The "Set up as a referrer" dialog on `/referrer` has the same 40 px Function dropdown and 16 px slider; the `/referrer-setup` wizard's Capacity step has the same slider. On `/invite?mode=invite` the "Back to referrer home" link is 24 px tall, and in `/referrer/find-candidates` an accepted interest's "Open the referral request" link is 20 px tall.

## Evidence (27 Dec 2026; main `72187a96b`; fixture harness at 390x844, 320x568 and 1280x800)

- **Rule.** `docs/design/DEVICE_PRINCIPLES.md` §1 rule 2 — every interactive target at least 44x44 CSS px, "including chips, icon buttons, the currency toggle and anything inside a list row"; the check is to measure each target's box on the route and report the count. `--g-control-h: 40px`, `--g-control-h-phone: 48px`, `--g-touch: 44px` (`client/src/index.css:426`); `.g-hit` (`client/src/index.css:493-494`) gives a 44 px `::after` hit area; `max-gdesk:h-12` is the 48 px phone control height D-1350 gave `/referrer/find-candidates`' filter selects and `GoalField` uses.
- **Measured** with the repo's fictional fixture `design/goal-ui/captures/refer-queue-phone/fixtures/queue__pending.json` (verified referrer at Quillmint, signed in), with `GET /api/referrer-preferences` carrying saved preferences (`preferAreas: ["Engineering"]`, `referralCapacity: 3`, `paused: false`; the wizard measured with `preferAreas: []` after picking an area), on a local dev server (main `72187a96b`), fresh context per state, after `document.fonts.ready` and 0.6 s settle:

| route / state | target | code | 390x844 | 320x568 |
|---|---|---|---|---|
| `/referrer?view=setup` | Company select | `GoalReferrer.tsx:269` `selectClass` (:273) | `308x40` | `238x40` |
| `/referrer?view=setup` | Work function select | `GoalReferrer.tsx:269` `selectClass` (:280) | `308x40` | `238x40` |
| `/referrer?view=setup` | Monthly request capacity range | `GoalReferrer.tsx:286` | `308x16` | `238x16` |
| `/referrer` setup dialog · step 3 of 3 ("Choose your lane"), opened from "Set up as a referrer" | Function select | `GoalReferrer.tsx:210` | `300x40` | `230x40` |
| `/referrer` setup dialog · step 3 of 3 | Monthly referral capacity range | `GoalReferrer.tsx:214` | `300x16` | `230x16` |
| `/referrer-setup` wizard · Capacity step (after picking an area) | Monthly referral capacity range | `GoalReferrerSetup.tsx:131` | `324x16` | `254x16` |
| `/invite?mode=invite` | `Back to referrer home` → `/referrer-home` | `GoalInvite.tsx:160` | `179x24` | `179x24` |
| `/referrer/find-candidates` · "Interests you sent" (accepted interest) | `Open the referral request` → `/conversation/601` | `FindCandidates.tsx:419` | `153.3x20` | `153.3x20` |

No listed target carries `g-hit` or a `::after` expansion, and none has a phone min-height. Horizontal overflow is 0 on every route at both widths. At 1280x800 the selects are 40 px (`--g-control-h`), as designed.

- **Why they are short.** `GoalReferrer.tsx:269` — `const selectClass = "h-(--g-control-h) w-full rounded-g-control border border-g-control-edge bg-g-surface px-3 text-g-body text-g-ink outline-none focus:border-g-ink"`; used by the Company (:273) and Work function (:280) selects; the dialog's Function select (:210) is `h-(--g-control-h) w-full appearance-none rounded-g-control ...`. The range inputs (`GoalReferrer.tsx:214,286`; `GoalReferrerSetup.tsx:131`) are `accent-g-ink` with no height class. The links (`GoalInvite.tsx:160` — `inline-flex items-center gap-1.5 text-g-small font-medium text-g-ink-2 hover:text-g-ink`; `FindCandidates.tsx:419` — `text-g-meta text-g-ink underline underline-offset-[3px]`) carry no `max-gdesk:min-h-11` and no `g-hit`.
- **Live bundle check (27 Dec 2026, `https://skipwait.me`).** `assets/goal-common-CiSQ1cxw.js` and `assets/index-3kWgmf4h.js` carry `h-(--g-control-h) w-full rounded-g-control border border-g-control-edge bg-g-surface px-3 text-g-body text-g-ink`; the measured classes are the classes shipped live.
- **Not covered.** D-1350 (`REFER-journey-touch-targets`) fixed `/referrer-setup`'s 14 role/level chips, `/referrer-home`'s four quick links, `/verify` "Suggest it", `/post-opportunity` "Back"/"Your openings", `/referrer/find-candidates`' three filter selects and `/alerts`' link; its packet's "Not covered" line names none of the setup selects, the capacity ranges, the invite back link or the sent-interest link, and its `/referrer-setup` measurement was the wizard's Roles step (the Capacity step's range never rendered). D-1360 (`REFER-home-verify-inline-targets`) names the referrer-home and `/verify` inline links only. `REFER-setup-dialog-capacity` (D-945) added the dialog's range control and `REFER-dialog-background-inert` (D-1094) its focus handling; neither changed target sizes. Board (1,649 row files on main `72187a96b`, 108 open pull requests checked 27 Dec 2026): none names these controls for target sizes.

## What to build (`owns`)

- **`client/src/pages/goal/referrer/GoalReferrer.tsx`** — add `max-gdesk:h-12` to `selectClass` (:269, covering the Company :273 and Work function :280 selects) and to the setup dialog's Function select (:210), keeping the desktop `h-(--g-control-h)`, values, labels and handlers unchanged; give the two capacity range inputs (:214, :286) `max-gdesk:h-11` (44 px box), keeping the range, label and current value unchanged.
- **`client/src/pages/goal/referrer-home/GoalReferrerSetup.tsx`** — give the wizard's capacity range input (:131) `max-gdesk:h-11`, keeping its label, min/max and value unchanged.
- **`client/src/pages/goal/referrer/FindCandidates.tsx`** — give `Open the referral request` (:419) `max-gdesk:inline-flex max-gdesk:min-h-11 max-gdesk:items-center` (or `g-hit`), keeping its href and text.
- **`client/src/pages/goal/invite/GoalInvite.tsx`** — give the back link (:160) `max-gdesk:min-h-11` and vertical centring (both "Back to referrer home" and "Back to explore"), keeping its href and copy.
- **Red-first tests**, one assertion block in each existing file: `client/src/pages/referrerGoal.test.tsx` (both capacity-form selects, the dialog's Function select and the range inputs carry the phone target classes), `client/src/pages/referrerSetup.test.tsx` (the wizard range carries `max-gdesk:h-11`), `client/src/pages/goal/referrer/findCandidates.test.tsx` (the sent-interest `Open the referral request` link carries the phone target class), `client/src/pages/goal/invite/goalInvite.test.tsx` (the back link carries `max-gdesk:min-h-11`). Keep every existing test unchanged.
- **`docs/plans/REFER-setup-controls-targets.md`** and its row file **`docs/plans/rows/1629-REFER-setup-controls-targets.json`** — row state only.

Not in scope: any copy, route, API, server, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal text or ranking order change; the desktop 1280 boxes; the setup wizard's chips (fixed by D-1350); the find-candidates filter selects (fixed by D-1350); the referrer-home and `/verify` inline links (D-1360).

## 10/10 precheck (D-437)

- **Any referrer, any device:** at 390x844 and 320x568 every named control's box is at least 44 px in both dimensions (or its `g-hit` hit area is 44x44); the desktop 1280 boxes and look are unchanged; 0 horizontal overflow on all five routes.
- **Keyboard and screen reader:** labels, roles, values, range semantics, hrefs and order are unchanged; no new focus stop.
- **Truth (D-153):** no copy change; the controls say the same thing.
- **Failures stay honest:** no new state or error message; saving capacity, switching function, inviting a colleague and opening a sent interest behave as before.

## Acceptance

- Red-first: each new class assertion fails before the change and passes after; `pnpm vitest run client/src/pages/referrerGoal.test.tsx client/src/pages/referrerSetup.test.tsx client/src/pages/goal/referrer/findCandidates.test.tsx client/src/pages/goal/invite/goalInvite.test.tsx`, `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass on the branch merged with latest main; required CI green on the exact head (D-082).
- Measured readback after the change on the same fixture harness at 390x844 and 320x568, fresh context per state: every target in the evidence table measures at least 44 px in both dimensions (or its `g-hit` hit area is 44x44); 0 horizontal overflow; 1280 boxes unchanged.
- No copy, route, API, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal-text or ranking-order change.

## Sources

- Fixture harness: `design/goal-ui/captures/refer-queue-phone/fixtures/queue__pending.json` at `/referrer?view=setup`, `/referrer` (setup dialog step 3), `/referrer-setup` (Capacity step), `/invite?mode=invite` and `/referrer/find-candidates` (accepted interest), measured 27 Dec 2026 at 390x844, 320x568 and 1280x800.
- Code on main `72187a96b`: `client/src/pages/goal/referrer/GoalReferrer.tsx:210,214,269,273,280,286`; `client/src/pages/goal/referrer-home/GoalReferrerSetup.tsx:131`; `client/src/pages/goal/referrer/FindCandidates.tsx:419`; `client/src/pages/goal/invite/GoalInvite.tsx:160`; `client/src/index.css:426,493-494`; `docs/design/DEVICE_PRINCIPLES.md` §1 rule 2.
- Live bundle read 27 Dec 2026, `https://skipwait.me` (`assets/goal-common-CiSQ1cxw.js`, `assets/index-3kWgmf4h.js`).
- D-1350, D-1360, D-945, D-1094, D-437, D-153, D-434, D-085, D-515, D-200.

## Status

- REFER-setup-controls-targets: done — ZCode · 7474 — 2026-12-27 — setup selects (Company, Work function, dialog Function) gain `max-gdesk:h-12`, the three capacity ranges `max-gdesk:h-11`, `Open the referral request` and the invite back link phone targets; red-first 4 tests, four files 81/81, `pnpm check`, token audit, migration lint, deploy triggers, build pass; PR #6148; measured 390/320 readback pending release.
