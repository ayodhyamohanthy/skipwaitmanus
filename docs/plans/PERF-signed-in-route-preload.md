# PERF-signed-in-route-preload

**Row:** ROADMAP · **Tier:** 2 · **Lane:** perf-signed-in-route-preload · **Synced to:** D-512 · **Refs:** #2178

## Why

JOURNEY-referrer-10 gates warm referrer outreach (D-462) on a referrer journey run with no failed check. Issue #2178
blocks it. On Dec 6 run 47603184132 measured `/inbox` usable at 5305 ms against the 5000 ms slow-4G limit. PR #2479
(de49a69cf) fixed that: usable is now 4491 ms and 4436 ms in referrer-journey runs 48664359562 and 48665561920.
The same runs record `/inbox` LCP at 4168 ms and 4100 ms against the 4000 ms limit, and `/referrer-home` LCP at
3756 ms and 3968 ms, inside the limit by 32 ms in the second run. The QA filer posted "Still failing" on #2178 at
22:47 UTC on Dec 10, so the issue stays open. The picker counts BUG-2178 as done because #2479 merged, and it will
not hand the issue out again (see PICKER-bug-post-fix-failure). This row carries the remaining fix.

Cause: Cloudflare Pages has no `inbox.html` or `referrer-home.html`, so it serves both signed-in routes the
landing page's `index.html`. That page carries the hidden landing snapshot and no module preload for either page.
`/inbox` then loads its code in sequence: the app entry, then the lazy `src/pages/UnifiedInbox.tsx` chunk, then the
lazy `src/pages/goal/inbox/GoalInbox.tsx` chunk and its imports. On slow 4G every step adds a round trip before
`GoalInbox` renders its page heading, the LCP element. `/explore` had the same waterfall and fixed it by having
prerender write `explore.html` with the page's static graph preloaded (#2087, #2326, `scripts/routePreload.ts`).

## Change

- `@scripts/routePreload.ts`: a route may name more than one lazy module, because `/inbox` has two lazy levels.
  The graph walk, schema checks and shell deduplication stay unchanged.
- `@scripts/prerender-public-pages.tsx`: writes `inbox.html` and `referrer-home.html` from the app-shell
  template: the same head and boot scripts (the #2178 inbox boot script included) and an empty `#root`, with no
  landing snapshot or landing-only preloads. Each file preloads its route's static graph:
  - `/inbox`: `UnifiedInbox` and `GoalInbox`;
  - `/referrer-home`: `ReferrerHome`.

  Neither route is public: no snapshot text, sitemap entry or public-route declaration, and `robots.txt` already
  disallows `/inbox`.
- `@scripts/routePreload.test.ts` and `@scripts/prerenderOutput.test.ts`: red first. Each file exists, preloads
  every module of its route's graph exactly once, carries no landing snapshot, and leaves `index.html`,
  `explore.html` and `app-shell.html` unchanged.

Shared files: BUG-2344 (#2466) also edits `routePreload.ts` and `prerender-public-pages.tsx`. Whichever lands second
merges main and keeps both changes (D-314).

## Acceptance

- Local slow-4G A/B on a production build, signed-in referrer fixture, several paired runs: `/inbox` LCP drops, and
  `/referrer-home` does not get worse.
- Required CI green.
- After deploy, a dispatched referrer-journey Live QA run on a web release that contains the merge shows:
  - `/inbox` LCP under 4000 ms and usable under 5000 ms;
  - `/referrer-home` within its limits.
- The QA filer closes #2178 on that pass (D-409). Only that closure counts as live proof.

## Status

- Dec 11 2026: registered by Claude Code · db76 under the hourly supervision (D-415 (1), D-200). This is a docs-only
  pull request.
- PERF-signed-in-route-preload: done — Claude Code · db76 — 2026-12-11 — lands with branch agent/queue/perf-signed-in-route-preload. Local
  slow-4G A/B: `/inbox` LCP −490 ms, usable −381 ms, `/referrer-home` LCP −265 ms (`docs/qa/perf-signed-in-route-preload.md`).
  Live proof still pending: a referrer-journey Live QA run on a web release containing the merge, which closes #2178.
