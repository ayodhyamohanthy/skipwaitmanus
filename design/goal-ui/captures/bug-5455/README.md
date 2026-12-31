# Referrer conversation keyboard walk at 320 px — Refs #5455

## What the live QA run saw

Live QA `a11y-referrer` on `/conversation/:demo-request` at **320 px** reported two failures (run
[51738523902](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51738523902), artifact
`live-qa-a11y-80b579d9…`, release API/web `80b579d9`; reproduced again in dispatch run
[51765661828](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51765661828), artifact
`live-qa-a11y-16db0a40…`, main `f388fd16c`):

- `Reach Pass without deciding: focus is not visible in the viewport`
- `/conversation/:demo-request | 320px | target-size (serious) | .min-h-11`

At 390 and 1280 the same step passed with no violation.

## Root cause

The goal shell sets `html { scroll-behavior: smooth }` (`client/src/index.css:34`). At 320 px the conversation's
second decision button, "Pass privately", sits below the fold while "Accept & connect" is focused, so the Tab that
moves focus starts an animated scroll. `keyboardStep` read the focus snapshot while that scroll was still in flight
(the focused button measured at top 576 against a 568 px viewport, `scrollY` 2), and the axe scan that follows read
a moving layout: the Inbox back link (`.min-h-11`) was reported as partially obscured while it slid under the
sticky header's account button ("smallest space is 54.4px by 14.5px" at scroll 60–90; clear at rest). Both findings
were a harness timing read, not a product defect — the focus ring lands visibly on "Pass privately" once the scroll
settles.

## Repair

- `scripts/liveQaA11y.mjs`: `keyboardStep` re-reads the focus snapshot (bounded 800 ms, read-only) until the
  focused control is visible in the viewport; a focus that never scrolls into view still fails with the same
  reason. `settleScroll` exports a bounded wait for the window scroll offsets to stop moving.
- `scripts/live-qa-a11y.mjs`: `scan()` calls `settleScroll` before axe reads layout.
- `scripts/liveQaA11y.test.ts`: regressions for the mid-scroll visibility wait, a focus that never appears, and the
  scroll settle.

## Local reproduction

`scripts/qa/bug-5455-conversation-focus.mjs` drives the real conversation page at 1280, 390 and 320 against a
local Vite server with fixture API answers only:

```bash
./node_modules/.bin/vite --host 127.0.0.1 --port 3197 --strictPort
node scripts/qa/bug-5455-conversation-focus.mjs http://127.0.0.1:3197 design/goal-ui/captures/bug-5455
```

- Before the repair (helper from `main`): 320 px fails with `focus is not visible in the viewport` (top 576,
  `scrollY` 2); 1280 and 390 pass.
- After the repair: all three viewports reach "Pass privately" with visible focus, the arrow-key walk settles the
  scroll (320 px `scrollY` 316) and axe reports no serious or critical violations. `results.json` holds the
  measurements; `conversation-1280.png`, `conversation-390.png` and `conversation-320.png` are the settled
  captures.

No copy, layout, URL or API was changed. Required CI, a matching post-fix live QA run and the issue staying
open until that pass (D-409) remain.
