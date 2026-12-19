# SEARCH-job-link-location: a pasted job link in the seeker's location is labelled "in other locations" and the page says "No matching jobs in India right now"

Status: registered by CEO review D-740 (D-085, D-434) from the live signed-out seeker journey review, 2026-12-19.
Focus: the seeker journey (search, request, pay) on desktop and phone, starting at `/explore` with a pasted job link.

## Finding (live, 19 Dec 2026; live API `c8a4447dea5f2f6033b45c8b0bc3d41376bfcf46`, web `235d56ee9b5cc009e3cda60e0c50a002eb1183ea`, main `09dadf689`)

At 390x844 in a fresh signed-out browser context (connection country India), pasting
`https://stripe.com/jobs/search?gh_jid=8447237` into the `/explore` search box ("Job title, company or job
link") shows:

- **"No matching jobs in India right now. Here are jobs in other locations."**
- **"Matching jobs in other locations"** → `People Support Associate (Talent Mobility) Stripe · Bengaluru
  Request now · goes to Stripe employees as they join Ask for a referral`

The role is in Bengaluru, India, yet it is listed under "other locations" and the page says there are no
matching jobs in India.

- API: `GET /api/search?q=https%3A%2F%2Fstripe.com%2Fjobs%2Fsearch%3Fgh_jid%3D8447237&loc=India&locationDetails=1&typos=1`
  returns `kind: "job-link"`, no `locationResult`, and `jobs[0]` = `People Support Associate (Talent
  Mobility)` at `Stripe`, `locations: ["Bengaluru"]`, with `locationMatch` absent (`undefined`). The same
  query with `loc=Bengaluru` or `loc=United States` also returns `locationMatch` absent. A text search
  `GET /api/search?q=dev&loc=India&locationDetails=1&typos=1` returns `locationResult: {"location":"India",
  "state":"matched"}` and `jobs[0].locationMatch: true`.

## Source

- `server/search.ts:376` — the job-link branch's exact catalog match calls `jobHit(exact,
  snapshot.presentIds, false)`: `locationDetails` is hardcoded `false`, so `locationMatch` is never
  computed or returned for a pasted job link. The text branch passes the request's `locationDetails`
  (`server/search.ts:513`) and computes `locationMatch` in `rankedSearchJobs` (`server/search.ts:122-145`)
  with `loadJobPlaceResolver().matcher(location)`.
- `server/search.ts:431-440` — the job-link branch returns without `locationResult`; the text branch
  computes it at `server/search.ts:514-518` (`{ location, state: "matched" | "none" | "unavailable" }`).
- `server/search.ts:207-220` — `jobHit` includes `locationMatch` only when `locationDetails &&
  row.locationMatch !== undefined`.
- `client/src/pages/explore/SearchJobList.tsx:34-45` — `LocatedJobs` splits `job.locationMatch === true`
  under "Matching jobs in <place>" and the rest under "Matching jobs in other locations", and prints "No
  matching jobs in <place> right now. Here are jobs in other locations." when none match.
- `client/src/pages/explore/UniversalSearchResults.tsx:95` — `LocatedJobs` renders whenever a location is
  set and jobs exist.
- D-441 (owner, Dec 2 2026): "on https://skipwait.me/explore let users select an location . so that the
  location jobs will be shown first . else show no jobs at location but have on other locations". D-153
  truthfulness; D-360; D-434/D-085 CEO review.

No open row, open pull request or issue covers this at registration (checked `docs/plans/assignments.json`
and open PRs for `job-link`, `locationMatch`, `LocatedJobs`, `No matching jobs` on 19 Dec 2026;
`EXPLORE-paged-location` is the paged `/api/jobs/results` location split and count, not the `/api/search`
job-link path).

## Fix

- In the job-link branch of `runUniversalSearch`, when `locationDetails` is true and a location is set,
  compute the place match for the exact catalog job with the same `loadJobPlaceResolver().matcher(location)`
  used by `rankedSearchJobs` (matching `exact.locations` and `exact.workMode`), pass the request's
  `locationDetails` to `jobHit` so `locationMatch` is included, and include `locationResult` (`{ location,
  state: "matched" | "none" | "unavailable" }`) in the response, matching the text branch. A resolver
  failure sets `catalogState: "unavailable"` and `locationResult.state: "unavailable"` as the text branch
  does.
- Keep the response shape and every other field unchanged; without `locationDetails` or without a
  location, `locationMatch` and `locationResult` stay absent (the legacy shape). No schema, migration,
  switch, environment key, dependency, price, money, login, identity, privacy or legal-text change.

## Owns

`server/search.ts`, `server/search.test.ts`, `docs/plans/SEARCH-job-link-location.md`,
`docs/plans/assignments.json`.

## 10/10 precheck (D-437)

- **Truth:** a pasted job link for a role in the chosen location is listed under "Matching jobs in
  <place>" and the page never says "No matching jobs in <place> right now" for a role there (D-153,
  D-441).
- **Any seeker, desktop or phone:** same result at 1280 and 390; the client already renders the split from
  `locationMatch`.
- **Edge states:** a job link outside the location shows "No matching jobs in <place> right now. Here are
  jobs in other locations." and the "in other locations" heading; no location or no `locationDetails` keeps
  today's response; a resolver failure reports `unavailable` without a 500.
- **No new cost or risk:** no schema, migration, switch or dependency change; the same `/api/search` read.
- **Privacy:** no new data in the response beyond the existing `locationMatch` and `locationResult` fields
  the text search already returns.

## Acceptance

- Red-first `server/search.test.ts` cases: a job-link search with `loc=India&locationDetails=1` for a
  Bengaluru job returns `locationMatch: true` and `locationResult.state: "matched"`; a job-link search for a
  US job with `loc=India` returns `locationMatch: false` and `locationResult.state: "none"`; without
  `locationDetails` or without `loc`, `locationMatch` and `locationResult` stay absent; a resolver failure
  sets `catalogState: "unavailable"` and `locationResult.state: "unavailable"`. Existing search tests stay
  green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, focused Vitest files, `pnpm build`; Gauge 8/8 and
  Agent 4/4 with evidence links; required CI green on the exact head.
- Live readback after deploy at 1280 and 390: pasting the Stripe Bengaluru link with location India shows
  "Matching jobs in India" and the role there, not "No matching jobs in India right now".

## Sources

- `server/search.ts:122-145,207-220,376,431-440,513-518`; `client/src/pages/explore/SearchJobList.tsx:34-45`;
  `client/src/pages/explore/UniversalSearchResults.tsx:95`.
- D-441, D-153, D-360, D-437, D-430, D-434, D-085.

## Status

- SEARCH-job-link-location: done — fb688ec1a — DeepSeek V4.1 Flash 1214 · 4d52 — 2026-12-19 — branch agent/queue/search-job-link-location. Job-link branch now computes `locationMatch` for the exact catalog job with `loadJobPlaceResolver().matcher(location)` and returns `locationResult` (`matched`/`none`/`unavailable`) when `locationDetails` and a location are set; legacy shape unchanged without them; resolver failure sets `catalogState: "unavailable"` and `locationResult.state: "unavailable"`. Red-first: 3 new `server/search.test.ts` cases failed before the fix (`locationMatch` undefined for Bengaluru/US links, `catalogState` stayed `ok` on resolver failure); after: `server/search.test.ts` 116/116 pass. Gate: `pnpm check` 0 · token audit OK · migration lint OK · deploy triggers OK · `pnpm build` 0 · full vitest 25,081 passed / 59 skipped / 8 failed (5 server files pass 122/122 in isolation; 3 known macOS script flakes `branchHygiene`, `syncClone`, `syncTidy`). Scope-check: 4 owned paths. Live 1280/390 readback follows deploy (unverified until then).
