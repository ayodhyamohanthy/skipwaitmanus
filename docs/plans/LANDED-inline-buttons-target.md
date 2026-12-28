# LANDED-inline-buttons-target: the /landed inline text controls are 16-20 px tall on a phone

**Registration only · 28 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-4500.md) · `agent/queue/landed-inline-buttons-target` · no dependencies. Implementation needs a separate assignment.

**Human:** A seeker on a phone opens `/landed` to thank a referrer and decide whether to pass it on. The thank-you step's **Skip** and the pay-it-forward step's **Maybe later** and **Back to skipwait.me** are 16-20 px-tall inline text controls, under the owner's 44x44 phone target rule, while the primary GoalButtons on the same steps meet it.

## Evidence (28 Dec 2026, origin/main `5e68cae51`; local Vite dev server from main, mocked API, 390x844 and 1280x900; code read)

- **The rule.** `docs/design/DEVICE_PRINCIPLES.md` §1 rule 2 (lines 31-33): every interactive target at least 44x44 CSS px, checked by measuring each target's box on the route.
- **The three controls.** `client/src/pages/goal/seeker-small/GoalLanded.tsx:117` renders the thank-you step's "Skip" as `<button type="button" className="text-g-meta text-g-ink-2 underline underline-offset-[3px] hover:text-g-ink" onClick={() => setStep(2)}>Skip</button>`; `:126` renders the pay-it-forward step's "Maybe later" as `<button type="button" className="text-g-meta text-g-ink-2 underline underline-offset-[3px] hover:text-g-ink" disabled={send.isPending} onClick={() => choose("later")}>Maybe later</button>`; `:129` renders its "Back to skipwait.me" as `<Link href="/explore" className="text-g-meta text-g-ink-2 underline underline-offset-[3px] hover:text-g-ink">Back to skipwait.me</Link>`. None carries `g-hit`, `min-h-11` or any `max-gdesk:` sizing.
- **Measured on the probe** (local Vite dev server from main, mocked `/api`: `auth.me` signed-in seeker; `/api/company-referrals/mine` one closed request; `/api/landed/journey` `{ state: { referralRequestId: 12, thankYouMessage: "Thanks.", shareOnWall: true, payForward: null, delivered: true } }`; clicked "Thank your referrer", measured "Skip", clicked "Skip" to the pay-it-forward step, measured "Maybe later" and "Back to skipwait.me"):
  - 390x844: "Skip" measures **26.3x20**, "Maybe later" **71.3x20**, "Back to skipwait.me" **120.3x16**, each with `::after` content `none`;
  - 1280x900: "Skip" **26.3x20**, "Maybe later" **71.3x20**, "Back to skipwait.me" **120.3x16** (the desktop boxes must stay unchanged by `max-gdesk:` classes or `g-hit`).
- **Not covered** (28 Dec 2026, origin/main `5e68cae51`; `docs/plans/rows/`, `docs/decisions/` and the files of the open pull requests checked): no row, packet, decision or open pull request names these three controls for target sizes; `ALERTS-inline-buttons-target` (D-3501), `SEEKER-touch-targets` (D-1193), `EXPLORE-results-touch-targets` (D-1368), `SEEKER-request-inline-touch-targets` (D-1422) and `REFER-journey-touch-targets` (D-1350) are other surfaces; the one open pull request touching `GoalLanded.tsx` (#4200, draft `agent/queue/payforward-ui-release`) edits step 3 only (the verify link and "Close my other referral requests", plus a `PayForwardInsiderCard`), not these three controls.

## What to build (`owns`)

`client/src/pages/goal/seeker-small/GoalLanded.tsx`, `client/src/pages/goal/seeker-small/landedGoal.test.tsx`, `client/src/pages/landed.test.tsx`, this packet and its row file.

- Give the three inline text controls in `GoalLanded.tsx` (`:117` "Skip", `:126` "Maybe later", `:129` "Back to skipwait.me") a 44 px phone hit area (`g-hit`, the same mechanism D-1368 used on the sibling `/explore` links and D-3501 used on `/alerts`, or `max-gdesk:inline-flex max-gdesk:min-h-11 max-gdesk:items-center`), keeping labels, handlers, surrounding copy and the desktop boxes unchanged.
- Red-first tests in `client/src/pages/goal/seeker-small/landedGoal.test.tsx` and/or `client/src/pages/landed.test.tsx`: the thank-you step's "Skip" button, the pay-it-forward step's "Maybe later" button and its "Back to skipwait.me" link carry the phone hit-area class (fails before); keep the existing landed cases green.
- **Coordination:** open PR #4200 (draft) edits `GoalLanded.tsx` step 3 (the verify link and "Close my other referral requests") and adds `PayForwardInsiderCard`; it does not touch the three controls, so whoever lands second merges current main and keeps both. Do not edit `client/src/lib/referrerSignIn.ts`, `GoalVerify.tsx` or the server.
- **Not in scope:** no change to the server, API shape, copy, routes, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal text or ranking order; no desktop layout change.

## 10/10 precheck (D-437)

- **Truth (D-153):** no copy changes; the controls simply gain the phone hit expansion the sibling controls already have.
- **Any entry path and account:** the thank-you step and the pay-it-forward step on 390, 320 and 1280; the desktop boxes stay unchanged.
- **Accessibility and phone rules:** each of the three controls measures at least 44 px tall on a phone after the change, with the same label, role and handler.
- **Privacy:** no new link, parameter or read.

## Acceptance

- Red-first tests in `client/src/pages/goal/seeker-small/landedGoal.test.tsx` and/or `client/src/pages/landed.test.tsx` fail before (the controls have no phone hit-area class) and pass after; the suites stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, focused vitest on the file, `pnpm build` and required CI on the exact head pass (D-082).
- Local fixture probe at 390x844 shows each named control at least 44 px tall (box or `g-hit`); a 1280x900 capture shows the desktop layout unchanged (D-547).
- No server, API, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal-text or ranking-order change.

## Sources

- Local Vite dev server probe 28 Dec 2026 at 390x844 and 1280x900 on origin/main `5e68cae51` (mocked API): `/landed` thank-you step and pay-it-forward step.
- Code on main `5e68cae51`: `client/src/pages/goal/seeker-small/GoalLanded.tsx:117,126,129`; `docs/design/DEVICE_PRINCIPLES.md` §1 rule 2.
- D-3501, D-1350, D-1368, D-1193, D-1422, D-437, D-153, D-434, D-200, D-085, D-515.

## Status

- LANDED-inline-buttons-target: registered — DeepSeek V4.1 Flash · d834 — 2026-12-28 — branch docs/ceo-review-landed-inline-buttons-target-20261228
