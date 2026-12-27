---
id: D-PENDING
date: 2026-12-27
status: active
affects: REFER-conversation-touch-targets
---
**Register `REFER-conversation-touch-targets`: the referrer conversation and queue detail's inline links and the conversation message field are below the owner's 44x44 phone target rule — measured on the repo's own fixture harness at 390x844 and 320x568, Official job posting is 137.4x20, the resume link 146.2x16, Report or block 97.2x16 at 320 (two 16px fragments at 390), Share proof 74x16, the queue Job posting link 230.6x16, the pinned-work title 240.9x20 and the message field 263x40 — give each link a 44px phone hit box and the message field `max-gdesk:h-12`, with no desktop change (DEVICE_PRINCIPLES §1 rule 2, D-437, D-153, D-434, D-200, D-085; changeable; rated 6/10).**

CEO review under D-085, D-515 (stand-in, referrer journey focus), D-437, D-434 and D-200. Register [REFER-conversation-touch-targets](../plans/REFER-conversation-touch-targets.md) only. Registration is not a release or a change in authority.

## (1) Evidence, 27 Dec 2026 (main `461f8e71e`; the three source files unchanged since the measured `4a6bd0d27`)

- **Measured boxes.** The repo's fixture-based Playwright harness rendered the signed-in referrer pages from current main with fictional API fixtures (no real person, company or file) at 390x844 and 320x568 after fonts loaded:
  - `/queue?request=7` (`design/goal-ui/captures/refer-queue-phone/fixtures/queue__pending.json`): `client/src/pages/MyCompanyInbox.tsx:616` "Job posting" anchor `careers.quillmint.example/jobs/4482` is **230.6x16** at 390 (y864) and **230.6x16** at 320 (y1034), class `ml-2 text-g-ink underline underline-offset-2`; `client/src/components/referrer-review/VouchEvidence.tsx:102` pinned-work anchor `Checkout reconciliation case study` is **240.9x20** at 390 (y1247) and **236.4x20** at 320 (y1477), class `block truncate text-g-label ...`.
  - `/conversation/601` (`design/goal-ui/captures/conversation/fixtures/conversation__pending.json`): `client/src/pages/conversation/ReferrerConversation.tsx:259` "Official job posting" anchor is **137.4x20** at 390 (y216) and 320 (y252), class `inline-flex items-center gap-1 underline underline-offset-2`; `:472` "Report or block" link is **97.2x16** at 320 (y1248) and two 16px fragments at 390 (43x16 at y1140, 51x16 at y1160; union box 305.2x36).
  - `/conversation/601` accepted (`conversation__referrer-accepted.json`) adds `:419` resume attachment anchor `Asha_Rao_Resume.pdf` **146.2x16** at 390 (y1032) and 320 (y1052); `:454` message input **263x40** at 390 (y1416) and **193x40** at 320 (y1460) (class `h-10`, while `GoalTextInput` is `max-gdesk:h-12` at `client/src/components/goal/GoalField.tsx:55`); `:473` "Share proof" link **74x16** at 390 (y1610) and 320 (y1654).
- **Rule.** `docs/design/DEVICE_PRINCIPLES.md` §1 rule 2 requires every interactive target to be at least 44x44 CSS px, checked by measuring each target's box on the route. None of these anchors carries `g-hit`, `min-h-11` or padding that meets the rule; the anchor boxes are 16-20px tall and the message field is 40px.
- **Claimed review already passes.** `/referrer?request=9` (`design/goal-ui/captures/refer-review-phone/fixtures/claimed-review__pending.json`): its job link row carries `rounded-g-control border ... p-3` and measures 44px tall; the vouch radios' 16x16 inputs sit inside `min-h-11` labels (`client/src/components/referrer/VouchChoice.tsx:27`) and the ethics label carries `min-h-11 py-2` (`client/src/components/referrer/ClaimedReview.tsx:92`). The only other under-44 target there is the shell's "Go to asking" link 92.5x18 (`client/src/components/goal/SignedInWelcome.tsx:57-63`), out of scope here.
- **No row or open PR covers it.** Board (1,594 rows on `461f8e71e`) and open pull requests checked 27 Dec 2026 06:45Z: `REFER-accept-ethics-target` (D-1303) owns the ethics labels at `ReferrerConversation.tsx:306` and `MyCompanyInbox.tsx:597`, and open PR #5849 (`REFER-queue-accept-consent-band`) owns the `#queue-accept-step` container at `MyCompanyInbox.tsx:576` — different lines and elements; no row, packet, decision or PR names these links or the message field.

## (2) Ruling

Register Tier 2 row `REFER-conversation-touch-targets` — lane `refer-conversation-touch-targets`, branch `agent/queue/refer-conversation-touch-targets`, packet `docs/plans/REFER-conversation-touch-targets.md`, task row `docs/plans/tasks/1491-REFER-conversation-touch-targets.json`, `syncedTo: D-1295`, `dependsOn: []`, owns `client/src/pages/conversation/ReferrerConversation.tsx`, `client/src/pages/MyCompanyInbox.tsx`, `client/src/components/referrer-review/VouchEvidence.tsx`, `client/src/pages/conversation/ReferrerConversation.rules.test.tsx`, `client/src/pages/myCompanyInbox.acceptStep.test.tsx`, `client/src/components/referrer-review/vouchEvidence.test.tsx`, the packet, the task row and `docs/plans/assignments.json`.

- **Fix per packet.** Give each link a 44px phone hit box (`max-gdesk:min-h-11` with matching alignment, or `.g-hit`) and the message input `max-gdesk:h-12`, keeping desktop boxes, copy, hrefs, states and behaviour unchanged. Red-first tests pin the phone classes in the three named test files.
- **Precedent.** `REFER-signin-touch-targets`, `REFER-workspace-nav-touch-targets`, `REFER-password-form-touch-targets`, `ASK-touch-targets`, `EXPLORE-company-touch-targets`, `PUBLIC-chrome-touch-targets` and `SEEKER-touch-targets` all register and fix the same `DEVICE_PRINCIPLES §1 rule 2` class.
- **No product, server, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change.**

## (3) Why 6/10, and the case against

Seven measured misses sit on the referrer's core review loop — the role link a referrer opens to check the job, the resume file they open after accepting, and the message field they use to reply — rather than on a corner surface. The fix is class-only and test-pinned, with an existing 44px mechanism and sibling components already at 44px (`GoalButton`, `GoalTextInput` at `max-gdesk:h-12`, `ClaimedReview`'s job row).

**Strongest counterargument:** the anchors are 16-20px tall but their text is wide (74-241px), so most taps still land, and the message input's 40px sits inside a 56px bordered row. Answer: the owner's rule is a per-target box measurement (`44x44 CSS px`) and the repo has registered the same shortfall repeatedly, including a 138x20 link and a 350x20 link; the row is rated 6 rather than higher because no user is fully blocked, only under the rule.

## Out of scope

No change to the referral flow, wording, validation, API, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal text or ranking order; no change to `ClaimedReview`, `VouchChoice`, the accept steps' labels (D-1303), the queue accept step container (#5849) or the signed-in shell's "Go to asking" link.
