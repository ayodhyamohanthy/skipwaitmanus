# AGENT-READ-wall-job-markers: the live public wall job-markers read is undocumented and disallowed by robots.txt

**Registration only · 1 Jan 2027 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-100000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000001.md) · row `docs/plans/rows/100000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000001-AGENT-READ-wall-job-markers.json` · branch `agent/queue/agent-read-wall-job-markers`.

## Why

`GET /api/wall/job-markers?url=<posting link>&url=...` is a live, public, signed-out batch read: up to 40 posting links, returns `{ markers: [{ url, opportunityId }] }` for each link with a live verified-employee Opportunity Wall post, `cache-control: public, max-age=30`, no identity or private field (D-568, D-022, D-517). Live 1 Jan 2027 22:12 UTC on API/web `9683ebdb8a`: `GET https://skipwait.me/api/wall/job-markers?url=https%3A%2F%2Fjob-boards.greenhouse.io%2Ffigma%2Fjobs%2F1` answers 200 `{"markers":[]}` with `cache-control: public, max-age=30`. But `client/public/robots.txt` has `Disallow: /api/` with no allow for it, and `llms.txt`/`llms-full.txt` never mention it (0 occurrences live and in the repo). An assistant checking whether a job link has a verified employee referring for it cannot discover or politely call the public read the pages already use (D-443).

## Evidence (1 Jan 2027; origin/main `ac890e9c15`; live API and web `9683ebdb8a2249b41038e9b2af068dfae974668c`)

- Live read: `GET https://skipwait.me/api/wall/job-markers?url=https%3A%2F%2Fjob-boards.greenhouse.io%2Ffigma%2Fjobs%2F1` → 200, `content-type: application/json; charset=utf-8`, `cache-control: public, max-age=30`, `{"markers":[]}`.
- Live `robots.txt`: `Disallow: /api/` plus the explicit allows with no `/api/wall/job-markers`. Live `llms.txt` and `llms-full.txt`: 0 occurrences of `wall/job-markers`; repo `client/public/llms.txt`, `client/public/llms-full.txt`, `client/public/robots.txt`, `scripts/llmsTxt.test.ts` also 0.
- Code: `server/wallJobMarker.ts:61-76` (`Cache-Control: public, max-age=30`, no URLs returns `{ markers: [] }`, `listMarkerPostsFromDb` active posts with a posting link, 500 on failure); `shared/wallJobMarker.ts` (`WALL_JOB_MARKER_MAX_URLS = 40`, `wallJobMarkerSchema`, `wallJobMarkerEntrySchema`, `wallJobMarkersResponseSchema`, `wallJobMarkersFor`, `matchWallJobPost`, `isLiveWallMarkerPost`, `wallJobAskHref`); `shared/jobLinkHosts.ts` `sameJobApplyUrl` matches canonical and Ashby/Lever application links.
- Not covered (origin/main `ac890e9c15`; rows, decisions, issues and open PR files checked): `WALL-job-marker` (1048, done) built the route; `AGENT-READ-robots-public-reads` (1630, done) fixed robots only for reads already named in llms.txt; open PRs #7775 (`AGENT-ACT-wall-careers-picks`) and #7725 (`AGENT-ACT-card-validation`) touch llms/robots for their own agent routes, not this route; no row, packet, decision, issue, test or open PR names `/api/wall/job-markers` in llms/robots.

## What to build (`owns`)

`client/public/llms.txt`, `client/public/llms-full.txt`, `client/public/robots.txt`, `scripts/llmsTxt.test.ts`, this packet and its row file.

- **`client/public/robots.txt`** — add exact `Allow: /api/wall/job-markers$`; keep `Disallow: /api/` and all existing lines; nested `/api/wall/...` stays disallowed.
- **`client/public/llms.txt` and `client/public/llms-full.txt`** — document `GET /api/wall/job-markers?url=<posting link>&url=...` (public, read-only, signed-out, up to 40 links, `public, max-age=30`, response `{ markers: [{ url, opportunityId }] }`, matched by posting link including Ashby/Lever forms, only live verified-employee posts, no identity/private fields, no URLs returns `{ markers: [] }`, 500 on failure) and the ask link shape `/ask?post=<opportunityId>&job=<url>`. State only what the route answers.
- **Red-first pins in `scripts/llmsTxt.test.ts`** — exact robots allow, nested path disallowed, both llms files name the route, 40-link cap and `markers` shape; keep D-9995 parity and existing pins.

## 10/10 precheck (D-437)

- **Any agent, any job link:** an assistant can check a job link for a live verified-employee post and point to the post's ask link, with honest limits.
- **Truth (D-153):** documents only the live route's real limits, states and fields; no invented marker, rank or endorsement.
- **Privacy and fairness:** unchanged; the route returns only a public post id and the echoed input URL, never a person.
- **No new cost or risk:** no new route, provider, dependency, switch, schema, migration or spend; exact-path robots allow.

## Acceptance

- Red-first pins fail before and pass after; `scripts/llmsTxt.test.ts` green; `pnpm check` and required CI on the exact head pass (D-082); live readback `robots.txt` shows `Allow: /api/wall/job-markers$` and `llms.txt`/`llms-full.txt` name the route and limits; no change to the route, schema, matching rules, post lifetime, caching, other public reads, money, login, identity, privacy, legal text or ranking order.

## Sources

- Code: `server/wallJobMarker.ts:61-76`; `shared/wallJobMarker.ts`; `shared/jobLinkHosts.ts`; `client/public/robots.txt:27-48`; `client/public/llms.txt`, `client/public/llms-full.txt`; `scripts/llmsTxt.test.ts`.
- Decisions: D-100000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000001, D-443, D-568, D-022, D-517, D-176, D-153, D-437, D-434, D-200, D-085, D-515.
- Rows: `1048-WALL-job-marker.json`, `1630-AGENT-READ-robots-public-reads.json`.
- Live reads at 22:12 UTC, 1 Jan 2027: `/api/wall/job-markers?url=...`, `/robots.txt`, `/llms.txt`, `/llms-full.txt`, `/api/health/ready`.

## Status

- AGENT-READ-wall-job-markers: todo — registered by CEO review D-100000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000001 (D-085, D-515 stand-in) on origin/main `ac890e9c15`, 1 Jan 2027; packet and row only, no runtime change.
