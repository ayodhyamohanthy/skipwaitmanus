# ASK-keyboard-send-clearance: the Android send button sits under the sticky bottom nav while the keyboard is open

| Field | Value |
|---|---|
| Task / tier | `ASK-keyboard-send-clearance` / Tier 2 |
| Lane / branch | `ask-keyboard-send-clearance` / `agent/queue/ask-keyboard-send-clearance-20261224` |
| Packet | `docs/plans/ASK-keyboard-send-clearance.md` |
| Checked | main `4ac884ba9`, D-1246 |
| Depends on | `QA-device-hit-checks` |
| Issue | [#5219](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/5219) |

## Why

On Android, with the ask composer focused, the **"Send referral request" button's lower 36 of 48 px sit under the sticky bottom navigation**. A thumb aiming at the bottom of the button — where a thumb goes — hits the navigation instead. Measured on a real Samsung Galaxy S23 Ultra, Chrome 13.0, production build `922ef22b4` (run 51519200888):

- `scrollY=960`, layout viewport `384x692`, visual viewport `384x382` with `top=310` — the soft keyboard is open.
- focused element: the composer `textarea`.
- send button: **229x48 at y 625-673**.
- sticky bottom navigation: **y 637-693** — overlap **637-673**, the button's lower 36 of 48 px.

The send action is the product's core action. The same overlap must be checked on the sign-in form and on any other screen with a sticky bottom nav and a keyboard-open action; the issue notes the sign-in click timed out on the same device before it was worked around by submitting with Enter.

## What to build (`owns`)

1. **Clear the keyboard-open action.** While the soft keyboard is open on a phone (the visual viewport is shorter than the layout viewport, or the composer field is focused), the sticky bottom navigation must not overlap the composer's send action: either hide the bottom nav while the keyboard is open, or lift the composer/send action clear of it. Keep the bottom nav on every other phone screen and keep the desktop layout unchanged.
2. **Check the sign-in form and any other sticky-bottom-nav + keyboard-open action** for the same overlap.
3. **Red-first tests** in `client/src/components/goal/goalShell.focusClearance.test.tsx` and `client/src/pages/ask.test.tsx` (and `client/src/pages/GoalSignIn.test.tsx` if the sign-in form changes): the keyboard-open state hides or clears the bar; the bar stays when the keyboard is closed; the send action is clear of the bar.
4. **Real-device proof** on BrowserStack (Galaxy S23 Ultra, Chrome) at 360 and 390: the send button's full height is clear of the bottom nav with the keyboard open, and the sign-in form's action is clear too. Record the session id in the packet Status.
5. **Packet Status** and the row's `status`/`done — <sha>` line.

No copy, price, money, login, identity, privacy, legal-text, schema, migration, switch, environment key or dependency change.

Owns: `client/src/components/goal/GoalShell.tsx`, `client/src/pages/Ask.tsx`, `client/src/pages/explore/AskDrawer.tsx`, `client/src/components/goal/GoalDrawer.tsx`, `client/src/index.css`, `client/src/components/goal/goalShell.focusClearance.test.tsx`, `client/src/pages/ask.test.tsx`, `client/src/pages/GoalSignIn.test.tsx`, `design/goal-ui/captures/ask-keyboard-send-clearance/`, `docs/plans/ASK-keyboard-send-clearance.md`, `docs/plans/tasks/1430-ASK-keyboard-send-clearance.json`, `docs/plans/assignments.json`.

## 10/10 precheck (D-437)

- **A person on Android with the keyboard open:** the send button's full height is clear of the bottom nav and a thumb can tap it; the sign-in form's action is clear too.
- **Truth:** the bottom nav stays on every other phone screen; the desktop layout is unchanged; no copy changes.
- **Failure stays honest:** the keyboard-open detection fails safe (the bar stays when the viewport is unknown), and the real-device proof records the before/after boxes.
- **No new cost or risk:** a layout/clearance change in the shell and composer; no new dependency, service or key.

## Acceptance

- Red-first tests fail before the change and pass after; `pnpm check` passes.
- Real-device BrowserStack proof at 360 and 390 shows the send button clear of the bottom nav with the keyboard open (session id in the packet Status).
- Required CI green on the exact head (D-082); after deploy, a matching live QA/device run shows no overlap; the QA filer closes #5219 on that pass (D-409).

## Sources

- Issue [#5219](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/5219); run 51519200888; production build `922ef22b4`.
- Code read main `a9e91d0e1`: `client/src/components/goal/GoalShell.tsx:348`; `client/src/pages/Ask.tsx:224`; `client/src/pages/explore/AskDrawer.tsx:229`; `client/src/components/goal/GoalDrawer.tsx:51`; `client/src/components/goal/goalShell.focusClearance.test.tsx`.
- D-1199, D-1193, D-437, D-434, D-200, D-085.

## Status

- ASK-keyboard-send-clearance: done — e663c1655 — Kimi k3.1 pro · 4000 — 2026-12-25 — branch agent/queue/ask-keyboard-send-clearance-20261224 — the accepted build (PR #5337, merge e663c1655, live since 435bda8ee) hides the phone bottom bar while the soft keyboard is open; the remaining real-device leg is met on production builds that carry it. Run 51688746759 (page build a03d52f96): Galaxy S23 session c88dce2b7740ddc32f6395960b9ac15897ec026f at 360x649 and Galaxy S23 Ultra session 27e46083cfeebd53ed26ce998690d9de0f08f555 at 384x692 — keyboard open, ask.send_keyboard_open.box 131,581 213x48 / 139,625 229x48, bottom_bar=none, centre_hit=the control itself, clear=yes; keyboard closed, the bar returns (0,593 360x56 / 0,637 384x56) and clear stays yes. Run 51741083507 (build 80b579d9c): S23 Ultra session 827445c361b600444aad0e48c69a70694494d28e passed the seeker journey with the same reading. /sign-in renders no bottom bar (GoalSignIn.test.tsx). Focused tests 3 files / 42 pass. #5219 closes by the QA filer on this pass (D-409).
- ASK-keyboard-send-clearance: in progress — Kimi k3.1 pro · 4000 — 2026-12-25 — branch agent/queue/ask-keyboard-send-clearance-20261224
- ASK-keyboard-send-clearance: in review — Claude Code · db76 (took over the quiet claim of DeepSeek V4.1 Flash 1214 · 31bd, whose build `e8ff26027` this keeps) — 2026-12-24 — branch agent/queue/ask-keyboard-send-clearance.
  - **The change.** `GoalShell` hides the phone bottom bar while the soft keyboard is open: phone width, and the visual viewport more than 120 px shorter than the layout viewport. It fails safe, keeping the bar when the viewport is unknown or the keyboard is closed. Desktop is unchanged. `/sign-in` renders no bottom bar, so its action cannot be covered; `GoalSignIn.test.tsx` pins that.
  - **Tests.** Red first: with `GoalShell.tsx` from main, the two new keyboard tests fail (2 of 42). With the change, 42 pass. This takeover fixed the tests' Set iteration for `pnpm check` and wrote the issue number without `#` so the design-token audit does not read it as a colour. `pnpm check` and the token audit pass.
  - **Remaining.** After deploy, the real-device run on the Galaxy S23 Ultra (360 and 390, keyboard open) with session ids recorded here, then the #5219 closure on that pass. `workflow_dispatch` `ref` changes only the test code, and pages are always production, so this cannot be proven on a device before merge.
- 24 Dec 2026, verification re-sync (D-986, Claude Code · db76): **the row stays open**.
  - **Merged and deployed.** PR #5337 merged as `e663c1655`. Live web has carried it since `435bda8ee`.
  - **Device run 51667704590** (page build `d906cf400`, BrowserStack session `07a64630d460bb3a6079a68e4529e85c5287ea59`, Samsung Galaxy S23 Ultra) failed at `send-ask`. The click timed out because Playwright's hit check found `<p>` elements inside the sheet's own scrolling body. It did not find the bottom navigation that #5219 measured.
  - **Why that proves nothing.** That body is `overflow-y: auto` and cannot paint over the footer, and #5395 reproduces the same message locally with a scaled, panned visual viewport and nothing over the button. So the run proves neither the overlap nor its absence. It recorded no layout boxes at Send.
  - **Remaining leg, unchanged.** A device run that records the Send button's layout box and passes an `elementFromPoint` centre check on the S23 with the keyboard open, then the #5219 closure.
  - **Waits on `QA-device-hit-checks`** (D-1238), which builds that check in `e2e/devices/journeys.ts`, outside this row's `owns`. The row moves to the fresh carrier `agent/queue/ask-keyboard-send-clearance-20261224` with `dependsOn: ["QA-device-hit-checks"]` (D-1209).
- 24 Dec 2026: re-synced to D-1199 (new-provider-18/deepseekv4.1-flash-1214 · edfb): D-1199 is the CEO review that registered `ASK-keyboard-send-clearance` and this packet, and the packet matches it (same measurements, `owns`, acceptance and no runtime change); no newer decision changes the row. `syncedTo: D-1199`.
- 25 Dec 2026: re-synced to D-1246 (Kimi k3.1 pro · 6381): read D-1200 to D-1246; D-1209/D-1238 are already reflected in the row and this packet (fresh carrier `agent/queue/ask-keyboard-send-clearance-20261224`, `dependsOn: ["QA-device-hit-checks"]`, device centre check on the S23), D-1230 and D-1232 share `client/src/pages/Ask.tsx` (D-1230 also `client/src/pages/explore/AskDrawer.tsx`) under the shared-file rule, and D-1244's `/ask` consent mount does not change the keyboard-clearance rule; the remaining device leg is still unverified and no code changes. `syncedTo: D-1246`.
