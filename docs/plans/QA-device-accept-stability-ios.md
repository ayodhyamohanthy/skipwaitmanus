# QA-device-accept-stability-ios: the accept step's "panel stops moving" poll returns `{}` over the iOS bridge, so the iPhone device journey fails at accept every run

**Registration only · 27 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-1319.md) · `agent/queue/qa-device-accept-stability-ios` · no dependencies. Implementation needs a separate assignment.

**Human:** A referrer on an iPhone opens a request, taps `Accept & connect`, and the accept step opens with the vouch question and the official-process tick. The real-device lane is the proof that this works on a phone (AGENTS.md device rule). Since PR #5799 landed a stability gate for the S23's moving panel, the iPhone journey stops at the gate before tapping the vouch label: it reports `ios-large accept: the accept panel stops moving` with `Received: {}` although the panel is settled, so the rest of the iPhone journey is not exercised. The Android leg still passes.

## Evidence (27 Dec 2026; main `926a5e4a0`; device runs and artifact read)

- **The gate.** `e2e/devices/journeys.ts:765-770` (main) polls `vouchRadio.evaluate(async element => { … await new Promise(resolve => setTimeout(resolve, 150)); return box() === first ? "still" : first; })` through `expect.poll(...).toBe("still")`. It came from PR #5799 (merged 07:12:14Z, head `agent/queue/qa-device-accept-radio`) to wait out the S23 Ultra's ~260 px panel slide before tapping the label.
- **Two iPhone failures at it after the merge:**
  - Run [52076315226](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/52076315226) (iPhone large, head `0d9f1b20f`): `Error: ios-large accept: the accept panel stops moving / Expected: "still" / Received: {} / Call Log: - Timeout 45000ms exceeded while waiting on the predicate [radio: input=input "" 16x16@33,258 pos=static vis=visible … hitAtCentre=input "" … hitIsInput=true label=label "I know their work" 374x44@33,244 … labelHitIsLabel=true scrollY=454 viewport=440x796 overlays=[a "Skip to main content" 168x44@0,-53 | header … | nav "Primary" …]]`.
  - Run [52081756675](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/52081756675) (iPhone large, head `a6b922312`): the same error and `Received: {}`; the artifact's `ios-large-accept.png` shows the accept step open, both vouch radios visible, the official-process box ticked and the Accept button on screen.
- **The panel is settled at the break.** `controlReport` reports the radio topmost at its centre (`hitIsInput=true`), its label hit-owning (`labelHitIsLabel=true`), and only the off-screen skip link, the sticky header and the bottom nav as overlays — so the value `{}` is not a coordinate the callback would return when the box moves.
- **Why iOS returns `{}`.** The other `expect.poll` checks in the same journey run on the same iPhone runs and pass (`expect.poll(() => page.evaluate(() => location.pathname))` — a synchronous evaluate); the only async `evaluate` whose result is read in `journeys.ts` is this gate (the `signOut` async evaluate at `:165` discards its result). A promise the iOS bridge does not await serializes back as an empty object — exactly the `Received: {}` above.
- **Effect:** on iPhone the journey stops before the vouch label tap, the Accept press, the accepted-state `Mark as referred` check and the after-success install sheet. The last iPhone pass of the journey was run 52063857041 at 05:35Z (✓ 1), before the gate existed; Android still passes (run 52083551545, ✓ 1 at 09:02Z).
- **No coverage.** Board (main `926a5e4a0`), decisions and open pull requests checked 27 Dec 2026: nothing names the accept stability poll or the iOS behaviour; `QA-device-hit-checks` (done) is a different check.

## What to build (`owns`)

- **`e2e/devices/journeys.ts`** — replace the async-`evaluate` stability poll with the Node-side wait (`waitForStillBox` in `e2e/devices/acceptStability.ts`): a synchronous `page.evaluate` reads the vouch radio's rounded `x,y` and the wait returns once two consecutive samples at least 150 ms apart are identical; then click the label and assert the input ends checked as today, keeping `controlReport` on failure.
- **`e2e/devices/acceptStability.ts`** and **`scripts/deviceAcceptStability.test.ts`** — the pure wait (`boxReading`, `sameBoxHeld`, `waitForStillBox`) and its tests: two equal samples ≥150 ms apart = still, a moved box ≠ still, a box that never settles fails with the last reading, and the journey samples by synchronous evaluate.
- **`docs/plans/QA-device-accept-stability-ios.md`**, **`docs/plans/tasks/1492-QA-device-accept-stability-ios.json`**, **`docs/plans/assignments.json`** — row state only.

Not in scope: any product screen, copy, API, server, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal text or ranking order; the Android label-tap path and the `controlReport` diagnostic stay.

## Acceptance

- The next `live-qa-devices-live` `quick` run reaches accept, taps the vouch label, presses Accept and sees `Mark as referred` on the `ios-large` device; its job summary names the BrowserStack session (AGENTS.md device rule). Android's journey stays ✓ 1.
- If the logic is extracted: a focused unit test covers two-identical-samples = still, moving box ≠ still, and a coordinate that never settles fails with the last reading.
- `pnpm check` and the focused script tests pass; required CI green on the exact head (D-082). No product, schema, migration, switch, env key, dependency, price, money, login, identity, privacy, legal-text or ranking change.

## Sources

- `e2e/devices/journeys.ts:165,742-776` (main `926a5e4a0`); PR #5799 (merge 07:12:14Z); runs 52076315226 and 52081756675 (job logs and `live-qa-devices-52081756675` artifact `ios-large-accept.png`); passing iPhone run 52063857041; passing Android run 52083551545.
- D-437, D-153, D-434, D-200, D-085, D-515, D-1238.

## Status

- QA-device-accept-stability-ios: in progress — DeepSeek V4.1 Flash 1214 · 3301 — 2026-12-27 — branch agent/queue/qa-device-accept-stability-ios.
- QA-device-accept-stability-ios: done — d8f593058 — GPT-6 Astra · edff — 2026-12-27 — verification re-sync (D-986): PR #5967 merged as `d8f593058` (Node-side `waitForStillBox` with synchronous `page.evaluate`; `scripts/deviceAcceptStability.test.ts` 6 tests). Live device proof: `live-qa-devices-live` quick run [52098815178](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/52098815178) on main `336979365` (26 commits ahead of the fix merge): `[ios-large] seeker asks for a referral and the referrer accepts it` ✓ 1 (iPhone 16 Pro Max, BrowserStack build `skipwait-devices-52098815178`, session `9f5760d06c0e250e577307dffcd7687fbaf91176`) and Android Galaxy S23 Ultra ✓ 1 (session `b66bd1eaedba6ef890bf7be37e4763fde5374590`); the later run [52122602172](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/52122602172) on `6960ef211` repeats the ios-large accept pass ✓ 1 (session `7b1be280f72005936e3568a132dd7bf641ad354a`). The same runs' separate `suspended account notice` journey fails on both devices and is outside this row's accept-stability scope. Row marked done in `docs/plans/rows/1609-QA-device-accept-stability-ios.json` (the split register; `docs/plans/assignments.json` and `docs/plans/tasks/1492-QA-device-accept-stability-ios.json` were removed on main).
