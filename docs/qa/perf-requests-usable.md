# PERF-requests-usable: local slow-4G A/B (Refs #2665)

## What changed

Cloudflare Pages had no file for `/requests`, so it served the landing page's `index.html`: a hidden
landing snapshot with no preload for `src/pages/MyRequests.tsx`, so the lazy MyRequests chunk was
requested only after the app entry finished. Prerender now writes `requests.html` as a bare shell
(the same head and boot scripts, an empty `#root`, no landing snapshot) with the MyRequests static
graph preloaded (`scripts/routePreload.ts`, `ROUTE_SHELL_MODULES`; the shared list also holds
`/inbox`, `/referrer-home` and `/sign-in`). No other route graph changed and no copy, layout, URL,
keyboard or request-state code changed.

The `/requests` graph is 17 module preloads and 1 stylesheet: at Brotli-5 about 18.0 KB of modules
and 54.1 KB of CSS. The largest row is the `MyRequests` chunk itself at 5.1 KB.

## How it was measured

`design/goal-ui/captures/perf-requests-usable/capture.mjs` runs one production build (`pnpm build`
on merged head `de807b2b0` with a clean diff; manifest `89121f41…`) and serves it two ways in
alternating fresh browsers, with Brotli-5 assets like the CDN:

- **landing**: `/requests` answered with `index.html`, as Pages served it before this change;
- **shell**: `/requests` answered with `requests.html`, as Pages serves a route's own file now.

Both arms use the live-QA throttle (`scripts/liveQaNetwork.mjs`): 150 ms latency, 200,000 B/s down,
93,750 B/s up, 4× CPU, cache disabled; the same primary selector
(`[aria-labelledby="requests-next-step"] [data-g-primary="true"]`), visibility/disabled check,
polling and budgets. Only the HTML differs between the arms.

The signed-in seeker fixture is synthetic: `auth.me` returns Ada Byron (user 404), and
`/api/company-referrals/mine` returns one open pending request (Product Designer at Acme, id 4201)
with the Free plan's slots (open 1 of 3). Every API read answers after 200 ms (plus the throttle's
150 ms latency, about 350 ms per round trip), calibrated so the landing arm's local LCP
(4100–4132 ms) matches live QA #2665 (4096–4220 ms). The LCP element at 390 in both arms is the
Skippy paragraph ("Get help from Skippy…").

## Results (390 × 844, four pairs)

| Measure | landing | shell | Change |
| --- | --- | --- | --- |
| LCP (ms) | 4100, 4108, 4100, 4132 (mean 4110) | 3576, 3536, 3544, 3604 (mean 3565) | −545 ms (−13%) |
| Commit usable (ms) | 3885, 3885, 3892, 3926 (mean 3897) | 3374, 3331, 3321, 3400 (mean 3357) | −540 ms (−14%) |

- Every pair improved in both measures; all four shell samples are GREEN (landing 0/4: LCP over
  4000 ms, reproducing #2665).
- Request waterfall, first shell sample against the first landing sample:
  - **MyRequests chunk** (`/assets/MyRequests-DKx9Acbq.js`): starts at 176 ms, with the HTML, and
    finishes at 506 ms; in landing it starts at 2803 ms, after the entry finishes at 2635 ms, and
    finishes at 3086 ms (about 2.6 s later).
  - **Entry** (`/assets/index-DaDS-TbI.js`): 175–2417 ms in shell against 174–2635 ms in landing.
  - **Data**: `auth.me` 2655–2891 ms, `/api/company-referrals/mine` 2927–3311 ms and
    `/api/skippie/access` 3347–3558 ms in shell; 2852–3551, 3577–3820 and 3882–4091 ms in landing.
- Content and actions are identical at 390 and 1280: same body text, same single primary action
  "View request" → `/conversation/4201`, no horizontal overflow, no page errors, no write requests
  (`contentParity`: 390 true, 1280 true). The 1280 pair also improved: LCP 3596 → 3112 ms,
  commit usable 4028 → 3359 ms.
- Captures: [landing 390](../../design/goal-ui/captures/perf-requests-usable/requests-landing-390.png),
  [shell 390](../../design/goal-ui/captures/perf-requests-usable/requests-shell-390.png),
  [landing 1280](../../design/goal-ui/captures/perf-requests-usable/requests-landing-1280.png),
  [shell 1280](../../design/goal-ui/captures/perf-requests-usable/requests-shell-1280.png).
- Raw results: `design/goal-ui/captures/perf-requests-usable/results.json` and `summary.json`.

## What this does not prove

This is a local synthetic measurement, not live speed. The API latency model is calibrated to live
LCP; it does not model live database or provider variance, and the landing arm's local commit usable
(about 3.9 s) is better than the 9531 ms #2665 once saw live.

Live acceptance is a signed-in Live QA `network-seeker` run at 390 on a web release that contains
this change and shows `/requests` LCP at or below 4000 ms and the primary action usable at or below
5000 ms. The QA filer then closes #2665 (D-409). Until then the live improvement is unverified.

## PERF-requests-usable-live (21 Dec 2026)

The follow-up row measured the current production build with the same harness
(`design/goal-ui/captures/perf-requests-usable/capture.mjs`, 390×844, slow 4G, Brotli-5,
synthetic signed-in seeker, 200 ms API delay). The `/requests` shell already existed; its
transitive preload graph had grown to **58 modulepreloads / 135,274 bytes Brotli** and the
shell arm was borderline (mean LCP 4,008 ms, 3/4 green; one sample 4,124 ms).

`ROUTE_SHELL_SKIP_SHARED_CHUNKS` in `scripts/routePreload.ts` now leaves seven measured shared
chunks out of the `/requests` shell preloads (`_seo-`, `_schemas-`, `_useCreditBalance-`,
`_index-`, `_feedback-`, `_InstallPrompt-`, `_referrerData-`). The page still imports them; they
load after the entry instead of competing with it. The shell graph is **50 modulepreloads /
56,201 bytes Brotli**; every other route graph is unchanged.

| Measure (390, four pairs) | landing | shell | Change |
| --- | --- | --- | --- |
| LCP (ms) | 4800, 4800, 4780, 4816 (mean 4799) | 3896, 3852, 3904, 3856 (mean 3877) | −922 ms (−19%) |
| Commit usable (ms) | 4792, 4791, 4769, 4804 (mean 4789) | 3880, 3846, 3892, 3845 (mean 3866) | −923 ms (−19%) |
| Green samples | 0/4 | 4/4 | — |

- 1280 shell: LCP 3,300 ms, primary 3,891 ms (landing 4,184 / 4,752 ms).
- Content parity: 390 true, 1280 true; no page errors; no write requests.
- Raw results and captures: `design/goal-ui/captures/perf-requests-usable/live-20261221/`.
- Tests: `scripts/routePreload.test.ts` (51), `scripts/prerenderOutput.test.ts` (48).
- This is still a local synthetic measurement. Live acceptance remains a signed-in Live QA
  `network-seeker` run at 390 on a release containing this change; the QA filer closes #2665
  only on that pass (D-409).

## BUG-4774: data reads after expiry reconciliation (22 Dec 2026)

The live [network QA run](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51132911619)
reported the 390px next step usable at 17,857 ms against a 5,000 ms budget (API and web `8856a116`).
That web release already served the `/requests` shell with its route preload. The `/mine` handler
still waited for the list and its projections before making independent slot and history reads.
Those reads now start together, after expiry reconciliation. The list's block check and private
projections still run as before; unavailable slots and history retain their existing fallbacks.

In a local A/B using the actual Express route, the same production web assets (Brotli-5), a
synthetic signed-in seeker, and the 390px slow-4G settings above, independent store reads were
assigned identical delays in both arms (expiry 100 ms, list 900 ms, block check and company
identity 100 ms each, slots 800 ms, history 500 ms). The `/mine` handler went from 2,507–2,508 ms
to 1,201–1,204 ms; the same `Read update` link to the same conversation went from 5,092–5,135 ms
to 3,800–3,832 ms. The route regression failed twice on the serialized read order before the fix.
This proves one avoidable delay, not the cause of the entire 17.9 s live sample. The issue stays
open for matching live QA on a release containing the change (D-409).

## BUG-5711: remaining serial reads in `/mine` on slow database answers (26 Dec 2026)

The live [network QA run](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51906978456)
(schedule, 26 Dec 06:06 UTC, web `27f82cfe` · API `b31b8b21`) measured the `/requests` next-step
action usable at **6,439 ms** at 390px against the 5,000 ms budget (LCP 2,144 ms). Every other route
in the same run stayed inside budget (`/sign-in` commit 3,936 ms, `/explore` 3,914 ms, `/jobs`
4,469 ms), and the previous scheduled run on the same path measured 4,581 ms
([51831562892](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51831562892)); the
scheduled runs since 22 Dec had measured 3,479–4,581 ms.

### What the page waits for

The `/requests` primary action (`[aria-labelledby="requests-next-step"] [data-g-primary="true"]`)
renders when `GET /api/company-referrals/mine` and `auth.me` resolve. Both reads are started at HTML
parse by `sw-prefetch.js`; in the local production-flag build the button is usable 36–50 ms after the
`/mine` answer arrives (2,909 / 2,926 ms at the harness's 200 ms API answer; 4,720 / 4,662 ms with
the API answer raised to 2,000 ms). So the action's usable time follows `/mine`'s answer one for one.

### The remaining serial reads

After BUG-4774 overlapped the slot and history reads with the list, the `/mine` path still awaited
its independent reads one after another:

- `getOpenAskSlots`: the wallet, the sandbox-email lookup and the open-ask count (3 round trips);
- `listJobSeekerCompanyReferrals`: the unread-message count after the list, then the pass, attachment,
  people, reconfirm-event and held-flag reads one after another, with the held flag's claim and
  allocation reads in series (8);
- the route: the block check before the company-identity lookup, and the ask-invite projection before
  the coverage-code projection (4).

**15 serial DB round trips** for a seeker with pending and accepted rows; each is one more wait on a
slow database. The same reads are now started together (`Promise.all`) after the orderings that
matter (expiry reconciliation first; the list before its per-row reads):

**5 serial slots** — list ‖ unread count; the five per-row reads together; the slot count ‖ wallet ‖
sandbox email; block check ‖ company names; invite projection ‖ coverage-code projection. Every
fallback stays: an unavailable slots/history read, an unavailable block check (503), a failed held
flag read (warning + no flags) and a failed projection (logged, row shown plain) behave as before.

### Tests

- `server/seekerRequestsParallelReads.test.ts`: a fixture drizzle database that only answers when its
  gate opens; `getOpenAskSlots` and `listJobSeekerCompanyReferrals` must have every independent read
  started before any answers. Both tests fail on the pre-fix code (timing out with only the first read
  started) and pass after.
- `server/askExpiryRoutes.test.ts`: the block check ‖ company lookup and invite ‖ coverage-code reads
  must both start before either answers; fails on the pre-fix handler.
- The existing `/mine`, expiry, held-ask, reconfirm, coverage-invite and block suites pass.

### Unverified

Local synthetic measurements only: the live 6,439 ms sample is not reproduced by the local harness
(2,909 / 2,926 ms at the 200 ms API answer; 4,720 / 4,662 ms at 2,000 ms), on a production-flag
build of `b942d35fe` (the deployed `VITE_*` set from `/build-info.json`, entry 643 KB decoded like
live). Raw summaries: `design/goal-ui/captures/perf-requests-usable/bug-5711/`. Live acceptance is a
matching `network-seeker` `/requests` run inside budget on a release containing this change; the QA
filer closes #5711 on that pass (D-409).

**Closed by QA before this landed (26 Dec 2026 13:23Z):** the next schedule run
[51953614603](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51953614603) passed
`/requests` and the QA filer closed #5711 on that pass while this fix was being prepared. The
commits stay on branch `agent/bug/5711-live-qa-network-seeker-requests-commit-usable-6439-ms-exceeds-5000-ms`
unmerged: the bug-issue gate needs the live issue open, so no pull request was opened.
