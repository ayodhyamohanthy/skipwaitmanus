# PERF-phone-budget-2500-next — phone speed budget measurements (21 Dec 2026)

Local production build, 390×844, Slow 4G (150 ms RTT, 200 KB/s down, 93.75 KB/s up), 4× CPU, cache disabled,
measured with `e2e/perfBudget.e2e.ts` (`pnpm build` + the local e2e server on an isolated database).

| Route | Main baseline (`429a4cd37`) | After this branch (range over runs) | Budget |
|---|---:|---:|---:|
| `/` | 4532 ms | 3686–4058 ms | 2500 ms |
| `/explore` | 4155 ms | 3268–3479 ms | 2500 ms |
| `/requests` | 4497 ms | 3105–3164 ms | 2500 ms |
| `/referrer-home` | 5161 ms | 2963–3050 ms | 2500 ms |
| `/queue` | 5562 ms | 3237–3686 ms | 2500 ms |
| `/inbox` | 4487 ms | 3566–3601 ms | 2500 ms |

The host was under load 7–30 during the runs, so the ranges are noisy. All six routes remain above 2500 ms;
issue #2239 stays open.

## What changed

- **Entry bundle 166 → 131 KB gzip.** The i18n copy catalogue (English deck + hi/es/pt locale files, ~35 KB
  gzip) moved out of the entry: `client/src/lib/i18nStore.ts` holds the language state without the catalogue,
  `client/src/lib/i18n.ts` keeps `useT` and imports the catalogue with the translating screens
  (`CompanyResponseTime`, now lazy in `/requests`).
- **Early route-data prefetch works under the container CSP.** The inline `<script>` in `client/index.html`
  was blocked by the container's enforced `script-src 'self'`; it is now the external same-origin
  `client/public/sw-prefetch.js` (loaded `async` in `<head>`), which Pages and the container both run. A
  server-set `sw_signed_in` hint cookie (`server/_core/staticAssets.ts`, set on HTML responses when the
  session cookie is present) lets a first visit with a session cookie start the prefetch without a
  localStorage mark. Prefetched reads: `auth.me` (every route), two credit summaries and the trust-score
  summary (signed in), `/queue` access + inbox new/saved + home + preferences, `/inbox` bundle + seeker list,
  `/referrer-home` bundle, `/requests` mine/interests/Skippy, `/explore` companies/default location.
  `client/src/lib/authPrefetch.ts`, `creditsPrefetch.ts`, `queuePrefetch.ts`, `shellPrefetch.ts` take each
  answer once; a stale, absent or failed answer asks the server normally.
- **Route shells.** `/queue` gets its own shell (`queue.html`) with the MyCompanyInbox graph; route shells
  preload the four Instrument Sans weights the reveal waits for and drop the landing's SW Instrument Sans
  preloads; the `/requests` and `/queue` shared-chunk skip lists were removed because skipped chunks were
  discovered only after the entry executed (1630 → 2939 ms on `/requests`).
- **Route-chunk graph.** Lazy below-the-fold panels: referrer-home (bonus tracker, trust score, impact card,
  invite card, DM kit, open candidates, wall picks, find candidates), queue review pane (pre-accept question,
  rules review, vouch evidence, pass sheet), requests sheets (share, invite, reconfirm, interested-in-you,
  answer-time), explore (best bets, company demand, discovered-company jobs), `HomeSignedIn`, `GoalMoreMenu`,
  `AppShell`'s account menu and welcome, `ReferrerFindNudge`, the referrer passkey ceremony
  (`referrerPasskeyCeremony.ts` loads on click). `landingMeta.ts` holds the small landing constants so
  non-landing pages do not pull the landing copy deck; `shareImpactCopy.ts` splits the impact-card copy from
  the design deck; route pages import goal components directly instead of through the barrel.
- **Deferred chrome.** Install/push/badge UI mounts after the page is interactive (`DeferredChrome` in
  `client/src/main.tsx`), so its chunks do not compete with the route's data.

## Remaining gap

~0.5–1.5 s per route, dominated by the 131 KB gzip entry (react-dom ~55–60 KB gzip, the tRPC/react-query
stack, tailwind-merge), the 39 KB gzip CSS and the 70 KB Instrument Sans weights. The next cuts need the
entry bundle (the tRPC stack or tailwind-merge) or the CSS/font payload.

## 25 Dec 2026: entry cut (landing-island widgets loaded on demand)

CI perf-budget sample on main `80b579d9c` (run 51735934296, artifact `perf-budget-51735934296-1-shard1`,
6/6 valid routes, 0 integrity failures, 6 overruns): home 3470.8, explore 3284, requests 3152.5,
referrer-home 3505.4, queue 3118.5, inbox 4084.6 ms. All six are still above 2500 ms.

The entry bundle was 649.5 KB raw (205.4 KB gzip) before this change. `client/src/main.tsx` imported the
landing-island widgets statically, so every route carried the landing copy decks (English, Spanish, Portuguese),
the globe/hero widgets and the job-link schema they read. The island exists only on the public landing:
the widgets are now one dynamic chunk and load only when `#sw-hero-island` is on the page. The build measured
in this checkout: entry `index-DUT9Nikp.js` 519.8 KB raw (160.5 KB gzip, 148.8 KB brotli), 129.8 KB raw / 44.9 KB
gzip smaller. The landing keeps its prerendered hero in the HTML; its widgets attach when the chunk arrives.

Remaining entry (mapped from the build source map, minified KB): react-dom 176.6, zod 97.1, tRPC stack 81.2,
@tanstack/query-core 34.8, tailwind-merge 25.0, App.tsx 25.0, superjson 13.9. CI numbers on this branch are
not measured yet; issue #2239 stays open.

## 26 Dec 2026: request waves, precompressed assets, font preloads and access prefetch

Local production build in this checkout (`pnpm build`, q11 brotli sizes):

| Route | JS assets | JS brotli | HTML brotli | Modulepreloads | Font preloads |
|---|---:|---:|---:|---:|---:|
| `/` | 37 | 220,868 B | 25,072 B | 36 | 2 |
| `/explore` | 40 | 228,100 B | 6,595 B | 39 | 2 |
| `/requests` | 39 | 215,629 B | 6,346 B | 38 | 2 |
| `/referrer-home` | 31 | 209,899 B | 6,328 B | 30 | 2 |
| `/queue` | 47 | 235,658 B | 6,566 B | 46 | 2 |
| `/inbox` | 23 | 189,602 B | 6,065 B | 22 | 2 |

- `vite.config.ts` sets `rollupOptions.output.experimentalMinChunkSize: 30000`, cutting request waves on HTTP/1.1
  (explore 59→40, inbox 36→23, queue 63→47 requests) at ~10–15% more compressed bytes.
- `scripts/prerender-public-pages.tsx` writes `.br` (brotli quality 11) and `.gz` (gzip level 9) siblings for
  text assets >= 1 KB; `server/_core/staticAssets.ts` serves those siblings first instead of compressing on the
  request event loop.
- The landing (`index.html`) now preloads the Home page graph with its HTML; brand font preloads are limited to
  Instrument Sans 400/600 (the 500/700 weights load from the stylesheet).
- `RequestRedirect` is lazy-loaded, removing `requestRedirect`, the shared company schema and Zod from the entry
  graph (entry `index-DNiCT7GU.js` 529,033 → 463,279 B raw).
- `client/src/main.tsx` starts the reveal fonts eagerly only when the page defines `__swReveal`.
- `client/public/sw-prefetch.js` starts `/api/company-referrals/access` with the HTML on `/inbox` and
  `/referrer-home`.

The matching CI perf-budget sample is not measured yet; issue #2239 stays open.

## 26 Dec 2026, round 2: shell preload, lazy chrome, parallel inbox reads, two font weights

The first CI sample on this branch read home 2738.5, explore 2808.7, requests 2590.4, referrer-home 3338.3,
queue 2943.4, inbox 3968.8 ms (6/6 valid, six overruns). The follow-up changes:

- Dropped `experimentalMinChunkSize`: the merged shared chunks inflated the referrer route graphs and their
  lazy shell chunks, so the request-wave win did not hold on `/inbox` and `/referrer-home`.
- `/inbox` and `/referrer-home` shells preload `src/components/AppShell.tsx` with the HTML, so the lazy shell
  and its static imports do not wait for the entry to run (local mock trace: inbox root mounts ~0.8 s sooner).
- `/inbox` starts `/api/company-referrals/mine`, `/api/company-referrals/access`,
  `/api/company-referrals/inbox?scope=new` and `?scope=completed` in parallel at HTML parse; the referring query
  takes those early answers once (`queuePrefetch` keys `fresh`/`completed`), matching the parallel `/queue` path.
- The shell claim-offer slot is lazy (`ShellClaimOffer.tsx`) and deferred 800 ms; claim-offer/payment/subscription
  chunks are absent from referrer route graphs and from `AppShell`/`GoalAppShell` static graphs.
- Passkey sign-in/step-up components are lazy and the availability hook moved to
  `referrerPasskeyAvailability.ts`, gated on `isLoaded`; verified reader routes no longer fetch passkey
  availability or load those chunks.
- `/queue` and `/referrer-home` write their head metadata through `applySignedInSeo` and
  `shared/signedInRouteMeta.ts`; `shared/publicRoutes.ts` (the public registry) leaves their graphs.
- `GIVE_FEEDBACK_ENABLED` moved to `shared/feedbackFlags.ts`, keeping `shared/feedback.ts` (copy deck + Zod)
  out of `AccountMenu`/`GoalMoreMenu` first paint.
- `DeviceAutoPrompt` waits 1.2 s after mount; the account menu and `GoalMoreMenu` wait 1.5 s/1.2 s and the shell
  claim-offer slot 1.2 s; the feedback modal and install sheet are lazy inside the menus. The install bar, push
  offer, install prompt and badge mount 1.8 s after mount while `beginInstallVisit()` runs at boot, so the
  install-visit marker still records before a quick reload. `sw-prefetch.js` carries `fetchpriority="high"` so
  the data reads start before the modulepreload graph saturates the connections.
- `@fontsource/instrument-sans` imports only 400 and 600 (`REVEAL_FONT_WEIGHTS` matches); the landing's SW
  Instrument Sans faces are unchanged. Local mock trace fonts loaded: 68 → 34 KB brotli.

Local mock Slow-4G trace (production build + mocked instant APIs, 390×844, 4× CPU, cache disabled): `/inbox` ~2.3–2.7 s, `/referrer-home` ~2.4 s, `/queue` ~2.7 s on a loaded host (noisy). The matching CI perf-budget sample is measured again on
the pushed head; issue #2239 stays open until a valid CI sample is ≤ 2500 ms on all six routes.

## 26 Dec 2026, round 3: landing snapshot marker, Explore meta, credit prefetch ownership

- The mobile landing snapshot now carries `data-testid="goal-mobile-landing"` so the prerendered landing
  content (with the hero island) is visible and answerable before React hydration; the landing still waits on
  its auth.me read for data readiness.
- `/explore` writes its head through `applySignedInSeo` and `EXPLORE_ROUTE_META` (the same source
  `shared/publicRoutes.ts` uses), removing the public registry and `seo.ts` from the explore graph.
- `/requests` takes `companyIdentityOf` directly from `shared/companies` instead of the inbox thread module.
- `useCreditBalance` consumes its one early prefetched credit summary only on the first read; retries and
  refetches (for example after sending a referral request in the withdraw journey) ask the server and do not
  take the claim-offer consumer's prefetched answer.

## 26 Dec 2026, round 4: early fetch preloads and one icon chunk

- Each perf route's shell/prerendered HTML now starts its early reads as
  `<link rel="preload" as="fetch" crossorigin="..." fetchpriority="high">` tags directly after the charset meta,
  before the stylesheet, entry and modulepreload graph. On mocked Slow 4G the data reads that used to finish at
  ~2.3–2.6 s now finish at ~0.4 s. The links mirror `sw-prefetch.js` (`use-credentials` for signed-in reads,
  `anonymous` for explore's same-origin reads), so the fetch takes the preloaded answer once.
- Lucide icons are grouped into one `icons` chunk by `manualChunks`; route graphs lose 6–12 HTTP/1.1 requests
  at the cost of ~8–10 KB brotli of extra icon bytes.

## 26 Dec 2026, round 5: one common goal chunk

- Beside `icons`, a curated `goal-common` chunk groups the tiny shared goal modules (list row, states, status,
  num, next step, filter chip, online status, referrer access, persist fn, slow load, page title, credits
  prefetch, skippy access/entry, and the small shared registries). Route graphs drop from 40–49 requests to
  21–30 (queue 27, requests 21, explore 30, home 24, inbox 16, referrer-home 8) for ~7–10 KB brotli more.
- CI sample on `2a0f856c6`: home 2377 (within), explore 2777, requests 2758, referrer-home 2355 (within),
  queue 2539, inbox 2515 ms.

## 26 Dec 2026, round 6: the balance query takes its early credit answer once per page

- `useCreditBalance` now claims its one early credit summary through `takePrefetchedCreditsForBalance()`,
  a page-level once flag beside `__swCredits`, instead of a per-hook `useRef`. The balance query has more
  than one observer (the shell pill and the ask composer), and React Query keeps the queryFn of whichever
  observer rendered last; the per-hook flag let an invalidation refetch after sending a referral request
  take the still-waiting claim-offer early answer (the old 3-referral summary) instead of asking the
  server, which kept the withdraw journey's pill at 3. After the first read, retries and refetches always
  ask the server; the second early answer stays for the claim-offer check.
- `creditsPrefetch.test.ts` covers the once-per-page balance claim and leaves the other answer for the
  claim offer. `pnpm check` passes; the withdraw journey's CI rerun and the next perf-budget sample are
  pending.

## 26 Dec 2026, round 7: no artificial skeleton hold, fewer early reads, one inbox page mount

Local production-build score with the Slow-4G harness (390×844, 200 KB/s, 150 ms, 4× CPU, mocked instant APIs,
fresh context per route): home 2244, explore 2245, requests 2048, referrer-home 2369, queue 2093, inbox 2340 ms
(all six under 2500 ms on the loaded host; measurements fluctuate ~100–200 ms run to run).

- `scripts/prerender-public-pages.tsx`: route shells no longer emit the fetch preload links twice; the final
  page (`write`) adds them once. `/inbox` had 14 fetch preload tags for 7 URLs; `/queue` 16 for 8.
- `sw-prefetch.js` starts one credit-summary read (the shared balance query's), not two; the deferred claim-offer
  check asks the server itself when the early answer was already taken. The trust-score read starts only on
  `/ask`, `/requests` and `/referrer-home`, the routes that render `TrustScoreCard`; `/`, `/explore`, `/queue`
  and `/inbox` no longer spend a connection on a response no screen reads. The matching route-data preload
  links drop trust on those four routes.
- `client/src/lib/accountPreferences.ts`: `DisplayPrefsSync` and `useLanguageSync` share one in-flight
  `/api/account/preferences` read on the same sign-in mount (two requests → one).
- `useSlowLoad`: when a route's reads were prefetched (their early answers are waiting), `MyRequests`,
  `MyCompanyInbox` and `GoalInbox` pass `minVisibleMs: 0`; the 300 ms minimum skeleton hold was hiding an
  already-ready page. Non-prefetched loads keep the 300 ms hold. (`sw-prefetch.js` holders are checked with
  `hasPrefetchedRequests` / `hasPrefetchedQueue`.)
- `GoalInbox` starts the referring query beside the access check when its early list answers are waiting (so
  it consumes them in the same render round instead of after the verdict), and still waits for the verdict on a
  session without prefetched lists so an unverified reader asks for no protected data. `UnifiedInbox` imports
  `GoalInbox` statically behind its Suspense fallback, removing a second lazy boundary.
- `SignedInWelcome` imports statically in `AppShell`/`GoalAppShell` (no late 1.2 KB chunk or Suspense retry
  after commit). `AppToaster` and the alerts badge mount through `DeferredMount` (800 ms) so their chunks and
  the notifications query do not compete with the route's first content; the toast focus test waits for the
  deferred toaster.
- The duplicate-credits ownership fix from round 6 stays (one balance early answer per page); focus tests for
  preload, prefetch, inbox, shell and toast suites pass; `pnpm check` and `pnpm build` pass.

The matching CI perf-budget sample on this round's head is pending; issue #2239 stays open until a valid sample
is ≤ 2500 ms on all six routes.

## 27 Dec 2026, round 8: single boundaries, trimmed route graphs, fewer early reads

CI samples while this round was built (all 6/6 valid, 0 integrity failures):
- `82aa2566d` (`perf-budget-51998393482-1-shard1`): home 2405.9 (within), explore 2614.5, requests 2262.0
  (within), referrer-home 2617.1, queue 2397.8 (within), inbox 2505.2 — 3 overruns.
- `3c68e6b7e` (`perf-budget-51995495738-1-shard1`): home 2549.3, explore 2527.5, requests 2211.6,
  referrer-home 2541.4, queue 2225.3, inbox 2672.1 — 4 overruns.

Changes:
- `/inbox` and `/referrer-home` routes load `AppShell` and their page in one lazy route boundary
  (`Promise.all` in `App.tsx`), so the shell and page render in the same commit instead of a fallback between
  two nested lazy boundaries. The route-preload table still names the shell and page so both chunks preload.
- `shared/siteOrigin.ts` holds `SITE_ORIGIN` (re-exported by `shared/publicRoutes.ts`), so the home graph no
  longer pulls the 6 KB public route registry through `wallFront` (home graph 207.1 → 200.9 KB brotli).
- Referrer surfaces hide the credits pill, so `sw-prefetch.js`, route preloads and `AppShell` skip the credit
  summary read on `/queue` and `/referrer-home`; `/inbox` keeps it. Trust-score prefetch stays on `/requests`
  and `/ask`; `/referrer-home`'s lazy below-fold card asks when it mounts.
- `ASK_PREFILL_TTL_MS` moves to `client/src/lib/askPrefillTtl.ts` so `discoveryHandoff` no longer pulls
  `askPrefill`/`extensionHandoff` into `/explore` (explore graph 197.7 → 190.1 KB brotli).
- Passkey availability/lead for signed-out queue/referrer-home visitors loads by dynamic import on the
  signed-out branch only, dropping four passkey chunks from the signed-in queue/referrer-home graphs.
- Explore's `useReachTelemetry` hook is split from the reach schema/delivery core (`reachTelemetryHook.ts`);
  the first selection loads the core on demand (drops `reach`/`reachTelemetry` from the explore graph).
- Removed the unused IBM Plex Mono `@font-face` imports from the shared stylesheet (CSS 36.6 → 36.1 KB br).
- Hardened the pending-states and post-opportunity tests against the deferred alerts query and automatic
  access retry; rerouted toast test waits for the deferred toaster.

Local production-build score with the Slow-4G mock harness after these cuts: home 2255–2297, explore
2170–2173, requests 1936–1950, referrer-home 2276–2280, queue 1962–2020, inbox 2045–2072 ms (all under 2500 on
the loaded host). `pnpm check`, `pnpm build`, and focused suites pass; the next CI sample is pending.

## 28 Dec 2026, round 10: entry cut and fewer request waves

Reproduced the remaining cold-load boundary on current main with the local production build (390×844, Slow 4G,
4× CPU, cache disabled, 144 ms RTT measured): the entry (81.5 KB br) and `goal-common` (76.3 KB br) download
until ~1.7–1.8 s, then parse/hydrate runs until ~2.4–2.6 s; the route shell's fonts finish ~2.0 s and gate the
reveal. The route graphs also carried a long tail of tiny chunks (14–27 JS requests per route).

Changes:

- **The public route registry leaves the entry.** `client/src/lib/documentLanguage.ts` imported `publicRoute()`
  from `shared/publicRoutes.ts` for one field (`lang`), pulling the whole ~24.7 KB route table (and its
  `moneyCopy` import) into the entry chunk on every route. It now reads `publicRouteLang()` from the new small
  `shared/publicRouteLang.ts`, and `shared/publicRouteLang.test.ts` pins that table to `PUBLIC_ROUTES`.
- **Tiny shared route chunks folded into `goal-common`.** `journeyEvents`, `moneyCopy`, `GoalLanguageConsent`,
  `GoalVerifiedMark`, `useOnlineStatus`, `goalFlags` and the goal `pageTitle` each cost a separate HTTP/1.1
  request on the perf routes. `vite.config.ts` groups them beside the other shared goal modules (and fixes the
  stale `useOnlineStatus.tsx` suffix in the list; the file is `.ts`).

Route preload graphs from the local production build (JS files, raw / brotli bytes):

| Route | Before | After | JS br change |
|---|---:|---:|---:|
| `/` | 23 files, 762,535 / 213,160 | 22 files, 739,418 / 206,943 | −6,217 |
| `/explore` | 27 files, 718,529 / 199,920 | 26 files, 695,497 / 193,934 | −5,986 |
| `/requests` | 19 files, 709,795 / 193,440 | 16 files, 686,391 / 187,148 | −6,292 |
| `/referrer-home` | 14 files, 712,429 / 194,083 | 10 files, 686,635 / 186,774 | −7,309 |
| `/queue` | 22 files, 716,180 / 197,781 | 20 files, 693,421 / 191,665 | −6,116 |
| `/inbox` | 14 files, 690,737 / 188,207 | 10 files, 665,455 / 181,128 | −7,079 |

The local mock Slow-4G run (instant API fixtures) on this build measured 2107–2583 ms across the six routes on
a heavily loaded host; `pnpm check`, `pnpm build`, and focused suites (245 tests) pass.

CI perf-budget sample on the merged PR head (run 52184539744, artifact `perf-budget-52184539744-1-shard1`,
6/6 valid routes, 0 integrity failures): home 2175.4, explore 2209.6, requests 2395.6, queue 2259.9, inbox
2207.1 ms — 5/6 within the 2500 ms budget; referrer-home 2547.9 ms, 47.9 ms over. Issue #2239 stays open; the
next cut is the referrer-home below-fold lazy panels that mount at first commit and fetch their chunks ~200 ms
after it (defer them past first paint).

## 28 Dec 2026, round 11: defer referrer-home below-fold lazy panels

The referrer-home local Slow-4G timeline showed the below-fold lazy panels mounting at the first commit and
fetching their chunks ~200 ms after it (GoalSearchInput, GoalIconButton, companyOpportunities, GoalAppShell,
opportunityAskRules, ColleagueInviteCard, …), holding the measured ready point near 2.47 s. They now mount through
`DeferredMount ms={400}` in `client/src/pages/goal/referrer-home/GoalReferrerHome.tsx`:
`WallCareersPicksPanel`, `ColleagueInviteCard`, `GoalReferralLinkPanel`, `ReferrerDmKit`, `ReferrerBonusTracker`,
`TrustScoreCard`, `GoalImpactCard`, `OpenCandidates`, `FindCandidatesEntry`. The top content and the readiness
anchors (Referral requests heading and capacity progress bar) still render on the first commit; only the
below-the-fold panels wait. Local mock Slow-4G referrer-home: 2468–2575 → 2391–2429 ms (3 runs);
`vitest run client/src/pages/referrerHomeGoal.test.tsx client/src/pages/referrerHome.test.tsx` 77/77 and
`pnpm build` pass. CI perf-budget sample pending; issue #2239 stays open.

CI perf-budget sample on the merged PR #6299 head (run 52190252704, artifact `perf-budget-52190252704-1-shard1`,
6/6 valid routes, 0 integrity failures) was a uniformly slower runner than run 52184539744: home 2451.7,
explore 2575.8, requests 2513.5, referrer-home 2659.6, queue 2556.8, inbox 2443 ms — all six +112 to +370 ms
versus the previous sample, with referrer-home showing the smallest increase (+112 ms). Issue #2239 stays open;
next cut: defer the Cloudflare Web Analytics beacon (`beacon.min.js`, 31,853 B raw / 10,260 B compressed,
cross-origin, in `<head>` on every page) past the load event so its connection and download do not compete with
the route graph on a slow phone.

Verification re-sync (28 Dec 2026, D-986): PR #6358 merged as `db71f9cc6` (beacon loaded after window load +
`scheduleIdle` in `main.tsx`, removed from `index.html` head) is in main. Its CI perf-budget sample (run
52203269743, artifact `perf-budget-52203269743-1-shard1`, 6/6 valid routes, 0 integrity failures) has 2 overruns:
home 2303.4 within, explore 2659.5 over, requests 2399.4 within, referrer-home 2549.9 over, queue 2391.4 within,
inbox 2343.4 within ms. Issue #2239 stays open; the row stays todo on the fresh carrier
`agent/queue/perf-phone-budget-2500-next-20261224-20261225-20261226-20261227-20261228-20261228-20261228-20261228`;
next cuts: explore and referrer-home.

## 28 Dec 2026, round 13: route-specific shared chunks and the referrer DM-kit flag

The last valid CI sample (run 52203269743) left 2 overruns: `/explore` 2659.5 ms and `/referrer-home` 2549.9 ms.
The local production-build Slow-4G trace (390×844, 4× CPU, cache disabled, mocked instant APIs) showed two costs
on those routes' critical path: on `/explore` 26 preloaded chunks queued on the HTTP/1.1 6-connection limit, and
the brand fonts still downloading when React committed, so `html.sw-boot` (visibility:hidden) held the reveal until
~2.0–2.1 s; on `/referrer-home` the route chunk statically pulled the DM-kit contracts and the QR encoder even
though only the lazy `ReferrerDmKit` panel uses them.

Changes:

- **Route-specific shared chunks (`vite.config.ts` `manualChunks`).** `explore-common` gathers the modules only
  `/explore`'s first paint needs with no other perf route (`locationSearch`, `preferredLocation`,
  `useLocationDefault`, `locationDefault`, `explorePrefetch`, `abortSignals`, `companyDirectory`, `findModel`,
  `useCompanySearch`, `universalSearch`, `discoveredJobs`, `discoveryHandoff`, `jobLinkHosts`, `searchRequest`,
  `useIsDesktop`, plus `jobsResults` merged by Rollup). `search-common` gathers the hand-off modules the landing
  already shares with `/explore` (`search`, `referralUrl`, `askPrefill`, `askPrefillTtl`, `extensionHandoff`).
  `requests-common` holds `referralCircles`, `requestSharing`, `ownEmployer`, `askInvites`, `openAskSlots`,
  `requestsApi`, `askView`, `threadModel` and `flags` — Rollup had merged the first three into goal-common, so every
  route downloaded them. `referrer-common` pairs `referrerData` with `landedJourney`. `shared/alerts`,
  `shared/clientRouteFlags` and `shared/planEntitlements` are pinned in goal-common so the entry does not pull
  `requests-common` back into every route.
- **Referrer DM-kit switch split.** `REFERRER_DM_KIT_ENABLED` now lives in `shared/referrerDmKitFlag.ts` (re-exported
  unchanged from `shared/referrerDmKit.ts`); `GoalReferrerHome.tsx` imports the flag module, so the route chunk no
  longer carries `shared/referrerDmKit.ts` and `shared/qrCode.ts` (12.4 KB source) that only the lazily loaded
  `ReferrerDmKit` panel needs.

Modulepreload graph and total JS brotli (entry + modulepreloads, built `pnpm build`):

| Route | Modulepreloads before → after | JS brotli before → after |
|---|---:|---:|
| `/` | 22 → 18 | 208.7 → 205.7 KB |
| `/explore` | 26 → 9 | 198.8 → 194.4 KB |
| `/requests` | 15 → 10 | 187.7 → 186.7 KB |
| `/referrer-home` | 9 → 8 | 187.9 → 183.4 KB |
| `/queue` | 19 → 19 | 193.9 → 192.4 KB |
| `/inbox` | 9 → 9 | 182.0 → 180.5 KB |

Local Slow-4G mock (production build, 390×844, 4× CPU, cache disabled, mocked instant APIs; host load 34–43):
`/referrer-home` median 2045 ms over 5 runs (2005–2100; baseline median 2250 ms, 2226–2323) and `/explore` median
2163 ms over 5 runs (2136–2286; baseline 2052–2260 ms measured under lower host load). On both routes the reveal
(`sw-boot` removed) now lands at the first React commit instead of waiting for the brand fonts: bootRemoved ==
rootChild in every run (previously 100–290 ms later on `/explore`). `pnpm check`, `pnpm build`, and the focused
suites `scripts/routePreload.test.ts`, `scripts/perfBudget.test.ts`, `scripts/prerenderOutput.test.ts`,
`client/src/pages/explore.test.tsx`, `client/src/pages/referrerHomeGoal.test.tsx`,
`client/src/pages/referrerHome.test.tsx`, `shared/referrerDmKit.test.ts`,
`client/src/components/referrer-home/referrerDmKit.test.tsx`,
`client/src/components/referrer-home/goalReferralLinkPanel.test.tsx` pass (365/365). The matching CI perf-budget
sample on the new head and issue #2239 remain open.


Verification re-sync (28 Dec 2026, D-986): PR #6434 merged as `53bd4be11` (in main). Its CI perf-budget sample
(run 52237240396, artifact `perf-budget-52237240396-1-shard1`, source `0a232cddd` = merge of head `6fcc5c8ff` into
main `9a4af6bb5`, 6/6 valid routes, 0 integrity failures, 0 overruns) meets the 2500 ms budget on all six routes:
home 2252.6, explore 2469.1, requests 2300.0, referrer-home 2253.7, queue 2295.5, inbox 2204.2 ms. Issue #2239 is
CLOSED (completed) with the closing evidence comment. Live site answers 200 on all six routes; live commit
`f6ed86889` is older than the merge `53bd4be11` (live release `f6ed8688` red lights 4 holds landings, not this
acceptance). Row marked done.
