# PERF-signin-lcp

**Row:** ROADMAP · **Tier:** 2 · **Lane:** perf-signin-lcp · **Synced to:** D-543 · **Refs:** #2664 (never a closing keyword; only the QA filer closes it on a matching live pass, D-409)

## Why

Signed-in live QA as the demo network-public account measured `/sign-in` at 390 with LCP over the
4000 ms slow-4G budget three times: 4168 ms and 4236 ms on 16 Dec 2026, and 4004 ms on 17 Dec
(run 49988414559, release API `8289e4bd` / web `16d865fc`). The issue is open as #2664. It has no
queue row and no open pull request.

A live 390 slow-4G Playwright probe on 17 Dec 2026 (web `0e3622cfa`) measured LCP at 4832 ms: the
largest element was the legal paragraph at the bottom of the sign-in card. The request waterfall
showed the entry `index-*.js` (337,952 bytes) starting at 832 ms and running to about 3,813 ms,
then the lazy `SignIn-*.js` chunk starting at 4047 ms for 750 ms, then paint. `/sign-in` has no
file of its own and is not in the prerender route list: Cloudflare Pages serves it `index.html`
with the landing snapshot (`data-skipwait-snapshot="landing"`) and no route preload for the
`src/pages/SignIn.tsx` lazy chunk. This is the same waterfall `PERF-signed-in-route-preload` fixed
for `/inbox` and `/referrer-home`, and `explore.html` fixed for `/explore`, by writing a route shell
with the page's static Vite graph preloaded.

## What

- Reproduce locally at 390 on a production build with slow-4G throttling (150 ms latency,
  200 kB/s down, 4x CPU), recording the LCP element, its time and the request waterfall (entry,
  lazy page chunk, fonts, API). Keep the method and numbers in `docs/qa/perf-signin-lcp.md`.
- Then make the smallest change that brings `/sign-in` LCP inside 4000 ms without changing any
  visible content, layout, copy, URL, auth step or keyboard/screen-reader behaviour:
  - give `/sign-in` its own prerendered shell with the `SignIn` lazy page graph preloaded, using
    the existing `scripts/routePreload.ts` schema and `scripts/prerender-public-pages.tsx`
    signed-in-shell pattern (and make sure the shell has no landing snapshot or landing-only
    preloads); or
  - if the local A/B shows the bottleneck is another asset (a font, the shared stylesheet, an
    image), fix that measured cause instead;
  - if the fix needs a new dependency or a paid service, stop and report.
- Every other route graph (`/explore`, `/inbox`, `/referrer-home`, public pages) stays unchanged.
- Cover the new shell/preload with red-first tests in `scripts/routePreload.test.ts` and
  `scripts/prerenderOutput.test.ts`; the login-rule pins stay unchanged and green.
- No new dependency, environment key, service, price, schema or switch. No copy or visual change.
  The founder-locked sign-in rule (D-030) is untouched.

## Owns

`scripts/routePreload.ts`, `scripts/routePreload.test.ts`, `scripts/prerender-public-pages.tsx`,
`scripts/prerenderOutput.test.ts`, `client/src/pages/SignIn.tsx`,
`client/src/pages/signIn.test.tsx`, `client/src/pages/signInGoal.test.tsx`,
`docs/plans/PERF-signin-lcp.md`, `docs/qa/perf-signin-lcp.md`,
`design/goal-ui/captures/perf-signin-lcp/**`

## Acceptance

- Local slow-4G A/B at 390 on a production build, several paired runs of `/sign-in`: LCP under
  4000 ms; the sign-in flow unchanged at 1280 and 390 (seeker and referrer choices, email step,
  keyboard and screen-reader behaviour); method and numbers in `docs/qa/perf-signin-lcp.md`.
- Red-first route-preload/prerender tests pass; required CI green on the pull request head,
  merged with latest main.
- After deploy, a signed-in live QA network-public run at 390 on a web release containing the
  merge shows `/sign-in` LCP at or below 4000 ms; the QA filer closes #2664 on that pass (D-409).
  Only that closure counts as live proof.

## Status

- 17 Dec 2026: registered by CEO review D-543 under D-200 as a docs-only carrier. Runtime, A/B
  and live QA closure remain unverified.
- PERF-signin-lcp: in progress — new-provider-12/deepseek/deepseek-v4.1-flash-1214-fre · 186c — 2026-12-17 — branch agent/queue/perf-signin-lcp
- 17 Dec 2026: `/sign-in` now gets a bare shell with the SignIn graph preloaded (`ROUTE_SHELL_MODULES` in `scripts/routePreload.ts`, `prerender-public-pages.tsx`); red-first tests in `scripts/routePreload.test.ts` and `scripts/prerenderOutput.test.ts` pass, login-rule pins 82 pass, `pnpm check` and `pnpm build` pass. Local slow-4G A/B (390, four pairs, Brotli-5): LCP 3492 → 2957 ms mean (−535 ms); `docs/qa/perf-signin-lcp.md`, harness and raw results in `design/goal-ui/captures/perf-signin-lcp/`. Required CI, deploy, live QA closure (#2664, D-409) and a 1280/390 live journey remain unverified.
