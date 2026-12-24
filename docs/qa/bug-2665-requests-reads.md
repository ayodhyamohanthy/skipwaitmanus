# BUG #2665: signed-in seeker `/requests` LCP at 390 (Refs #2665)

Issue: [Live QA: network-seeker /requests — LCP 4096 ms exceeds 4000 ms](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/2665),
since updated by run 50233007217 (18 Dec 05:34 UTC): LCP 8,136 ms, commit usable 7,600 ms on API `d5e4f71d` ·
web `53298aa8`. That release already contains `PERF-requests-usable` (PR #2891, `6906d1615`), which gave
`/requests` its own `requests.html` shell with the MyRequests graph preloaded. This task is blocked as a duplicate
of that row; this is the next root-cause step only, on the task branch.

## What was still slow

The shell removed the route-chunk wait, but the page's data reads still ran one after another after the app
mounted. Local slow-4G A/B on the unchanged head (`38d08b0c3` + this worktree, see the packet method in
[`perf-requests-usable.md`](./perf-requests-usable.md)) shows the shell arm's waterfall:

- `/api/trpc/auth.me` 3,072–3,286 ms (after the app mount at ~2,633 ms);
- `/api/company-referrals/mine` 3,356–3,788 ms and `/api/open-referrals/seeker/interests` 3,356–3,795 ms;
- `/api/skippie/access` 3,841–4,050 ms, started only once the list has settled.

The LCP element is the Skippy paragraph ("Get help from Skippy. It reads the job post…"), so the last of those
reads sets the LCP: shell samples 4,064 / 3,968 / 3,944 / 3,960 ms (mean 3,984; 3 of 4 GREEN) against the landing
arm's 4,596 / 4,588 / 4,580 / 4,576 ms (mean 4,585; 0 of 4 GREEN) — the reported symptom reproduced twice
(single runs on unchanged head).

## Change

- `client/index.html`: on `/requests` in a browser where someone signed in (`sw-signed-in`), start the three reads
  at HTML parse with the session cookie: `/api/company-referrals/mine`, `/api/open-referrals/seeker/interests`
  and `/api/skippie/access` (the `employer/billing` pattern).
- `client/src/lib/requestsPrefetch.ts`: `takePrefetchedRequests(key)` hands each read its early answer once (older
  than 30 s, failed or absent asks the server normally) and `earlyOrRequest` falls back to the ordinary fetch.
- `client/src/components/requests/requestsApi.ts`: `fetchMyRequests` and `fetchOpenReferralInbox` take their early
  answers once.
- `client/src/lib/skippyAccess.ts`: `fetchSkippyAvailable` holds the read the query used to inline and takes its
  early answer once; `useSkippyAvailable` calls it.
- `client/src/components/requests/requestsPrefetch.test.ts`: 8 new tests (5 red-first before the change, 3 controls).
  `client/src/components/inbox/inboxPrefetch.test.ts` no longer uses `/requests` as an idle page (it now starts its
  own reads); `/explore` replaces it there.

No other route graph, copy, layout, URL, request state, pricing or money path changed.

## Results

Method: the packet's harness `design/goal-ui/captures/perf-requests-usable/capture.mjs` (one `pnpm build`, Brotli-5
assets, the same signed-in seeker fixture, 200 ms API answers, the live-QA 150 ms / 200 kB/s / 4× CPU throttle,
four alternating pairs at 390×844, plus 1280×800). Raw results and captures:
[`design/goal-ui/captures/perf-requests-usable/bug-2665/`](../../design/goal-ui/captures/perf-requests-usable/bug-2665/).

| Measure (390) | before shell arm | after shell arm (first run) | after shell arm (second run) |
| --- | --- | --- | --- |
| LCP (ms) | 4,064 / 3,968 / 3,944 / 3,960 (mean 3,984) | 3,532 / 3,452 / 3,440 / 3,400 (mean 3,456) | 3,440 / 3,444 / 3,416 / 3,436 (mean 3,434) |
| Commit usable (ms) | 3,860 / 3,764 / 3,740 / 3,754 (mean 3,780) | 3,541 / 3,452 / 3,448 / 3,408 (mean 3,462) | 3,450 / 3,446 / 3,433 / 3,434 (mean 3,441) |
| GREEN samples | 3 of 4 | 4 of 4 | 4 of 4 |

Both after-runs are GREEN at 390 (LCP −550 ms or more against the before mean), and the landing arm stayed at or
above 4,080 ms in both (0 of 4 GREEN).

Waterfall after the change (first shell sample of the persisted second run): the three reads now start at 187 ms
with the HTML and finish at 422 / 436 / 444 ms, instead of starting at 3,356–3,841 ms after the app mounted. The
LCP is still the Skippy paragraph (3,440 ms, painted after `auth.me` at 2,859–3,084 ms); it no longer waits for its
own read.

Content parity at 390 and 1280: identical body text between the arms, primary action "View request" →
`/conversation/4201`, no horizontal overflow, no page errors, no write requests.

## Tests

- Red-first: with `client/index.html`, `requestsApi.ts` and `skippyAccess.ts` reverted, 5 of the 8 new tests fail
  and the 3 controls pass; all 8 pass after the change.
- Focused suites: 64 files / 590 tests passed across the requests, lib, inbox, employer-billing and Skippy files.

## What this does not prove

A local synthetic measurement, not live speed: the live run's 8,136 ms is not reproduced by this calibration
(landing arm ~4.1 s). Live acceptance is a signed-in Live QA `network-seeker` run at 390 on a web release that
contains this change and shows `/requests` LCP at or below 4,000 ms and commit usable at or below 5,000 ms; the QA
filer then closes #2665 (D-409). This branch is a draft ahead of its block and is not landed from here.
