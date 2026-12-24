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

## Status

- QA-device-hit-checks: registered by CEO review (D-1238) on 24 Dec 2026 from issues #5395 and #5465 (Claude Code · db76); `todo`.
- QA-device-hit-checks: in progress — Claude Code · db76 — 2026-12-24 — branch agent/queue/qa-device-hit-checks
