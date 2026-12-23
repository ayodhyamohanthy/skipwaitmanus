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
