# AGENT-READ-company-seo-public-reads: the public company SEO reads are invisible to assistants

**Registration only · 2 Jan 2027 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-z34zzyc9ux5bbp10eqdalzrdzzfawcywms3etngg2rvjljrj6xk9l9bifgxkrl9muo9u319pwbbavir1dc0o6meijnbfylc79l4o1gd9827dbq2ageebkd8zzfeo9bz2t6ar23g93no5rntyhel301nmeqxwgifjjq8ywxjwtx7wejmqjieqxazqs0hwo5wuxy.md) · row `docs/plans/rows/202701029000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000731558-AGENT-READ-company-seo-public-reads.json` · branch `agent/queue/agent-read-company-seo-public-reads`.

## Why

Three live, signed-out public reads that the company page and the edge use are still not discoverable by assistants (D-443 Read half):

- `GET /api/company-seo/directory/:slug` — the public company SEO document (D-430/D-537). Live 1 Jan 2027 20:23 UTC on `/api/company-seo/directory/stripe`: 200 `cache-control: public, max-age=60`, `{"version":1,"generatedAt":"2027-01-01T20:18:42.145Z","validUntil":"2027-01-02T02:10:38.000Z","digest":"7f3ef542...","indexable":true,"state":"ready","identity":{"kind":"directory","slug":"stripe","domain":"stripe.com"},"canonicalPath":"/explore/stripe","name":"Stripe","officialWebsite":"https://stripe.com","jobs":[{"id":"j299f408cce82afb545656fa7c5fb2fd9bd81cfab","sourceKey":"greenhouse-1",...}],"sources":...,"checkedAt":...,"total":...,"truncated":...,"presence":...,"demand":...}`. It is disallowed by `robots.txt` under `Disallow: /api/` and neither `llms.txt` nor `llms-full.txt` mentions `company-seo`.
- `GET /api/company-seo/worldwide/:domain` — the same document for a company not in the directory. Live on `/api/company-seo/worldwide/stripe.com`: 308 `location: /explore/stripe`, `cache-control: no-store`. Same docs/robots gap.
- `GET /api/company-seo/publications?cursor=` — one strict page of current, indexable publications. Live on `/api/company-seo/publications`: 200 `application/json`, `cache-control: no-store`, `{"version":1,"publications":[{"version":1,"document":{...},"lastmod":...},...],"nextCursor":"addepar.com"}`; an invalid cursor (`?cursor=bad_cursor`) answers 400. Same docs/robots gap.

## Evidence (1 Jan 2027; origin/main `f067975573`; live API/web read 20:23–20:26 UTC)

- `server/companySeoRoutes.ts` header :1-5: "Public and signed-out; no cookie, account or administrative field is read or returned." `COMPANY_SEO_ENABLED = true` (`shared/companySeo.ts:10`).
- `server/companySeoRoutes.ts:229` `GET /api/company-seo/directory/:slug`, `:234` `/worldwide/:domain`, `:239` `/publications`; `registerCompanySeoRoutes` `:150`; switch off → 404 `{"error":"Not found"}` no-store `:153`.
- `sendDocument` (`:117`): 200 with jobs → `public, max-age=<min(60, seconds to validUntil)>`, empty/no jobs → `no-store`; 404 → `no-store`; 503 → `public, max-age=60, s-maxage=60` plus `Retry-After: 60`; `sendAnswer` (`:137`): 308 redirect `no-store` with `Location`, unreadable → 503 + `Retry-After: 60`. Lookup deadline 2.5 s (`:44`) and cold grace 2 s (`:63`); a late lookup may be answered from the last served copy with `public, max-age<=30`.
- `publications` (`:239`): strict cursor (a value not a normalized domain → 400 `{"error":"Invalid cursor"}` no-store), 200 `{version, publications, nextCursor}` no-store, failure 503 no-store + `Retry-After: 60`.
- Consumers: `src/companySeoEdge.ts:184` `containerDocumentRequest` fetches `${CANONICAL_ORIGIN}/api/company-seo/${lookup.kind}/${encodeURIComponent(key)}` (the edge that serves `skipwait.me/explore/*` and `/companies/*`); `client/src/lib/companySeo.ts:140` endpoint `/api/company-seo/${input.data.kind}/${encodeURIComponent(key)}` (the company page).
- Live 404: `/api/company-seo/directory/zzz-not-a-real-company-zzz` → 404 `cache-control: no-store`, `{"version":1,...,"indexable":false,"state":"not_found"}`.
- Live `robots.txt` (62 lines): `Disallow: /api/` (:27), no `company-seo` allow; live `llms.txt` (165,585 bytes) and `llms-full.txt` (155,492 bytes): 0 occurrences of `company-seo` or `seo`.
- Not covered (1 Jan 2027; rows, decisions, issues and every open PR's files checked): `SEO-company-backend` (0300, done) and `SEO-company-pages` (0303, done) built the routes; `AGENT-READ-public-reads-remaining` (done, PR #7916) documented `/api/careers-site`, `/api/referral-impact` and `/api/jobs/:id/description` only; `AGENT-READ-robots-public-reads` (1630, done) opened only reads documented at that time; open PRs #7809 (`AGENT-READ-profile-drive-llms`) and #7775 (`AGENT-ACT-wall-careers-picks`) touch llms/robots for their own reads/routes; no row, packet, decision, issue or open PR names `/api/company-seo/*` in llms/robots.

## What to build (`owns`)

`client/public/llms.txt`, `client/public/llms-full.txt`, `client/public/robots.txt`, `scripts/llmsTxt.test.ts`, `scripts/robotsTxt.test.ts`, this packet and its row file.

- **`client/public/robots.txt`** — add exact allows for the three public paths: `Allow: /api/company-seo/directory/`, `Allow: /api/company-seo/worldwide/`, `Allow: /api/company-seo/publications$` and `Allow: /api/company-seo/publications?`; keep `Disallow: /api/` and every existing line; other/nested paths under `/api/company-seo/` stay disallowed.
- **`client/public/llms.txt` and `client/public/llms-full.txt`** — document the three public reads with only their live limits, caches, states and shapes: directory/worldwide (public, signed-out; 200 `{ version, generatedAt, validUntil, digest, indexable, state: "ready" | "empty", identity: { kind, slug | domain }, canonicalPath, name, officialWebsite, jobs: [{ id, sourceKey, title, locations, level, jobFunction, publishedAt, applyUrl }], sources, checkedAt, total, truncated, presence, demand }` with `cache-control: public, max-age=<at most 60>` only when the document carries jobs and `no-store` otherwise; 404 not-found document `state: "not_found"` no-store; 308 `Location` to the canonical page no-store for a domain the directory owns; 503 with `Retry-After: 60`; 404 `{"error":"Not found"}` while `COMPANY_SEO_ENABLED` is off); publications (public; one strict page `{ version: 1, publications: [{ version: 1, document, lastmod }], nextCursor }`; cursor must be a normalized domain or omitted; 400 `{"error":"Invalid cursor"}`; 200 no-store; 503 + `Retry-After: 60` no-store).
- **Red-first pins in `scripts/llmsTxt.test.ts` and `scripts/robotsTxt.test.ts`** — the exact allows and nested-path disallow, both llms files name all three routes and their limits/states/shapes, keeping existing D-443 pins and public/private boundaries.

## 10/10 precheck (D-437)

- **Any agent, any public company read:** an assistant can discover and politely call the directory, worldwide and publications company SEO reads with honest limits, states and caches.
- **Truth (D-153):** documents only the live routes' real limits, caches, states and fields; no invented number, endorsement or referral claim.
- **Privacy and fairness:** unchanged; all three routes are already public, signed-out reads and return no personal or private field.
- **No new cost or risk:** no route, provider, dependency, switch, schema, migration or spend change; exact-path robots allows only.

## Acceptance

- Red-first pins fail before and pass after; `scripts/llmsTxt.test.ts` and `scripts/robotsTxt.test.ts` green; `pnpm check` and required CI on the exact head pass (D-082); live readback `robots.txt` shows the new allows and both llms files name all three routes; no change to the routes, schemas, caches, rate limits, other public reads, money, login, identity, privacy, legal text or ranking order.

## Sources

- Code: `server/companySeoRoutes.ts:1-5,33,42,44,46,63,117,137,150,153,229,234,239`; `shared/companySeo.ts:10`; `src/companySeoEdge.ts:184`; `client/src/lib/companySeo.ts:140`; `client/public/robots.txt`; `client/public/llms.txt`; `client/public/llms-full.txt`; `scripts/llmsTxt.test.ts`; `scripts/robotsTxt.test.ts`.
- Decisions: D-202701029000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000731558, D-443, D-430, D-537, D-153, D-437, D-434, D-200, D-085, D-515.
- Rows: `0300-SEO-company-backend.json`, `0303-SEO-company-pages.json`, `1630-AGENT-READ-robots-public-reads.json`, `AGENT-READ-public-reads-remaining`, `AGENT-READ-wall-job-markers`, `AGENT-READ-discovered-company-jobs`.
- Live reads at 20:23–20:26 UTC, 1 Jan 2027: `/api/company-seo/directory/stripe`, `/api/company-seo/directory/zzz-not-a-real-company-zzz`, `/api/company-seo/worldwide/stripe.com`, `/api/company-seo/publications`, `/api/company-seo/publications?cursor=bad_cursor`, `/robots.txt`, `/llms.txt`, `/llms-full.txt`.

## Status

- AGENT-READ-company-seo-public-reads: in progress — DeepSeek V4.1 Flash 1214 · a2c9 — 2027-01-02 — branch agent/queue/agent-read-company-seo-public-reads
- AGENT-READ-company-seo-public-reads: built — DeepSeek V4.1 Flash 1214 · a2c9 — 2027-01-02 — branch agent/queue/agent-read-company-seo-public-reads — `client/public/robots.txt` adds exact `Allow: /api/company-seo/directory/`, `/api/company-seo/worldwide/`, `/api/company-seo/publications$` and `/api/company-seo/publications?` (keeps `Disallow: /api/` and every existing line; other paths under `/api/company-seo/` stay disallowed); `client/public/llms.txt` and `llms-full.txt` add one Company SEO reads bullet naming the three routes with their live shapes, states, caches and limits; red-first `scripts/llmsTxt.test.ts` + `scripts/robotsTxt.test.ts` pins failed 3 of 163 before the text change and pass 163/163 after; `tsc --noEmit` 0 on the branch merged with origin/main `9ba2dee3dc`; required CI on the exact head and a live readback of `/robots.txt` and both llms files after deploy remain unverified.
- AGENT-READ-company-seo-public-reads: registered by CEO review (D-085, D-515 stand-in, agent readiness D-443 Read half) on `docs/ceo-review-company-seo-public-reads-20270102`. `todo`, no build yet.
