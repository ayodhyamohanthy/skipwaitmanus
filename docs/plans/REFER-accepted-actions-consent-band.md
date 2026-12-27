# REFER-accepted-actions-consent-band: the accepted conversation's action row does not pay the consent band, so the fixed card covers `Mark as referred` and `I can’t refer this after all` on a first-visit phone

**Registration only · 27 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-PENDING-ceo-review-refer-accepted-actions-consent-band-20261227.md) · `agent/queue/refer-accepted-actions-consent-band` · no dependencies. Implementation needs a separate assignment.

**Human:** A referrer on a phone accepts a request, then comes back to the conversation (or opens the accepted request from a link) with no consent choice stored on that browser session. The consent card is pinned to the bottom of the screen. The page's next-step action row sits below the referral packet, and when it is brought into view its buttons — `Mark as referred`, `Need 3 more days`, `I can’t refer this after all` — land under the card: visible, enabled, and not tappable until the card is dismissed or the page scrolled further. The accept step above it was fixed for this on 26 Dec (`23b54ae2a`, #5814); this accepted action row was not.

## Evidence (27 Dec 2026; main `a40070b1b`, code read; device run logs read)

- **The accept step pays the band; the action row does not.** `client/src/pages/conversation/ReferrerConversation.tsx:135` — `const STEP_CLASS = "mt-4 scroll-mb-[calc(0.75rem+var(--sw-consent-height,0px))] pb-[var(--sw-consent-height,0px)]";` is used by the four inline steps at `:300`, `:317`, `:329`, `:339`. The accepted action row at `:292` is `<div className="mt-3 flex flex-wrap items-center gap-2">` holding the three buttons at `:293-295`; it has no `scroll-mb`, no `pb` and no consumer of `--sw-consent-height`. The pending-state opener row at `:284` is the same shape.
- **The band and the pinned card.** `client/src/components/CookieConsent.tsx:186` sets `--sw-consent-height` to the covered band (`window.innerHeight - box.top`); on a phone the card does not yield (`:218-221`, `CONSENT-visible`), and `CARD_FLOATING` (`:124`) is `fixed … bottom-0 … z-[60]` lifted above the goal bottom bar. The rendered dialog is `role="dialog" data-cookie-consent="true" aria-label="Cookie choices"` (`:313`). `git grep sw-consent-height client/src` finds only `client/src/pages/jobs/JobsResultsDetail.tsx:80` and `ReferrerConversation.tsx:135` as consumers.
- **The real-device lane measures the collision every run.** `e2e/devices/journeys.ts:622-629` cleans up a passed journey through the UI: when the journey accepted, it signs the referrer in again (which clears cookies and localStorage, so the consent choice is gone), opens `/conversation/${requestId}` and clicks `/I can.t refer this after all/` (`:625`) to reach the step-back group. In run [52063857041](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/52063857041) (`live-qa-devices-live`, head `2e58da743`):
  - **Android, 05:51:44Z:** `device run: the on-screen cleanup failed (locator.click: Timeout 45000ms exceeded. - waiting for getByRole('button', { name: /I can.t refer this after all/ }) - locator resolved to <button …> - … - <div class="mt-4 flex flex-wrap justify-end gap-2 max-gdesk:mt-2">…</div> from <div role="dialog" data-cookie-consent="true" aria-label="Cookie choices" data-cookie-place="default" …> …`; the retries report `element is not stable` and `element is outside of the viewport`, and the request is undone through the API (`request 466 undone through the same routes`).
  - **iOS, 05:46:17Z:** `device run: the on-screen cleanup failed (locator.click: … No elements found for selector: internal:role=button[name=/I can.t refer this after all/]); request 465 undone through the same routes`.
  - **Every recorded run today shows the same cleanup failure:** run 52062848305 (iOS 05:33:24Z), 52060635350 (iOS 05:17:57Z; Android 05:23:23Z timeout), 52055918968 (Android 04:24:17Z), 52049318795 (iOS 03:19:49Z; Android 03:25:17Z). The journey test passes (✓ 1 on both devices) because the accept step clears the card; only the accepted action row the cleanup clicks still collides.
- **No coverage.** Checked 27 Dec 2026 on main `a40070b1b` and open pull requests: open PR #5849 (`REFER-queue-accept-consent-band`) registers `/queue`'s `#queue-accept-step` (`client/src/pages/MyCompanyInbox.tsx:591`); open PR #5893 (`REFER-accept-ethics-target`) registers the phone hit box of the ethics label in both accept steps; open PR #5799 (`agent/queue/qa-device-radio-probe`) adds `dismissCookieConsent` before the accept step in the journey only, not the cleanup or the accepted row. No row or packet names the accepted action row's consent band or the cleanup's consent collision.

## What to build (`owns`)

- **`client/src/pages/conversation/ReferrerConversation.tsx`** — give the accepted action row (`:292`, the div holding `Mark as referred`, `Need 3 more days` and `I can’t refer this after all`) the consent-band treatment the four inline steps use (`scroll-mb-[calc(0.75rem+var(--sw-consent-height,0px))] pb-[var(--sw-consent-height,0px)]` beside its `mt-3`, or an equivalent that keeps the row's buttons above the fixed card when scrolled into view). Keep every flow, click, focus, `aria-expanded`/`aria-controls`, disabled reason and word unchanged; the pending-state opener row (`:284`), the inline steps and the packet stay as they are.
- **`client/src/pages/conversation/ReferrerConversation.rules.test.tsx`** (red first) — an accepted request (`status: "approved"`, `referrerId` set, `role: "referrer-claimed"`) renders the `Mark as referred` button row whose container carries both band classes, beside the existing accept-step band assertion at `:101-103`.
- **`docs/plans/REFER-accepted-actions-consent-band.md`**, **`docs/plans/tasks/1491-REFER-accepted-actions-consent-band.json`**, **`docs/plans/assignments.json`** — row state only.

Not in scope: the consent card or its measurement, the four inline decision steps, the pending-state opener row, the `/queue` accept step (open PR #5849), the device harness or its cleanup (`e2e/devices/journeys.ts`, open PR #5799), the accept/step-back flow, API, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal text or ranking order.

## 10/10 precheck (D-437)

- **Any referrer, any device:** on a phone with no consent choice stored, the accepted row's three buttons clear the fixed card when scrolled into view and are tappable; with a choice stored the page is unchanged. Desktop is unchanged.
- **Keyboard and screen reader:** the row's labels, focus order and `aria-*` attributes are unchanged; the new padding and scroll margin add no control name and no focus stop.
- **Truth (D-153):** no copy change; the buttons say the same thing.
- **Failures stay honest:** no new state; the card remains dismissible exactly as before.

## Acceptance

- Red-first `client/src/pages/conversation/ReferrerConversation.rules.test.tsx` fails before the class change and passes after; `pnpm vitest run client/src/pages/conversation/ReferrerConversation.rules.test.tsx client/src/pages/referralConversation.test.tsx` and `pnpm check` pass on the branch merged with latest main; required CI green on the exact head (D-082).
- Live/device readback after release: in a fresh session (no consent choice stored) at 390, the accepted conversation at `/conversation/:id` shows the action row's buttons above the fixed card when scrolled into view; the real-device lane's step-back cleanup clicks `I can’t refer this after all` and reaches the step-back group with no `on-screen cleanup failed` line and no API fallback.
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change.

## Sources

- `client/src/pages/conversation/ReferrerConversation.tsx:135,284,292-295,300,317,329,339`; `client/src/pages/conversation/ReferrerConversation.rules.test.tsx:101-103`; `client/src/components/CookieConsent.tsx:124,186,218-221,313`; `client/src/pages/jobs/JobsResultsDetail.tsx:80`; `client/src/pages/MyCompanyInbox.tsx:591`; `e2e/devices/journeys.ts:622-629`.
- Run [52063857041](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/52063857041) (Android 05:51:44Z, iOS 05:46:17Z), 52062848305, 52060635350, 52055918968, 52049318795; issue [#5814](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/5814); commit `23b54ae2a`; open PRs #5849, #5893, #5799.
- D-437, D-153, D-434, D-200, D-085, D-515.

## Status

- REFER-accepted-actions-consent-band: in progress — new-provider-13/deepseek/deepseek-v4.1-flash-1214-fre · dc26 — 2026-12-27 — branch agent/queue/refer-accepted-actions-consent-band
