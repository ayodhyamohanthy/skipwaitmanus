# BUG #2975: `/inbox` slow-4G commit usable (Refs #2975)

## Reported

Referrer-journey Live QA run
[50106717521](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/50106717521) on release
API `8054e337` / web `e819e557` measured `/inbox#slow-4g` at 390 (signed in through the app, no
referrer data loaded yet) at **primary action usable 7864 ms** against the 5000 ms budget
(LCP 3556 ms was inside its 4000 ms budget). The same run closed #2960 with `/referrer-home`
LCP 3660 ms.

## Live probe (before fix)

A fresh 390 × 844 context on live `https://skipwait.me/inbox` with the live-QA slow-4G throttle
(`scripts/liveQaNetwork.mjs`: 150 ms latency, 200,000 B/s down, 93,750 B/s up, 4× CPU, cache off,
service workers blocked) and only the device's `sw-signed-in=1` mark (signed out: the demo
credentials live only in Actions secrets, D-373):

| Point | Time from navigation start |
| --- | --- |
| Document → first asset requests | 866 ms |
| Blocking stylesheet `index-B9J3VyTD.css` finished | 2225 ms |
| Inline `/api/company-referrals/access` started | 2247 ms |
| Entry `index-BnpKlIBx.js` finished | 3417 ms |
| `/api/trpc/auth.me` started → finished | 3768 → 4263 ms |

The inline prefetch script sat in `<body>`, so the browser held it until the 58 KB blocking
stylesheet finished: the access → inbox-bundle chain could only start at 2247 ms, after the
stylesheet, instead of at HTML parse. In addition, `startedInboxBundle` in
`client/src/components/inbox/inboxThreads.ts` awaited the page-load request with no bound; if
that request stalled, the inbox waited on it before asking the server again.

## Local reproduction (production build, 390 × 844)

One production build served with Brotli-5, the signed-in referrer fixture (one pending request,
empty queue), slow-4G throttle and service workers blocked. The default 700 ms API fixture stays
green (~3.7–4.5 s), so the API answer delay was raised to **2000 ms** to match the slow-API
condition behind the QA miss. Baseline is the built `inbox.html` with the inline prefetch in
`<body>` (after the stylesheet); candidate is the fixed shell with the prefetch in `<head>`.

| Sample | baseline commit usable (ms) | candidate commit usable (ms) |
| --- | --- | --- |
| 1 | 5328 | 5022 |
| 2 | 5314 | 5049 |
| 3 | 5280 | 5093 |
| Mean | 5307 | 5055 |

Baseline is RED on all three samples (budget 5000 ms); the candidate is **−253 ms** lower (an
earlier four-pair run of the same build measured 5297 → 4999 ms, −298 ms, with 3/4 candidate
samples GREEN; host load moved both means between runs). The fixed shell's critical path is the
sign-in check (`auth.me`) once the API is this slow; under live timings the stylesheet ends
~1.2 s later than in the local harness, so moving the prefetch ahead of it starts the chain
about 1.2 s earlier there.

A separate stalled-request check held the first inbox bundle answer for 8 s: with the bounded
wait the inbox asks directly and keeps the Review action usable (local sample 4987 ms, GREEN);
the two red-first tests for a never-answering early bundle failed before the fix by hanging past
the test deadline and pass after it.

## Fix

- `client/index.html`: the page-load prefetch script (referrer home bundle and the inbox
  access → inbox-bundle early check) moved into `<head>`, ahead of the Vite-injected stylesheet
  and entry script, so it starts at HTML parse. Behaviour, request order and the BUG-2089 rule
  (a seeker never sends the gated bundle) are unchanged.
- `client/src/components/inbox/inboxThreads.ts`: a pending page-load bundle no longer holds the
  inbox. The verdict check waits at most 1000 ms for it before letting the access check answer;
  when the rows are needed and the page-load request is still unanswered, the inbox asks
  `/api/referrer/home-bundle?parts=inbox` directly and returns whichever answer arrives first
  (falling back to the page-load answer if the direct read fails). Once the page-load answer
  settles it is used as before, so the normal path sends no extra request.
- Tests: `client/src/components/inbox/inboxPrefetch.test.ts` pins the `<head>` placement before
  the stylesheet and the bounded fallback for a stalled early bundle (verdict and rows).

## Unverified

This is a local synthetic measurement plus a live read-only probe. Live acceptance is a
dispatched referrer-journey Live QA run at 390 on a web release containing this change showing
`/inbox` primary action usable at or below 5000 ms; the QA filer closes #2975 on that passing
run (D-409).
