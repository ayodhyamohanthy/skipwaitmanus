# QA-seeker-journey-smooth-scroll: the seeker-journey live QA fails at 320px on /ask#quote because the browser context leaves the app's global smooth scroll on (issue #3729)

| Field | Value |
|---|---|
| Task / tier | `QA-seeker-journey-smooth-scroll` / Tier 2 |
| Lane / branch | `qa-seeker-journey-smooth-scroll` / `agent/queue/qa-seeker-journey-smooth-scroll` |
| Tracked issue | #3729 |
| Checked | main `b6cbaf5b4`, D-808 |

## Why

Issue #3729 (open, `bug`, `automated`): manual live QA run [50534609201](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/50534609201) (2026-12-19T20:15Z, mode `seeker-journey`, stable release API `8accee1ff`, web `c4fc4ce799`) failed at the first viewport (320×640) on `/ask#quote`:

- `summary.json` route `/ask#quote`, width 320, `status: null`, `fails: ["Could not prove: The visible one-referral price matches the free-only allocation"]`; the journey aborted with `failureCode: journey_step_failed` and the 390 and 1280 viewports never ran.
- The failure snapshot `quote-320.yml` shows the page fully rendered with the cost line `Uses 1 from your balance when a verified employee can see it` and the `Send referral request` button present, so the quote arrived and the price line matched; the step's last check is `keyboardStep(page, { selector: 'main button[data-g-primary="true"]' })` ("Send was not reachable with visible keyboard focus").
- `client/src/index.css:34` sets `html { scroll-behavior: smooth; }`; `scripts/live-qa-seeker-journey.mjs:119` creates the browser context as `browser.newContext({ viewport: VIEWPORTS[0], serviceWorkers: "block" })` without `reducedMotion: "reduce"`, so the app's smooth scroll stays on.
- `scripts/liveQaA11y.mjs:203-206` presses Tab and immediately evaluates `focusSnapshot`, whose `inViewport` requires the focused element's rect to intersect the viewport. With smooth scrolling the focus scroll is animated, so right after Tab the focused element can still be outside the viewport → `focusProblem` returns "focus is not visible in the viewport" → `keyboardStep` returns `{ ok: false }` → the step throws.
- At 320px the `/ask` page is 3,744 px tall (`quote-320.png`), so the scroll from the reasons to the Send button is long and the race is most likely there. The same class of failure was already fixed for the agent live QA on branch `agent/bug/live-agent-oauth-code-dot` (`af4a5dfc8`, "Disable smooth scrolling during live agent UI proof": `reducedMotion: "reduce"` on the context, with the comment "Reduced motion also turns the app's global smooth scroll off, so Playwright's click stability wait settles immediately when a control below the fold is scrolled into view"); that commit is not on main.
- No queue row or open pull request covers #3729: `QA-seeker-journey-live` is the older runner-build row (D-462), and no row names #3729.

## What to build (`owns`)

- **`scripts/live-qa-seeker-journey.mjs`**: create the seeker and referrer browser contexts with `reducedMotion: "reduce"` beside `viewport` and `serviceWorkers: "block"` (line 119), so the app's `@media (prefers-reduced-motion: reduce)` rule turns the global smooth scroll off and the keyboard walk's focus snapshot sees the focused element in the viewport immediately; keep every step, selector, timeout and assertion unchanged.
- **`scripts/liveQaSeekerJourney.test.ts`**: red-first test that `runSeekerJourney` creates its contexts with `reducedMotion: "reduce"` (and the existing viewport/serviceWorkers options), and that the quote step's keyboard walk still runs; keep every existing fixture and expectation unchanged.
- **`scripts/liveQaA11y.mjs`** (follow-up after the first live run): `keyboardStep` waits for the focused element's finite animations to finish before evaluating `focusSnapshot`. Reduced motion sets `transition-duration: .01ms !important` on `*`, which activates the initial `transition-property: all`; the focus ring's `box-shadow` is still transparent on the first frame after Tab, so the immediate snapshot read "focus indicator is missing". The wait is bounded (250 ms) and keeps every selector, key and failure reason unchanged.
- **`scripts/liveQaA11y.test.ts`** (follow-up): red-first test that the walk waits for the focus ring transition before measuring the snapshot.
- **This packet**: Status line and evidence.
- **`docs/plans/assignments.json`**: row state and `owns`.

No product, copy, price, money, login, identity, privacy, legal, schema, migration, switch, environment key, dependency or ranking change. The product's smooth scroll stays as it is for users (reduced-motion users already get instant scroll).

## 10/10 precheck (D-437)

- **The seeker-journey live QA at 320, 390 and 1280** completes the quote step's keyboard walk to `Send referral request` and the rest of the journey without a false "Could not prove".
- **Truth:** the QA still proves the real price line, the real quote and the real keyboard reachability; nothing is skipped or weakened.
- **Failure stays honest:** a real missing focus ring or off-screen focus still fails the walk.
- **No new cost or risk:** one browser-context option; no new query, provider, dependency, table, key or paid service.
- **Reversible:** one option in the QA script.

## Acceptance

- Red-first `scripts/liveQaSeekerJourney.test.ts`; affected live-QA script suites pass; `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass; required CI green on the exact head (D-082).
- After the fix lands, a manual `Live QA (signed in)` `seeker-journey` dispatch on the exact head completes the quote step at 320, 390 and 1280 and closes #3729 (D-409).
- No product, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal or ranking-order change.

## Sources

- Issue #3729; run 50534609201 (`summary.json`, `quote-320.yml`, `quote-320.png`); `scripts/live-qa-seeker-journey.mjs:119`; `scripts/liveQaA11y.mjs:131-228`; `client/src/index.css:34,63`; `scripts/live-qa-agent.mjs:187-188`; branch `agent/bug/live-agent-oauth-code-dot` commit `af4a5dfc8`; D-409, D-462, D-437, D-434, D-200, D-085.

## Status

- QA-seeker-journey-smooth-scroll: done — 4350cb797 + 463f18092 + ceb3262f3 — new-provider-19/deepseekv4.1-flash-1214 · 3042 — 2026-12-20 — branch agent/queue/qa-seeker-journey-smooth-scroll. `scripts/live-qa-seeker-journey.mjs` creates both journey contexts with `reducedMotion: "reduce"` beside `viewport: VIEWPORTS[0]` and `serviceWorkers: "block"`, so the app's `@media (prefers-reduced-motion: reduce)` rule turns the global smooth scroll off. The first live run (50572994069, after BUG-3729's quote fix) then failed the quote step's keyboard walk with "focus indicator is missing": reduced motion sets `transition-duration: .01ms !important` on `*`, which activates the initial `transition-property: all`, so the focus ring's `box-shadow` is still transparent on the first frame after Tab (reproduced locally at 320px: immediate `box-shadow` transparent, ring present after 100 ms). Follow-up `scripts/liveQaA11y.mjs` `keyboardStep` now waits for the focused element's finite animations (bounded 250 ms) before evaluating `focusSnapshot`; red-first `scripts/liveQaA11y.test.ts` (1 new test; 54 pass) and the six live-QA suites (197 pass); local 320px repro reaches `Send referral request` in 10 tabs with visible focus. The next live run (50580635378) passed the quote step and failed the `sent` step with "We couldn't reach skipwait.me": the composer now sends the demo seeker's prefilled `contactEmail` (FIRSTVISIT-packet-contact, `REFERRAL_PACKET_ENABLED = true`), which the run's strict `bodySchema` refused, so the route aborted the run's own POST. `scripts/liveQaSeekerJourney.mjs` now admits only the demo seeker's own `contactEmail` (plus bounded optional phone/LinkedIn); red-first `scripts/liveQaSeekerJourney.test.ts` (1 new test; 24 pass) and the focused suites (113 pass). `pnpm check`, design-token audit, migration lint, deploy triggers and `pnpm build` pass. Manual `Live QA (signed in)` seeker-journey dispatch on the exact head pending the merge and deploy.
