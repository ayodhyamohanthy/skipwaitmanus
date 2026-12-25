# BUG-5301: offline chunk failure reloaded the page onto the browser's error page

Issues: [#5301](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/5301) (seeker-journey `/setup#seeker-journey`
`journey_step_failed`) and its root-cause step issue
[#5300](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/5300) (`/ask#offline-draft` at 1280px).

## Live evidence

Run [51546616963](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51546616963) on release API
`4b96c13d` / web `83e303ed`, artifact `live-qa-seeker-journey-83e303ed281903f7939ab1284cabf39a31b046f2`:

- `summary.json`: `failureCode: "journey_step_failed"`, `release.stableRelease: true`, `cleanup.ok: true`.
- `/ask#offline-draft` at 1280px: `status: null`, `fails: ["Could not prove: Offline send preserves all reasons and
  creates no request"]`; the 320 and 390 runs of the same step passed.
- `offline-draft-1280.png` is 5,289 bytes, 1280x900, every pixel white; `offline-draft-1280.yml` is 0 bytes. That is
  the exact shape of a page that navigated while offline: Chrome's `chrome-error://chromewebdata/` page screenshots
  blank white and its body has no accessible tree.
- The failed step aborted the rest of the 1280 loop, so `sent`, `my-requests`, `accepted` and `withdrawn` were
  missing at 1280 and the journey filed `/setup#seeker-journey` (#5301).

## Reproduction (local built server + local MySQL, 1280px)

1. Load `/ask` signed in, set the browser offline before the deferred install/push chrome chunks load (or hold
   those chunk responses), and wait. Before the fix the page navigated to `chrome-error://chromewebdata/`: 5,289
   byte white screenshot, empty aria snapshot.
2. The same failure occurred with the install/push chunk requests held until offline was set, then released.

## Root cause

`client/src/lib/lazyWithReload.ts` treated any chunk import failure matching the stale-chunk message
("Failed to fetch dynamically imported module") as a deploy-replaced page file and called
`window.location.reload()`. When the browser is offline, that failure is the network, not a stale deploy: the
reload navigates to the browser's offline error page and blanks the page. `DeferredChrome` mounts the install/push
chunks after idle (up to 2.5 s), so a page that goes offline shortly after load hits the race; the seeker journey's
offline-draft step did exactly that at 1280px.

## Fix

`client/src/lib/lazyWithReload.ts`:

- `StaleChunkReloadDeps` gains optional `online` and `onOnline` (browser defaults: `navigator.onLine !== false` and
  a one-shot `window` `online` listener).
- `reloadOnceForStaleChunk` returns `false` while offline, so no caller (including `recoverFromStaleChunk` from the
  window error handlers and `vite:preloadError`) reloads offline.
- `lazyWithReloadUsing` keeps the loading fallback while offline and retries the import once the browser is back
  online; the retry then applies the existing reload-once rule for a stale file or rejects to the boundary.

## Verification

- Red first: `client/src/lib/lazyWithReload.test.tsx` (offline keeps loading and loads after reconnect; retry after
  reconnect still reloads once for a stale file) and `client/src/lib/staleChunkRecovered.test.ts` (no reload while
  offline) failed 3/3 before the fix, then passed 19/19 with `quietBoundary.test.tsx`.
- Local built server + local MySQL at 1280px after the fix: offline right after `/ask` load stays on `/ask` (no
  `chrome-error`); the full offline-draft flow (fill, quote, offline, Enter, offline notice, reasons kept, 0 POSTs,
  reconnect, send 201, withdraw 200) passes; the held install/push chunk race stays on `/ask` and the page remains
  intact after reconnect.
- Required CI, merge, deploy and a matching live QA seeker-journey run remain pending; #5301 and #5300 stay open
  until that run passes.
