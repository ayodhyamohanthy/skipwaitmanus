---
id: D-PENDING
date: 2026-12-26
status: active
affects: EDGE-app-shell-status
---
**Register `EDGE-app-shell-status`: the internal `/app-shell` asset answers 404 with the real page shell, because the unknown-HTML 404 rule in `functions/_middleware.ts` catches every path outside `KNOWN_ROUTE_PATTERNS` and `/app-shell` is not a route (#5581).**

CEO review under D-085, D-515 (stand-in, uncovered issues focus), D-200, D-437, D-434, D-1082 and D-153. Registers [EDGE-app-shell-status](../plans/EDGE-app-shell-status.md) only. Registration is not a release or a change in authority.

## (1) Evidence, 25 Dec 2026 (origin/main `028d52411`)

- Issue [#5581](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/5581), registered 25 Dec 2026: `https://skipwait.me/app-shell` answers **404** with the real app-shell body (25,317 bytes on the issue's read). Measured again 25 Dec 2026 20:01Z on origin/main `028d52411`: status **404**, 24,958 bytes, `content-type: text/html; charset=utf-8`; the body carries `<div id="root"></div>` and `<title>Search jobs and ask a verified employee for a referral — skipwait.me</title>` with `rel="canonical" href="https://skipwait.me/"`. `/app-shell.html` answers 308 to `/app-shell`, so the asset has one public URL.
- `functions/_middleware.ts:489-491`: `const status = response.status === 200 && isHtml && !isKnownRoute(url.pathname) && !isVerificationFile(url.pathname) ? 404 : response.status;` — the rule that stops the SPA answering 200 at an unknown URL. `/app-shell` is not in `KNOWN_ROUTE_PATTERNS` (`:27`), so the 200 HTML asset is downgraded to 404.
- `functions/_middleware.ts:271`: `isVerificationFile(pathname)` is the existing named exemption for real static HTML files (`/yandex_<hex>`), pinned in `scripts/pagesSecurityHeaders.test.ts:41-46` (`statusFor("/yandex_...")` 200, `/anything` 404; `statusFor` at `:33`).
- `/app-shell` is a real built asset, not an app screen: `scripts/prerender-public-pages.tsx:730` writes `dist/app-shell.html`; `functions/explore/[slug].ts:20,43,57` reads it through the `ASSETS` binding (`APP_SHELL_PATH = "/app-shell"`, which bypasses middleware); `shared/inviteUnfurlPage.ts:16` maps the `invite` unfurl kind to `/app-shell`; `scripts/companyPageFunction.test.ts:55,78` and `scripts/inviteUnfurlEdge.test.ts:115` assert that binding URL. The jobs function comments (`functions/jobs/index.ts:13`, `functions/jobs/[id].ts:20`) describe the same generic shell.
- It is **not** a route to add to `KNOWN_ROUTE_PATTERNS`: `scripts/seoRouteCoverage.test.ts:36,41-42` fails when the middleware list and `client/src/App.tsx` disagree, and `App.tsx` has no `/app-shell` screen.
- Why it matters even though the 25 Dec job-page outage was schema skew (#5580): a public URL that serves the right body with a 404 teaches every reader of the status code that the asset is missing; issue #5581 records that it sent one live-incident diagnosis down the wrong path for exactly that reason.

**Not already covered.** No row names it (`docs/plans/assignments.json`, 1,573 rows on origin/main `028d52411`), no open pull request names `/app-shell` or #5581 (checked 25 Dec 2026 20:05Z), and no decision file mentions it.

## (2) Ruling

Register Tier 2 row `EDGE-app-shell-status` (lane `edge-app-shell-status`, branch `agent/queue/edge-app-shell-status`, packet `docs/plans/EDGE-app-shell-status.md`, `syncedTo: D-1283`, dependsOn none) with owns `functions/_middleware.ts`, `scripts/pagesSecurityHeaders.test.ts`, the packet, its task row file `docs/plans/tasks/1480-EDGE-app-shell-status.json` and `docs/plans/assignments.json`:

- add `export function isInternalAsset(pathname: string): boolean` beside `isVerificationFile` (`:271`), true for `/app-shell` (tolerating one trailing slash the way `isKnownRoute` normalises at `:194`), false for `/app-shells`, `/app-shell/x` and every route;
- include `!isInternalAsset(url.pathname)` beside `!isVerificationFile(url.pathname)` in the unknown-HTML status condition at `:491`, leaving every other path and the existing noindex handling unchanged;
- keep the now-200 shell out of the index: give the internal asset `X-Robots-Tag: noindex, follow` (add `/^\/app-shell\/?$/` to `PRIVATE_ROUTE_PATTERNS` at `:210`, or the same direct check beside it at `:485`), because once the shell stops carrying 404 a crawler that finds the URL must not index an empty page that claims the home canonical (`/app-shell` carries `rel="canonical" href="https://skipwait.me/"`); this follows D-1082's rule that non-page routes never claim the home canonical;
- red-first `scripts/pagesSecurityHeaders.test.ts`: `isInternalAsset("/app-shell")` and `isInternalAsset("/app-shell/")` true, `isInternalAsset("/app-shells")` and `isInternalAsset("/app-shell/x")` false; `statusFor("/app-shell")` is 200 and the body still carries `<div id="root"></div>`; `statusFor("/anything")` stays 404; the `/app-shell` response carries `X-Robots-Tag: noindex, follow`. No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal or ranking-order change.

## (3) Why 5/10

The asset is internal and the wrong status is invisible to a normal visitor, but it is a live, always-reproducible wrong status code on `skipwait.me`, it misled a live-incident diagnosis on 25 Dec, and the fix is a named predicate beside the existing verification-file exemption with a focused test in an existing suite. It is not higher because no seeker or referrer journey breaks on it, and it waits behind the `validThrough` red-main work on the same day's board.

**Strongest counterargument:** the URL is internal and unlinked, so a 404 for it is arguably conservative — it keeps the shell out of the index; answering 200 adds a page to guard. Answer: `/app-shell` is a real published asset, a 404 on a real asset is wrong, and the guard is the same `X-Robots-Tag: noindex, follow` every other non-page route already carries.

Affects tasks: EDGE-app-shell-status

## Unchanged

No product behaviour, scope, owner, runtime, price, money, login, identity, privacy or legal text.
