---
id: D-PENDING
date: 2026-12-27
status: active
affects: REFER-queue-accept-consent-band
---
**Register `REFER-queue-accept-consent-band`: the `/queue` accept step (`#queue-accept-step` in `MyCompanyInbox.tsx`) still carries `scroll-mb-3` only and does not pay the consent band `--sw-consent-height`, while the sibling conversation fix (`23b54ae2a`, #5814) pays it on all four inline decision steps in `ReferrerConversation` — so on a first-visit phone the fixed consent card can cover the queue accept checkbox the same way (changeable; rated 7/10).**

CEO review under D-085, D-515 (stand-in, referrer journey focus), D-200, D-434, D-437 and D-153. Registers [REFER-queue-accept-consent-band](../plans/REFER-queue-accept-consent-band.md) only. Registration is not a release or a change in authority.

## (1) Evidence, 27 Dec 2026 (main `b8f87761a`, code read)

- Issue [#5814](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/5814) (26 Dec 2026, real-device lane on a Galaxy S23 Ultra) recorded that with no consent choice stored the fixed consent card (`data-cookie-consent`, `z-[60]`, bottom-anchored) covered the accept step's acknowledgement checkbox on `/conversation/:id`: visible, enabled, stable, and not tappable after 45 s because the card's subtree intercepted pointer events.
- The conversation fix `23b54ae2a` (26 Dec 2026, on main) gave `ReferrerConversation.tsx:135` the shared class `STEP_CLASS = "mt-4 scroll-mb-[calc(0.75rem+var(--sw-consent-height,0px))] pb-[var(--sw-consent-height,0px)]"` for all four inline decision steps (accept, referred, extend, step-back), pinned in `client/src/pages/conversation/ReferrerConversation.rules.test.tsx`.
- `CookieConsent.tsx:186` publishes the covered band as `--sw-consent-height` on every phone (the sheet is fixed at the viewport bottom by `CARD_FLOATING`, lifted above the app nav). Only two files consume it: `client/src/pages/jobs/JobsResultsDetail.tsx:80` and `client/src/pages/conversation/ReferrerConversation.tsx:135` (`grep -rn "sw-consent-height" client/src`).
- The other accept step was not changed: `client/src/pages/MyCompanyInbox.tsx:576` renders `<div id="queue-accept-step" ref={stepRef} className="mt-4 scroll-mb-3" role="group" aria-label="Accept this request">`. `scroll-mb-3` is 12 px and no padding consumes `--sw-consent-height`. The queue opens the step inline under the decision buttons (`dockPlacement="start"`) and calls `stepRef.current?.scrollIntoView?.({ block: "nearest" })` at `:508`, which stops as soon as the element is in the viewport — including under the fixed card, the situation #5814 measured on the conversation step.
- `/queue` is a phone surface: `MyCompanyInbox.tsx:534-535` passes `phoneBack` and `phonePosition` to `GoalDetailPane`, and the decision row carries phone rules at `:543-560` (`max-gdesk:flex-1`, the sub-bar position). The consent card is mounted globally in `App.tsx:434`, and `GoalShell` renders `data-goal-bottom-bar` on phones, which lifts the card above the nav while still covering the band it publishes.
- `client/src/pages/myCompanyInbox.acceptStep.test.tsx` pins the two-step accept flow and has no consent-band assertion.

**Not covered:** checked 27 Dec 2026 on main `b8f87761a`: `#5814` appears in no row in `docs/plans/assignments.json`; no row names the queue's consent band; open pull request #5739 (`PERF-phone-budget-2500-next`) is the only open PR touching `MyCompanyInbox.tsx` and its diff there is route-asset/font work with no consent or accept-step change; the last main commit to `MyCompanyInbox.tsx` is `b1328b62c` (25 Dec 2026, route-chunk split).

## (2) Ruling

Register Tier 2 row `REFER-queue-accept-consent-band` (lane `refer-queue-accept-consent-band`, branch `agent/queue/refer-queue-accept-consent-band`, packet `docs/plans/REFER-queue-accept-consent-band.md`, `syncedTo: D-1291`, dependsOn none, owns `client/src/pages/MyCompanyInbox.tsx`, `client/src/pages/myCompanyInbox.acceptStep.test.tsx`, the packet, its task row file `docs/plans/tasks/1485-REFER-queue-accept-consent-band.json` and `docs/plans/assignments.json`):

- Give `#queue-accept-step` the same consent-band classes the conversation page uses: `scroll-mb-[calc(0.75rem+var(--sw-consent-height,0px))] pb-[var(--sw-consent-height,0px)]` beside its existing `mt-4`, so both the focus scroll (`scrollIntoView({ block: "nearest" })`) and the step's own box clear the fixed card.
- Red-first test in `client/src/pages/myCompanyInbox.acceptStep.test.tsx`: opening the accept step renders a group whose `className` carries both `pb-[var(--sw-consent-height,0px)]` and `scroll-mb-[calc(0.75rem+var(--sw-consent-height,0px))]`.
- No change to the accept flow, copy, data, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal text or ranking order.

## (3) Why 7/10, and the case against

The accept decision is the referrer loop's core moment; #5814 showed a first-time phone referrer can have the acknowledgement checkbox behind the fixed consent card, and the fix landed on the conversation page only. `/queue` renders the same accept step (`Accept & connect` → `#queue-accept-step` with the same checkbox and process line) with the same fixed card mounted globally, so the identical collision survives one route over. **Strongest counterargument:** the device lane's tested path goes `/inbox` → `/conversation/:id`, so `/queue` may be a less-travelled phone surface, and the card is dismissible (not a dead end). Rated 7 not higher because it is one missing class pair on one element and the conversation fix already proved the remedy.

Affects tasks: REFER-queue-accept-consent-band
