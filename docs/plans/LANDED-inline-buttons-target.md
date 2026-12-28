# LANDED-inline-buttons-target: the /landed inline controls are 16-20 px tall on a phone

**Registration only · 28 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-4200.md) · `agent/queue/landed-inline-buttons-target` · no dependencies. Implementation needs a separate assignment.

**Human:** A seeker on a phone finishes the `/landed` close-the-loop journey after a referrer marks the referral hired. The thank-you step's opt-out **Skip**, the pay-it-forward step's decline **Maybe later**, and its exit **Back to skipwait.me** are 16-20 px tall inline text controls, under the owner's 44x44 phone target rule, while the primary buttons on the same screens already meet 44 px.

## Evidence (28 Dec 2026, origin/main `00a16a17f`; local Vite dev server from main, mocked API, 390x844 and 1280x900; code read)

- **The rule.** `docs/design/DEVICE_PRINCIPLES.md` §1 rule 2 (lines 31-33): every interactive target at least 44x44 CSS px, checked by measuring each target's box on the route.
- **The three controls.** `client/src/pages/goal/seeker-small/GoalLanded.tsx:117` renders the thank-you step's "Skip" as `<button type="button" className="text-g-meta text-g-ink-2 underline underline-offset-[3px] hover:text-g-ink" onClick={() => setStep(2)}>Skip</button>`; `:126` renders the pay-it-forward step's "Maybe later" as the same `<button type="button" className="text-g-meta text-g-ink-2 underline underline-offset-[3px] hover:text-g-ink" …>Maybe later</button>`; `:129` renders "Back to skipwait.me" as `<Link href="/explore" className="text-g-meta text-g-ink-2 underline underline-offset-[3px] hover:text-g-ink">Back to skipwait.me</Link>` inside a `<p className="mt-3">`. None carries `g-hit`, `min-h-11` or any `max-gdesk:` sizing.
- **Measured on the probe** (local Vite dev server from main, mocked `/api`: `auth.me` signed-in seeker `{ id: 7, name: "Ada Byron", email: "ada@fixture.example", role: "user" }`; `/api/company-referrals/mine` one closed hire `{ id: 901, status: "closed", referrerId: 31, referrerName: "Asha Rao", title: "Frontend Engineer", companyName: "Quillmint", companyDomain: "quillmint.ai" }`; the thank-you step opened by clicking "Thank your referrer", the pay-it-forward step by clicking "Skip"):
  - 390x844: "Skip" measures **27.5x20**, "Maybe later" **74.2x20**, "Back to skipwait.me" **126.1x16** (all 13px/20px text); the sibling primaries measure 44 px tall on the same screens ("Thank your referrer" **163.7x44**, "Yes, I will pay it forward" **192.7x44**);
  - 1280x900: "Skip" **27.5x20**, "Maybe later" **74.2x20**, "Back to skipwait.me" **126.1x16** (the desktop boxes must stay unchanged by `max-gdesk:` classes or `g-hit`).
- **Not covered** (28 Dec 2026, origin/main `00a16a17f`; `docs/plans/rows/`, `docs/decisions/` and the files of the open pull requests checked): no row, packet, decision or open pull request names these three controls for target sizes; `PAYFORWARD-ui-release` (D-476, todo) and `REFER-verify-page-links-return` (D-3100, todo) share `GoalLanded.tsx` for unrelated work (the pay-it-forward card, and the `/verify` link's `returnTo` at `:138`), and neither names target sizes; the only open pull request touching `GoalLanded.tsx` is draft #4200 (`agent/queue/payforward-ui-release`, D-476), which mounts the Pay-It-Forward card and does not name these target sizes; `SEEKER-touch-targets` (D-1193), `EXPLORE-results-touch-targets` (D-1368) and `SEEKER-request-inline-touch-targets` (D-1422) are other surfaces; `ALERTS-inline-buttons-target` (D-3501) is `/alerts`.

## What to build (`owns`)

`client/src/pages/goal/seeker-small/GoalLanded.tsx`, `client/src/pages/goal/seeker-small/landedGoal.test.tsx`, `client/src/pages/landed.test.tsx`, this packet and its row file.

- Give the three inline controls in `GoalLanded.tsx` (`:117` "Skip", `:126` "Maybe later", `:129` "Back to skipwait.me") a 44 px phone hit area (`g-hit`, the same mechanism D-1368 used on the sibling `/explore` links and D-3501 used on `/alerts`, or `max-gdesk:inline-flex max-gdesk:min-h-11 max-gdesk:items-center`), keeping labels, handlers, surrounding copy and the desktop boxes unchanged.
- Red-first tests in `client/src/pages/goal/seeker-small/landedGoal.test.tsx` (and `client/src/pages/landed.test.tsx` where it pins the same steps): the "Skip" button, the "Maybe later" button and the "Back to skipwait.me" link carry the phone hit-area class (fails before); keep the existing landed cases green.
- **Not in scope:** no change to the server, API shape, copy, routes, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal text or ranking order; no desktop layout change.

## 10/10 precheck (D-437)

- **Truth (D-153):** no copy changes; the controls simply gain the phone hit expansion the primary buttons already have.
- **Any entry path and account:** the thank-you, pay-it-forward and closing steps of `/landed` on 390, 320 and 1280; the desktop boxes stay unchanged.
- **Accessibility and phone rules:** each of the three controls measures at least 44 px tall on a phone after the change, with the same label, role and handler.
- **Privacy:** no new link, parameter or read.

## Acceptance

- Red-first tests in `client/src/pages/goal/seeker-small/landedGoal.test.tsx` fail before (the controls have no phone hit-area class) and pass after; the suite stays green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, focused vitest on the file, `pnpm build` and required CI on the exact head pass (D-082).
- Local fixture probe at 390x844 shows each named control at least 44 px tall (box or `g-hit`); a 1280x900 capture shows the desktop layout unchanged (D-547).
- No server, API, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal-text or ranking-order change.

## Sources

- Local Vite dev server probe 28 Dec 2026 at 390x844 and 1280x900 on origin/main `00a16a17f` (mocked API): `/landed` thank-you step and pay-it-forward step for one closed hire.
- Code on main `a503a7541`: `client/src/pages/goal/seeker-small/GoalLanded.tsx:117,126,129`; `docs/design/DEVICE_PRINCIPLES.md` §1 rule 2.
- D-1350, D-1368, D-1193, D-1422, D-437, D-153, D-434, D-200, D-085, D-515.

## Status

- LANDED-inline-buttons-target: registered — DeepSeek V4.1 Flash 1214 · 31d5 — 2026-12-28 — branch docs/ceo-review-landed-inline-targets-20261228
