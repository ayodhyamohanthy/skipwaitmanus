# REFER-queue-accept-consent-band: the referral queue's accept step does not pay the consent band, so a first-visit phone can have its checkbox under the consent card

**Registration only · 27 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-PENDING-refer-queue-accept-consent-band.md) · `agent/queue/refer-queue-accept-consent-band` · no dependencies. Implementation needs a separate assignment.

**Human:** A first-time referrer on a phone opens the referral queue at `/queue`, taps "Accept & connect", and the accept step opens under the buttons. A consent choice has not been stored on this session, so the fixed consent card sits over the foot of the screen, and the accept step's acknowledgement checkbox (and the Accept button beneath it) can be behind the card — visible, enabled, and not tappable until the bar is noticed and dismissed. The conversation page (`/conversation/:id`) had the same defect in #5814 and was fixed on 26 Dec (`23b54ae2a`); the queue's identical step was not.

## Evidence (27 Dec 2026; main `b8f87761a`, code read)

- **The conversation fix is on main and covers one surface.** `client/src/pages/conversation/ReferrerConversation.tsx:135` — `const STEP_CLASS = "mt-4 scroll-mb-[calc(0.75rem+var(--sw-consent-height,0px))] pb-[var(--sw-consent-height,0px)]";` used by all four inline decision steps (accept, marked-as-referred, extend, step-back) at `:300`, `:317`, `:329`, `:339`. Commit `23b54ae2a` (26 Dec 2026, "fix(referrer): pay the consent band under the accept step so its controls clear the card") added it with a test in `client/src/pages/conversation/ReferrerConversation.rules.test.tsx` ("pays the consent band under the accept step so its controls clear the card").
- **The card publishes the band and only two files consume it.** `client/src/components/CookieConsent.tsx:186` sets `--sw-consent-height` to the covered band (viewport height minus the sheet's top, measured again on resizes and DOM moves). `grep -rn "sw-consent-height" client/src` finds only `client/src/pages/jobs/JobsResultsDetail.tsx:80` and `client/src/pages/conversation/ReferrerConversation.tsx:135`.
- **The queue's accept step is the same step with no band.** `client/src/pages/MyCompanyInbox.tsx:576` — `<div id="queue-accept-step" ref={stepRef} className="mt-4 scroll-mb-3" role="group" aria-label="Accept this request">`; the acknowledgement checkbox and the process line are inside it (`:580-585`). `scroll-mb-3` is 12 px, and nothing there pays `--sw-consent-height`. The step opens inline on "Accept & connect" (`onAcceptOpen(true)`, `:558`), and the opening effect (`:505-510`) focuses the first control and calls `stepRef.current?.scrollIntoView?.({ block: "nearest" })`; `block: "nearest"` stops as soon as the element's box is in the viewport, which includes the band the fixed card covers. That is the same collision #5814 measured on the conversation page (Playwright's actionability check timed out after 45 s with "subtree intercepts pointer events" naming the `data-cookie-consent` dialog).
- **`/queue` is a phone surface.** `GoalDetailPane` receives `phoneBack` and `phonePosition` from `MyCompanyInbox.tsx:534-535`, and the decision buttons carry phone rules (`max-gdesk:flex-1`, `max-gdesk:flex-wrap`) at `:543-560`. The consent card is mounted globally (`client/src/App.tsx:434`) and, on phone goal shells, `GoalShell.tsx:389` renders `data-goal-bottom-bar`, which lifts the card above the nav (`CARD_FLOATING` `max-gdesk:[body:has([data-goal-bottom-bar)_&]:bottom-14`) while the published band still includes the area up to the card's top.
- **The queue's accept-step tests have no consent-band assertion.** `client/src/pages/myCompanyInbox.acceptStep.test.tsx` pins the two-step accept flow (`A` opens the step, `Accept` commits only after the box is ticked) and asserts no class on `#queue-accept-step`.

**Not covered:** the board (1,585+ rows on main `b8f87761a`), decisions and open pull requests checked 27 Dec 2026: `#5814` appears in no row; no row names the queue accept step's consent band; open pull request #5739 (`PERF-phone-budget-2500-next`) is the only open PR touching `MyCompanyInbox.tsx`, and its diff there is route-asset/font work with no consent or accept-step change; the last main commit to `MyCompanyInbox.tsx` is `b1328b62c` (25 Dec 2026, route-chunk split).

## What to build (`owns`)

- **`client/src/pages/MyCompanyInbox.tsx`**: give `#queue-accept-step` the consent-band classes the conversation page uses beside its existing `mt-4` — `scroll-mb-[calc(0.75rem+var(--sw-consent-height,0px))] pb-[var(--sw-consent-height,0px)]` — so the focus scroll leaves its controls above the fixed card and the step's own box pays the band. Keep the flow, copy, focus move and behaviour unchanged.
- **`client/src/pages/myCompanyInbox.acceptStep.test.tsx`** (red first): opening the accept step renders the `group` named "Accept this request" whose `className` carries both `pb-[var(--sw-consent-height,0px)]` and `scroll-mb-[calc(0.75rem+var(--sw-consent-height,0px))]`.
- **`docs/plans/REFER-queue-accept-consent-band.md`**, **`docs/plans/tasks/1485-REFER-queue-accept-consent-band.json`**, **`docs/plans/assignments.json`** — row state only.

Not in scope: the conversation page, the consent card, the job page dock, the accept API or payload, layout beyond the step's band, copy, data source, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal text or ranking order.

## 10/10 precheck (D-437)

- **Any referrer, any device:** on a phone with no consent choice stored, `/queue` → "Accept & connect" → the acknowledgement checkbox and Accept button sit above the fixed consent card and are tappable; with a choice already stored the page is unchanged.
- **Keyboard and screen reader:** the focus move to the first control still lands inside the step, and the scroll margin leaves that control above the card.
- **Truth (D-153):** no copy change; the step says the same thing.
- **Failures stay honest:** no new state; the card remains dismissible exactly as before.

## Acceptance

- Red-first `client/src/pages/myCompanyInbox.acceptStep.test.tsx` fails before the change and passes after; `pnpm vitest run client/src/pages/myCompanyInbox.acceptStep.test.tsx client/src/pages/myCompanyInbox.goalReview.test.tsx` and `pnpm check` pass on the branch merged with latest main; required CI green on the exact head (D-082).
- Live/device readback after release: on a fresh session (no consent choice stored) at 390, open `/queue` as the referrer, tap "Accept & connect", and the checkbox is tappable without dismissing the card; the device lane's accept step passes without clearing the bar first.
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change.

## Sources

- Issue [#5814](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/5814); commit `23b54ae2a`; `client/src/pages/conversation/ReferrerConversation.tsx:135`; `client/src/pages/conversation/ReferrerConversation.rules.test.tsx`; `client/src/components/CookieConsent.tsx:186`; `client/src/pages/jobs/JobsResultsDetail.tsx:80`; `client/src/pages/MyCompanyInbox.tsx:505-510,534-535,543-560,576-585`; `client/src/pages/myCompanyInbox.acceptStep.test.tsx`; `client/src/App.tsx:434`; `client/src/components/goal/GoalShell.tsx:389`.
- D-437, D-153, D-434, D-200, D-085.

## Status

- REFER-queue-accept-consent-band: todo — registered by CEO review (27 Dec 2026); no build yet.
