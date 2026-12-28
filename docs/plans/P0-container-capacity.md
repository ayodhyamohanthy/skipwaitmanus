# P0-container-capacity: the company page render path loses its origin during an API cutover, while the data route stays healthy

| Field | Value |
|---|---|
| Task / tier | `P0-container-capacity` / Tier 2 |
| Lane / branch | `p0-container-capacity` / `agent/queue/p0-container-capacity` |
| Packet | `docs/plans/P0-container-capacity.md` |
| Checked | main `a4f3ebfaa`, D-1128 |
| Depends on | none |

## Why

At one request in flight, straight through the 00:21 API cutover on 23 Dec 2026, 9 of 104
pages failed for about two minutes: 8 answered no body at all and 1 answered 503 with the
generic "Company information unavailable" fallback. That fallback carries no snapshot header,
no `data-company-seo-state` attribute and `cache-control: no-store`, which is the edge's own
failure page, not a thin document from the container. In the same minutes the JSON directory
route answered 200 in 0.35s with `Server-Timing: app;dur=177`.

So the data layer stayed healthy while the page render path lost its origin. The render path
asks the container for a SEO document and then fetches the Pages shell, both with an 8-second
deadline (`src/companySeoEdge.ts`); when either fails the edge answers that 503. During a
cutover the container behind the release-named Durable Object is being replaced, so those two
internal fetches are the ones that fail.

Scale matters: this is a handful of pages for one to two minutes. The larger counts reported
earlier (39, 102, 136, 255, 312 pages) came from a twelve-way probe and are upper bounds
created by that load, not what a person saw.

## What to build

- Make the render path survive a cutover: for a page the edge has already rendered, answer
  with that document (or the thin page the container would have sent) instead of the generic
  fallback, marked so it is never cached as current.
- Keep the deadline: a page must still answer inside the edge's budget rather than hang.
- A test that fails the container fetch for a page the edge has already rendered and asserts
  the answer is that page, not the "Company information unavailable" fallback.

## Done when

A cutover produces no generic fallback on a page the edge has already served, the deadline
still holds, and the next live cutover at one request in flight records zero failed pages.

## Status

- P0-container-capacity: done — c34e941f9 — Claude Sonnet 4.5 · b607 — 2026-12-28 — build `c34e941f9` is in main and live; two consecutive post-fix live API cutovers at one request in flight recorded zero failed pages. Probe A 04:38:52–05:03:52 UTC, 1,423 sequential `/explore/<slug>` requests, 0 failures, 0 generic fallbacks, covering deploy run 52226624181 (`f1afc4025`→`658b2cb15`, live `/api/health` sha moved 05:01:14 UTC); Probe B 05:25:31–05:40:31 UTC, 834 requests, 0 failures, covering deploy run 52229808709 (`658b2cb15`→`5dd25410e`, sha moved 05:30:04 UTC). At each cutover 6 pages answered 200 from the last-good document with `x-skipwait-company-stale: 1`, `cache-control: no-store` and `x-robots-tag: noindex, follow` (A: figma 8.13 s at the 8 s container deadline then the stale answer, notion 3.2 s, linear/vercel/canva/datadog 0.3–0.6 s; B: airbnb 6.0 s, figma 3.2 s, notion/linear/vercel/canva 0.4–0.6 s), so the deadline held (no hang, no second network read) and no page the edge had rendered fell to the generic "Company information unavailable" 503. `server/companySeoEdge.test.ts` (cutover page, thin page, deadline cases) is green in main CI; the local jsdom run was unavailable on this Mac's Node 20.11 (package needs >=22.12). Nothing outstanding.
