# QA-device-hit-checks: the real-device lane's Android Send and iPhone referrer steps fail on the instrument, not the page

| Field | Value |
|---|---|
| Task / tier | `QA-device-hit-checks` / Tier 2 |
| Lane / branch | `qa-device-hit-checks` / `agent/queue/qa-device-hit-checks` |
| Packet | `docs/plans/QA-device-hit-checks.md` |
| Depends on | none |
| Checked | main `d63af8140`, D-1238 |

## Why

The real-device lane ("Live QA (real devices, after deploy and nightly)") has failed on every run since #5395 was filed. The failures were runs 51604127899, 51637534541, 51644315384 and 51667704590. So no device run proves a phone journey, and `ASK-keyboard-send-clearance` (#5219) cannot close.

Run 51667704590 (page build `d906cf400`) failed on both phones.

**Samsung Galaxy S23 Ultra, Chrome** (BrowserStack session `07a64630d460bb3a6079a68e4529e85c5287ea59`, issue #5395):

```
send-ask: locator.click: Timeout 30000ms exceeded.
  - waiting for getByRole('button', { name: 'Send referral request', exact: true })
  - element is visible, enabled and stable
  - <p aria-live="polite" class="text-g-label text-g-ink">…</p> from <div class="flex-1 overflow-y-auto px-4 py-5 …">…</div> subtree intercepts pointer events
```

- The interceptors sit inside the sheet's scrolling body (`GoalDrawer.tsx`). Send is in the footer, a sibling flex item. The body is `overflow-y: auto`, so it clips its own content and cannot paint over the footer in layout coordinates.
- The bottom navigation that #5219 measured is no longer the reported interceptor.
- #5395 reproduces the same message shape locally (Playwright from `node_modules`, Pixel 7 emulation). A fixed sheet with nothing over its Send button clicks fine at scale 1. After `Emulation.setPageScaleFactor(2)` and a pan, it times out with "`<p>` from `<div class="body">` subtree intercepts pointer events".
- Playwright's `elementsFromPoint` hit check ignores the visual viewport, and the Android keyboard shrinks and pans that viewport (#5219 measured layout `384x692` and visual `384x382` at `top=310`).

**iPhone (`ios-large`)** (issue #5465): step `referrer-queue` timed out in `page.waitForURL(url => url.pathname === "/conversation/<id>")` (`e2e/devices/journeys.ts:507`). The device's own text at the failure was the referrer's conversation ("Would you refer this person? … Waiting for your decision"), while the page URL still read `/inbox`. The BrowserStack iOS bridge does not report wouter's `pushState` navigation to `page.url()`.

## What to build (`owns`)

- **`e2e/devices/journeys.ts`, step `send-ask` (Android, #5395).**
  - Before tapping Send, with the keyboard still open, record:
    - the Send button's `getBoundingClientRect()`;
    - the bottom bar's box, when there is one;
    - `visualViewport` `offsetTop`, `height` and `scale`;
    - the element `document.elementFromPoint` returns at the button's layout centre.
  - Gate: the step fails, naming the covering element, unless that element is the button or inside it. This is the overlap check #5219 needs, and it does not rely on Playwright's point mapping.
  - Then tap in a way the hit check can judge honestly: close the keyboard first (blur the focused field and wait for `visualViewport.height` to settle), then click. Never `force: true`, never `dispatchEvent` in place of the tap, never a longer timeout alone.
- **`e2e/devices/journeys.ts`, step `referrer-queue` (iPhone, #5465).** Wait for the conversation the device shows: the "Accept & connect" button. Then confirm the path by polling `location.pathname` from the page (`page.evaluate`) for `/conversation/<id>`, in place of `page.waitForURL`.
- **`e2e/devices/measure.ts`** (only if the measurements belong there): record the measurements as named values so a failing run shows them.
- **`docs/plans/QA-device-hit-checks.md`**: a Status entry with the proof.

## Never

- **No dispatches.** Never dispatch `live-qa-devices.yml` or `live-qa-devices-live.yml` by hand. The post-deploy run is the proof.
- **No weakening.** Do not skip, `fixme` or loosen a step. Never use `force: true` clicks.
- **No other changes.** No change to copy, price, money, login method, identity, privacy, legal text, schema, migration, switch, environment key or dependency.

## Acceptance

- **Local proof.** A local Playwright reproduction shows the new Send step:
  - passes on a sheet whose button is clear, with the visual viewport scaled and panned (the #5395 shape);
  - fails, naming the element, when something really covers the button's centre.
- **Checks.** `pnpm check` passes. Required CI is green on the exact head (D-082).
- **Device run.** After merge, the next post-deploy device run reaches past `send-ask` on the S23 and past `referrer-queue` on the iPhone, with the Send measurements recorded. Record the run id and the BrowserStack session ids here.
- **Issues.** #5395 and #5465 close on that run.
- **If something really covers Send.** If the centre check finds a covering element on the S23, that is a product bug: record it, keep #5219 open, and report it to `ASK-keyboard-send-clearance`.

## What was built (24 Dec 2026)

- `e2e/devices/measure.ts` gains `readControlClearance`, `controlClearance`, `clearanceVerdict`, `clearanceMeasurements` and `closeKeyboard`. The reading is taken in the page, in layout coordinates: Send's box, the phone's bottom bar (`[data-goal-bottom-bar]`), the layout viewport, `visualViewport` offsetTop/height/scale, and `document.elementFromPoint` at the button's layout centre. The button is found by the name a screen reader hears (text without the `aria-hidden` keycaps `GoalButton` adds), or its `aria-label`. The verdict is null when the element at the centre is the button or inside it. Otherwise it names the element, with its tag, id, test id, role, label, class and parent.
- `send-ask`: with the keyboard still open, it records the reading as `ask.send_keyboard_open.*` and throws "the Send tap would miss: ..." on a real cover. It then blurs the focused field, waits for three equal `visualViewport.height` readings (150 ms apart, 5 s limit, `ask.keyboard_close`), records `ask.send_keyboard_closed.*` and taps Send with an ordinary click. There is no `force`, no `dispatchEvent` and no longer timeout.
- `referrer-queue`: after tapping the queued request, the step waits for "Accept & connect", then polls `location.pathname` from the page for `/conversation/<id>`. `waitForURL` is gone.
- `e2e/device-send-clearance.e2e.ts` reproduces the S23 shape locally. It uses Pixel 7 emulation and a fixed sheet with an `overflow-y:auto` body of `aria-live` lines, with Send in the footer. `Emulation.setPageScaleFactor(2)` plus a wheel pan move the visual viewport to scale 2 and offsetTop above 0. On that page Playwright's own `click()` times out with "`<p aria-live="polite">Body line 3</p>` from `<div class="body">` subtree intercepts pointer events". That is the device failure's shape. The gate reads Send clear there, and fails naming `<nav data-testid="stray-bar" ...>` when a fixed bar really covers it, flat or panned. A missing Send is reported as missing. Closing the keyboard leaves the field blurred and the viewport settled, and an ordinary click then lands.

## Status

- QA-device-hit-checks: done — 187e84d17 — verification re-sync (D-986) — ZCode deepseek-v4.1 · debc — 2026-12-25 — against run head `f8e600707` (contains PR #5488 merge `187e84d17`), served page build `9a8a4846`, BrowserStack build `skipwait-devices-51748677795`. The post-merge quick device run [51748677795](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51748677795) (25 Dec, 07:37-07:46 UTC) passed the full production journey "seeker asks for a referral and the referrer accepts it" on both real devices:
  - **Samsung Galaxy S23 Ultra (Chrome, `android-large`): passed** — BrowserStack session `d2eb7f362960c69c5388a4fea78fc2ed91753460`. With the keyboard open the clearance gate recorded `ask.send_keyboard_open.box=139,625 229x48`, `layout_viewport=384x692`, `visual_viewport=top=203 height=382 scale=1`, `centre_hit=the control itself`, `clear=yes`; the keyboard closed (visual height 382 -> 693), `ask.send_keyboard_closed.clear=yes`, the send answered (`ask.coverage_status=covered`), and the journey reached `/conversation/<id>` and completed. #5395 closes on this run.
  - **iPhone 16 Pro Max (Safari, `ios-large`): passed** — same run and build; `ask.send_keyboard_open.box=157,728 267x48`, `layout_viewport=440x796`, `visual_viewport=top=0 height=796 scale=1`, `centre_hit=the control itself`, `clear=yes`; `keyboard_close` 796 -> 796 settled; `ask.coverage_status=covered`; the journey got past `referrer-queue` and completed. #5465 already closed 25 Dec 00:43 UTC. The iPhone leg is met.
  - Both devices then failed the separate `suspended account notice` test only because repository secret `REVIEWER_SUSPENDED_PASSWORD` is missing (`device run: missing repository secret REVIEWER_SUSPENDED_PASSWORD`); every device run since 07:53 UTC is refused at the guard for the same missing secret, so the workflow conclusion stays red. That is outside this row; the two journeys this row covers passed with the Send measurements recorded above.
  - Local proof stands from "What was built" (24 Dec): `e2e/device-send-clearance.e2e.ts` 4/4 and 20/20 with `--repeat-each 5`; device-lane unit suites 44/44; PR #5488 required CI green on its head and merge `187e84d17`.
- QA-device-hit-checks: in review — Claude Code · db76 — 2026-12-25 — branch agent/queue/qa-device-hit-checks-20261225. The iPhone fix (#5482) merged. The S23s and the next leg now stop at `accept` (#5484): after Accept the page reads "Accepted" but `getByRole("button", { name: "Mark as referred" })` finds nothing in 45 s, on two runs (51688746759, 51695084307).
  - Ruled out with evidence:
    - The after-success install sheet. In Chromium the button stays in the tree with the real sheet open: the `mobile-install-release` referrer test at 360/390/412, one-off local check.
    - An offline name change. `ask.online=true`, and GoalButton's reason text is a sibling of the button.
    - A crash. The S23 screenshot, read out of the JSON report, shows the Accepted page and the referral packet rendering.
    - The product itself. The signed-in referrer journey 51700574703 finds the button at 390 px on production.
  - Not yet seen: the action row itself. The phone's full-page capture repeats the top of the page, so the row below the fold was never captured.
  - This change keeps the assertion as it was. Its failure now carries the role engine's tree of the next-step block, every button that mentions "referred" as the DOM holds it (display, visibility, box, an `aria-hidden` or `inert` ancestor, disabled), and any open dialog (`e2e/devices/measure.ts`, `nextStepReading`; fixture `e2e/device-next-step-reading.e2e.ts`).
  - Still open:
    - The next scheduled device run, which closes #5465 when the iPhones pass `referrer-queue`.
    - The `accept` answer from that run's reading.
- QA-device-hit-checks: live run failed, row stays open on fresh carrier `agent/queue/qa-device-hit-checks-20261225` — Claude Code · db76 — 2026-12-25. The scheduled device run 51688746759 (journey code `6ffb31b53`, production `a03d52f96`):
  - **Galaxy S23 and S23 Ultra: the S23 leg is met, and #5395 is fixed live.** BrowserStack sessions `c88dce2b7740ddc32f6395960b9ac15897ec026f` (S23) and `27e46083cfeebd53ed26ce998690d9de0f08f555` (S23 Ultra).
    - With the keyboard open, Send was clear at its centre (`centre_hit=the control itself`).
    - The keyboard closed and settled (visual height 382 -> 693).
    - The send answered with a request id (`coverage_status=covered`).
    - The referrer queue step then reached `/conversation/<id>`.
  - **Both S23s failed one step later, at `accept`.** That is outside this row, so it is filed as its own issue. After Accept, the page read "Accepted" with the next-step line "then mark it Referred", but no `button "Mark as referred"` was found within 45 s.
  - **iPhone and iPad (ios-small, ios-large, tablet) regressed at `send-ask` because of this row's own gate.** The clearance read ran, but its bare string argument never reached the page on the real iPhones, so it failed with `no visible "null" button`. This re-sync passes the name as an object, as every other device read does (tap targets returned values on the same iPhone in the same run). A dropped argument now says so. Tests: `scripts/deviceControlClearance.test.ts`; `e2e/device-send-clearance.e2e.ts` 12/12 with `--repeat-each 3`.
  - Still open: the iPhone leg, past `referrer-queue`, which closes #5465. It is checked on the next scheduled device run after this merges.
- QA-device-hit-checks: registered by CEO review (D-1238) on 24 Dec 2026 from issues #5395 and #5465 (Claude Code · db76); `todo`.
- QA-device-hit-checks: in progress — Claude Code · db76 — 2026-12-24 — branch agent/queue/qa-device-hit-checks
- QA-device-hit-checks: built — Claude Code · db76 — 2026-12-24. Local proof: `e2e/device-send-clearance.e2e.ts` 4/4, and 20/20 with `--repeat-each 5` under `e2e/playwright.config.ts` (CI env). The device-lane unit tests pass (`scripts/deviceLcpCutoff.test.ts`, `scripts/deviceJourneyCleanup.test.ts`, `scripts/deviceNoShowExpectation.test.ts`, 44/44). Changed e2e files type-check (only the pre-existing `measure.ts:157` shadowing remains). Open leg: the next post-deploy device run must get past `send-ask` and `referrer-queue`. Record its run and session ids here; #5395 and #5465 close on it. No device workflow was dispatched.
