# ASK-send-clear-of-nav: the Android send button sits under the sticky bottom nav while the composer is focused

**Registration only · 24 Dec 2026 · `todo` · Tier 2 · L6.** [D-1194](../decisions/D-1194.md) · `agent/queue/ask-send-clear-of-nav` · no dependencies. Implementation needs a separate assignment.

**Human:** On an Android phone the seeker types in the composer with the keyboard open and taps Send; the bottom third of the button shares a band with the navigation. A thumb aiming at the bottom of the button hits the nav. The core action must be fully reachable while typing.

## Reproduce the finding

24 Dec 2026, issue [#5219](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/5219): measured on a real device, Samsung Galaxy S23 Ultra, Chrome 13.0, production, page build `922ef22b4`, at the moment the send was attempted (run 51519200888):

- `scrollY=960`, layout viewport `384x692`, visual viewport `384x382` with `top=310` — the soft keyboard is open.
- focused element: the composer `textarea`.
- send button: **229x48 at y 625-673**.
- sticky bottom navigation: **y 637-693** — overlap **637-673, i.e. the button's lower 36 of 48 px**.
- `document.elementFromPoint` at the button's centre returned the button itself (paint order), but the two controls occupy the same 36 px band.

Code: the send button is rendered in `client/src/pages/explore/AskDrawer.tsx:229` in the `GoalDrawer` footer (`client/src/components/goal/GoalDrawer.tsx:51,63`); the sticky bottom nav is `client/src/components/goal/GoalShell.tsx:347-368` (`max-gdesk:sticky max-gdesk:bottom-0 max-gdesk:z-20`, `h-14`).

## Future acceptance and rollback

1. Reproduce first on a phone viewport with the keyboard open (or a measured layout test): the send button's box and the bottom nav's box must not overlap.
2. Fix the layout so the Send referral request button is clear of the sticky bottom nav while the composer is focused with the keyboard open — lift the send action clear of the nav, hide the nav while composing, or move the action keyboard-adjacent. Keep the desktop layout and the drawer's other actions unchanged.
3. Tests for the layout rule; real-device proof on BrowserStack (session id recorded) at 360/390; `pnpm check`; exact-head CI.
4. No copy, price, money, login, identity, privacy or legal-text change.

**Rollback:** revert the layout change.

## Status

- ASK-send-clear-of-nav: todo — registered by CEO review (D-1194) — DeepSeek V4.1 Flash 1214 · b1ee — 2026-12-24 — no implementation yet.
