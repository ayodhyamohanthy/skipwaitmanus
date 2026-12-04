# #2087: `/explore` on slow 4G

Scheduled live QA run 47293705341 measured signed-out `/explore` at 390 px on the slow-4G profile (150 ms latency, 200 kB/s down, 4× CPU). Its LCP was 4,212 ms, over the 4,000 ms budget (`NETWORK_BUDGET`). The day before it was 3,652 ms. On both days `/jobs` loaded faster on the same main bundle (3,196 and 3,324 ms).

## Cause

`/explore` is a lazy page: its own code is 36 chunks, about 52 kB compressed. The page's HTML asked only for the main bundle. The browser learned that it needed Explore's chunks only after the 839 kB main bundle had downloaded and run. That added a second round of downloads before the first paint, which `/jobs`, with less page code, mostly avoids.

## Fix

`pnpm build` now writes Vite's build manifest. The prerender step (`scripts/routePreload.ts`) reads Explore's chunk graph from it and adds one `<link rel="modulepreload">` per chunk to `explore.html`. Those downloads now start next to the main bundle instead of after it. Two kinds of chunk are left out: the entry chunk and code the page loads only later on demand. The manifest is deleted after the prerender, so Pages never publishes it. A missing or malformed manifest fails the build instead of silently dropping the preload.

Only `/explore` is listed (`ROUTE_PAGE_MODULES`). Other pages and `app-shell.html` are unchanged.

## Local measurement

This is the built app with the same web build flags as `deploy-pages.yml`: Sentry and WorkOS are on, and the main bundle is 838,866 bytes, the same size as live. It is served gzip-compressed at about Cloudflare's size (263 kB), signed out, with the slow-4G profile and API answers delayed 700 ms. Each figure is the median of 5 runs.

| `/explore` at 390, signed out | HTTP/1.1 | HTTP/2 |
|---|---|---|
| before | 4,144 ms | 3,688 ms |
| after | **3,504 ms** | **3,460 ms** |

The local HTTP/2 server shares bandwidth evenly between streams. With that, the preloaded chunks slow the main bundle, so the HTTP/2 gain (228 ms) is the cautious figure. Cloudflare follows Chrome's request priorities, which send the chunks after the main bundle, so the live gain should fall between the two columns. Live QA's next scheduled run is the acceptance.

Two other changes were tried and dropped:

- **Preloading the 500 and 700 font weights** that the page reveal waits for. LCP got worse (3,624 ms), because the fonts took bandwidth from the main bundle.
- **Making the API slower.** Answers delayed 1,800 ms instead of 100 ms did not move the paint, so no API call is on the critical path.

## Checks

- No chunk is requested twice with the service worker blocked, as live QA runs.
- The `/explore` journeys pass on the built app: `company-jobs`, `mobile-app-shell-release`, `mobile-v2-release` and `referral-title`, 18 of 18.
- `explore-1280.png` and `explore-390.png` show the page after the change. Before and after were pixel-identical at both widths, with no horizontal overflow and no page error. In the first comparison run the 1280 pair differed once, and the rerun matched.
