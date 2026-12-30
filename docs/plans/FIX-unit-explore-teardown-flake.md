# FIX-unit-explore-teardown-flake: a late ask-drawer import started by `Explore` fails the unit job with unhandled `EnvironmentTeardownError` rejections although every test passed

**Registration only · 28 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-1372.md) · `agent/queue/fix-unit-explore-teardown-flake` · no dependencies. Implementation needs a separate assignment.

**Human:** Main CI on merge `72187a96b` (27 Dec 2026) failed its unit job with 1,835 files and 34,018 tests passing and zero test failures: Vitest reported three unhandled `EnvironmentTeardownError` rejections from `client/src/pages/Explore.tsx` loading the lazy AskDrawer graph (`ExploreAskDrawer` → `AskDrawer` → `NoShowConsequence`) after the test file's jsdom environment was torn down. The graph is started by two fire-and-forget `import()` calls that `Explore` mounts — the lazy drawer and a post-paint warm-up — with no rejection handler and a leaked inner `setTimeout` in the `requestAnimationFrame` branch. One late chunk load therefore turns a green suite into red main CI, which holds landings and releases (D-082, D-520).

## Evidence (28 Dec 2026; main `d8141fb6c`, failure on merge `72187a96b`)

- **CI run `52145651126`, job `161244529220`** `unit tests (shard 1/1)` (27 Dec 2026, duration 1369.95 s): `Test Files 1835 passed | 7 skipped (1842)`, `Tests 34018 passed | 69 skipped (34087)`, `Errors 3 errors`, job conclusion `failure`. The summary error is `EnvironmentTeardownError: Cannot load '/client/src/components/trust/NoShowConsequence.tsx' imported from /home/runner/work/skipwaitmanus/skipwaitmanus/client/src/pages/explore/AskDrawer.tsx after the environment was torn down.` with callstack `NoShowConsequence.tsx` ← `AskDrawer.tsx:34` ← `ExploreAskDrawer.tsx:8` ← `Explore.tsx` ← `client/src/pages/explore.demandMount.test.tsx`, and `This error originated in "client/src/pages/explore.demandMount.test.tsx" test file.`
- **The lazy drawer import starts on mount.** `client/src/pages/Explore.tsx:57` `const ExploreAskDrawer = lazy(() => import("./explore/ExploreAskDrawer"));`; the component renders inside `<Suspense>` whenever `company` is resolved (`Explore.tsx:481-494`). `client/src/pages/explore.demandMount.test.tsx:22` sets `routeState: { path: "/explore", slug: "wipro" }`, and the file renders `<Explore />` at `:119`, `:153`, `:158` and `:167`, so the lazy import starts on mount.
- **The warm-up is a second fire-and-forget import with a leaked timer.** `Explore.tsx:61` `const warmExploreAskDrawer = () => import("./explore/ExploreAskDrawer");`; the effect at `Explore.tsx:136-154` schedules `warm` via `requestIdleCallback(warm, { timeout: 2500 })` (`:140-147`), else `requestAnimationFrame(() => { window.setTimeout(warm, 0); })` (`:148-149`), else `setTimeout(warm, 0)` (`:152-154`). `warm` at `:139` is `void warmExploreAskDrawer()` with no rejection handler. The rAF branch's cleanup (`:150`) does `cancelled = true; window.cancelAnimationFrame(frame);` but never captures or clears the inner `setTimeout`, so after the frame fires unmount cannot stop it (the `cancelled` flag stops `warm` only until it has started).
- **jsdom takes the rAF branch and the file ends long before the graph loads.** jsdom is `^30.0.1` (`package.json:130`), which provides `requestAnimationFrame`; `explore.demandMount.test.tsx:100` ends each test with `cleanup(); vi.unstubAllGlobals();`. The drawer graph is 43 modules / ~75 KB (`Explore.tsx:58-60`); on the loaded single-shard runner (import 1482.18 s, environment 539.86 s) the module load can still be in flight when Vitest tears the file's jsdom down, rejecting the late `import()` with `EnvironmentTeardownError`.
- **The existing drain is one macrotask and cannot wait for a chunk graph.** `vitest.setup.ts:43-60` (D-1287, `FIX-unit-focusscope-teardown-timer`, issue #5615) awaits one `setTimeout(0)` tick in a DOM-only `afterAll` for the Radix zero-delay timer; a dynamic `import()` started before it still settles after teardown under load, and its unhandled rejection fails the job.
- **Not covered (28 Dec 2026, main `d8141fb6c`).** `docs/plans/rows/` searched for `NoShowConsequence`, `EnvironmentTeardown`, `AskDrawer` and `after the environment was torn down`: `NoShowConsequence` is only in `NO-SHOW-call-ui` (D-1318) and `REFER-email-review-no-show` (D-1344) and `AskDrawer` only in unrelated UI rows. D-1287 is the different Radix timer mechanism. No open pull request names `NoShowConsequence` or the teardown error; open bug issues checked, none names this error.

## What to build (`owns`)

`client/src/pages/Explore.tsx`, one focused test file under `client/src/pages/` (for example `client/src/pages/explore.warmTeardown.test.tsx`), `docs/plans/FIX-unit-explore-teardown-flake.md`, `docs/plans/rows/1632-FIX-unit-explore-teardown-flake.json`.

- **Reproduce first.** Show which import leaves the rejection — the post-paint warm-up (`Explore.tsx:61/:139`) or the mount-time lazy drawer (`:57` rendered while a company is selected), or both — deterministically in a jsdom test before changing code.
- **Handle the warm-up rejection.** Attach a rejection handler to the fire-and-forget warm-up (`warmExploreAskDrawer().catch(() => {})` or equivalent) so a late or aborted warm-up never becomes an unhandled rejection. The warm-up is an optimisation only; opening the drawer still uses the lazy component's own import.
- **Keep and clear the inner timeout.** Capture the `setTimeout` id from the `requestAnimationFrame` branch at `Explore.tsx:148-151` and clear it in the effect cleanup so an unmounted page never starts the warm import.
- **If the lazy path is also a source**, handle its rejection or loading in the same bounded way without changing what the drawer renders, opens or fetches.
- **Red-first test.** The focused test fails before the change and passes after: a rejecting drawer chunk load after unmount produces no unhandled rejection, and an unmounted page clears the scheduled warm-up timer so no import starts after unmount; `client/src/pages/explore.demandMount.test.tsx` and other Explore tests stay green.

**Not in scope:** changing when the warm-up runs in production, which chunks load, the drawer or lazy component behaviour, routes, copy, schema, migration, switch, environment key, dependency, price, money, login identity, privacy, legal text or ranking order; weakening, skipping or lengthening any test.

## 10/10 precheck (D-437)

- **Any person on the site:** no visible change; the production warm-up and lazy drawer behave exactly as today.
- **Any device, network:** server/test-only change; no UI, route, layout or copy change.
- **Empty, error, offline:** a warm-up rejection is already non-fatal in the product (it is an optimisation), so handling it changes nothing a person sees; the drawer's own loading/error states stay unchanged.
- **Trust:** the suite stops turning a passing run into a red one; no assertion, timeout, skip or test is weakened.

## Acceptance

- Red-first focused test fails before the change and passes after; `pnpm vitest run client/src/pages/explore.demandMount.test.tsx <new test file>` passes; `pnpm check` and `pnpm build` pass; required CI on the exact head is green (D-082).
- On main after merge: the warm-up import has a rejection handler, the rAF-branch timer is cleared on cleanup, and no unhandled `EnvironmentTeardownError` remains in the suite.
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change.

## Sources

- CI run `52145651126` on main `72187a96b`, job `161244529220` (27 Dec 2026 17:57 UTC log): `EnvironmentTeardownError` ×3, `Test Files 1835 passed | 7 skipped`, `Tests 34018 passed | 69 skipped`, `Errors 3 errors`.
- `client/src/pages/Explore.tsx:57-61,136-154,481-494`; `client/src/pages/explore/ExploreAskDrawer.tsx:8`; `client/src/pages/explore/AskDrawer.tsx:34`; `client/src/components/trust/NoShowConsequence.tsx`; `client/src/pages/explore.demandMount.test.tsx:22,100,119,153,158,167`; `vitest.setup.ts:43-60`; `package.json:130`.
- Decisions: D-1168 (EXPLORE-real-device-paint, issue 4994), D-521 (PERF-explore-lcp), D-1287 (FIX-unit-focusscope-teardown-timer), D-153, D-437, D-434, D-200, D-085, D-515.

## Status

- FIX-unit-explore-teardown-flake: fix built — DeepSeek · 54b4 — 2026-12-30 — branch `agent/queue/fix-unit-explore-teardown-flake` — red-first `client/src/pages/explore.warmTeardown.test.tsx` (2 tests failed before, 2/2 pass after: a drawer chunk rejection landing after unmount is handled with no unhandled rejection; the rAF branch's inner timeout is cleared on unmount); `Explore.tsx` warm-up catches a late/aborted chunk load and clears the inner timeout; `explore.demandMount.test.tsx` 10/10 stays green; `pnpm check`, design-token-audit, lint-deploy-migrations, check-deploy-triggers and `pnpm build` pass; required CI, landing and post-merge proof remain unverified.
