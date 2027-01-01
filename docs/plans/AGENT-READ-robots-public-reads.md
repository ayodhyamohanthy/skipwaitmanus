# AGENT-READ-robots-public-reads: documented public reads are still disallowed in robots.txt (D-443)

| Field | Value |
|---|---|
| Task / tier | `AGENT-READ-robots-public-reads` / Tier 2 |
| Lane / branch | `agent-read-robots-public-reads` / `agent/queue/agent-read-robots-public-reads` |
| Packet | `docs/plans/AGENT-READ-robots-public-reads.md` |
| Depends on | none |
| Tracked issue | none open (D-443 gap, filed with this packet) |
| Checked | main `b165b6cc8`, live `https://skipwait.me`, 27 Dec 2026, D-1371 |

## Why

D-443 (1) requires every public read endpoint to be documented with a stable schema and fair
rate limits, and "open to well-behaved agents, not blocked wholesale". `client/public/robots.txt`
is the file a well-behaved crawler or agent reads before it calls: it has `Disallow: /api/` and
an allow list that was extended row by row (`AGENT-READ-robots`, `AGENT-READ-company-bonus`,
`AGENT-READ-demand-list`) but never caught up with the public reads that `llms.txt` documents
today: the public wall reads (`GET /api/opportunities`, `GET /api/drives`), the public proof
(`GET /api/public-proof`), the landing hero wordmarks (`GET /api/landing/wordmarks`), the public
safety-report reasons (`GET /api/safety-report-reasons`), the default location
(`GET /api/locations/default`), the nearest-city read (`POST /api/locations/near`) and the
no-account public MCP server (`POST /api/mcp/public`).

What is true on main `b165b6cc8` and live `https://skipwait.me` (read 18:12Z, 27 Dec 2026):

- **The allow list is seven paths, and the live file matches main byte for byte.**
  `client/public/robots.txt:27` has `Disallow: /api/`; its only `/api/` allow rules are lines
  30-37: `/api/search`, `/api/companies`, `/api/jobs`, `/api/company-bonuses`,
  `/api/company-demand`, `/api/locations$`, `/api/locations?`. Under the prefix/longest-match
  rules the repository's own `crawlerMayRead` helper implements (`scripts/llmsTxt.test.ts:12-21`),
  each path below matches only `Disallow: /api/` (specificity 5).
- **`llms.txt` documents each of the eight as public and readable without an account:**

  | Documented public read | `llms.txt` line | Live response, no sign-in, 18:12Z | Route |
  |---|---|---|---|
  | `GET /api/opportunities` | 57 ("two public, read-only, `no-store` reads") | `200 {"opportunities":[]}` | `server/privateReferralRoutes.ts:483` |
  | `GET /api/drives` | 57 | `200 {"drives":[]}` | `server/referralDrivesRoutes.ts:227` |
  | `GET /api/public-proof` | 59 ("is public, read-only") | `200 {"version":1,"windowDays":90,...}` | `server/publicProofRoutes.ts:375` |
  | `GET /api/landing/wordmarks` | 60 ("is public, read-only") | `200 {"wordmarks":[{"slug":"stripe","present":false},...]}` | `server/companyDirectoryRoutes.ts:167` (`LANDING_WORDMARKS_PATH`, `shared/landingContent.ts:343`) |
  | `GET /api/safety-report-reasons` | 67 ("the six public reasons from `GET /api/safety-report-reasons`") | `200 {"reasons":["Asked for or offered money",...]}` | `server/safetyRoutes.ts:30` |
  | `GET /api/locations/default` | 63 ("public, `private, no-store`, 60 calls per client per minute") | `200 {"place":{"label":"India","countryCode":"IN"}}` | `server/locationDefaultRoutes.ts:54` |
  | `POST /api/locations/near` | 64 (public reads list; 30 calls per client per minute) | `200 {"place":{"label":"Bengaluru, Karnataka, India","countryCode":"IN"}}` for `{"lat":12.9,"lng":77.6}` | `server/locationDefaultRoutes.ts:68` |
  | `POST /api/mcp/public` | 66 ("MCP (read-only, no account)… Same public answers, rate limited, nothing is sent or spent") | `200` JSON-RPC `tools/list` (4,815 bytes) | `server/publicMcp.ts:24,302` |

- **The pins that currently enforce the gap.** `scripts/llmsTxt.test.ts:47-54` pins the `/api/`
  allow list by exact equality (the seven paths above); `scripts/llmsTxt.test.ts:453-460` pins
  `/api/locations/near` and `/api/locations/near?q=Cambridge` as unreadable by crawlers;
  `scripts/robotsTxt.test.ts:33-53` pins only the company-bonus and company-demand allows. The
  location test was written 7 Dec 2026 (`235d32914`) before `server/locationDefaultRoutes.ts`
  existed (12 Dec 2026, D-514), so its `near` entry was a then-private example, not a decision
  to keep the live public read closed.
- **No open row, packet, decision or pull request covers it.** `AGENT-READ-robots` (done) built
  the allow list; `AGENT-READ-company-bonus` (D-374) and `AGENT-READ-demand-list` (D-1262) each
  added only their own reads; the rows that built the reads (`PROOF-public` D-088/D-426,
  `WALL-front` D-568, `LANDING-hero-referrer-presence` D-592, `LOC-typeahead`/`MOBILE-near-me`
  D-468/D-514, `AGENT-PUBLIC-mcp` D-448, `AGENT-ACT-safety-reports`) did not open them to
  crawlers. Board and open pull requests checked 27 Dec 2026 on `b165b6cc8`.
- **What an agent or LLM hits:** a person asks an assistant "who is offering a referral at my
  company?" or "what does SkipWait's own public proof say?"; the assistant reads `llms.txt`,
  sees `GET /api/opportunities`, `GET /api/drives`, `GET /api/public-proof`,
  `GET /api/landing/wordmarks`, `GET /api/locations/default` and the public MCP endpoint named
  as public and account-free, then checks `robots.txt` and is told `/api/` is disallowed.

## What to build (`owns`)

- **`client/public/robots.txt`** — keep `Disallow: /api/` and every existing allow line
  unchanged. Extend the D-443 comment to name the public reads now allowed, and add exact-path
  allow rules directly under it:
  - `Allow: /api/opportunities$`
  - `Allow: /api/drives$`
  - `Allow: /api/public-proof$`
  - `Allow: /api/landing/wordmarks$`
  - `Allow: /api/safety-report-reasons$`
  - `Allow: /api/locations/default$`
  - `Allow: /api/locations/near$`
  - `Allow: /api/mcp/public$`

  The `$` keeps each rule exact, as the existing location rules are: nested routes under the
  same prefixes (`/api/opportunities/mine`, `/api/drives/co-host`, `/api/drives/<slug>/close`,
  `/api/mcp`, `/api/admin/...`) keep the `/api/` restriction. Existing allows, the shared
  crawler group, the private page disallows and the sitemap line stay as they are.
- **`scripts/llmsTxt.test.ts`**
  - Extend the exact allow-list equality pin (`:47-54`) to carry the eight new lines beside the
    seven existing ones.
  - Update the location test (`:453-460`): `/api/locations` and `/api/locations?q=...` stay
    readable; `/api/locations/near` becomes readable (`crawlerMayRead` true);
    `/api/locations/near?q=Cambridge` and every private path listed there stay false.
  - Add one pin that every public read documented in `llms.txt` is crawler-readable — the eight
    new paths plus search, companies, jobs, company-bonuses, company-demand and the location
    reads — while `/api/mcp`, `/api/agent/v1`, `/api/company-referrals`, `/api/credits`,
    `/api/safety-reports`, `/api/privacy/requests`, `/api/notifications` and `/api/admin` stay
    false.
- **`scripts/robotsTxt.test.ts`** — add a test with a small crawler-allow helper (or a shared
  one) asserting each of the eight public reads is open to crawlers, and that private paths
  under the same prefixes (`/api/opportunities/mine`, `/api/drives/co-host`,
  `/api/drives/acme/close`, `/api/safety-reports`, `/api/mcp`, `/api/mcp/tools`,
  `/api/agent/v1`, `/api/admin/company-bonuses`) remain closed.
- **`docs/plans/AGENT-READ-robots-public-reads.md`** and its row file
  **`docs/plans/rows/1630-AGENT-READ-robots-public-reads.json`** — row state only.

**Not in scope:** no change to any server route, handler, auth, rate limit, cache header,
response shape or switch; no change to `client/public/llms.txt` (it already documents these
reads); no change to `/api/drives/<slug>` (also a public read, but not documented in `llms.txt`),
`/api/oauth/*` or `/api/mcp` (authenticated); no schema, migration, environment key, dependency,
price, money, login rule, identity, privacy, legal text or ranking order.

## 10/10 precheck (D-437)

- **Well-behaved agents (D-443):** every public, no-sign-in read `llms.txt` names is readable
  by a crawler following `robots.txt`, including the public MCP server; every private `/api/`
  path stays disallowed.
- **Privacy and truth:** no private path, person, request, resume, notification or admin surface
  becomes readable; robots.txt only states what the server already answers publicly without
  sign-in; server auth, rate limits, cache headers and schemas stay unchanged.
- **No regression to crawlers:** the existing allows, the shared crawler group, the sitemap
  line and the private page disallows stay as they are; the focused tests and the full gate
  pass.
- **Live truth after deploy:** `https://skipwait.me/robots.txt` carries the new allow lines and
  a crawler check of each of the eight paths returns readable.

## Acceptance

- Red-first `scripts/robotsTxt.test.ts` and `scripts/llmsTxt.test.ts`: the new crawler-allow
  cases fail before the allow lines exist and pass after; the existing company-bonus, demand,
  location, group, sitemap and private-path cases stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`,
  `node scripts/check-deploy-triggers.mjs`, `pnpm vitest run scripts/robotsTxt.test.ts
  scripts/llmsTxt.test.ts` and `pnpm build` pass; required CI on the exact head is green
  (D-082).
- Live readback after the web deploy: `https://skipwait.me/robots.txt` equals the merged file
  and a crawler check of the eight paths is allowed; say so plainly if it awaits that deploy.
- No server, API shape, schema, migration, switch, environment key, dependency, price, money,
  login, identity, privacy, legal-text or ranking-order change.

## Sources

- `client/public/robots.txt:24-37`; live `https://skipwait.me/robots.txt` (identical to main,
  27 Dec 2026).
- `client/public/llms.txt:57,59,60,63,64,66,67`; `scripts/llmsTxt.test.ts:12-21,47-54,453-460`;
  `scripts/robotsTxt.test.ts:33-53`.
- `server/privateReferralRoutes.ts:483`; `server/referralDrivesRoutes.ts:227,245`;
  `server/publicProofRoutes.ts:375`; `server/companyDirectoryRoutes.ts:167`;
  `shared/landingContent.ts:343`; `server/locationDefaultRoutes.ts:54,68`;
  `server/safetyRoutes.ts:30`; `server/publicMcp.ts:24,302`.
- Decisions: D-443, D-448, D-568, D-592, D-514, D-468, D-088, D-426, D-153, D-437, D-434,
  D-200, D-085, D-515.

## Status

- AGENT-READ-robots-public-reads: done — c87b90f77 — ZCode DeepSeek V4.1 Flash · 40e8 — 2026-12-28 — branch agent/queue/agent-read-robots-public-reads: added the eight exact-path allows (`/api/opportunities$`, `/api/drives$`, `/api/public-proof$`, `/api/landing/wordmarks$`, `/api/safety-report-reasons$`, `/api/locations/default$`, `/api/locations/near$`, `/api/mcp/public$`) under the updated D-443 comment in `client/public/robots.txt`, keeping `Disallow: /api/` and every existing allow line unchanged; updated `scripts/llmsTxt.test.ts` (exact allow-list pin, location test, new documented-public-reads pin) and `scripts/robotsTxt.test.ts` (crawler-allow helper and public-reads/closed-private test), red-first 4 failing assertions before the allows existed. Focused `scripts/robotsTxt.test.ts` + `scripts/llmsTxt.test.ts` 82/82 pass on the branch merged with `origin/main` `aec8fd8cd`; `pnpm check` 0; design-token audit OK; migration lint OK; deploy triggers OK; `pnpm build` 0; full `vitest run` 34,069 passed / 7 failed unrelated under load (4 pass isolated 109/109; 3 macOS script-process tests fail identically on clean `origin/main` `44fbb298f`). PR #6186 opened; landing waits for the live release's open incident #6171 (D-212/D-520 (5)); live relay readback pending the Pages deploy.
- AGENT-READ-robots-public-reads: in progress — ZCode DeepSeek V4.1 Flash · 40e8 — 2026-12-28 — branch agent/queue/agent-read-robots-public-reads.
