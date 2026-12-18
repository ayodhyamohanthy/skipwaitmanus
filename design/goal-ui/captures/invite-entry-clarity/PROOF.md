# INVITE-entry-clarity — `/r/:token` offline guidance and one Remote fact (2026-12-18)

Task `INVITE-entry-clarity` (QUALITY-ten.md, D-528), branch `agent/queue/invite-entry-clarity`,
session `new-provider-14/deepseek/deepseek-v4.1-flash-1214-fre · 517f` (took over from
`DeepSeek V4.1 Flash · 03e5`; implementation commit `b2ee4d906`).

## What changed

- `client/src/pages/AskInviteLink.tsx`
  - The page reads the browser's connectivity (`online`/`offline` events), matching the global banner.
    When opening the referral request fails while offline, the alert says “You’re offline. Reconnect
    to open this referral request, then try again.” and the **Try again** button is hidden until the
    reader is back online. The online failure keeps its retryable line.
  - When taking the referral request fails offline, the claim alert says “You’re offline. Reconnect,
    then take this referral request again.”
  - Permanent link states (`used`, `expired`, `revoked`, `closed`, `unavailable`) stay permanent:
    no reconnect wording and no retry button, even while offline.
  - Work mode and location are rendered through `publicFactsOf`: identical facts (case-insensitive,
    trimmed) show once (`Remote`), differing facts keep both (`Hybrid · Mumbai`).
- `client/src/pages/AskInviteLink.test.tsx`: six red-first cases cover the offline load failure and
  recovery, the online failure staying distinct, a permanent expired state while offline, the
  offline claim failure and retry, and the duplicate-fact dedupe (same fact once; both facts when
  they differ). The file now passes 24 tests.

## Verification

- `LANG=en_US.UTF-8 pnpm vitest run client/src/pages/AskInviteLink.test.tsx`: **24 tests pass**.
- `pnpm check`: clean.
- `VITE_BYOR_LINK=true pnpm build`: clean.
- Captures: `node design/goal-ui/captures/invite-entry-clarity/capture.mjs http://127.0.0.1:4173`
  against the production `dist/public` build served locally (throwaway static server, not
  committed), with fictional fixture responses (`Acme`, `Product Designer`, `Remote`). Every view
  asserts 0 px horizontal overflow and 0 page errors, then saves a full-page PNG. Data:
  `receipt.json`.

| State | Width | What it proves | Capture |
| --- | --- | --- | --- |
| fresh | 1280 | Shows `Design · Remote` once, never `Remote · Remote` | `fresh-1280.png` |
| fresh | 390 | Same single fact at phone width | `fresh-390.png` |
| offline | 1280 | Offline alert tells the reader to reconnect; no “in a moment”; no Try again button | `offline-1280.png` |
| offline | 390 | Same reconnect guidance on phone | `offline-390.png` |
| expired-offline | 1280 | Permanent expired state copy; no reconnect advice, alert or retry | `expired-offline-1280.png` |
| expired-offline | 390 | Same permanent state on phone | `expired-offline-390.png` |

The global offline banner (“You’re offline. Showing saved info.”) stays as today; the page’s own
alert is the reconnect guidance captured above. No sign-in, privacy, money, legal-text or API
contract change.
