# AGENT-READ-company-coverage: the live public read `GET /api/company-coverage/:domain` is blocked by robots.txt and absent from both llms briefs (D-443)

**Registration only · 2 Jan 2027 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-zzxl73jx12wtpwq07j5uqsfy0rm2xth2fe6r0sp3q3fbso72bqsc2514qzn82kndxzdbzj0ia13im2hakr1n4ploeoktmhmkp43ccm1juwdz591fv5sxximlpd8050suszto994dj3opod0fqmh8t6zd0ddhzgd9o68d8rhkww524l6q7wupkhrusif5sczc04phlfdwokeb8ktdfynvfgpvsucghvb8vajjtswggrs1bujd01rrzygikg.md) · `agent/queue/agent-read-company-coverage` · no dependencies. Implementation needs a separate assignment.

**Human:** a seeker pastes a job link on `/start` and, before spending a resume and a sign-in, the page answers whether any verified employee at that company is on SkipWait: `GET /api/company-coverage/<domain>` answers `covered` or `waiting` with the directory's display name and slug. An assistant asked "does anyone at Stripe actually review referrals on SkipWait?" cannot discover or politely call that public read: `robots.txt` disallows `/api/` with no allow for it, and neither `llms.txt` nor `llms-full.txt` names it.

## Evidence (2 Jan 2027; origin/main `c1b0b9db0f009bf6a9b04d5bfd2d654ba99335b2`; live API/web `291263d7ac70de72e727ffea19f67186ce4f543d`, `/api/health/ready` commitSha the same, `/build-info.json` targetSha the same, builtAt `2027-01-02T04:25:25.830Z`; code read and live probes)

- **D-443 Read half.** `docs/AGENT_READY.md:13`: public read endpoints "are documented with a stable schema and fair rate limits. They are open to well-behaved agents, not blocked wholesale." `docs/AGENT_READY.md:5,18` add the plain-fetch and stable-schema passes.
- **The route is live and public.** `server/companyCoverageRoutes.ts:53-79` registers `GET ${COMPANY_COVERAGE_PATH}/:domain` (`shared/companyCoverage.ts:29` `/api/company-coverage`), mounted at `server/_core/index.ts:13,273` (`registerCompanyCoverageRoutes`). Every answer sets `Cache-Control: private, no-store`, `X-Robots-Tag: noindex, nofollow` and `Referrer-Policy: no-referrer` (`:54`). It rate-limits per client at `COMPANY_COVERAGE_LIMIT = 60` per `COMPANY_COVERAGE_WINDOW_MS = 60_000`, answers `429` with `Retry-After` (`:60-66`; `shared/companyCoverage.ts:30-31`), lower-cases the host and strips `www.` (`:69`; `shared/companyCoverage.ts:67-69`), answers `400 {"error":"That is not a company domain"}` on an invalid domain (`:70-72`; `shared/companyCoverage.ts:34`), `200` the strict `companyCoverageResponseSchema` `{ domain, state: "covered" | "waiting", companyName?, companySlug? }` (`server/companyCoverageRoutes.ts:34-39,74`; `shared/companyCoverage.ts:39-46`), and `503 {"error":"We could not check this company right now"}` on a failed lookup (`:75-78`). It is SELECT-only: presence, a display name and a slug; no person, email, count or request is read (`:20`; `shared/companyCoverage.ts:4-7`).
- **The person page reads it before the resume step.** `client/src/pages/goal/start/GoalStart.tsx:118-145` reads `${COMPANY_COVERAGE_PATH}/${domain}` once when the preview names one safe employer (aborting on change; a failure shows nothing extra), `:249` renders the coverage line; packet `docs/plans/ACTIVATION-coverage-before-resume.md:26,70,80,94`; row `1485-ACTIVATION-coverage-before-resume` (done).
- **robots.txt blocks it and both llms briefs omit it.** `client/public/robots.txt:27` `Disallow: /api/`, public-read allows `:32-59`, comment `:28-31` ("Everything else under /api/ stays private"); no `/api/company-coverage` line (live `robots.txt`: 0 occurrences). `client/public/llms.txt:54` and `client/public/llms-full.txt:50` document the public reads including `/api/careers-site`, `/api/referral-impact` and `/api/jobs/:id/description` (`AGENT-READ-public-reads-remaining`) and carry no `/api/company-coverage` (live both briefs: 0 occurrences).
- **Live probes, 2 Jan 2027 ~07:13 UTC, `https://skipwait.me`:**

| Call | Answer |
|---|---|
| `GET /api/health/ready` | `200 {"ok":true,"state":"ready","service":"skipwait-api","commitSha":"291263d7ac70de72e727ffea19f67186ce4f543d",…}` |
| `GET /build-info.json` | `targetSha` the same, `builtAt` `2027-01-02T04:25:25.830Z` |
| `GET /api/company-coverage/stripe.com` | `200`; `cache-control: private, no-store`, `referrer-policy: no-referrer`, `x-robots-tag: noindex, nofollow`; `{"domain":"stripe.com","state":"waiting","companyName":"Stripe","companySlug":"stripe"}` |
| `GET /api/company-coverage/Stripe.com` | `200 {"domain":"stripe.com","state":"waiting","companyName":"Stripe","companySlug":"stripe"}` (normalised) |
| `GET /api/company-coverage/unknown-company-xyz123.com` | `200 {"domain":"unknown-company-xyz123.com","state":"waiting"}` |
| `GET /api/company-coverage/not_a_domain` | `400 {"error":"That is not a company domain"}` |
| `GET /robots.txt` | `Disallow: /api/` with `Allow: /api/referral-impact$` and the other public-read allows; 0 occurrences of `company-coverage` |
| `GET /llms.txt`, `GET /llms-full.txt` | 0 occurrences of `/api/company-coverage` |

- **Tests today.** `server/companyCoverageRoutes.test.ts` covers the route (covered/waiting, normalisation, invalid domain, rate limit, 503, no personal fields); `client/src/pages/startGoal.coverage.test.tsx` covers `/start`'s read and copy; `scripts/robotsTxt.test.ts:97-110` and `scripts/llmsTxt.test.ts:645-668` pin the `AGENT-READ-public-reads-remaining` allows and brief text; neither scripts file names `/api/company-coverage`.
- **Not covered** (2 Jan 2027, origin/main `c1b0b9db0f009bf6a9b04d5bfd2d654ba99335b2`; `docs/plans/rows/`, `docs/decisions/` and every open pull request's files checked): rows naming the endpoint are only `1485-ACTIVATION-coverage-before-resume` (the feature); agent-read rows cover other reads (`AGENT-READ-public-reads-remaining`, `AGENT-READ-card`, `AGENT-READ-company-seo-public-reads`, `AGENT-READ-wall-job-markers`, `AGENT-READ-discovered-company-jobs`, `AGENT-READ-robots-public-reads`, `AGENT-READ-company-bonus`, `AGENT-READ-demand-list`, `AGENT-READ-profile-drive-llms`); open PR #8154 (`COV-family`) owns the listed-domain-family presence logic, not its agent docs; open PRs #8169, #8190, #8162 and #7809 document other public reads; grep `AGENT-READ-company-coverage` in rows, decisions and open PR bodies 0.

## What to build (`owns`)

`client/public/llms.txt`, `client/public/llms-full.txt`, `client/public/robots.txt`, `scripts/llmsTxt.test.ts`, `scripts/robotsTxt.test.ts`, this packet and its row file.

- **`client/public/robots.txt`** — add `Allow: /api/company-coverage/` (prefix, because the path carries the domain; the same shape as `Allow: /api/company-seo/directory/`) under the public-read allows and name the read in the D-443 comment (`:28-31`); keep `Disallow: /api/` and every existing line. `crawlerMayRead("/api/company-coverage/stripe.com")` is true while `/api/company-coverage`, `/api/company-coverage-private` and other `/api/` paths stay false.
- **`client/public/llms.txt:54` and `client/public/llms-full.txt:50`** — add the sentence documenting `GET /api/company-coverage/<domain>`: public, signed-out, read-only, no personal data (the domain, a display name and a slug only), host lower-cased and `www.` stripped, 60 calls per client per minute then `429` with `Retry-After`, `200` `{ "domain", "state": "covered" | "waiting", "companyName"?, "companySlug"? }`, `cache-control: private, no-store` with `x-robots-tag: noindex, nofollow`, `400 {"error":"That is not a company domain"}`, `503 {"error":"We could not check this company right now"}`; the same public coverage fact as `/api/companies/<slug>`, granting no referral and no outcome.
- **`scripts/robotsTxt.test.ts`** — add a red-first pin beside the AGENT-READ allows (`:97-110`): allows contain `/api/company-coverage/`, `crawlerMayRead("/api/company-coverage/stripe.com")` is true, and `/api/company-coverage`, `/api/company-coverage-private`, `/api/company-referrals` and `/api/credits` are false.
- **`scripts/llmsTxt.test.ts`** — add a red-first pin beside `:645-668` that both briefs carry the route, its limits, statuses, headers and shape, and the robots allow; do not weaken an existing pin.
- **This packet** and its row file.

**Not in scope:** the route, its headers, cache, rate limit, validation, response schema, `shared/companyCoverage.ts`, `server/companyCoverageRoutes.ts`, `server/_core/index.ts`, `GoalStart.tsx` or the `/start` copy; the coverage algorithm and the listed-domain-family presence logic (row `COV-family`, open PR #8154); any other public read's docs or robots rule; any new route, schema, migration, switch, environment key, dependency, price, money, refund, login, identity, privacy, legal-text or ranking change.

## Red-first test (fails before the change)

`scripts/robotsTxt.test.ts`: on origin/main `c1b0b9db0f009bf6a9b04d5bfd2d654ba99335b2` `crawlerMayRead("/api/company-coverage/stripe.com")` is false (robots has `Disallow: /api/` and no allow) and no allow equals `/api/company-coverage/`, so the new pin fails. `scripts/llmsTxt.test.ts`: both briefs have 0 occurrences of `/api/company-coverage`, so the new text pin fails. After the change both pass and every existing pin stays green.

## 10/10 precheck (D-437)

- **Any assistant, any public company read:** an assistant can discover the pre-resume coverage read a seeker page uses, see its real limits, headers, statuses and shape, and call it politely through the robots allow.
- **Truth (D-153):** documents only the live route's real limit (60/min, `Retry-After`), headers (`private, no-store`, `noindex, nofollow`), statuses and fields; no invented number, endorsement, referral claim or outcome promise.
- **Privacy and fairness:** unchanged; the route is already public and signed-out and returns only the domain, a display name, a slug and a coarse `covered`/`waiting` state — the same public fact `/api/companies/<slug>` answers; no person, email, count or request.
- **No new cost or risk:** no route, provider, dependency, switch, schema, migration or spend change; one robots prefix allow and documentation only.

## Acceptance

- Red-first pins fail on origin/main `c1b0b9db0f009bf6a9b04d5bfd2d654ba99335b2` and pass after; `scripts/llmsTxt.test.ts` and `scripts/robotsTxt.test.ts` stay green; `pnpm check` and required CI on the exact head pass (D-082); live readback `robots.txt` shows `Allow: /api/company-coverage/` and both llms files name the route with its limits, statuses and shape; no change to the route, schemas, headers, rate limit, `/start` copy or private `/api/` paths.

## Sources

- Code: `server/companyCoverageRoutes.ts:20-40,47-80`; `shared/companyCoverage.ts:29-31,34,39-46,67-69`; `server/_core/index.ts:13,273`; `client/src/pages/goal/start/GoalStart.tsx:118-145,249`; `client/public/robots.txt:27-59`; `client/public/llms.txt:54`; `client/public/llms-full.txt:50`; `scripts/robotsTxt.test.ts:97-110`; `scripts/llmsTxt.test.ts:645-668`; `server/companyCoverageRoutes.test.ts`; `client/src/pages/startGoal.coverage.test.tsx`.
- Docs: `docs/AGENT_READY.md:5,13,18`; `docs/plans/ACTIVATION-coverage-before-resume.md:26,70,80,94`; `docs/plans/AGENT-READ-public-reads-remaining.md`.
- Rows: `1485-ACTIVATION-coverage-before-resume` (done), `AGENT-READ-public-reads-remaining` (done), `AGENT-READ-card`, `AGENT-READ-company-seo-public-reads`.
- Live probes at ~07:13 UTC, 2 Jan 2027: `/api/health/ready`, `/build-info.json`, `/api/company-coverage/stripe.com`, `/api/company-coverage/Stripe.com`, `/api/company-coverage/unknown-company-xyz123.com`, `/api/company-coverage/not_a_domain`, `/robots.txt`, `/llms.txt`, `/llms-full.txt`.

## Status

- AGENT-READ-company-coverage: in progress — new-provider-12/deepseek/deepseek-v4.1-flash-1214-fre · 8d48 — 2027-01-03 — branch agent/queue/agent-read-company-coverage (registered by CEO review, D-085/D-515 stand-in, agent readiness D-443 Read half, on `docs/ceo-review-agent-read-company-coverage-20270102`).
