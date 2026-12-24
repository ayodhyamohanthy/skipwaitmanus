# WARM-sources release proof (D-553, D-566)

`WARM_SOURCES_ENABLED = true` (released by `WARM-sources-release`; `false` is the rollback). Fictional people
and companies only; no account is used and every `/api` call is answered locally.

## Reproduce

```sh
pnpm build
node design/goal-ui/captures/warm-sources/capture.mjs
```

## Observed

- Chromium, 1280×800, 390×844 and 320×640 viewports; 15 full-page captures (`start`, `linkedin`, `college`,
  `past-employer`, `combined` at each width).
- Every state: 0 horizontal overflow, 0 console/page errors, 0 axe WCAG 2.2 AA findings, 25 recorded requests
  with 0 contact fields (names, emails, profile URLs, positions) in any URL, method, header or body, and 0
  contact fields in `localStorage`, `sessionStorage` or cookies. `results.json` records the request lines.
- Combined: 6 people at 3 companies; Ada Lovelace appears once with `LinkedIn connection · College list ·
  Past-employer list` (same normalized LinkedIn URL), Grace Hopper at Cedar Labs is `College list`, Alan Turing
  at Northwind Traders stays two entries (same name, no URL, never merged by name), Katherine Johnson is
  `College list · Past-employer list`. Labels never say verified, alum, classmate or colleague.
- The page keeps the existing consent gate, "Clear from memory", the privacy line and the LinkedIn-only flow.

## Limits

Local rendering does not establish real authentication or production data. The 24 h Sentry watch follows the
flip as monitoring (D-497).
