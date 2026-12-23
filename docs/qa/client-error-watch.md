# Client error watch — chunk-load failures

What Sentry holds for the "a cached shell references a chunk the deploy no longer serves" class, measured on
23 Dec 2026 through the skipwait org (project `skipwait-webapp`). This file exists because the defect below has been
visible for seven months and owned by nobody, which was the real failure: not the bug, but a 309-event issue sitting
unexamined while every count taken from it was wrong.

## The class, seven days to 23 Dec 2026

Search `message:"dynamically imported module"`; counts are period-scoped (the same query returns 71 at 24 hours, 288
at 7 days, 290 at 30 days).

| Issue | Route | Events, 7d | What it is |
| --- | --- | --- | --- |
| SKIPWAIT-WEBAPP-2 | `/jobs` | 155 | `JobsResultsPage` chunk missing. Open since 27 May 2026, 309 events lifetime, 60+ releases. 87 of a 100-event sample were HeadlessChrome: mostly our own walks. |
| SKIPWAIT-WEBAPP-4D | `/explore/*`, `/` | 62 | `DeviceAutoPrompt` chunk missing. 44 Chrome from four tight clusters in Indian cities, 16 headless, 1 dev machine. |
| SKIPWAIT-WEBAPP-4S | many | 62 | `DeviceAutoPrompt` variant. 62/62 HeadlessChrome inside an 18-minute sweep on 22 Dec. |
| SKIPWAIT-WEBAPP-5B | `/plans`, `/pricing` | 4 | `e.AppShell` undefined after a dynamic import. 2 Chrome, 2 Mobile Safari. |
| SKIPWAIT-WEBAPP-4V | `/components`, `/plans` | 4 | `DeviceAutoPrompt` variant. 3 headless, 1 Chrome. |
| SKIPWAIT-WEBAPP-4Z | `/ask` | 1 | HeadlessChrome. |
| SKIPWAIT-WEBAPP-1H | `/plans` | 3 | "Importing a module script failed." |

`message:"Loading chunk"` and `message:"ChunkLoadError"` return nothing: that phrasing is not in use.

## What cannot be measured yet

No event carries a user or session identifier (`sendDefaultPii: false`, no `Sentry.setUser`), so `userCount` is 0 on
every issue and "how many distinct sessions, and how many were returning" has no answer. Until 23 Dec 2026 the
release field carried the shell sha but nothing carried the person. `client/src/lib/sentry.ts` now tags every event
with `session_id` (per tab, in sessionStorage, stable across a reload) and `shell_sha`, so a failure on a shell older
than the live deploy is a filter rather than an inference.

## Ownership

**SKIPWAIT-WEBAPP-2 is the one to own.** It is a returning visitor's cached shell asking for a chunk the current deploy
does not serve, it has been open since 27 May 2026, and it has 309 events across more than 60 releases. Nobody is
assigned to it. Whoever owns the client shell and its cache headers owns this issue: the fix is a cache-header or
reload-path change, not a route fix, if the failures track the deploy boundary rather than a specific page.

Our own traffic is no longer part of these counts as of the same change: a headless browser does not initialize the
client reporter at all, and every walk that marks the page with `__swQaTraffic` is excluded as before. A walk that
spoofs a real user agent still needs the marker.
