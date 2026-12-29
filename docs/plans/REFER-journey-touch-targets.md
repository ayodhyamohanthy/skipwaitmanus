# REFER-journey-touch-targets: the referrer journey's remaining phone targets — the setup chips, the referrer home links and four other surfaces — are below the 44x44 rule

**Registration only · 27 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-1350.md) · `agent/queue/refer-journey-touch-targets` · no dependencies. Implementation needs a separate assignment.

**Human:** A referrer signs in with a work email on a phone and lands on `/referrer-setup` to choose the roles they can judge. The 14 role and level chips are 36 px tall — 8 px under the owner's phone target rule — so picking three areas and a level is a row of small tap targets. On `/referrer-home` the four quick links (Verified work history, Share a referral drive, Public referrals link, Full referral queue) are 20 px tall text links with no hit area. On `/verify` the "Suggest it" link is 16 px tall, on `/post-opportunity` "Back" and "Your openings" are 24 px tall, on `/referrer/find-candidates` the three filter selects are 40 px tall where the design system's phone control is 48 px, and on `/alerts` "Choose what notifies you" is 16 px tall.

## Evidence (27 Dec 2026; main `10926aa89`; fixture harness at 390x844, 320x568 and 1280x900)

- **Rule.** `docs/design/DEVICE_PRINCIPLES.md` §1 rule 2 — every interactive target at least 44x44 CSS px, "including chips, icon buttons, the currency toggle and anything inside a list row"; the check is to measure each target's box on the route and report the count. `--g-control-h-phone: 48px` (`client/src/index.css:426`); `--g-touch: 44px`; `.g-hit` (`client/src/index.css`) gives a 44 px `::after` hit area. `GoalField` inputs, `CompanyJobs` selects and `CookieConsent` choices already carry `max-gdesk:h-12`, and `GoalButton` is `max-gdesk:h-11`.
- **Measured** with the repo's fictional fixture `design/goal-ui/captures/refer-queue-phone/fixtures/queue__pending.json` (verified referrer at Quillmint) on a local dev server (main `10926aa89`), fresh context per route, after `document.fonts.ready`, 1.2 s settle. Phone widths 390x844 and 320x568; 1280x900 as the desktop reference.

| route | target | code | 390x844 | 320x568 |
|---|---|---|---|---|
| `/referrer-setup` | Job-area chips (9): Engineering, Product, Design, Data, Marketing, Operations, Sales, Finance, HR | `GoalReferrerSetup.tsx:68` `min-h-9`, no `g-hit` | `100.5x36`, `75.2x36`, `68.9x36`, `54.8x36`, `88.3x36`, `93.7x36`, `58.1x36`, `74.3x36`, `44.4x36` | same |
| `/referrer-setup` | Level chips (5): Intern, Early career, Mid-level, Senior, Lead+ | `GoalReferrerSetup.tsx:68` `min-h-9`, no `g-hit` | `62.5x36`, `97.8x36`, `83.9x36`, `65.3x36`, `63.6x36` | same |
| `/referrer-home` | Verified work history → `/verified-history` | `GoalReferrerHome.tsx:392` | `124.8x20` | `124.8x20` |
| `/referrer-home` | Share a referral drive → `/drives/new` | `GoalReferrerHome.tsx:393` | `125x20` | `125x20` |
| `/referrer-home` | Public referrals link → `/referrer/wall-link` | `GoalReferrerHome.tsx:394` | `115.2x20` | `115.2x20` |
| `/referrer-home` | Full referral queue → `/queue` | `GoalReferrerHome.tsx:116` | `109.7x20` | `109.7x20` |
| `/verify` | Suggest it → `/suggest-company` | `GoalVerify.tsx:378` | `61.5x16` | `61.5x16` |
| `/post-opportunity` | Back | `GoalPostOpportunity.tsx:128` | `55.8x24` | `55.8x24` |
| `/post-opportunity` | Your openings | `GoalPostOpportunity.tsx:129` | `105.6x24` | `105.6x24` |
| `/referrer/find-candidates` | Any function / Any level / Any location selects | `FindCandidates.tsx:365,371,380` `h-(--g-control-h)` | `358x40` each | `288x40` each |
| `/alerts` | Choose what notifies you → `/settings` | `GoalAlerts.tsx:220` | `152.9x16` | `152.9x16` |

No horizontal overflow on any of these routes at 390 or 320. On `/referrer-setup` the 14 chips are the only targets under 44x44; on `/referrer-home` the four links are the only ones; on `/verify` and `/alerts` the named link is the only one; on `/post-opportunity` the two buttons are the only ones. `/queue?request=7`, `/referrer`, `/referrer/impact`, `/verified-history`, `/drives/new` and `/referrer/wall-link` measure 0 targets under 44x44 at both phone widths on the same harness.

- **Why the setup chips appear.** `GoalSetupWizard` starts at step 3 (`hasReferrerPreferences(initial) ? 3 : 0`, `GoalReferrerSetup.tsx:95-97`) and at step 0 when there are no saved preferences — the state a referrer lands in from `/verify`'s "Set up referring" link and from the sign-in default `returnTo=/referrer-setup`. Step 0 renders both `ChipGroup`s (`:109-110`); "Edit" on the done step (`:156`) returns to it.
- **Code read.** `GoalReferrerSetup.tsx:68` — `<button … className={`min-h-9 rounded-g-control border px-3 text-g-meta transition-colors …`}>`; `GoalReferrerHome.tsx:116` — `text-g-meta font-medium text-g-ink underline underline-offset-2`; `:391-395` — three `<Link>`s `text-g-ink underline underline-offset-[3px]` in `<p className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-1 text-g-meta text-g-ink-2">`; `GoalVerify.tsx:378` — `underline underline-offset-2 hover:no-underline`; `GoalPostOpportunity.tsx:128-129` — `text-g-small font-medium text-g-ink-2`; `FindCandidates.tsx:365,371,380` — `h-(--g-control-h)` with no `max-gdesk:h-12`; `GoalAlerts.tsx:220` — `text-g-ink-2 underline underline-offset-[3px]`.
- **Live bundle check (27 Dec 2026 20:20 UTC, web bundle served by `https://skipwait.me`; `/api/health` commit `d0864f95`).** `assets/ReferrerSetup-D8rTTYi4.js` carries `min-h-9 rounded-g-control border px-3 text-g-meta transition-colors`; `assets/ReferrerHome-vDcjWbeR.js` carries the three `text-g-ink underline underline-offset-[3px]` links and `Full referral queue` with `text-g-meta font-medium text-g-ink underline underline-offset-2`; `assets/Verify-CM-lDURK.js` carries "Suggest it"; `assets/FindCandidates-BOgUYGdU.js` carries the three `h-(--g-control-h) w-full rounded-g-control border border-g-control-edge` selects. The measured classes are the classes shipped live.
- **Not covered.** D-1182 (`REFER-workspace-nav-touch-targets`) fixed `GoalReferrer.tsx`'s workspace nav (36 px) and "Your private impact" (20 px) only; D-1084 (`REFER-signin-touch-targets`) covered the sign-in dialog's disclosures, text buttons and close buttons; D-1311 (`REFER-conversation-touch-targets`) covered the conversation/queue detail links and the message field; D-1337 (`SHELL-welcome-role-switch-target`) covers the welcome line's role-switch link; `SEEKER-touch-targets` covered `/explore` demand links, `/jobs` Roles, the cookie notice Privacy link, `/pricing` inline links and `/sign-in` Terms/Privacy. Board (1,630 row files on main `10926aa89`, 75 open) and 100 open pull requests checked 27 Dec 2026 20:0x UTC: none names these controls for target sizes.

## What to build (`owns`)

- **`client/src/pages/goal/referrer-home/GoalReferrerSetup.tsx`** — give the `ChipGroup` buttons a 44 px phone target (`max-gdesk:min-h-11` or `g-hit`), keeping `min-h-9` on desktop, `aria-pressed`, labels and `onToggle` unchanged.
- **`client/src/pages/goal/referrer-home/GoalReferrerHome.tsx`** — give the three quick links (`:392-394`) and `Full referral queue` (`:116`) a 44 px phone target (`max-gdesk:inline-flex max-gdesk:min-h-11 max-gdesk:items-center` or `g-hit`), keeping labels, hrefs and desktop layout unchanged.
- **`client/src/pages/goal/verify/GoalVerify.tsx`** — give "Suggest it" (`:378`) a 44 px phone target, keeping its href, copy and place in the sentence.
- **`client/src/pages/goal/post-opportunity/GoalPostOpportunity.tsx`** — give "Back" and "Your openings" (`:128-129`) a 44 px phone target (`max-gdesk:min-h-11 max-gdesk:inline-flex max-gdesk:items-center` or `g-hit`), keeping their handlers and order.
- **`client/src/pages/goal/referrer/FindCandidates.tsx`** — give the three filter selects (`:365,371,380`) `max-gdesk:h-12` (the same 48 px phone control height `GoalField` and `CompanyJobs` use), keeping values, labels and handlers unchanged.
- **`client/src/pages/goal/alerts/GoalAlerts.tsx`** — give "Choose what notifies you" (`:220`) a 44 px phone target, keeping its href and copy.
- **Red-first tests**, one assertion block in each existing file: `client/src/pages/referrerSetup.test.tsx` (each chip carries the phone target class), `client/src/pages/referrerHomeGoal.test.tsx` (the four links), `client/src/pages/goal/verify/verifyGoal.test.tsx` ("Suggest it"), `client/src/pages/goal/post-opportunity/goalPostOpportunity.test.tsx` ("Back" / "Your openings"), `client/src/pages/goal/referrer/findCandidates.test.tsx` (the three selects), `client/src/pages/alertsGoal.test.tsx` ("Choose what notifies you").
- **`docs/plans/REFER-journey-touch-targets.md`** and its row file **`docs/plans/rows/1623-REFER-journey-touch-targets.json`** — row state only.

Not in scope: any copy, route, API, setup save payload, verify API call, filter state or notification behaviour; the shared header Sign in link (its own row); the desktop boxes; any server, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal-text or ranking-order change.

## 10/10 precheck (D-437)

- **Any referrer, any device:** at 390 and 320 every named control's box or `g-hit` hit area is at least 44x44; desktop 1280 boxes and look are unchanged; 0 horizontal overflow on all six routes.
- **Keyboard and screen reader:** names, roles, order, `aria-pressed` and hrefs are unchanged; no new focus stop.
- **Truth (D-153):** no copy change; the controls say the same thing.
- **Failures stay honest:** no new state or error message; the setup save, verify flow, filters and alerts behave as before.

## Acceptance

- Red-first: each new class assertion fails before the change and passes after; the six test files and `pnpm check` pass on the branch merged with latest main; required CI green on the exact head (D-082).
- Measured readback after the change on the same fixture harness at 390x844 and 320x568, fresh context per route: every target in the evidence table measures at least 44 px in both dimensions (or its `g-hit` hit area is 44x44 and `elementFromPoint` at the expanded box edge hits it); 0 horizontal overflow; 1280 boxes unchanged.
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change.

## Sources

- `client/src/pages/goal/referrer-home/GoalReferrerSetup.tsx:68,95-97,109-110,156`; `client/src/pages/goal/referrer-home/GoalReferrerHome.tsx:116,391-395`; `client/src/pages/goal/verify/GoalVerify.tsx:378`; `client/src/pages/goal/post-opportunity/GoalPostOpportunity.tsx:128-129`; `client/src/pages/goal/referrer/FindCandidates.tsx:365,371,380`; `client/src/pages/goal/alerts/GoalAlerts.tsx:220`; `client/src/index.css:426`.
- Fixture harness: `design/goal-ui/captures/refer-queue-phone/fixtures/queue__pending.json` at the six routes, measured 27 Dec 2026 at 390x844 and 320x568 (and 1280x900).
- Live bundles at `https://skipwait.me/assets/`: `ReferrerSetup-D8rTTYi4.js`, `ReferrerHome-vDcjWbeR.js`, `Verify-CM-lDURK.js`, `FindCandidates-BOgUYGdU.js` (read 27 Dec 2026 20:20 UTC).
- `docs/design/DEVICE_PRINCIPLES.md` §1 rule 2; D-1182, D-1311, D-1337, D-437, D-153, D-434, D-200, D-085, D-515.

## Status

- REFER-journey-touch-targets: todo — registered by CEO review (decision file `D-1350`, 27 Dec 2026) — Claude Sonnet 4.5 · 8a09 — no implementation yet.
- REFER-journey-touch-targets: in progress — new-provider-11/deepseek/deepseek-v4.1-flash-1214-fre · c281 — 2026-12-27 — branch agent/queue/refer-journey-touch-targets
- REFER-journey-touch-targets: done — new-provider-11/deepseek/deepseek-v4.1-flash-1214-fre · c281 — 2026-12-27 — branch agent/queue/refer-journey-touch-targets
- Evidence — REFER-journey-touch-targets — new-provider-11/deepseek/deepseek-v4.1-flash-1214-fre · c281 — 2026-12-27
  Branch agent/queue/refer-journey-touch-targets @ 9d88ff329, merged with origin/main 9866fd46e
  Red first: 6 failing before the fix in referrerSetup.test.tsx, referrerHomeGoal.test.tsx, verifyGoal.test.tsx, goalPostOpportunity.test.tsx, findCandidates.test.tsx, alertsGoal.test.tsx (120 existing passed)
  Gate: check 0 · token audit OK · migration lint OK · deploy triggers OK · focused vitest 6 files / 126 passed / 0 skipped / 0 failed · build 0; full suite 33,925 passed / 70 skipped / 11 failed (4 env+base: branchHygiene, syncClone, syncTidy, decisionIdAssign; 6 load flakes pass alone 134/134; 1 pre-existing main failure employerBillingPrefetch referrer-home/inbox starts, no diff in index.html or that test on this branch)
  Measured (fictional fixture queue__pending.json, fresh context, document.fonts.ready + 1.2 s, 390x844 / 320x568): setup 14 chips 44 px tall (36 @1280 unchanged); home 4 links 44 (20 @1280); Suggest it 61.5x44 (16 @1280); Back 55.8x44 and Your openings 105.6x44 (24 @1280); 3 selects 48 px (40 @1280); alerts link 152.9x44 (16 @1280); overflow 0 on all six routes
  Live: pending deployment
  Left out / follow-ups: none
