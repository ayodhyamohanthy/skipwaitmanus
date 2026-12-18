# BUG-2879 `/explore/wipro` slow-4G LCP evidence — Refs #2879

Status: fix built and locally A/B-proven; live QA confirmation and the QA filer's closure remain pending (D-409). Issue #2879 stays open.

## Reported failure

Live QA issue [#2879](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/2879), run
[50062405100](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/50062405100): signed-in `network-public`
at 390px on `/explore/wipro` measured LCP **4560 ms** against the 4000 ms budget, release API `1f69e189` / web
`2c84dc36`.

## Live reproduction (twice, before editing)

Probe: the existing read-only `design/goal-ui/captures/bug-2344/capture.mjs` against `https://skipwait.me/explore/wipro`
(signed out, GET/HEAD only, service workers blocked, cache disabled, 150 ms latency, 200,000 B/s down, 93,750 B/s up,
4× CPU, 50 ms readiness polling, 1,500 ms settle). Both runs kept a stable ready API and web identity:
API `73162b3ba9ef5f70f715cdd78232b801764ff55d`, web `184c3f4530ba28f86883513bfab57990bc3d19e0`.

| Run | LCP ms | Primary usable ms | LCP element |
| --- | --- | --- | --- |
| 1 | 5,204 | 5,234 | React cost paragraph (`3 free referrals every month; extra referral requests use your balance…`) |
| 2 | 5,032 | 5,043 | Same React cost paragraph |

The probe's six blocked requests were POST telemetry/CSP/One-Tap calls; HTTP responses were all 200 and no app page error occurred.

## Root cause

Two first-paint costs combined on the company door:

1. **The 2.5 s boot failsafe started after the blocking stylesheet, not at navigation start.** The inline boot script
   in `client/index.html` is a classic script after Vite's stylesheet link, so it waited for the 58 kB stylesheet. On
   live the document arrived at ~1.4 s, CSS finished ~2.8 s, and the `setTimeout(..., 2500)` fallback therefore fired
   at ~5.3 s — after React had already committed at ~5.2 s. The company SSR snapshot stayed hidden the whole time, and
   the LCP element became the React paragraph.
2. **The company shell preloaded and mounted the whole ask composer/drawer graph on first paint.** `app-shell.html`
   carried 43 modulepreloads / 45 assets. They included `useAskComposer` (22.4 kB gzip), `OpenToReferralsPrompt`
   (6.9 kB), `ResumeAutofillBanner`, `AskInviteSheet`, `PostRulesGate` and their dependencies even while the drawer was
   closed. The entry also statically included `Home` and the Spanish/Portuguese landing copy via `App.tsx`.

## Fix

- `client/index.html`: the 2.5 s failsafe now uses `Math.max(0, 2500 - performance.now())`, measuring the existing
  deadline from navigation start. A fast bundle still sets `__swBootAlive` and takes the normal React reveal; the
  fallback still reveals only when the canonical path owns the snapshot (BOOT-no-wrong-snapshot).
- `client/src/App.tsx` + `client/src/pages/LocalizedLanding.tsx`: `Home` and the `/es`, `/pt-br` locale wrapper are
  lazy route chunks, so the landing and locale copy leave the main entry.
- `client/src/pages/ExploreCompany.tsx` + `client/src/pages/explore/CompanyAskDrawer.tsx`: the ask composer and drawer
  are one lazy chunk loaded on first Ask/open or after an idle prefetch following first paint. The component stays
  mounted after first open so closing keeps the draft; post/job/public-job selections are passed as an explicit request
  so every existing door entry path is preserved. `CompanyBonusSlot` keeps the auth read gated to the bonus feature.
- Regression coverage: `client/src/bootSnapshotReveal.test.ts` (navigation-time failsafe), `client/src/pages/exploreCompany.lazyDrawer.test.tsx`
  (module not mounted for first paint, loads on Ask and `?open=1`, remains mounted across close/reopen, static graph pin),
  plus the existing company-door/composer suites.

No dependency, copy, price, auth, privacy, API, schema or switch changed.

## Local paired slow-4G A/B

Both builds use the same production Vite flags (`VITE_WORKOS_ENABLED`, WorkOS/One-Tap client ids, `VITE_COMPANY_TYPEAHEAD`,
`VITE_BYOR_LINK`, `VITE_SHARE_IMPACT_CARD`, `VITE_COMPANY_CLAIM`, `VITE_BONUS_PAGES`) on the branch base plus the fix; the
local fixture answers `/explore/wipro` with the built `app-shell.html`, the live company SEO SSR snapshot and bootstrap,
and frozen public API GETs. Assets are served with Brotli quality 4 and the same `throttleSlow4G` profile as live QA
(150 ms latency, 200,000 B/s down, 4× CPU), fresh browser/context per sample, service workers blocked. Runs alternate
baseline then candidate.

| Pair | Baseline LCP ms | Baseline usable ms | Candidate LCP ms | Candidate usable ms |
| --- | --- | --- | --- | --- |
| 1 | 3,500 | 3,539 | 2,508 | 2,864 |
| 2 | 3,564 | 3,595 | 2,516 | 3,058 |
| 3 | 3,592 | 3,614 | 2,516 | 3,058 |

Built first-paint assets (`gzip -9` sizes, same flags):

| Asset group | Baseline | Candidate | Change |
| --- | --- | --- | --- |
| Entry JS | 323,999 B | 287,519 B | −36,480 B |
| Blocking CSS | 57,125 B | 57,125 B | 0 |
| Module-preload JS/CSS | 75,250 B | 36,729 B | −38,521 B |
| Total critical graph | 456,374 B | 381,373 B | −75,001 B (−16.4%) |
| Module preload hints | 43 | 25 | −18 |

## Behavior and 10/10 checks

At 390×844 and 1280×900 against baseline, candidate rendered the same `ExploreCompany` text, one primary
`Ask for a referral` action, heading `How to get a referral at Wipro`, no horizontal overflow, and the same
`Request a referral` drawer opening, closing and reopening with draft state kept. The public HTML snapshot, canonical,
JSON-LD and all agent-readable no-JavaScript facts are unchanged (D-443). The live QA network-public run on the deployed
release is the acceptance proof; this document is not a live post-fix claim.
