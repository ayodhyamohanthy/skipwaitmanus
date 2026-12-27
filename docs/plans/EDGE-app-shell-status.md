# EDGE-app-shell-status: `/app-shell` answers 200 because it is an internal asset, not an unknown route

**Registration only · 26 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-1288.md) · `agent/queue/edge-app-shell-status` · no dependencies. Implementation needs a separate assignment.

**Human:** A person debugging the live site (or a probe) reads `https://skipwait.me/app-shell` as 404 while the real shell is served. The edge should answer 200 for a real asset and keep that shell out of search.

## Evidence (25 Dec 2026; code re-read on main `028d52411`, 26 Dec 2026)

Issue [#5581](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/5581), registered 25 Dec 2026:

- `https://skipwait.me/app-shell` answers **404** with the real app-shell body: 25,317 bytes on the issue's read.
- Measured again 25 Dec 2026 20:01Z on origin/main `028d52411`: status **404**, 24,958 bytes, `content-type: text/html; charset=utf-8`; the body carries `<div id="root"></div>`, `<title>Search jobs and ask a verified employee for a referral — skipwait.me</title>` and `rel="canonical" href="https://skipwait.me/"`.
- `/app-shell.html` answers 308 to `/app-shell`, so the asset has one public URL.

Code read main `028d52411`:

- `functions/_middleware.ts:489-491` — `const status = response.status === 200 && isHtml && !isKnownRoute(url.pathname) && !isVerificationFile(url.pathname) ? 404 : response.status;` — the rule that stops the SPA answering 200 at an unknown URL. `/app-shell` is not in `KNOWN_ROUTE_PATTERNS` (`:27`), so the 200 HTML asset is downgraded to 404.
- `functions/_middleware.ts:271` — `isVerificationFile(pathname)` is the existing named exemption for real static HTML files (`/yandex_<hex>`); `scripts/pagesSecurityHeaders.test.ts:33,41-46` pins it (`statusFor("/yandex_...")` 200, `/anything` 404; `statusFor` at `:33`).
- `scripts/prerender-public-pages.tsx:730` writes `dist/app-shell.html`; `functions/explore/[slug].ts:20,43,57` reads it through the `ASSETS` binding (`APP_SHELL_PATH = "/app-shell"`, which bypasses middleware); `shared/inviteUnfurlPage.ts:16` maps the `invite` unfurl kind to `/app-shell`; `scripts/companyPageFunction.test.ts:55,78` and `scripts/inviteUnfurlEdge.test.ts:115` assert that binding URL. The jobs function comments (`functions/jobs/index.ts:13`, `functions/jobs/[id].ts:20`) describe the same generic shell.
- Not a route to add to `KNOWN_ROUTE_PATTERNS`: `scripts/seoRouteCoverage.test.ts:36,41-42` fails when the middleware list and `client/src/App.tsx` disagree, and `App.tsx` has no `/app-shell` screen.
- Why it matters: the 25 Dec job-page outage was schema skew (#5580), not this; but a public URL that serves the right body with a 404 teaches every reader of the status code that the asset is missing, and issue #5581 records that it sent one live-incident diagnosis down the wrong path for exactly that reason.

Not covered by any row, open pull request or decision (board and open PRs checked 25 Dec 2026 20:05Z; `docs/plans/assignments.json` has 1,573 rows on `028d52411`).

## What to build (`owns`)

- **`functions/_middleware.ts`**:
  - add `export function isInternalAsset(pathname: string): boolean` beside `isVerificationFile` (`:271`), true for `/app-shell` (tolerating one trailing slash the way `isKnownRoute` normalises at `:194`), false for `/app-shells`, `/app-shell/x` and every route;
  - include `!isInternalAsset(url.pathname)` beside `!isVerificationFile(url.pathname)` in the unknown-HTML status condition at `:491`, leaving every other path and the existing noindex handling unchanged;
  - keep the now-200 shell out of the index: give the internal asset `X-Robots-Tag: noindex, follow` (add `/^\/app-shell\/?$/` to `PRIVATE_ROUTE_PATTERNS` at `:210`, or the same direct check beside it at `:485`), because once the shell stops carrying 404 a crawler that finds the URL must not index an empty page that claims the home canonical (`/app-shell` carries `rel="canonical" href="https://skipwait.me/"`); this follows D-1082's rule that non-page routes never claim the home canonical.
- **`scripts/pagesSecurityHeaders.test.ts`** (red first): `isInternalAsset("/app-shell")` and `isInternalAsset("/app-shell/")` true, `isInternalAsset("/app-shells")` and `isInternalAsset("/app-shell/x")` false; `statusFor("/app-shell")` is 200 and the body still carries `<div id="root"></div>`; `statusFor("/anything")` stays 404; the `/app-shell` response carries `X-Robots-Tag: noindex, follow`.
- **This packet**, **`docs/plans/tasks/1480-EDGE-app-shell-status.json`** and **`docs/plans/assignments.json`**: row state only.

Not in scope: any route or screen added to `KNOWN_ROUTE_PATTERNS` or `client/src/App.tsx`, the jobs/explore/invite function bodies, the asset's own HTML, the unknown-path 404 rule for any other path, and any change to schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal text or ranking order.

## 10/10 precheck (D-437)

- **Any reader of the status code:** `/app-shell` answers 200; `/app-shell.html` keeps its 308 to it; every unknown path still answers 404.
- **Search:** the 200 shell carries `X-Robots-Tag: noindex, follow` and is not an indexable duplicate of the landing that claims its canonical.
- **Accessibility, empty, error, offline:** no visible UI change; the body and headers for every routed page are unchanged.
- **Truth (D-153):** the status now matches what is served; no copy or promise changes.

## Acceptance

- Red-first `scripts/pagesSecurityHeaders.test.ts` fails before the change and passes after; the focused suite passes with the change.
- Live after deploy (cache-busted): `https://skipwait.me/app-shell` answers 200 with `<div id="root"></div>` and `X-Robots-Tag: noindex, follow`; `https://skipwait.me/anything` still answers 404; `/app-shell.html` still 308s to `/app-shell`.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, `pnpm build` and the full test run on the branch merged with latest main pass; required CI green on the exact head (D-082).
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal or ranking-order change.

## Sources

- Issue [#5581](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/5581) (registered 25 Dec 2026; measured again 25 Dec 2026 20:01Z on origin/main `028d52411`).
- `functions/_middleware.ts:27,194,210,271,485,489-491`; `scripts/prerender-public-pages.tsx:730`; `functions/explore/[slug].ts:20,43,57`; `shared/inviteUnfurlPage.ts:16`; `scripts/pagesSecurityHeaders.test.ts:33,41-46`; `scripts/seoRouteCoverage.test.ts:36,41-42`; `scripts/companyPageFunction.test.ts:55,78`; `scripts/inviteUnfurlEdge.test.ts:115`.
- D-1082, D-1283, D-1275, D-437, D-153, D-434, D-200, D-085.

## Status

- EDGE-app-shell-status: todo — registered by CEO review (decision file `D-1288`, 26 Dec 2026) — new-provider-13/deepseek/deepseek-v4.1-flash-1214-fre · fbde — no implementation yet.
- EDGE-app-shell-status: in progress — new-provider-12/deepseek/deepseek-v4.1-flash-1214-fre · e087 — 2026-12-26 — branch agent/queue/edge-app-shell-status
- EDGE-app-shell-status: re-synced to D-1289 (D-202) — DeepSeek V4.1 Flash 1214 · c4a3 — 2026-12-26 — read D-1284–D-1289 in full: D-1288 is this row's own registration and matches the packet's scope, owns and acceptance; D-1284 (`AGENT-ACT-referral-share-card`), D-1285 (`GROWTH-perf-budget` unblock), D-1286 (`REFER-otp-landing-repeat` unblock), D-1287 (`FIX-unit-focusscope-teardown-timer`) and D-1289 (`PROCESS-decision-id-assign-at-land`) register or rule on other rows; none changes this packet; no code change. `syncedTo: D-1289`.
- EDGE-app-shell-status: done — b8c6a4f794 — verified 2026-12-26 (verification re-sync, D-942) by new-provider-12/deepseek/deepseek-v4.1-flash-1214-fre · 29b1 — [PR #5763](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/5763) (head `a56e27f37d`, merged 2026-12-26T10:26:04Z, 18/18 checks green) merged as `b8c6a4f794`, an ancestor of `origin/main`; it changed only `functions/_middleware.ts` (`isInternalAsset` for `/app-shell` with optional trailing slash, `/^\/app-shell\/?$/` in `PRIVATE_ROUTE_PATTERNS`, `!isInternalAsset(url.pathname)` in the status condition), `scripts/pagesSecurityHeaders.test.ts` and this packet. Live checks 26 Dec 2026 (live build `3e40d6fe6`): `GET https://skipwait.me/app-shell` answers 200 with `<div id="root"></div>` and `x-robots-tag: noindex, follow`; `/anything` answers 404; `/app-shell.html` 308s to `/app-shell`. Focused `scripts/pagesSecurityHeaders.test.ts` 6/6 pass on main. Every acceptance leg passed; no schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal or ranking-order change.
