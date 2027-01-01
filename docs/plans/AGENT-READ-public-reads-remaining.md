# AGENT-READ-public-reads-remaining: three live public reads remain invisible to assistants

**Done · 1 Jan 2027 · `done` · Tier 2 · ROADMAP.** [Decision](../decisions/D-100000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000.md) · row `docs/plans/rows/50000002-AGENT-READ-public-reads-remaining.json` · branch `agent/queue/agent-read-public-reads-remaining`.

## Why

Three live, signed-out public reads that company and job pages use are still not discoverable by assistants (D-443 Read half):

- `GET /api/careers-site?name=<name>&domain=<domain>` — public careers-page lookup (D-432). Live 1 Jan 2027 08:46 UTC: 200 `cache-control: public, max-age=3600`, body `{"company":{"name":"Figma","domain":"figma.com"},"careersUrl":"https://www.figma.com/careers/","checkedAt":"2027-01-01T08:46:08.843Z"}`. It is disallowed by `robots.txt` under `Disallow: /api/` and neither `llms.txt` nor `llms-full.txt` mentions it.
- `GET /api/referral-impact` — public aggregate accepted-referral count. Live: 200 `cache-control: public, max-age=120`, `{"acceptedReferrals":7}`. Disallowed by `robots.txt` and absent from both llms files.
- `GET /api/jobs/:id/description` — public full job description (D-465). Live for catalog job 950215: 200 `cache-control: public, max-age=900`, `{"state":"available","jobId":950215,"companyName":"EWOR","sourceUrl":"...","readAt":"...","expiresAt":"...","blocks":[...]}`. `robots.txt` already allows the `/api/jobs` prefix, but both llms files never mention the route.

## Evidence (1 Jan 2027; origin/main `7dc427d0e2`; live API/web 08:46 UTC)

- `server/careersSiteRoutes.ts:31-66`: public GET, `CAREERS_SITE_ENABLED = true` and `CAREERS_SITE_RATE_LIMIT = 30` per minute (`shared/careersSite.ts:12,15`), invalid query 400, unsettled null private no-store, settled public cache 3600/300, 429 with Retry-After, failure 500.
- `server/privateReferralRoutes.ts:1578-1584`: public GET `/api/referral-impact`, `Cache-Control: public, max-age=120`, failure 503.
- `server/jobDescriptionRoutes.ts:20-100`: public GET `/api/jobs/:id/description`, `JOB_FULL_DESCRIPTION_ENABLED = true`, 60 per minute per IP, invalid 400, not found 404, 503/500, errors no-store.
- Live `robots.txt`: no allow for `/api/careers-site` or `/api/referral-impact`; live `llms.txt` and `llms-full.txt`: 0 occurrences of `careers-site`, `referral-impact`, `/api/jobs/:id/description` or `description`.
- Not covered: `AGENT-READ-robots-public-reads` (1630, done) opened only reads documented in llms.txt at that time; open PR #7809 (`AGENT-READ-profile-drive-llms`) covers `/p/:handle`, `/drive/:slug` and their JSON reads; open PRs #7775 and #7725 touch llms/robots for their own agent routes; no row, packet, decision or open PR names these three reads in llms/robots.

## What to build (`owns`)

`client/public/llms.txt`, `client/public/llms-full.txt`, `client/public/robots.txt`, `scripts/llmsTxt.test.ts`, `scripts/robotsTxt.test.ts`, this packet and its row file.

- **`client/public/robots.txt`** — add exact allows `Allow: /api/careers-site$` and `Allow: /api/careers-site?` (its required query string, the same exact + query pair `/api/locations` uses) and `Allow: /api/referral-impact$`; keep `Disallow: /api/` and every existing line; nested/other `/api/` paths stay disallowed. `/api/jobs` already allows `/api/jobs/:id/description`.
- **`client/public/llms.txt` and `client/public/llms-full.txt`** — document the three public reads with only their live limits, caches, states and response shapes: `GET /api/careers-site?name=&domain=` (public, signed-out, 30/min per IP, 400 invalid company, 200 `{ company: { name, domain }, careersUrl, checkedAt }`, null while unsettled/private no-store, public max-age 3600 when found / 300 when none, 429 with Retry-After, 500 on failure); `GET /api/referral-impact` (public, `{ acceptedReferrals }`, public max-age 120, 503 on failure); `GET /api/jobs/:id/description` (public, catalog job id only, 60/min per IP, 200 `{ state: "available" | "unavailable" | ..., jobId, ... }` as the strict schema answers, 400 invalid job, 404 not found, 429 with Retry-After, 503/500 no-store).
- **Red-first pins in `scripts/llmsTxt.test.ts` and `scripts/robotsTxt.test.ts`** — exact allows and nested-path disallow, both llms files name all three routes and their limits/shapes, keeping existing D-443 pins and public/private boundaries.

## 10/10 precheck (D-437)

- **Any agent, any public company/job read:** an assistant can discover and politely call the careers-page, referral-impact and job-description public reads with honest limits.
- **Truth (D-153):** documents only the live routes' real limits, caches, states and fields; no invented number, endorsement or referral claim.
- **Privacy and fairness:** unchanged; all three routes are already public, signed-out reads and return no personal or private field.
- **No new cost or risk:** no route, provider, dependency, switch, schema, migration or spend change; exact-path robots allows only.

## Acceptance

- Red-first pins fail before and pass after; `scripts/llmsTxt.test.ts` and `scripts/robotsTxt.test.ts` green; `pnpm check` and required CI on the exact head pass (D-082); live readback `robots.txt` shows the two new allows and both llms files name all three routes; no change to the routes, schemas, caches, rate limits, other public reads, money, login, identity, privacy, legal text or ranking order.

## Sources

- Code: `server/careersSiteRoutes.ts:31-66`; `shared/careersSite.ts:12,15`; `server/privateReferralRoutes.ts:1578-1584`; `server/jobDescriptionRoutes.ts:20-100`; `shared/jobDescription.ts`; `client/public/robots.txt`; `client/public/llms.txt`; `client/public/llms-full.txt`; `scripts/llmsTxt.test.ts`; `scripts/robotsTxt.test.ts`.
- Decisions: D-100000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000, D-443, D-432, D-465, D-153, D-437, D-434, D-200, D-085, D-515.
- Rows: `1630-AGENT-READ-robots-public-reads.json`, `AGENT-READ-wall-job-markers`, `AGENT-READ-discovered-company-jobs`.
- Live reads at 08:46 UTC, 1 Jan 2027: `/api/careers-site?name=Figma&domain=figma.com`, `/api/referral-impact`, `/api/jobs/950215/description`, `/robots.txt`, `/llms.txt`, `/llms-full.txt`.

## Status

- AGENT-READ-public-reads-remaining: registered by CEO review (D-085, D-515 stand-in, agent readiness D-443 Read half) on `docs/ceo-review-agent-read-public-reads-20270101`. `todo`, no build yet.
- Done 1 Jan 2027: #7916 merged as `4282b9822c`; API and web live on `4282b9822c` (14:20 UTC). Live `llms.txt` and `llms-full.txt` each carry `/api/careers-site`, `/api/referral-impact` and the job-description line "seconds left of its 15-minute read, at most 900"; live `robots.txt` has `Allow: /api/careers-site$`, `Allow: /api/careers-site?` and `Allow: /api/referral-impact$`. Landed report sent by Claude Code · db76.
- AGENT-READ-public-reads-remaining: in progress — DeepSeek V4.1 Flash 1214 · 18f3 — 2027-01-01 — branch agent/queue/agent-read-public-reads-remaining
- AGENT-READ-public-reads-remaining: landing — Claude Code · db76 — 2027-01-01 — took the quiet landing over; checked every documented limit, cache and status against server/careersSiteRoutes.ts, server/privateReferralRoutes.ts and server/jobDescriptionRoutes.ts and corrected one: a job description's cache is `public, max-age` of the seconds left of its fifteen-minute read (at most 900), not a fixed 900; live reads at 12:24 UTC matched the careers-site (200, `public, max-age=3600`) and referral-impact (200, `public, max-age=120`) lines.
