# FIRSTVISIT-accept-confirm: accepting from the referral queue

These captures come from production builds served as static files, with every `/api` call answered by fictional
fixtures in the test browser (company "Quillmint", no real person). A signed-in referrer session exists only in
the pipeline (D-373 (3)), so nothing here was run against https://skipwait.me.

**Before** (`before-queue-request-1280x800.png`): the queue code on main `6f634b6e5`, 1280×800, one pending request
open and read. Two runs, same result: **one press of A** posted one decision,
`{"decision":"approved","ethicsConfirmed":true}`, and the page went to `/conversation/41`. No confirm step was
shown, and the official-process confirmation the server requires was sent without being asked. The keyboard line
said "A accept and connect".

**After** (`after-*.png`): this branch, same fixtures.

| Window | Opening the step | Step on screen (top to bottom) | Until the line is ticked | Tick, then the step's Accept |
|---|---|---|---|---|
| 1280×800 | A, A again, then Enter: step open, **0 decisions** | 664 to 788 of 800 | Accept unavailable, with its reason | Space, Tab, Tab, Enter: **1 decision**, with the confirmation, then `/conversation/41` |
| 390×664 | a tap on Accept & connect: step open, 0 decisions | 444 to 596 (tab bar at 608) | Accept unavailable | 1 decision, then the conversation |
| 320×568 | a tap: step open, 0 decisions | 308 to 500 (tab bar at 512) | Accept unavailable | 1 decision, then the conversation |

Also passing at all three sizes (15 of 15 checks): focus lands on the tick when the step opens; Escape (or Cancel on
a phone) closes it with nothing decided and focus back on Accept & connect; the opener stays the page's one black
commit; no sideways scroll; no page errors.

The step is the conversation page's own (`client/src/pages/conversation/ReferrerConversation.tsx`): the same
question, sentence, official-process line and controls, so accepting asks the same thing wherever it starts.

Regressions: `client/src/pages/myCompanyInbox.acceptStep.test.tsx` (8 tests) and the updated one-step pins in
`myCompanyInbox.goalReview.test.tsx` and `myCompanyInbox.pendingStates.test.tsx`. The four end-to-end journeys that
accepted from `/queue` (`e2e/queue-attestation`, `mobile-v2-release`, `mobile-app-shell-release`,
`report-from-conversation`) go through the step; they need MySQL, so CI's e2e job is their proof, not this folder.

Unverified here: a real signed-in session, a real device and a screen reader.
