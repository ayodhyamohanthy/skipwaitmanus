---
id: D-PENDING
date: 2026-12-27
status: active
affects: REFER-accept-ethics-target
---
**Register `REFER-accept-ethics-target`: the official-process confirmation line in the two referral accept steps is 40px tall at phone widths where it wraps to two lines (390x664 measured), below the owner's 44x44 phone target rule, while the claimed review's identical line already carries `min-h-11 py-2` — give both labels the 44px phone hit box with no desktop change (DEVICE_PRINCIPLES §1 rule 2, D-437, D-153, D-434, D-200, D-085; changeable; rated 5/10).**

CEO review under D-085, D-515 (stand-in, referrer journey focus), D-437, D-434 and D-200. Register [REFER-accept-ethics-target](../plans/REFER-accept-ethics-target.md) only. Registration is not a release or a change in authority.

## (1) Evidence, 27 Dec 2026 (main `6667aec93`; live web `91dc60d58d`)

- **The two accept-step labels.** `client/src/pages/conversation/ReferrerConversation.tsx:306` (`#conversation-accept-step`) and `client/src/pages/MyCompanyInbox.tsx:597` (`#queue-accept-step`) render the official-process sentence as `<label className="mt-3 flex items-start gap-3 text-g-meta text-g-ink">` around a `size-4` checkbox. Neither has `min-h-11`, padding or `g-hit`.
- **The measured box.** `client/src/index.css:382`: `--text-g-meta: 13px; --text-g-meta--line-height: 20px`. On the production-build capture `design/goal-ui/captures/firstvisit-accept-confirm/after-accept-step-390x664.png` (390 wide, accept step open from `/queue`) the sentence wraps to two lines at y 506-517 and 526-537 — a 20px line pitch, 40px label box, under the 44px rule. At 320 the same sentence wraps to three lines (60px) and passes; the miss is the two-line phone widths from about 360 to 430 for a short company name.
- **Sibling surfaces already carry 44px.** `client/src/components/referrer/ClaimedReview.tsx:92` uses the same sentence with `min-h-11 items-start py-2`; `VouchChoice` radios use `min-h-11` (`client/src/components/referrer/VouchChoice.tsx:27`); `GoalButton` is `h-11` on phone (`client/src/components/goal/GoalButton.tsx:54`). The two accept steps are the outliers.
- **No row or open PR covers it.** Board (1,588 rows on `6667aec93`) and open pull requests checked 27 Dec 2026: open PR #5849 (`REFER-queue-accept-consent-band`) covers the fixed consent card over the queue accept step, a different property of the same step and container; no row, packet or PR names this label.

## (2) Ruling

Register Tier 2 row `REFER-accept-ethics-target` — lane `refer-accept-ethics-target`, branch `agent/queue/refer-accept-ethics-target`, packet `docs/plans/REFER-accept-ethics-target.md`, task row `docs/plans/tasks/1487-REFER-accept-ethics-target.json`, `syncedTo: D-1295`, `dependsOn: []`, owns `client/src/pages/conversation/ReferrerConversation.tsx`, `client/src/pages/MyCompanyInbox.tsx`, `client/src/pages/conversation/ReferrerConversation.rules.test.tsx`, `client/src/pages/myCompanyInbox.acceptStep.test.tsx`, the packet, the task row and `docs/plans/assignments.json`.

- **Fix per packet.** Give the ethics label in both accept steps a 44px phone hit box (`max-gdesk:min-h-11` or `.g-hit`, the same 44px mechanism the accepted touch-target rows use), keeping the label text, the checkbox, the spacing above and the desktop box unchanged. Red-first tests in the two named test files pin the 44px class so the two accept steps match the claimed review's label and the owner's rule.
- **Precedent.** `REFER-workspace-nav-touch-targets` (D-1182), `ASK-touch-targets` (D-1183), `EXPLORE-company-touch-targets` (D-1184), `PUBLIC-chrome-touch-targets`, `SEEKER-touch-targets` and `REFER-password-form-touch-targets` all register and fix the same `DEVICE_PRINCIPLES §1 rule 2` class.
- **No product, server, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change.**

## (3) Why 5/10, and the case against

The rule is exact and the fix is three classes and two tests; the same sentence is already 44px on the claimed review, so this closes an inconsistency on the last gate before Accept. It is rated 5, not higher: the box is 40px rather than collapsed, so most taps still land, and only two-line phone widths measure the miss (320 passes at three lines).

**Strongest counterargument:** the checkbox is `size-4` and the label is wide, so the effective target is close to 44px and a lane's time may be better spent elsewhere. Answer: the owner's rule is a box measurement (`44x44 CSS px`, checked per target) and the repo has repeatedly registered exactly this shortfall; the fix is smaller than the review that found it. It overlaps open PR #5849 only in `MyCompanyInbox.tsx` (the step container class there, the label class here); either order merges main.

## Out of scope

No change to the accept flow, wording, validation, API, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal text or ranking order; no change to `ClaimedReview`, `VouchChoice` or the pass dialogs.
