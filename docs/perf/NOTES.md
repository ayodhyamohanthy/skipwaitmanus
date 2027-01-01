# Job detail LCP — run notes (27 Dec 2026, run 1)

## Environment
- workspace box: 1 vCPU, MemTotal 1993 MB, MemAvailable ~1080-1090 MB during runs
- Google Chrome 159.0.8154.58, Lighthouse 12.8.2 at /workspace/lh
- harness: /workspace/perf/lh.js  (mobile 412x823 DPR1.75, Slow 4G, --throttling-method=devtools (LH mobile defaults), fresh chrome per run, cache-busted `?perf=`, signed out)
  usage: `cd /workspace/perf && node lh.js <url> <tag> <n>` -> out/<tag><n>.json + .headers.json + .summary.json
- repo: /workspace/repo (shallow clone of ayodhyamohanthy/skipwaitmanus, sparse checkout of client/functions/scripts/docs/.github), main f65fbc9 at clone

## Production build moved
- 10:25 curl served commit 91dc60d5 (entry /assets/index-BQY039o_.js)
- 10:33 curl + LH served commit ec6457d1 (entry /assets/index-Nu8rZM89.js) — a deploy landed between.
- So the row's 91dc60d5 numbers are already stale; any before/after must name the commit it measured.

## My box vs the QA lane's
- job page, 2 runs, devtools: perf 71 (FCP 1566 LCP 3283 TBT 744 TTFB 1134) and perf 81 (FCP 1072 LCP 2773 TBT 500 TTFB 657)
- the lane's box: perf 83/84/83, LCP 2683/2649/2614, FCP ~950, TBT ~470
- same method, different machine -> absolute numbers are NOT comparable across boxes. Only same-machine before/after counts.

## LCP element (confirmed, both runs)
`main > section > p.mt-2` — the **server-rendered** description snippet paragraph inside #root
(label: "Thought Machine's mission is bold – to properly and permanently rid the world's…")
- LCP phases: TTFB 1163 (35%), load delay 0, load time 0, **render delay 2120 (65%)**
- load delay/load time zero => content is already in the document; nothing is fetched for it.

## Why it paints late (mechanism)
1. `<style>html.sw-boot #root{visibility:hidden}</style>` + `document.documentElement.classList.add("sw-boot")` in <head> hide the whole app, including the SSR paragraph.
2. On the job *detail* route there is no `#sw-jobs-first-screen` element (the /jobs list has one). Every early-reveal path skips it:
   - the 2.5s boot failsafe: `!document.getElementById("sw-jobs-first-screen")` guard
   - the FIRSTVISIT snapshot script: waits for fonts 400/500/600/700, failsafe `1800ms` (jobsSnapshot false because the attribute is `data-skipwait-snapshot="job"`, singular)
3. So the reveal fires ~1800ms after that inline script runs -> LCP. Evidence: doc request ends 1273ms, LCP 3282ms (job1); TTFB 657, LCP 2773 (tr1).
4. React is NOT the gate: the entry bundle finished downloading at 4961ms in job1, after LCP. Fonts finished 3800-3856ms, also after LCP.
5. Network shape: 71 modulepreload links + CSS + 4 woff2 all compete; css ends 4118ms, fonts 3800-3856ms, entry 4961ms on Slow 4G.

## Candidate fix (to test next run)
- Reveal #root immediately on the job detail route (content + critical CSS are already there), instead of the 1800ms font failsafe.
- Must confirm the reveal does not move LCP later: (a) font swap must not grow the paragraph (check @font-face font-display + metric-matched fallback), (b) React's JobDescription must hydrate the SSR paragraph rather than replace it with a bigger node (SSR uses `p.mt-2`/`p.mt-3`; compare with client JobDescription.tsx).
- Secondary: 71 modulepreloads starve fonts/entry; measure separately, do not bundle into one change.

## Lab harness (fast A/B without deploying)
- /workspace/perf/lab: v0 = served HTML with absolute asset URLs, v1 = + immediate `__swReveal()`, v2 = v0 minus modulepreloads, v3 = v1+v2.
- Serve with `python3 -m http.server 8899` **inside the same bash call** as the LH run (background jobs are killed when a call returns).
- Lab runs are noisy: cookie banner becomes LCP on localhost (CLS 0.795), TTFB audit reads ~563ms on localhost. Treat lab as a mechanism probe only; production numbers decide.

## Open
- Confirm exact reveal firing path with a probe (performance.mark on __swReveal + CDP read) rather than inference.
- Then: change, 3-run before/after on all four routes (job, catalogue, landing, /explore/wipro) with MemAvailable per run, PR with the measurement, merge, deploy, re-measure production.

## Main's cautions (27 Dec 10:40, approved plan)
1. Find what `sw-boot` protects before weakening it on this route - most likely a hydration mismatch or a flash React replaces. Before/after MUST include CLS on all four routes; if revealing early trades 1.5s of LCP for a visible shift, show both numbers before deciding. Measure the shift, do not assume it away.
2. The specific failure to check: is the paragraph the same DOM node before and after hydration, and does its height change when Instrument Sans swaps in? If client JobDescription replaces the SSR paragraph, the reveal buys a paint then loses it to a second layout. Check the node and the height, not the aggregate score.
3. Report the bar against my own before/after and say plainly the 90/2.5s pass-fail is measured on the box that takes the final numbers; cross-box absolute numbers are two different rulers.
4. The 71 modulepreloads stay a separate change with its own measurement.

## Run 2 (27 Dec, 10:55-11:01) — probe + patch + interception test
Probe on production (ec6457d1), /workspace/perf/probe.js:
- unpatched LCP candidates: BODY 1124 (3173px), P.mt-2 2784 (135048px); fonts 3037; mount 4443; DCL 4295; CLS 0.0292 (shift 3971)
- LCP paragraph node isConnected:false at end => React replaces it, and NO later LCP candidate follows. Swap costs nothing.

Patch (in /workspace/repo, diff at /workspace/jobs-detail-lcp.patch): in client/index.html FIRSTVISIT branch, after show() is defined:
`if (document.querySelector('script[data-skipwait-job-page]')) { show(); return; }`

Interception test /workspace/perf/probe-patch.js (CDP Fetch.fulfillRequest rewrites only the document):
- patched: single LCP candidate P.mt-2 at 1000ms; fonts 2927; mount 4397; CLS 0.0767 (shifts 2893 0.0309, 3193 0.0292, 5847 0.0166)
- => LCP -1.78s, CLS +0.048 (still < 0.1). Reported to main as a trade for their call.

## No push route
git push fails (no credentials), gh unauthenticated, no SSH key, GitHub integration is read+issues/PRs only.
Main's decision: do NOT get a push route; hand the patch to build lane 9 (agent-01MAJ04P99XK89DBBYC2W2TK2M). My channel reaches only main, so main routes it.

## Next
1. 3 devtools runs per route before/after: job detail, /jobs catalogue, landing, /explore/wipro; MemAvailable per run; CLS on all four.
2. Non-regression: landing 93-95, catalogue 87-89, wipro 74-75 (my box's own before values, not QA's).
3. After deploy: production re-measure with the same method.
4. Optional follow-up (separate change): metric-matched fallback for Instrument Sans (size-adjust/ascent-override, as the landing's SW Instrument Sans already does) to cut the swap CLS.

## Before batch (production ec6457d1, this box, LH 12.8.2 devtools, 3 runs/route, 27 Dec 11:07-11:14)
job  /jobs/452421: perf 72/71/75 | LCP 2703/2749/2706 | FCP 995/1032/1024 | TBT 945/1043/840 | CLS 0.06/0.06/0.029 | SI 4048/4234/4001 | TTFB 563
cat  /jobs:        perf 83/80/81 | LCP 1062/1043/1024 | FCP=LCP | TBT 476/580/589 | CLS 0.016 | SI 5803/5702/5273 | TTFB 563
land /:            perf 88/89/89 | LCP 859/980/943 | FCP=LCP | TBT 451/422/422 | CLS 0.024 | SI 3042/3100/3066 | TTFB 563
wipro:             perf 64/65/66 | LCP 3076/3018/3010 | FCP=LCP | TBT 945/912/930 | CLS 0.081 | SI 3744/3711/3671 | TTFB 619/563/563
MemAvailable 1057-1149MB per run, 15 chrome procs, nothing else running. Only the job route has LCP > FCP.

## Parity probe (unpatched, shift sources)
landing: LCP 460, CLS 0.0261 - shifts 1155 (0.0236 DIV.sw-bar), 4041 (0.0024)
/jobs:   LCP 476, CLS 0.0156 - single shift 4523 (0.0156, cookie banner popover)
wipro:   LCP 3136, CLS 0.135 - 3703 (0.0378 SECTION.mt-6), 3742 (0.0158), 5169 (0.0156 banner), 6015 (0.0657 SECTION.mt-6)
=> the ~2.8s restyle shift is JOB-ROUTE ONLY. wipro's CLS is content filling in.

## Next
After deploy of the reveal commit: rerun the same 12 measurements (before-* files in /workspace/perf/out), report four-route before/after with both commits.

## Proxy A/B, Lighthouse, N=3 each (27 Dec 12:04-12:08) — deploy-independent measurement
Same-origin proxy (/workspace/perf/proxy.js) in front of production so the variant is served at the real path
(the reveal branch keys off location.pathname). Only the document is rewritten; every other response passes through.
Both arms share the proxy, so the comparison is internally consistent. Production build b05c337 (guard not live).

OFF: perf 69/68/70 | LCP 2836/2866/2823 | FCP 1086/1031/1073 | TBT 856/869/816 | CLS 0.011 | SI 6426/7046/6405 | TTFB 563
ON:  perf 81/77/74 | LCP 1120/1103/1160 | FCP 1070/1103/1160 | TBT 530/828/950 | CLS 0.029 | SI 6023/4668/5514 | TTFB 614/563/609
=> LCP 2842 -> 1128 mean (-1.71s, -60%); perf 69 -> 77.3; CLS 0.011 -> 0.029; SI improved; LCP == FCP in the ON arm.

Deploy: production stuck at b05c337 (26 Dec 23:11 EST) while main is a40070b+; reconciler ~2h behind.

## Script-evaluation decomposition, job route (27 Dec, CPU profile at harness throttling)
/workspace/perf/profile.js: CDP Profiler 200us, 4x CPU, Slow 4G, 412x823, self time by file over a 6s window.
entry index-*.js (96KB)      484ms  react-dom, tRPC client, superjson, app bootstrap
goal-common-*.js (127KB)     406ms  zod (488 refs), tRPC, Sentry (122), Clarity
Combination-*.js (25KB raw)  318ms  Radix UI: focus scope 108ms, presence 55ms,
                                    scroll-lock measure 122ms (getComputedStyle(body) x4 per measure)
jobsResults 73 | SignedInWelcome 43 | JobsResultsPage 39 | icons 22 | beacon 41
Largest single function 108ms; cost is diffuse module-eval + React, not one hot loop.

Why Radix is on this route: client/src/pages/jobs/JobsResultsDetail.tsx:1 imports @radix-ui/react-dialog eagerly
and renders the job detail as a full-viewport Dialog at 412px (portal + focus trap + scroll lock).
No framer-motion in client/src.

## Second fix: split the job detail sheet out of the results route (planned 27 Dec)
Evidence: cold /jobs (nothing tapped, current build) fetches Combination-BARRjU6l.js - the Radix dialog chunk -
among 75 chunks. Cause: client/src/pages/jobs/JobsResultsPage.tsx:14 statically imports JobsResultsDetail,
whose line 1 imports @radix-ui/react-dialog. Self time in that chunk: 285-318ms on the job route.
Shape check: at 412x823 the detail IS a sheet (results list mounted behind, 412x823 scrim at opacity 1,
body[data-scroll-locked], 8,649px document); at 1280 it is a pane, no scrim. So the sheet stays; the split is
about who pays for it.

Plan:
1. JobsResultsPage.tsx: `const JobsResultsDetail = lazyWithReload(() => import("./JobsResultsDetail").then(m => ({ default: m.JobsResultsDetail })))`.
2. Suspense fallback must keep the job on screen on a direct job URL: render from readJobPagePreload()
   (job + description JSON already in the document) so React's first commit does not flash the list.
3. Do NOT add the detail module to ROUTE_PAGE_LEVELS["/jobs"] - jobs-shell.html is built from the same
   /jobs template, so that would preload the chunk on the list route too and undo the win.
4. Tests: catalogue render does not import the detail module; cold job URL still paints title + description
   while the chunk loads. Cannot run the repo suite locally (no node_modules) - CI is the first run.
5. Measure: proxy A/B on /jobs and on the job route, 3 runs an arm, same harness as the guard.

Then (b): Sentry buffer + deferred init (captureClientError returns early when !initialized, so buffer and
flush on init; Clarity defer outright), separate change with its own A/B.

## AFTER batch, production 4a73be61798418fc58a86baea2e398373bda3590 (guard live), 27 Dec 12:40-12:47
Same method, same box, 3 runs/route, MemAvailable 1023-1231MB per run, 15 chrome procs.
job:   perf 79/80/77 | LCP 969/971/1011 | FCP=LCP | TBT 840/805/934 | CLS 0.06 | SI 2775/2480/3500 | TTFB 563
cat:   perf 82/81/81 | LCP 991/992/978  | FCP=LCP | TBT 579/632/656 | CLS 0.014 | SI 5053/4930/4647 | TTFB 563
land:  perf 90/88/91 | LCP 1009/993/939 | FCP=LCP | TBT 367/445/342 | CLS 0.053 | SI 2943/2950/2913 | TTFB 563
wipro: perf 57/68/67 | LCP 3840/2846/2942 | TBT 864/890/913 | CLS 0.08/0.08/0.066 | SI 4482/3489/3796 | TTFB 1526/563/563

BEFORE was ec6457d1: job 72/71/75 LCP 2703/2749/2706 TBT 945/1043/840 CLS 0.06/0.06/0.029 SI 4048/4234/4001;
cat 83/80/81 LCP 1062/1043/1024 TBT 476/580/589 CLS 0.016 SI 5803/5702/5273; land 88/89/89 LCP 859/980/943
TBT 451/422/422 CLS 0.024 SI 3042/3100/3066; wipro 64/65/66 LCP 3076/3018/3010 TBT 945/912/930 CLS 0.081.

Job route: LCP -1.72s (2703-2749 -> 969-1011), perf +5, SI -1.4s, TBT slightly better, CLS unchanged.
Before/after spans ~2h of other merges (ec6457d1 -> 4a73be61): only the job route's change is attributable
(mechanism + magnitude); the other three are "no regression outside spread", not "proven unaffected".
Landing CLS 0.024 -> 0.053 is a real change across the boundary but the guard never runs on the landing - flag it,
do not attribute it. wipro run 1 (perf 57, LCP 3840, TTFB 1526) is a contended outlier, same class as the earlier
8551ms stall; excluding it wipro reads 68/67 and LCP 2846/2942, unchanged.

## Consent band (landing CLS 0.024 -> 0.053) - 27 Dec 12:55
Shift sources on live landing: DIV.sw-bar 1827ms 0.0236 (present before too); DIV.g-scope z-[60] rounded-g-popov
3920ms 0.0534 (was 0.0024 on the previous build). Reproduces 5/5 runs at 0.053.
Reserved vs actual: 390 -> 133/133 match; 412 -> 113/113 match (stable 7.3s-11.8s, no growth);
1280 -> 170/146 gap, but there the band is position:fixed bottom:24px, so it takes no flow space.
=> reservation is NOT the cause; the insertion itself moves the band for one frame. Needs previousRect to pin down.
Landing CLS under the 0.1 bar; not spending a deploy on it.

## Radix split (second fix) - patch at /workspace/jobs-radix-split.patch
JobsResultsPage.tsx: JobsResultsDetail becomes lazyWithReload + Suspense at both sites; JobDetailFallback draws
role/company/description from readJobPagePreload() so a cold job URL keeps content; desktop fallback null.
UNVERIFIED locally (no node_modules, cannot run the suite). Needs CI + device pass.
Expected: /jobs stops fetching Combination-BARRjU6l.js (75 -> 74 chunks, 285-318ms self time off the results route);
job route unchanged once the chunk lands.

## Consent band shift: located (27 Dec 12:57)
previousRect/currentRect: DIV.g-scope z-[60] rounded-g-popov prev y688 h135 w412 -> cur y710 h113 w412 at 3994ms.
Height -22 and y +22 = one line at 16/22, or the class swap. Reading the component: the band renders place="default"
(CARD_FLOATING, fixed inset-x-0 bottom-0) and an effect measures then sets place to "flow"/"aside", swapping classes
and position in one commit (data-cookie-place is on the element). Three owner decisions ride on that machine
(CONSENT-overlap, CONSENT-dock-offset, BUG-2387/CONSENT-visible). Reported as tangled; fix would be to decide place
before first paint from viewport/bar/drawer facts, no measure-then-place.

## (b) Sentry deferral: patch at /workspace/sentry-defer.patch (unverified locally)
sentry.ts: bounded pre-init capture buffer (25) flushed in order on init; main.tsx: initClientSentry/initClarity on
requestIdleCallback (2s timeout / setTimeout 1200 fallback); new test client/src/lib/sentryBootBuffer.test.ts.

## Environment
Clone's git pack reports "not a GIT packfile" after a sandbox restore; diffs still work.

## Row settled (27 Dec 14:07)
0.97s = job detail route on 4a73be61 (merge of #5886, the guard), confirmed from finalUrl in after-job1..3 and from git.
Row's 2668/2646/2637 = same route on 33b0e6b0 (26 Dec 20:40 IST, pre-guard). Main re-pointed the row; no correction to the user.
Catalogue on 4a73be61 read 978/992/991 - both routes land near 1.0s, which is why the numbers were confusable.
Rule now on the row: every perf number carries method + build + route.
Next: score half (TBT 285-479, SI 3.7s). #5931 Radix split (7ba4c9bea) and #5932 Sentry defer (0926ba51c) merged 13:38, NOT deployed.
Baseline to compare against once they are live (4a73be61): job perf 79/80/77, LCP 969/971/1011, TBT 840/805/934, SI 2775/2480/3500, CLS 0.06;
catalogue perf 82/81/81, LCP 991/992/978, TBT 579/632/656, SI 5053/4930/4647, CLS 0.014.
Profiles are single-sample noisy (Combination read 318ms one run, 86ms another): aggregate N=3 before attributing anything.

## Split + sentry defer live: b2d9be4e (27 Dec 15:38-15:41)
/jobs before 4a73be61: perf 82/81/81, LCP 991/992/978, TBT 579/632/656, CLS 0.014, SI 5053/4930/4647
/jobs after  b2d9be4e: perf 82/82/82, LCP 1061/975/979, TBT 546/576/571, CLS 0.014, SI 5048/4823/4797
job route after: perf 80/78, LCP 985/1001, TBT 825/862, SI 2776/3454, CLS 0.06 (baseline 79/80/77, 969/971/1011, 840/805/934)
Contended run excluded: job split-job2 TTFB 2100 vs 563, LCP 2465, perf 73.
=> TBT -25..-85ms on the catalogue, score unchanged; job route unchanged.
Served /jobs HTML still preloads Combination-*.js (49 chunks, one fewer): the manifest preload walk follows dynamic
imports, so the chunk is still downloaded though no longer evaluated. Fix = build-script change, own measurement.
Next levers: entry bundle (react-dom/tRPC/superjson 314-484ms self), goal-common (zod 316-406ms), preload-list fix.

## Entry bundle attributed (27 Dec 15:44, N=3 profiles, build b2d9be4e)
mean self ms/file: entry index 447 | goal-common 364 | Combination (Radix) 250 | jobsResults 63 | SignedInWelcome 51 |
beacon 47 | JobsResultsPage 23 | icons 22 | JobsResultsDetail 9 (split chunk, now separate).
Hot functions in the entry, read from the served bundle at their line:col:
  index:8:47739 _c updateFunctionComponent; 8:80360 Hs beginWork; 8:100680 td commitPassiveMount; 8:85227 cy completeWork
  -> react-dom hydration/commit, not deferrable while the app hydrates.
  index:9:73472 = cookie consent band placement effect (data-goal-bottom-bar, getBoundingClientRect, body.style.padding)
  -> ~60ms of entry self time on the job page; same component as the landing's 0.0534 CLS.
goal-common 401KB raw; Sentry spans ~bytes 210K-301K (~91KB, 23% of the chunk), evaluated on every route even after
#5932 deferred only the init. => next lever: dynamic-import Sentry inside sentry.ts (types via import type); initClientSentry
becomes async, three sentry tests notice; buffer keeps working.
Other levers: consent band effect (~60ms + landing CLS), filter-sheet Radix (250ms, after the others).

## Consent band CLS: it is a font swap, not a line of copy (27 Dec 15:50, 412x823/4x CPU/Slow 4G devtools)
probe: /workspace/perf/band.js (band2.js = band.js + optional INJECT script), 50ms timeline of the card,
its paragraph, actions row, buttons, place attr, document.fonts status/check, plus layout-shift entries.
LIVE LANDING, no patch:
  3.61s card mounts y688 h135; p 3 lines h62; check('16px "Instrument Sans"') = FALSE
  3.87s p 2 lines h40; card y710 h113; shift 0.0534 @3864ms on DIV.g-scope z-[60] rounded-g-popov
  3.94s face "Instrument Sans" loadingdone
  place stayed "default" throughout -> the place swap (desktop only) is NOT involved.
Cause: landing early reveal waits for SW Instrument Sans, never the app face; the card's own mount is the first
thing on the landing to ask for Instrument Sans (bold for <strong>), so it paints the fallback at 3 lines and
rewraps 400ms later. Card is fixed + bottom-anchored -> shrinking content moves its top edge 22px.
CONTROL (INJECT loads the same faces at DOMContentLoaded): card appears y710 h113, 2 lines from first sample,
NO second shift, CLS 0.0236 (= pre-regression value). 2/2 runs.
  NB: injecting at document start does nothing - CSSOM has no @font-face yet, so fonts.load matches nothing.
FIX: /workspace/consent-face-gate.patch - CookieConsent.tsx holds the card until CONSENT_FACES are in
(failsafe 1200ms per CONSENT-visible), + CookieConsent.faceGate.test.tsx (3 cases). Inert where document.fonts
is absent (jsdom). No cost on routes whose reveal already waits for these faces (index.html loads 400/500/600/700):
check true at mount. Only the landing waits ~0.35s.
Predicted: CLS 0.0534 -> 0.0236 (top bar's own shift). NOT yet measured on a build carrying the patch.

## Corrections to earlier claims, volunteered 27 Dec 15:58
- The TBT drop 579/632/656 -> 546/576/571 was measured 4a73be61 -> b2d9be4e, a deploy carrying BOTH #5931 (split)
  and #5932 (Sentry). It is the deploy's effect; not an isolated split measurement.
- Sentry "91KB / 23% of goal-common" is an offset-range estimate from string positions in the minified chunk, not a
  parsed module boundary.

## Sentry dynamic import patch prepared (27 Dec 17:19) - /workspace/sentry-dynamic-import.patch
6 files, +54/-28, applies cleanly to the 66149d85 lineage (sentry.ts identical in b4b86312 and 66149d85).
sentry.ts: `import type * as SentryTypes` (types only), `let sdk: typeof import("@sentry/react") | null`,
initClientSentry becomes `async ... Promise<boolean>` and does `await import("@sentry/react")` after the
eligibility checks (QA traffic / headless / no DSN all return false without importing); flushPendingCaptures,
captureClientError and testClientSentry go through `sdk`; a failed chunk returns false instead of throwing.
main.tsx: idle callback is `void initClientSentry().then(active => ...)`; the module-level `clientSentryActive`
is gone (it was only read by the DEV log).
Tests: every init call becomes `await` - sentry.test.ts (1 test made async + 2 awaits), sentryBootBuffer (4),
sentryPrivacy (1), sentryQaTraffic (5). No assertion weakened, only awaited.
NOT RUN LOCALLY - no node_modules in this box. CI is the first real run. Two latent traps already present before
this patch and unchanged: sentryQaTraffic's mock has no captureException, so testClientSentry would throw there.
Measurement plan: profile goal-common self time on the build that carries it (expect the ~91KB eval to leave the
boot task), then 3 devtools runs; do not claim the win from the score alone.

## Consent face gate MEASURED on 49e55677 (#5999, 18:06 IST) - it works
9 runs, this box, LH 12.8.2, 412x823 DPR1.75, Slow 4G, 4x CPU, devtools throttling, signed out, cache-busted,
fresh browser per run, MemAvailable 953-1030MB. Artefacts: out/gate-land1-3, gate-jobs1-3, gate-detail1-3.
LANDING  CLS 0.0534 (5 runs before: after-land1-3, land-cls4-5) -> 0.024/0.024/0.024. Pre-regression value on
         this box was 0.0236 (before-land1-3). perf 0.90/0.88/0.91 -> 0.93/0.90/0.91; LCP 1009/993/939 -> 988/979/1004;
         TBT 367/445/342 -> 296/391/350. Flat.
MECHANISM band probe x2: card's FIRST appearance is y710 h113, 2 lines - no 3-line state; only shift left is the
         top bar 0.0236 @~1.85s. Card now appears ~3.9s instead of 3.6s (the font wait) = the only visible cost.
/JOBS    perf 84/82/81 vs 82/82/82; TBT 470/588/651 vs 546/576/571; SI 5557/4475/4796 vs 5048/4823/4797;
         CLS 0.014 unchanged; LCP 1012/939/915 vs 1061/975/979. Within spread.
DETAIL   CLS 0.06 unchanged; LCP 965/973/1018 vs 985/1001; perf 78/77/78 vs 80/78; TBT 908/992/902 vs 825/862.
         NOT attributed: the gate does 4 sync check() calls there (all true, reveal already waited for the faces),
         and the same deploy added useDocumentLanguage() to App + AppShell changes on every route.
Attribution rule used: attribute only what the mechanism probe observes; the rest is the deploy's effect.

## Standing rule from 27 Dec 18:18 (main): baseline in the same session as the change
Production stops serving the previous build, so a cross-deploy before/after can leave the "before" unattributable
(the job-detail TBT on 49e55677 is the example: three changes in one deploy, no way to re-serve the old build).
Where a change might move a metric, take the baseline in the same session as the change - i.e. measure the current
build before the change lands, and keep that batch as the before - rather than reconstructing it after the deploy.
Sentry import status: written, held for build lane, goes in after #6021 lands.

## #5931 (Radix split) measured on c18ebe3a, 27 Dec 18:49-18:53
Q1 Combination on cold /jobs? YES it still loads - 72 JS files on 49e55677 incl Combination-DLo21w7g.js.
   Cause pinned: /jobs HTML head carries <link rel="modulepreload" href="/assets/Combination-DjfyIfuQ.js">.
   BUT the static import is gone: in JobsResultsPage-Bv6alLIv.js, Combination appears only in __vite__mapDeps
   (the lazy chunk's dependency list for __vitePreload). Manifest walk -> modulepreload -> fetch, no eval.
Q2 Evaluation left the catalogue: cold /jobs profiles (2) Combination 3ms / absent. Job route (3): 281/292/290ms.
   Job-route boot task unchanged: entry 428/435/482 (mean 448) vs 447 baseline; goal-common 346/364/363 (mean 358)
   vs 364 baseline.
Q3 /jobs N=3 on c18ebe3a: perf 83/83/83, TBT 521/584/556 (mean 554), LCP 917/979/960, SI 5063/4475/4608,
   CLS 0.014, TTFB 563, MemAvail 1229-1231. Pre-split 4a73be61: perf 82/81/81, TBT mean 622. b2d9be4e: perf 82, TBT mean 564.
   => split bought ~1 point and ~70ms TBT; 285ms was real but off the critical path.
GETTING profile.js RIGHT: argv is (url, waitMs). Passing a tag makes waitMs NaN -> profiler returns 68ms of noise.
TRAP: no client/ files changed between 49e55677 and c18ebe3a yet the asset hashes differ - shared/ is bundled into
   the client (b4b86312 changed shared/flowBaseline.ts). "No client/ changes" != "same bundle"; re-run the batch.

## Baseline refresh on d0864f95 (27 Dec 20:12) - and why timing alone will not settle the Sentry change
Build d0864f95 = #6010, client+shared changes (AppShell, admin-ops, _headers, activationFunnel), NO Sentry import.
Job route, N=5 profiles: entry 403/480/409/426/411 mean 426 | goal-common 294/336/329/353/323 mean 327 |
Combination 73/276/264/275/294 (the 73 = sheet did not mount in that window; kept, not dropped).
c18ebe3a was entry 448, goal-common 358. So goal-common moved 31ms between builds with no Sentry change in it -
the same order as the expected ~91KB win. => Timing cannot resolve the Sentry effect.
DECISIVE CHECKS for the Sentry change (structural, binary):
 1. goal-common transferred size in the LH network log drops by the SDK share and the hash changes.
 2. The SDK is its own chunk, fetched at idle, and absent from the boot task's script list.
 3. goal-common self time vs 327 is supporting evidence only.

## Sentry dynamic import LIVE on 2af99ead (#6132, 28 Dec 00:01) - structural verdict, and a headless trap
STRUCTURAL (holds):
  goal-common served bytes 401,781 -> 315,744 (-86,037 = the SDK). "sentry" strings 122 -> 1.
  Fetched all 70 JS chunks the page loads: only goal-common contains captureException (2 = our own calls).
  No SDK code in any fetched chunk.
HEADLESS TRAP (changes how every timing number reads):
  HEADLESS_BROWSER returns false BEFORE the dynamic import, by design. So a headless page never fetches the SDK:
  network watched 22s on /jobs, file count stayed at exactly 70, no extra chunk.
  => before: static import => SDK evaluated even headless. after: headless never loads it; a real user does, at idle.
  => Lighthouse/profiles now measure the WHOLE SDK cost leaving = an UPPER BOUND. Real-user win (boot -> idle) is
     invisible to this harness. Measure it with a non-headless UA (cloud browser) or a control build without the guard.
TIMING BATCH DISCARDED (contended, not averaged in): N=3 job route on 2af99ead read goal-common 356/371/407 (mean 378)
  vs 327, entry 475/518/551 vs 426, Combination 312/323/361 vs 275 - everything up 20-25% including Combination,
  which this change does not touch. Same machine: LH runs went 34s -> 90-110s. One /jobs LH run completed
  (perf 82, TBT 508, LCP 963, SI 6050, CLS 0.014, MemAvail 1245) and is not being called either.
TODO next quiet session: re-profile job route vs goal-common 327 / entry 426. If goal-common does not fall in a clean
  batch, the SDK's evaluation was not what that 364ms was made of - that is the finding.

## Sentry import: clean-batch verdict (28 Dec 00:09, build 2af99ead)
Control = Combination (untouched by the change): d0864f95 median 275; tonight 325 / 276 / 282.
Run 1 excluded (325 is an outlier); runs 2-3 within 2% of baseline => usable batch.
goal-common on the usable runs: 296 / 339 (mean 317) vs 327 baseline. Intra-batch spread 43ms > 10ms gap.
=> 86,037 bytes left goal-common and its self time did NOT measurably fall. The SDK's evaluation was not what the
   364ms was made of; zod + tRPC remain the likely bulk (345 zod refs in the original attribution).
entry 505 / 456 vs 426 baseline - entry chunk changed in this deploy too (#6132), not attributed.
Note: the earlier "contended" call was about Lighthouse (90-110s per run); profiles kept running at 11-15s.

## goal-common attributed by function, build 2af99ead (28 Dec 00:12) - it is zod, and nothing is removable
N=3 job-route profiles aggregated by function (/workspace/perf/gcfn.js), then the served chunk read at each hot
line:col. Batch ran hot (gcMean 410 vs 317 earlier) => use shares.
 1. 31ms 8%  c @ 1:11412      = zod v4 schema REGISTRATION (_zod trait wiring) - construction, not validation
 2. 21ms 5%  (anon) @ 0:0     = no source position, not attributable
 3. 13ms 3%  e._zod.parse @ 55:6903 = $ZodRecord parse - runtime validation
 + _zod.run 8ms 2%, checks 9ms 2% => zod ~15% of the chunk, split between module-scope construction and validation
 + wouter route matching: _b @ 62:17181 (6ms, splits pattern on "/") and zo @ 62:20086 (2ms) => ~3%
 top 12 functions = ~30% of chunk self time => ~70% is diffuse module evaluation, no hot frame.
ACTIONABILITY: none without architecture change. Deferring construction moves cost, not removes it; removing
 validation = trusting the wire (product/risk decision). Ceiling: all of zod ~15% of chunk, chunk ~45% of route
 scripting => ~5-7% of script eval if zod went entirely. Not a score point. Do not open a PR off this.
