# REFER-pending-actions-consent-band: the pending request's Accept & connect / Pass privately row does not pay the consent band, so the fixed consent card covers it on a first-visit phone

**Registration only · 27 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-1331.md) · `agent/queue/refer-pending-actions-consent-band` · no dependencies. Implementation needs a separate assignment.

**Human:** A referrer on a phone opens a pending request on `/conversation/:id` or selects one in the queue at `/queue`, with no consent choice stored on this browser session yet. The fixed consent card sits over the foot of the screen. The page's primary decision row — `Accept & connect` and `Pass privately` — sits under the card: on `/queue?request=7` at 390x844 both buttons are wholly covered (card 675-788, row 681-725), and at 320x568 on both routes the row lands wholly under the card (468-512) once it is scrolled into view. On `/conversation/601` at 390 the card covers the row's lower 19 px. The four inline decision steps and the accepted action row already pay the band (`--sw-consent-height`); the pending opener row does not.

## Evidence (27 Dec 2026; main `7832cb96f`, fixture harness 390x844 and 320x568)

- **The band and the card.** `client/src/components/CookieConsent.tsx:225` sets `--sw-consent-height` to the covered band (`window.innerHeight - box.top`); the card is `fixed ... z-[60]` (`CARD_FLOATING`, `:147`) and rendered as `role="dialog" data-cookie-consent="true"` at `:352`.
- **Siblings already pay it.** `client/src/pages/conversation/ReferrerConversation.tsx:135` — `STEP_CLASS` with `scroll-mb-[calc(0.75rem+var(--sw-consent-height,0px))] pb-[var(--sw-consent-height,0px)]` on the four inline steps (`:302`, `:319`, `:331`, `:341`); `:294` gives the accepted action row (`Mark as referred`, `Need 3 more days`, `I can’t refer this after all`) the same band (D-1304, landed).
- **The pending opener rows do not.** `ReferrerConversation.tsx:284` — `<div className="mt-3 flex flex-wrap items-center gap-2">` with `Accept & connect` (`:285`) and `Pass privately` (`:286`). `MyCompanyInbox.tsx:558` — `<div className="mt-3 flex items-center gap-1.5 max-gdesk:flex-wrap">` with `Pass privately` (`:568`) and `Accept & connect` (`:569-583`). Neither carries `scroll-mb`, `pb` or a consumer of `--sw-consent-height`.
- **Measured collision.** Fictional fixtures only (`design/goal-ui/captures/refer-queue-phone/fixtures/queue__pending.json`, `design/goal-ui/captures/conversation/fixtures/conversation__pending.json`), fresh browser context, no consent choice stored, after `document.fonts.ready`:
  - `/queue?request=7`, 390x844, scrollY 0: card `675-788`; `Pass privately` and `Accept & connect` both `681-725` (44/44 px under the card); `document.elementFromPoint` at both centres returns an element inside `[data-cookie-consent]`.
  - `/queue?request=7`, 320x568, after `scrollIntoView({ block: "nearest" })` on `Accept & connect`: button `468-512`, card `399-512` (44/44 px covered; centre hits the consent card; scrollY 323).
  - `/conversation/601`, 390x844, scrollY 0: card `675-788`; row `650-694` (19 px under). 320x568 after the same `scrollIntoView`: button `468-512`, card `399-512` (44/44 covered; centre hits the consent card; scrollY 202).
- **Not covered.** D-1304's packet explicitly lists "the pending-state opener row" as not in scope; open PR #5849 (`REFER-queue-accept-consent-band`) registers only `#queue-accept-step` (`MyCompanyInbox.tsx:591`, `mt-4 scroll-mb-3`); open PR #6012 (`NO-SHOW-call-ui`) edits the accepted conversation; no row, packet or open pull request names the pending opener row's consent band (checked 27 Dec 2026 17:45 IST on main `7832cb96f`).

## What to build (`owns`)

- **`client/src/pages/conversation/ReferrerConversation.tsx`** — give the pending opener row at `:284` the consent-band treatment the inline steps use (`scroll-mb-[calc(0.75rem+var(--sw-consent-height,0px))] pb-[var(--sw-consent-height,0px)]` beside its `mt-3`, or an equivalent that keeps the row above the fixed card when it is brought into view). Keep every label, handler, focus move and `aria-*` attribute.
- **`client/src/pages/MyCompanyInbox.tsx`** — give the queue decision row at `:558` the same band treatment. Do not touch `#queue-accept-step` (`:591`), which open PR #5849 owns.
- **`client/src/pages/conversation/ReferrerConversation.rules.test.tsx`** (red first) — a pending request renders the `Accept & connect` row's container with both band classes (as the suite already pins the accept step's `STEP_CLASS`).
- **`client/src/pages/myCompanyInbox.acceptStep.test.tsx`** (red first) — the queue decision row's container carries both band classes beside the existing two-step accept assertions.
- **`docs/plans/REFER-pending-actions-consent-band.md`** and its row file **`docs/plans/rows/1618-REFER-pending-actions-consent-band.json`** — row state only.

Shared files: `ReferrerConversation.tsx` is touched by open PR #6012 (`NO-SHOW-call-ui`, accepted state) and `MyCompanyInbox.tsx` by open PR #5849 (`REFER-queue-accept-consent-band`, `#queue-accept-step`). Merge current main and keep both changes.

Not in scope: the consent card or its measurement; the four inline decision steps; the accepted action row; `#queue-accept-step` (open PR #5849); the device harness or its cleanup; any flow, wording, API, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change.

## 10/10 precheck (D-437)

- **Any referrer, any device:** on a phone with no consent choice stored, the pending `Accept & connect` and `Pass privately` row on `/conversation/:id` and `/queue` clears the fixed card when brought into view and is tappable; with a choice stored the page is unchanged; desktop is unchanged.
- **Keyboard and screen reader:** the row's labels, order, focus and `aria-*` attributes add no stop and no name; the new padding and scroll margin add no control.
- **Truth (D-153):** no copy change.
- **Failures stay honest:** no new state; the card stays dismissible exactly as before.

## Acceptance

- Red-first: the two new class assertions fail before the change and pass after; `pnpm vitest run client/src/pages/conversation/ReferrerConversation.rules.test.tsx client/src/pages/myCompanyInbox.acceptStep.test.tsx` and `pnpm check` pass on the branch merged with latest main; required CI green on the exact head (D-082).
- Measured readback after the change (fixture harness at 390x844 and 320x568, fresh context, no consent choice stored): at 390 the `/queue?request=7` decision row clears the card (`elementFromPoint` at `Accept & connect` and `Pass privately` centres returns the button, no overlap); at 320 after `scrollIntoView({ block: "nearest" })` on `Accept & connect` on both `/queue?request=7` and `/conversation/601` the row clears the card; desktop 1280 layout unchanged; no horizontal overflow.
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change.

## Sources

- `client/src/pages/conversation/ReferrerConversation.tsx:135,284,285,286,294,302,319,331,341`; `client/src/pages/MyCompanyInbox.tsx:558,568,569-583,591`; `client/src/components/CookieConsent.tsx:147,225,352`.
- Fixture harness: `design/goal-ui/captures/refer-queue-phone/fixtures/queue__pending.json`, `design/goal-ui/captures/conversation/fixtures/conversation__pending.json`; measured 27 Dec 2026 at 390x844 and 320x568.
- D-1304 (`REFER-accepted-actions-consent-band`), D-1309 (open PR #5849, `REFER-queue-accept-consent-band`), D-1311, D-1303, D-437, D-153, D-434, D-200, D-085, D-515.

## Status

- REFER-pending-actions-consent-band: todo — registered by CEO review (decision file `D-1331`, 27 Dec 2026) — new-provider-10/deepseek/deepseek-v4.1-flash-1214-fre · 6082 — no implementation yet.
- REFER-pending-actions-consent-band: in progress — new-provider-13/deepseek/deepseek-v4.1-flash-1214-fre · bc8f — 2026-12-27 — branch agent/queue/refer-pending-actions-consent-band.
- REFER-pending-actions-consent-band: done — b6c923cba — new-provider-13/deepseek/deepseek-v4.1-flash-1214-fre · bc8f — 2026-12-27 — branch agent/queue/refer-pending-actions-consent-band (merged with main 5915e94d9 at 9521c7deb): the pending opener row in client/src/pages/conversation/ReferrerConversation.tsx and the queue decision row in client/src/pages/MyCompanyInbox.tsx now carry the consent-band classes (`scroll-mb-[calc(0.75rem+var(--sw-consent-height,0px))] pb-[var(--sw-consent-height,0px)]` beside mt-3), and the two buttons in each row also carry the scroll margin so the fixed card on a first-visit phone leaves Accept & connect and Pass privately tappable when the row or a button is brought into view; labels, handlers, focus moves and aria-* unchanged. Red-first: the two new assertions in client/src/pages/conversation/ReferrerConversation.rules.test.tsx and client/src/pages/myCompanyInbox.acceptStep.test.tsx failed on the old classNames and pass; both files 24/24, pnpm check pass on the merged branch. Fixture harness (Vite dev 48749 + Playwright, fictional fixtures, fresh context, no consent choice stored): at 390 after scrollIntoView({block:'nearest'}) on Accept & connect, /queue?request=7 accept 562.5-606.5 and card top 675 (elementFromPoint at both button centres returns the button) and /conversation/601 accept 563-607 vs card 675; at 320 /queue accept 286.5-330.5 vs card 399 and /conversation accept 287-331 vs card 399 (centres return the button); 1280 buttons at the unchanged y (512.5-552.5 queue; 582-618 conversation), horizontal overflow 0 everywhere. No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change.
