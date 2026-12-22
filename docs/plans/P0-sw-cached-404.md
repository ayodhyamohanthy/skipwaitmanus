# P0-sw-cached-404: the service worker caches a 404 for a hashed asset and serves it cache-first

| Field | Value |
|---|---|
| Task / tier | `P0-sw-cached-404` / Tier 2 |
| Lane / branch | `p0-sw-cached-404` / `agent/queue/p0-sw-cached-404` |
| Packet | `docs/plans/P0-sw-cached-404.md` |
| Checked | main `aa4172aa2`, D-1117 |
| Depends on | none |

## Why

A browser with the SkipWait service worker registered can be left with a cached 404 for a
hashed page chunk. The worker then serves that 404 cache-first on every request for the
chunk, so every page that lazy-loads it shows the error boundary "Something went wrong."
until the next deploy changes the cache version.

Measured live, 22 Dec 2026 (web `0e5275f78`), in a browser with the worker registered:

- `caches.open("skipwait-shell-0e5275f78")` holds 404 responses for
  `/assets/jobLocation-CsW8E05S.js` and `/assets/CookieConsent-CNrvprjp.js`.
- `/jobs`, `/ask`, `/explore/stripe` and `/explore/cambly` render "Something went wrong."
  (the `GoalErrorFallback` boundary); `/plans` renders normally.
- The asset is healthy: `curl https://skipwait.me/assets/jobLocation-CsW8E05S.js` answers
  200 (1027 bytes), and a cache-busted `fetch` from the same page answers 200 (1025 bytes).
  The plain `fetch` answers 404 with an 80537-byte body, the cached entry the worker serves.
- `lazyWithReload`'s one reload cannot recover: the reload asks the worker again and gets
  the same cached 404, so the second failure reaches the error boundary.

Cause (`client/public/sw.js`, the `/assets/` branch of the `fetch` handler):

```js
caches.match(event.request).then(cached => cached || fetch(event.request).then(response => {
  const copy = response.clone();
  caches.open(VERSION).then(cache => cache.put(event.request, copy));
  return response;
}))
```

It caches every response, including a 404, and serves any cached entry without checking
`ok`. A transient 404 during a deploy (the new HTML asks for a chunk before the asset is
served) is stored under the current build's cache and served for the rest of that build.

## What to build (`owns`)

- **`client/public/sw.js`**:
  - In the `/assets/` (and brand icon) branch, serve a cached entry only when `cached.ok`;
    otherwise fetch, and cache the response only when `response.ok`. A non-OK response is
    returned to the caller and never stored.
  - On `activate`, after deleting old caches, delete any non-OK entry from the current
    cache (defence in depth for a cache written before this fix).
- **`client/src/lib/swCache.test.ts`** (new, red first): load `client/public/sw.js` in a
  `node:vm` sandbox with a fake cache and assert:
  - a 404 response for an `/assets/` request is not cached;
  - a cached 404 is not served: the handler fetches and returns the network answer;
  - an OK response is cached and served from cache on the next request;
  - `activate` deletes a cached non-OK entry from the current cache.
- **This packet**: Status line and evidence.
- **`docs/plans/tasks/1380-P0-sw-cached-404.json`** and **`docs/plans/assignments.json`**:
  the row (`node scripts/taskRows.mjs --write` canonical form).

No server, API shape, schema, migration, route, switch, environment key, dependency, price,
money, login, identity, privacy, legal-text or ranking-order change.

## 10/10 precheck (D-437)

- **Any seeker on desktop or phone, including a returning visitor with the worker
  registered:** a page chunk that 404s once is fetched again on the next visit and the page
  renders; a healthy chunk is still served from cache.
- **Truth:** the worker never turns a transient 404 into a permanent one.
- **Known behaviour unchanged:** offline navigation, the precached shell, the manifest and
  brand icons, push and notification click are unchanged.
- **Failure stays honest:** a real 404 still reaches the caller as a 404.
- **No new cost or risk:** one worker file and one test file.

## Acceptance

- Red-first tests in `client/src/lib/swCache.test.ts` fail on the current worker and pass
  after the fix; `client/src/lib/webPush.test.ts` stays green; `pnpm check`, design-token
  audit, migration lint, deploy-trigger check and `pnpm build` pass; required CI green on
  the exact head (D-082).
- After deploy, a browser with the worker registered renders `/jobs`, `/ask` and
  `/explore/<company>` (no "Something went wrong."), and the current cache holds no non-OK
  `/assets/` entry.
- No schema, migration, switch, environment key, dependency, price, money, login method,
  identity, privacy, legal or ranking-order change.

## Sources

- Live read 22 Dec 2026 (web `0e5275f78`): SW cache `skipwait-shell-0e5275f78` (two 404
  entries), `/jobs`, `/ask`, `/explore/stripe`, `/explore/cambly` error boundary, `/plans`
  OK, curl 200 and cache-busted fetch 200.
- Code read main `aa4172aa2`: `client/public/sw.js:7-9`; `client/src/lib/lazyWithReload.ts`.
- D-1110, D-437, D-153, D-434, D-200, D-085.

## Status

- P0-sw-cached-404: done — 512931a3c — DeepSeek V4.1 Flash 1214 · 9291 — 2026-12-22 — branch agent/queue/p0-sw-cached-404. `client/public/sw.js` serves a cached `/assets/` or brand-icon entry only when `cached.ok`, caches a response only when `response.ok`, and on `activate` deletes any non-OK entry from the current cache after removing old caches; red-first `client/src/lib/swCache.test.ts` failed 3/4 before the change and passes 4/4 after, `webPush.test.ts` stays green (26/26 together); `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass (built `dist/public/sw.js` carries the fix); full local vitest 30,968 passed / 70 skipped with 9 failed files that are the 4 known macOS script flakes (`branchHygiene`, `classifyCiChange`, `syncClone`, `syncTidy`) and 5 load flakes that pass alone (`jobAsk`, `referralBonusRoutes`, `seekerAgentAccountSessions`, `seekerAgentCompanyAlerts`, `seekerAgentInterests` 91/91).
