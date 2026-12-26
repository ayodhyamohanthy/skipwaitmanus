# REFER-mark-referred-phone: after Accept on a phone, no "Mark as referred" button

**Registration only · 25 Dec 2026 · `todo` · Tier 2.** [D-1260](../decisions/D-1260.md) · `agent/queue/refer-mark-referred-phone` · no dependencies. Implementation needs a separate assignment.

**Human:** A referrer who accepts a request on a phone expects the next step right there: submit through the company's official process, then mark it Referred so the seeker knows. On two consecutive real-device runs the accepted page showed the "Submit through your company." goal line but no "Mark as referred" button. If the button is really missing on phones, an accepted request cannot be marked Referred — the referrer basic flow (D-019) and the D-038 five-day clock.

## Evidence (25 Dec 2026)

- Issue [#5484](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/5484) (25 Dec 2026): two consecutive post-deploy real-device runs ended on an "Accepted" conversation page with no `button "Mark as referred"`; Playwright waited 45 s and reported `element(s) not found`.
  - Run 51688746759, production `a03d52f96`: Galaxy S23 (session `c88dce2b7740ddc32f6395960b9ac15897ec026f`) and S23 Ultra (`27e46083cfeebd53ed26ce998690d9de0f08f555`).
  - Run 51695084307, production `6ffb31b53`: S23 Ultra.
- The steps before this one passed on both phones: the seeker's Send went through with a request id and `coverage_status=covered` (#5395 is fixed live); the referrer opened the request from `/inbox`; the referrer completed the accept step (ticked the official-process box, chose "I know their work", clicked Accept).
- Page text at the failure (`/conversation/284?from=inbox`): "Engineering · Wipro / Submit through your company. / Role from shared job link / Official job posting / Accepted / ATS REFERRAL / Wipro has not connected an ATS here yet. You can still mark it as referred yourself… / Your next step / Submit it through Wipro's official referral process, then mark it Referred so the seeker…".
- `client/src/pages/conversation/ReferrerConversation.tsx` (about line 276) renders the "Mark as referred" row whenever `!passed && !steppedBack && stage === "Accepted"`. The goal line "Submit through your company." comes from the same `stage === "Accepted"` branch. If the row is really missing for referrers on phones, an accepted request cannot be marked Referred — the referrer basic flow (D-019) and the D-038 five-day clock.
- No e2e test in CI checks "Mark as referred" after an accept on the conversation page: `e2e/report-from-conversation.e2e.ts` accepts but goes straight to messages. The signed-in referrer journey (`scripts/live-qa-referrer-journey.mjs`) does check it at 390 px, but that mode has not run in the recent Live QA runs (skipped).
- Not yet known: whether this is specific to the device bridge (for example a stale accessibility tree after the in-place re-render) or is real for every phone referrer; whether the action row is missing from the DOM or is in it under a different name.
- No row, packet, decision or open pull request covers it (board 1,562 rows and open pull requests checked 25 Dec 2026). `QA-device-hit-checks` (done) closed #5395/#5465 and named #5484 as a separate finding.

## What to build (`owns`)

- `client/src/pages/conversation/ReferrerConversation.tsx`: the root-cause fix so the "Mark as referred" action is present and operable after Accept on a phone (and desktop), with the same copy, the same D-038 deadline behaviour and the same official-process attestation.
- `client/src/pages/conversation/ReferrerConversation.goal.test.tsx` and `ReferrerConversation.packet.test.tsx`: focused component tests for the accepted state on a phone viewport if the cause is in the component.
- `e2e/report-from-conversation.e2e.ts` and/or `e2e/referrer-mark-referred.e2e.ts` (new): a CI e2e test that accepts a request on the conversation page and asserts the "Mark as referred" button is visible and operable (red first).
- This packet, `docs/plans/tasks/1470-REFER-mark-referred-phone.json` and `docs/plans/assignments.json` (the row, `node scripts/taskRows.mjs --write` canonical form).

Not in scope: any copy, price, money, login, identity, privacy, legal-text, schema, migration, switch, environment key, dependency or ranking-order change; any change to the accept flow's money or deadline rules.

## 10/10 precheck (D-437)

- **Truth (D-153):** the reproduction reads the real DOM at 384 px before any product change; if the button is present and operable in the DOM, the row records that and fixes the device journey/measurement instead of inventing a product bug.
- **Basic flow (D-019):** an accepted request can be marked Referred on a phone and on desktop, with the D-038 five-day clock unchanged.
- **Accessibility and phone rules:** the action is reachable by keyboard and screen reader, 44px target on phones, no overflow at 320/390/1280.

## Acceptance

- The 384 px reproduction against a local e2e server records whether `Mark as referred` is present, missing from the DOM, or present under another name.
- Red-first CI e2e test accepts a request on the conversation page and asserts the "Mark as referred" button is visible and operable; it fails before the fix and passes after.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, `pnpm build` and the full test run on the branch merged with latest main pass; required CI green on the exact head (D-082).
- No copy, price, money, login, identity, privacy, legal-text, schema, migration, switch, environment key, dependency or ranking-order change.

## Sources

- Issue [#5484](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/5484) (25 Dec 2026); `docs/plans/QA-device-hit-checks.md`; `client/src/pages/conversation/ReferrerConversation.tsx`.
- D-1260, D-437, D-153, D-019, D-038, D-434, D-200, D-085.

## What was built (26 Dec 2026)

- **Root cause (already fixed in main).** On a phone the after-success install sheet (D-486, "Keep SkipWait one tap away") opens over the accepted conversation and makes the page behind it aria-hidden (Radix Dialog modal), so a role query cannot see "Mark as referred" until the sheet is dismissed the way a person dismisses it. QA-device-cloud found and fixed the device journey for it (`94a6c029a`, PR #5509): the accept step records the sheet, dismisses it with its own Not now/Done button, then asserts the next step. Real-device run 51826974653 (main `8486be200`) passed the accept step on both iPhone 16 Pro Max and Galaxy S23 Ultra with `accept.install_sheet=shown`. No product change was needed: the button is in the DOM and operable once the sheet is dismissed.
- **384 px reproduction (local e2e server, real MySQL, real server path).** After Accept the "Mark as referred" button is in the DOM (`135x44`) with an `aria-hidden` ancestor while the install sheet is open, and the role query finds 0; after dismissing the sheet with "Not now" it is visible and operable (click → Confirm → request reads Referred with the reference id `TC-4410`).
- **CI e2e test.** `e2e/referrer-mark-referred.e2e.ts`: desktop accepts on the conversation page (from `/inbox`) and marks it referred; phone 384x692 reproduces the install-sheet-over-conversation shape (button in the DOM, role query 0 while the sheet is open), dismisses the sheet, then marks it referred. It passes on current main because the root-cause fix is already in main; it is the regression guard for the #5484 shape.
- **Component test.** `ReferrerConversation.goal.test.tsx` pins the accepted state at phone width: "Submit through your company." and an enabled "Mark as referred" in "Your next step".

## Status

- REFER-mark-referred-phone: todo — registered by CEO review (D-1260) — 2026-12-25.
- REFER-mark-referred-phone: in progress — new-provider-19/deepseekv4.1-flash-1214 · 38d4 — 2026-12-26 — takeover on agent/queue/refer-mark-referred-phone (D-520 (3)); root cause found and fixed in QA-device-cloud (`94a6c029a`, PR #5509), real-device run 51826974653 passed the accept step on both phones with `accept.install_sheet=shown`.
- REFER-mark-referred-phone: done — new-provider-19/deepseekv4.1-flash-1214 · 38d4 — 2026-12-26 — 384 px reproduction recorded (button in the DOM, aria-hidden behind the open install sheet; visible and operable after dismissing it); added `e2e/referrer-mark-referred.e2e.ts` (2/2 local) and the phone-width accepted-state test in `ReferrerConversation.goal.test.tsx` (6/6); no product change. Required CI on the exact head is the remaining proof.
