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
