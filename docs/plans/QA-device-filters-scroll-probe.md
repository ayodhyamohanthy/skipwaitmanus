# QA-device-filters-scroll-probe: the iOS real-device journey fails every run when the jobs-filters scroll probe races the app's smooth scroll

**Registration only · 30 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-260000.md) · `agent/queue/qa-device-filters-scroll-probe` · no dependencies. Implementation needs a separate assignment.

**Human:** The real-device lane is how a phone journey is proven on an iPhone. The jobs-filters check in the shared device journey reads `window.scrollY` in the same tick as `window.scrollTo(0, 600)`, while `html { scroll-behavior: smooth }` animates the scroll; on the iPhone the page is at the top, so the read returns 0 and every iOS run fails with "the page could not scroll after the sheet closed, so the lock was not released" even though the sheet closed and the lock was released. The same probe also makes the open-sheet lock assertion vacuous: `overflow: hidden` does not block programmatic scroll, and the smooth animation reads 0 regardless.

## Evidence (30 Dec 2026, origin/main `7c178396c3`; device runs, code and a live probe read)

- **The red iOS device run.** Workflow `Live QA (real devices, after deploy and nightly)` (`.github/workflows/live-qa-devices-live.yml`), run `52660942991` (30 Dec 2026 02:13–02:24Z, head `d6739a9f3e`) concluded `failure`. Job "Run both journeys on the iPhone and iPad devices" failed its one failing test: `[ios-large] › e2e/devices/production-journeys.devices.ts:14:1 › seeker asks for a referral and the referrer accepts it` (40.4 s) with `ios-large jobs-filters-sheet: jobs filters sheet: the page could not scroll after the sheet closed, so the lock was not released`. Device iPhone 16 Pro Max, BrowserStack session `1fb93621c06a759720d7ca3cfc594fdc93cbaf46`, build `f18e1b02ac48bf1c5fa07797b340d75fae07cbed`.
- **It repeats.** Runs `52656558127` (`8c0a8ea4b9`), `52652815744` (`75ea3e8b87`), `52650283670` (`d42c4b6d15`) and `52647215374` (`4c96eab2d0`) each read `ios-large` `jobs-filters.scroll_restored=no` and failed with the same sentence. In run `52660942991` the Android Galaxy S23 Ultra journey passed the ask-and-accept journey with `jobs-filters.scroll_restored=yes`; its failure is the known `suspended account notice` `/reviewer-sign-in` click timeout recorded in `AGENTS.md`.
- **What the iOS run measured.** `jobs-filters.scroll_open_after_attempt=0; jobs-filters.scroll_lock_body_overflow=hidden; jobs-filters.scroll_lock_flag=1; jobs-filters.dialog_closed=yes; jobs-filters.focus_after_close=button:Filters; jobs-filters.focus_returned_to_filters=yes; jobs-filters.aria_expanded_after_close=false; jobs-filters.scroll_restored=no`.
- **The probe code.** `e2e/devices/journeys.ts:905-921`: under "The scroll lock: try to move the background and see whether it moves", `lockedState` calls `window.scrollTo(0, 600)` and reads `window.scrollY` synchronously into `jobs-filters.scroll_open_after_attempt` (`:908`, `:918`); `:976` fails when `lockedState.after > 0`. `:950-963`: after Close filters, `const before = window.scrollY; window.scrollTo(0, 600); const moved = window.scrollY; window.scrollTo(0, before); ... scrollMoved: moved > 0` (`:952-955`, `:960`); `:970` records `jobs-filters.scroll_restored`; `:977` fails when `!closedAfter.scrollMoved`.
- **The app's smooth scroll.** `client/src/index.css:30` sets `html { scroll-behavior: smooth; ... }`; `:81` sets `scroll-behavior: auto !important` only under `@media (prefers-reduced-motion: reduce)`.
- **Live probe (Chromium 390×844 mobile emulation, `https://skipwait.me/jobs`, production, signed out, 30 Dec 2026).** Before open `scrollY 0`, `scrollHeight 9069`, computed `scroll-behavior: smooth`, body `overflow: visible`, `data-scroll-locked: null`; after opening the filters sheet body `overflow: hidden`, `data-scroll-locked: 1`, `scrollY 0`; after Close filters body `overflow: visible`, `data-scroll-locked: null`, `scrollY 0`; `window.scrollTo(0, 600)` then a synchronous `window.scrollY` read gives `0`, 1 s later `600`; with `reducedMotion: "reduce"` the same call reads `221` at once; `window.scrollTo({ top: 600, behavior: "instant" })` reads `600` at once. With the sheet open, `window.scrollTo({ top: 600, behavior: "instant" })` moves `window.scrollY` to `600` too: a programmatic scroll cannot test the lock either way.
- **Precedent.** Issue #3729 / row `QA-seeker-journey-smooth-scroll` (row 1236, done) and commit `af4a5dfc84` added `reducedMotion: "reduce"` to those Playwright contexts because the global smooth scroll raced synchronous reads.
- **Not covered** (30 Dec 2026; `docs/plans/rows/`, `docs/decisions/` and the open PRs' changed files checked; GitHub issue search read): no row, packet, decision or open PR names the jobs-filters scroll checks, `jobs-filters.scroll_restored`, `jobs-filters.scroll_open_after_attempt` or the iOS `jobs-filters-sheet` failure.

## What to build (`owns`)

`e2e/devices/journeys.ts`, `scripts/deviceJobsFiltersScroll.test.ts`, this packet and its row file.

- **While the sheet is open (`e2e/devices/journeys.ts:905-921`, `:976`).** Keep the computed body/html overflow and `data-scroll-locked` readings; drop the `window.scrollTo(0, 600)` and the `before/after` fields; record `jobs-filters.scroll_lock_applied` (`yes` when the body's computed overflow is `hidden` or `data-scroll-locked` is present); replace the `lockedState.after > 0` problem with a problem when the lock is not applied (`"the background was not scroll-locked while the sheet was open"`). Keep `jobs-filters.scroll_lock_body_overflow` and `jobs-filters.scroll_lock_flag`.
- **After close (`:950-963`, `:970`, `:977`).** `window.scrollTo({ top: 600, behavior: "instant" })`, read `window.scrollY` synchronously, restore with `window.scrollTo({ top: before, behavior: "instant" })`; also return `lockReleased` (`data-scroll-locked` absent and body computed overflow not `hidden`) and push `jobs-filters.scroll_lock_released`; keep `jobs-filters.scroll_restored` and the problem sentence `"the page could not scroll after the sheet closed, so the lock was not released"`, and raise it when either `!closedAfter.scrollMoved` or `!closedAfter.lockReleased`.
- **Red-first pins in `scripts/deviceJobsFiltersScroll.test.ts`** (pattern `scripts/deviceAskConfirmationRead.test.ts`; read `e2e/devices/journeys.ts` and `client/src/index.css` from source):
  - the jobs-filters block has no two-argument `window.scrollTo(` call and every `window.scrollTo(` in it uses `behavior: "instant"` — fails on main at `:908`, `:953`, `:955`;
  - `lockedState.after > 0` is absent and the lock check reads `lockApplied` — fails on main at `:976`;
  - `jobs-filters.scroll_lock_applied`, `jobs-filters.scroll_lock_released` and `jobs-filters.scroll_restored` are recorded;
  - `client/src/index.css` still carries `html { scroll-behavior: smooth;` and the reduced-motion override (no product change).
- **Not in scope:** no change to `client/src/index.css`, Radix Dialog, the app's scroll lock, any other journey step, device, screenshot or measurement, any route, response, API, client code, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal text or ranking order.

## 10/10 precheck (D-437)

- **Truth (D-153):** test-harness change only; no user-facing sentence changes.
- **Any phone / any device:** the check becomes measurable on the iPhone instead of permanently red; no layout, control or copy change.
- **Accessibility:** no change; the product's smooth scroll and reduced-motion override stay as designed.
- **Empty, error, offline:** no new runtime state, fetch or error path.

## Acceptance

- Red-first pins in `scripts/deviceJobsFiltersScroll.test.ts` fail on origin/main `7c178396c3` and pass after; the existing `scripts/device*.test.ts` stay green.
- `pnpm check`, focused vitest on the new pin and the device pins, and `pnpm build` pass; required CI on the exact head is green (D-082).
- Device proof: dispatch `.github/workflows/live-qa-devices-live.yml` with `tier=quick` (the branch through `ref`, or `main` after merge) and confirm the `ios-large` test `seeker asks for a referral and the referrer accepts it` no longer fails at `jobs-filters-sheet`, with `jobs-filters.scroll_lock_applied=yes`, `jobs-filters.scroll_lock_released=yes`, `jobs-filters.scroll_restored=yes`; record the run id and the BrowserStack session id. The Android `suspended account notice` `/reviewer-sign-in` click timeout is the known unproven item in `AGENTS.md` and out of scope.
- No change to any production CSS, scroll lock, route, response, API, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal text or ranking order.

## Sources

- Device runs: `52660942991` (`d6739a9f3e`), `52656558127` (`8c0a8ea4b9`), `52652815744` (`75ea3e8b87`), `52650283670` (`d42c4b6d15`), `52647215374` (`4c96eab2d0`); iPhone 16 Pro Max session `1fb93621c06a759720d7ca3cfc594fdc93cbaf46`, build `f18e1b02ac48bf1c5fa07797b340d75fae07cbed`.
- Code on origin/main `7c178396c3`: `e2e/devices/journeys.ts:905-921,950-963,970,976-977`; `client/src/index.css:30,81`; `.github/workflows/live-qa-devices-live.yml`.
- Precedent: row 1236 `QA-seeker-journey-smooth-scroll`, issue #3729, commit `af4a5dfc84`.
- D-260000, D-437, D-153, D-434, D-200, D-085, D-515.

## Status

- QA-device-filters-scroll-probe: todo — CEO review registration (D-260000), 30 Dec 2026, origin/main `7c178396c3`. Nothing built yet.
- QA-device-filters-scroll-probe: in progress — DeepSeek · d4fd — 2026-12-30 — branch agent/queue/qa-device-filters-scroll-probe
