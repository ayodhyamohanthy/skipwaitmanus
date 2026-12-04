# BUG-2092: offline cold-start proof

Refs [#2092](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/2092).
Session: Codex GPT-6 · 7a69, December 4, 2026. Base: `b8d22adba71ab2c6e52a83128259b28c18094524`, claim `127f9eaa8`.

A seeker or referrer reopens SkipWait after losing signal and expects a clear explanation and a way back. The 10/10 bar is the existing offline heading, readable phone/desktop layout, keyboard-accessible retry, no failed offline asset loads, no cached private responses and a return to the original page when connectivity resumes. No copy, identity, billing or request-state change is needed.

## Reproduction before the fix

Two independent signed-out Chromium contexts visited canonical `https://skipwait.me`, waited for the service worker to become ready, reloaded under its control, went offline, then reloaded again. Web release was `b8d22adba71ab2c6e52a83128259b28c18094524` (the original issue reports `4f0fcf2b`). At both widths the cached document returned 200 at `/offline`, but the actual offline heading never appeared. Both `GoalOffline` and the refresh icon chunk failed to load. The visible result was the generic “Something went wrong” page.

- [390px before](before/offline-390.png)
- [1280px before](before/offline-1280.png)
- [Before measurements](before/results.json)
- Original matching [Live QA run](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/47293705341), network artifact inspected.

The generator in `vite.config.ts` followed only `from "./…js"` in emitted JavaScript. It cached the lazy Offline wrapper but missed its dynamic import of GoalOffline and dependencies. `scripts/offlinePrecache.ts` now traverses the actual Vite/Rollup bundle graph, including lazy dependencies below the offline route, static imports, CSS and local assets. Traversal stops at other entry-point dynamic routes, so unrelated pages are not precached. A missing route or dependency fails the build.

## Production-build browser proof

Run from the task worktree:

```sh
pnpm build
node scripts/qa/bug-2092-offline.mjs design/goal-ui/captures/bug-2092-offline/after
```

The script serves the actual production output on a random loopback port. It uses fresh signed-out browser contexts and no credentials, database or remote writes. It verifies that the first online visit precaches the lazy offline screen, then checks offline reload, keyboard focus/activation and reconnect to the original page.

| Width | Offline heading usable | Failed assets | Page errors | Keyboard retry | Reconnect |
|---|---|---|---|---|---|
| 390 | 1,817 ms | 0 | 0 | pass | pass |
| 1280 | 1,884 ms | 0 | 0 | pass | pass |

- [390px after](after/offline-390.png)
- [1280px after](after/offline-1280.png)
- [Executable browser results](after/results.json)

All four public screenshots were inspected. The after captures show the offline explanation and focused Try again button without horizontal overflow. These local measurements are not universal device/network performance claims.

## Verification and release limits

The real minified Vite-fixture regression passes three tests: nested lazy/static/CSS/asset closure with no unrelated page, refusal of a missing offline route, and production-generator wiring. Existing mobile-PWA (4 tests) and offline screen (1 test) coverage also passed. The production build, standalone strict typecheck of the collector, token audit, migration lint, deploy-trigger coverage and `git diff --check` passed. Full repository typecheck and test suite are running; exact-head required CI and canonical post-merge network QA are unverified.

Human: seeker/referrer reopening without signal · wants clarity, fears lost work and a dead end · uncertainty reduction (Hirsh, Mar & Peterson 2012, `docs/PSYCHOLOGY.md`) · the complete recovery bundle is saved locally without private API data, which the person can inspect and would welcome.

Gauge: intent 2 · win 2 · trust 2 · return 2 = 8/8 for this recovery moment: the offline heading names the state, both measured recoveries are under two seconds, no private response is cached, and reconnect retry returns to the original page. Agent: read 2 · act 2 = 4/4 for this surface: cached HTML/assets remain readable and the named retry control is activated by keyboard through Playwright. This does not certify unrelated core journeys. Loop: L6, preserved progress.

Rollback: revert this build-generator change through the protected PR path and redeploy Pages. Existing caches remain versioned and the existing worker activation/update policy is unchanged. No migration, environment key, package or new production switch. Keep #2092 open until the matching post-merge Live QA run proves recovery on the canonical release.
