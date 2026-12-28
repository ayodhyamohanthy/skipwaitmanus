# P0-api-slowdown-no-deploy: the API swings from 0.41s to 6.09s across minutes with no deploy

| Field | Value |
|---|---|
| Task / tier | `P0-api-slowdown-no-deploy` / Tier 2 |
| Lane / branch | `p0-api-slowdown-no-deploy` / `agent/queue/p0-api-slowdown-no-deploy` |
| Packet | `docs/plans/P0-api-slowdown-no-deploy.md` |
| Checked | main `a4f3ebfaa`, D-1128 |
| Depends on | none |

## Why

`/api/companies` measured 0.41s to 6.09s across minutes with no deploy, and at 23:42 on
22 Dec 2026 that became 255 of 316 company pages at 503 for six minutes, clearing by itself.

Known read-path work per call: `server/companyDirectory.ts` `loadWithPresence` reads both
directory tables, then joins profiles, users and canonical people for every listed domain,
then groups allocated slots, and the public list strips the availability it computed.
`/api/companies` and the SEO page are separate read paths.

What is not established: which leg dominated, and whether the window was caused by our own
probe load (a concurrency-12 sweep was running) or by an independent fault. The cause must
be measured, not assumed.

## What to build

- Measure one in-flight request at a time, recording `Server-Timing: app;dur`, the
  container's own DB round trip (`/api/health/latency`) and pool wait, across a quiet window.
- Remove work the public payload never sends, and give the list a version tag so a
  revalidation is cheap.
- Record, for any recurrence, the HTML state marker and the internal SEO document status, so
  a thin document, a timeout and a template failure are told apart.

## Done when

A quiet-window measurement names the dominant leg, the fix is proven against it, and a
recording exists that distinguishes the three 503 mechanisms on the next recurrence.

## Status

- P0-api-slowdown-no-deploy: done — 8b4214aa9 — Claude Sonnet 4.5 · b607 — 2026-12-28 — verification re-sync on main `f1afc4025` and live API `ec9e09781`. Passed: (1) the quiet-window measurement (`docs/plans/P0-api-slowdown-no-deploy.measurement.md`, 23 Dec 2026, one request in flight, no probe sweep) names the application read path — `app;dur` 235–297 ms against a 50 ms DB round trip, payload byte-identical across six calls; (2) the fix `8b4214aa9` (`list()` reads companies and domains only, `server/companyDirectory.ts:166-178`; red-first pin `server/companyDirectory.test.ts:90` `candidateQueries []`, 56/56 passing on main) is an ancestor of the live commit `ec9e09781`, and a fresh live reading 28 Dec 2026 08:52 IST measured `/api/health/latency` `dbRoundTripMs:42` (samples 43, 42, 43) and `/api/companies?limit=20` ×3 `app;dur` 179, 168, 162 ms with the same 138,594-byte payload, so the named app leg is lower on the live site; the version tag exists too — `etag: "77bf21de…"`, `cache-control: public, max-age=60, s-maxage=600, stale-while-revalidate=60`, and `If-None-Match` answers 304; (3) the three 503 mechanisms are distinguishable on a recurrence: HTML `data-company-seo-state` marker (`shared/companySeoHtml.ts:137`, live `/explore/stripe` `state="ready"`), `x-skipwait-snapshot` header, `cache-control`, `[company-page] fell back for <slug>` log with shell/company statuses (`functions/explore/[slug].ts`), and the internal SEO document status (`/api/company-seo/directory/stripe` returns `state:"ready"`), as recorded in the measurement doc's "Telling the three 503 mechanisms apart on a recurrence" section. Not passed: nothing outstanding; the measurement doc's two open notes (no live-cutover measurement, no version tag) are both closed by the live read above. (3) the three 503 mechanisms are distinguishable on a recurrence: HTML `data-company-seo-state` marker (`shared/companySeoHtml.ts:137`, live `/explore/stripe` `state="ready"`), `x-skipwait-snapshot` header, `cache-control`, `[company-page] fell back for <slug>` log with shell/company statuses (`functions/explore/[slug].ts`), and the internal SEO document status (`/api/company-seo/directory/stripe` returns `state:"ready"`), as recorded in the measurement doc's "Telling the three 503 mechanisms apart on a recurrence" section. Not passed: nothing outstanding; the measurement doc's two open notes (no live-cutover measurement, no version tag) are both closed by the live read above.
