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

- P0-container-capacity: verification re-sync — DeepSeek V4.1 Flash · c7dc — 2026-12-28 — landed build `c34e941f9` is in `origin/main` (through the 23 Dec batch merges) and in live web/API `ec9e0978`; `server/companySeoEdge.test.ts` 61/61 passes on main `7c1a9173c`, including the cutover page ("answers the page this isolate already rendered when the container is replaced during a cutover"), the thin page when the Pages shell fails and the deadline cases. Live probe 28 Dec 2026 against `ec9e0978`: `/explore/stripe` 200 `x-skipwait-snapshot: company` `data-company-seo-state="ready"`, `/explore/google` 200 `empty`, `/explore/wipro` 200. Remaining leg unverified: no post-fix live cutover at one request in flight has recorded zero failed pages (D-1128's 00:15 probe predates the 00:25 build); row left `todo` and moved to carrier `agent/queue/p0-container-capacity-20261228`. No code rebuild.
