# AGENT-READ-llms-full-public-reads: llms-full.txt omits four public read families that robots.txt allows and llms.txt documents

**Registration only · 2 Jan 2027 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-PENDING-ceo-review-agent-read-llms-full-20270102.md) · `agent/queue/agent-read-llms-full-public-reads` · no dependencies. Implementation needs a separate assignment.

**Human:** an assistant that reads SkipWait's long brief at `https://skipwait.me/llms-full.txt` cannot find four live public reads — public proof (`GET /api/public-proof`), landing hero wordmarks (`GET /api/landing/wordmarks`), location suggestions/default/nearest (`GET /api/locations`, `GET /api/locations/default`, `POST /api/locations/near`) and company demand (`GET /api/company-demand`, `GET /api/company-demand/<slug>`) — although `llms.txt` documents all four and `robots.txt` allows every one of them. The short brief and the long companion state different public surfaces (D-443 Read half, D-1367).

## Evidence (2 Jan 2027; origin/main `933b9e8730`; docs, code and live signed-out reads ~04:05 UTC)

- **`llms.txt` documents all four and `robots.txt` allows them.**
  - `client/public/llms.txt:55` company demand (`GET /api/company-demand` → `{ companies: [ { slug, name, demand } ] }`; `GET /api/company-demand/<slug>` → `{ demand }`; `demand` `count` three or more, `few` one or two, `none` zero (absent from the list); public, read-only, `public, max-age=300`, 60 calls per client per minute, 404 when the public switch is off or the company is unknown or hidden). `client/public/robots.txt:36` `Allow: /api/company-demand`. Routes: `server/companyDemandRoutes.ts:118,128`.
  - `client/public/llms.txt:63` public proof (`GET /api/public-proof` → `{ version: 1, windowDays: 90, asOf: "YYYY-MM-DD", blocks: { acceptRate, responseTime, referralsCompleted, consentedStories } }`, each block `shown` with its figure only when its floor is met and otherwise `insufficient` with no number; last 90 days, excludes sandbox/operator/admin/suspended; `public, max-age=300`, 60 calls per client per minute; 404 `not_available` switch off, 503 `temporarily_unavailable`). `client/public/robots.txt:46` `Allow: /api/public-proof$`. Route: `server/publicProofRoutes.ts:375`.
  - `client/public/llms.txt:64` landing hero wordmarks (`GET /api/landing/wordmarks` → `{ wordmarks: [ { slug, present } ] }` for `stripe`, `openai`, `coinbase`, `pinterest`; `present` true only with at least one verified, unsuspended referrer today; `public, max-age=60`; 503 when the directory is unavailable). `client/public/robots.txt:47` `Allow: /api/landing/wordmarks$`.
  - `client/public/llms.txt:66` location suggestions (`GET /api/locations?q=<place>`, public, read-only, `no-store`, at most 10 `{ id, kind, label }` suggestions including `Remote` and `Remote in <country>`, no coordinates; 60 calls per client per minute; 400 invalid, 429 with `Retry-After`, 503 unavailable rather than empty), `:67` default location (`GET /api/locations/default`, no parameters → `{ place: { label, countryCode } }` or `{ place: null }`; public, `private, no-store`, 60 calls per minute), `:68` nearest city (`POST /api/locations/near` with `{ lat: number, lng: number }`, rounded to one decimal → `{ place: { label, countryCode } | null }`, nothing stored, 30 calls per client per minute). `client/public/robots.txt:58-59` `Allow: /api/locations$`, `Allow: /api/locations?`; `:54-55` `Allow: /api/locations/default$`, `Allow: /api/locations/near$`. Routes: `server/locationRoutes.ts:18`, `server/locationDefaultRoutes.ts:54` (`/default`), `:68` (`POST /near`).
- **`llms-full.txt` has zero occurrences of all four.** On origin/main `933b9e8730`, `client/public/llms-full.txt` (89 lines) contains 0 hits for `/api/public-proof`, `/api/landing/wordmarks`, `/api/locations` (thus `/api/locations/default` and `/api/locations/near`) and `/api/company-demand`. Its public read-only JSON paragraph names only `/api/search`, `/api/companies`, `/api/companies/<slug>`, `/api/companies/<slug>/jobs`, `/api/discovered-companies/jobs`, the company SEO reads and `/api/mcp/public`.
- **Live probes, 2 Jan 2027 ~04:05 UTC, `https://skipwait.me` (signed-out):**
  - `GET /api/public-proof` → 200 `application/json`, 391 bytes, `{"version":1,"windowDays":90,"asOf":"2027-01-02","blocks":{"acceptRate":{"source":"referrals","asOf":"2027-01-02","state":"insufficient"},...`.
  - `GET /api/landing/wordmarks` → 200 `application/json`, 222 bytes, `{"wordmarks":[{"slug":"stripe","present":false},{"slug":"openai","present":false},{"slug":"coinbase","present":false},{"slug":"pinterest","present":false},...`.
  - `GET /api/locations/default` → 200 46 bytes `{"place":{"label":"India","countryCode":"IN"}}`; `GET /api/locations?q=Ind` → 200 735 bytes `{"suggestions":[{"id":"country:1269750","kind":"country","label":"India"},{"id":"remote:IN","kind":"remote","label":"Remote in India"},...`.
  - `GET /api/company-demand` → 200 76 bytes `{"companies":[{"slug":"sigmoid","name":"Sigmoid","demand":{"state":"few"}}]}`; `GET /api/company-demand/stripe` → 200 27 bytes `{"demand":{"state":"none"}}`.
- **Why the tests miss it.** `scripts/llmsTxt.test.ts:549-610` checks company demand and the location reads only against `text` (`llms.txt`); the `llms-full.txt (D-1367)` block (`:2705`) and the D-9995 parity test (`:2775-2790`) compare only the agent REST route list `/api/agent/v1/*`. Nothing pins these four public read families in `llms-full.txt`.
- **Not covered** (2 Jan 2027; `docs/plans/rows/`, `docs/decisions/`, issues and every open pull request's files read): no row, packet, decision, issue or open PR names these four families in `llms-full.txt`. Open PRs #8137 (`AGENT-READ-card`, giving-card public reads in llms.txt and robots.txt), #7809 (`AGENT-READ-profile-drive-llms`, `/p` and `/drive` reads) and #8085 (`AGENT-LLMS-TRUTH`, the acting sentence) are other reads or sentences; `AGENT-READ-company-seo-public-reads` (open) owns only the three company SEO reads.
- **Shared files.** `scripts/llmsTxt.test.ts` is touched by open PR #8085 (`AGENT-LLMS-TRUTH`); whoever lands second merges current main and keeps both. `client/public/llms-full.txt` is not touched by #8137 or #7809.

## What to build (`owns`)

`client/public/llms-full.txt`, `scripts/llmsTxt.test.ts`, this packet and its row file.

- **`client/public/llms-full.txt`** — add the four public read families with the same live facts `llms.txt` states (copy from `client/public/llms.txt:55,63-64,66-68`): company demand (shape, `count`/`few`/`none` states, `public, max-age=300`, 60 calls per client per minute, 404 when off/unknown/hidden, no personal, email, domain, request-count or availability field), public proof (shape, block `shown`/`insufficient` states and floors, 90-day window, exclusions, `public, max-age=300`, 60 calls per minute, 404 `not_available`, 503 `temporarily_unavailable`, no small count), landing wordmarks (shape, the four slugs, `present` rule, `public, max-age=60`, 503 when unavailable), location suggestions (`GET /api/locations?q=<place>`, at most 10 `{ id, kind, label }` suggestions including `Remote` and `Remote in <country>`, `no-store`, 60 calls per minute, 400/429/503), default location (`GET /api/locations/default` → `{ place: { label, countryCode } }` or `{ place: null }`, `private, no-store`, 60 calls per minute), nearest city (`POST /api/locations/near` with `{ lat, lng }` rounded to one decimal → `{ place: { label, countryCode } | null }`, nothing stored, 30 calls per minute). Keep every existing line and statement.
- **`scripts/llmsTxt.test.ts` — red-first parity pin.** Add a test in the `llms-full.txt (D-1367)` block that requires `llms-full.txt` to name all four families and their key live facts: `/api/public-proof` with `max-age=300`, `insufficient`, 404 and 503; `/api/landing/wordmarks` with the four slugs (`stripe`, `openai`, `coinbase`, `pinterest`) and `max-age=60`; `/api/locations?q=`, `/api/locations/default` and `POST /api/locations/near` with at most 10 suggestions, `no-store`, 60 calls per minute and 30 calls per minute; `/api/company-demand` and `/api/company-demand/<slug>` with `count`/`few`/`none` and `max-age=300`. Run it on current main first: it must fail (0 occurrences in `llms-full.txt`), then pass after the edit.
- **This packet** and its row file — row state only.

**Not in scope:** `client/public/llms.txt` and `client/public/robots.txt` (already document and allow all four), any server route or API contract, any client page or component, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal text or ranking order.

## 10/10 precheck (D-437)

- **Any assistant, any device:** the long brief names the four public reads with their real shapes, limits, caches and states, so an assistant can call them politely or link the page that uses them.
- **Truth (D-153):** every fact comes from the live routes and matches `llms.txt`; no invented number, cache or claim.
- **Privacy and fairness:** all four are already public, signed-out reads returning no personal or private field; nothing new leaves and no agent gets more than a person.
- **No new cost or risk:** one docs file and one test file; no route, provider, dependency, switch, schema, migration or spend change.

## Acceptance

- Red-first parity test fails on current main (0 occurrences in `llms-full.txt`) and passes after; `scripts/llmsTxt.test.ts` and `scripts/robotsTxt.test.ts` pass; `pnpm check` and required CI on the exact head pass (D-082).
- `client/public/llms-full.txt` names all four families with their live limits, states and caches; `client/public/llms.txt` and `client/public/robots.txt` are unchanged; no runtime code changes.

## Sources

- Code and docs on origin/main `933b9e8730`: `client/public/llms.txt:55,63-64,66-68`; `client/public/llms-full.txt` (0 hits for the four); `client/public/robots.txt:36,46-47,54-55,58-59`; `server/publicProofRoutes.ts:375`; `server/companyDemandRoutes.ts:118,128`; `server/locationRoutes.ts:18`; `server/locationDefaultRoutes.ts:54,68`; `scripts/llmsTxt.test.ts:549-610,2705,2775-2790`.
- Live reads, 2 Jan 2027 ~04:05 UTC: `GET https://skipwait.me/api/public-proof`, `/api/landing/wordmarks`, `/api/locations/default`, `/api/locations?q=Ind`, `/api/company-demand`, `/api/company-demand/stripe`.
- Decisions: D-443, D-1367, D-153, D-437, D-434, D-200, D-085, D-515.

## Status

- AGENT-READ-llms-full-public-reads: todo — registered by CEO review (D-085, D-515 stand-in, agent readiness focus) on origin/main `933b9e8730`, 2 Jan 2027; packet and row only, no test change yet.
