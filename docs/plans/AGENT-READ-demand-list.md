# AGENT-READ-demand-list: the public demand list is invisible without JavaScript, and its public read endpoints are disallowed in robots.txt, unlisted in llms.txt and unthrottled (D-443)

| Field | Value |
|---|---|
| Task / tier | `AGENT-READ-demand-list` / Tier 2 |
| Lane / branch | `agent-read-demand-list` / `agent/queue/agent-read-demand-list` |
| Packet | `docs/plans/AGENT-READ-demand-list.md` |
| Depends on | none |
| Tracked issue | none open (D-443 gap, filed with this packet) |
| Checked | main `030256147`, live API `16db0a40e`, web `15e0170d8`, 25 Dec 2026, D-1262 |

## Why

D-443 (1) requires every public page to carry its facts in plain HTML for any agent or LLM without
running the app's JavaScript, and every public read endpoint to be documented with a stable schema
and fair rate limits. The D-086 demand list is the L1 demand-to-supply loop's own public surface:
it says where people are actually asking for a referral, which is the fact that attracts a verified
employee at that company (D-064). It is released (D-374; both switches on) and mounted on
`/explore`, but nothing about it is readable without the app's JavaScript.

What is true today (main `030256147`; live API `16db0a40e`, live web `15e0170d8`, 25 Dec 2026):

- **The list is client-fetched only.** `client/src/pages/Explore.tsx:595` mounts
  `<CompanyDemandList />` only in the no-query, no-function browse state, and
  `client/src/components/demand/useCompanyDemand.ts:24` fetches `GET /api/company-demand` in the
  browser. `/explore`'s plain HTML is the prerendered snapshot in
  `scripts/prerender-public-pages.tsx:331-334` (the `<h1>`, the five `LAUNCH_COMPANY_SEED` links and
  "Work at one of these companies?"). A live `GET https://skipwait.me/explore` (200, 27,353 bytes)
  contains neither `Sigmoid` nor `asking for a referral`.
- **A company page does carry its own demand line.** `GET https://skipwait.me/explore/sigmoid` (200)
  contains `A few people are asking for a referral at Sigmoid.` from the SSR document's `demand`
  field. The index of who is asking has no such path.
- **The public read endpoints are not open to well-behaved agents.**
  `GET https://skipwait.me/api/company-demand` answers
  `200 {"companies":[{"slug":"sigmoid","name":"Sigmoid","demand":{"state":"few"}}]}` with
  `Cache-Control: public, max-age=300` (`server/companyDemandRoutes.ts:83-90`), and
  `GET /api/company-demand/<slug>` answers `{"demand":{"state":"few"}}` (lines 92-103). Both are
  signed-out public reads by design (D-086). `client/public/robots.txt:27-36` disallows `/api/` and
  allows only `/api/search`, `/api/companies`, `/api/jobs`, `/api/company-bonuses` and
  `/api/locations`, so `/api/company-demand` is disallowed. `client/public/llms.txt` names neither
  endpoint (no line contains "demand"). `server/publicMcp.ts` — `search_referrals`, `get_company`
  (line 233) and `how_it_works` — carries no demand answer.
- **Neither public read has a per-client rate limit**, unlike `server/searchRoutes.ts:44` with
  `SEARCH_RATE_LIMIT` (60) in `shared/search.ts:28`; D-443 (1) asks for fair rate limits on the
  endpoints it opens.
- **Live state:** one company has public demand today — Sigmoid, `few` (one or two people); every
  other company is at zero and absent under D-086's k-anonymity rule. The live `/explore/sigmoid`
  HTML carries that sentence; the `/explore` HTML carries nothing about it.

No open row or pull request covers it: `AGENT-READ-company-pages`, `AGENT-READ-robots` and
`AGENT-READ-company-bonus` built the SSR shells and the allowlist before this list;
`D-086-demand-list`, `D-086.ui`, `D-086.mount` and `D-086.count` built the public list and line.
Board and open pull requests checked 25 Dec 2026.

What an agent or LLM hits: a person asks their assistant "who is asking for a referral at my
company?"; the assistant reads `https://skipwait.me/explore` and sees the five seed companies, cannot
fetch `/api/company-demand` under robots, is not told about it by `llms.txt` or the MCP tools, and
can only find a company's demand line by guessing `/explore/<slug>`.

## What to build (`owns`)

- **`shared/exploreDemandHtml.ts`** (new): one pure renderer, `demandListMarkup(entries)`, that
  returns the same section the client renders — `DEMAND_LIST_HEADING` as an `<h2>`, one `<li>` per
  entry linking `/explore/<slug>` with `demandCountLine(entry.name, entry.demand.people)` for
  `state: "count"` and `demandFewLine(entry.name)` for `state: "few"`, then
  `DEMAND_UNLISTED_SEEKER_LINE` linking `/ask` and `DEMAND_UNLISTED_EMPLOYEE_LINE` linking `/refer`
  (the same two links `CompanyDemandList.tsx` renders through `ReferrerVerifyLink`). Every name and
  string is escaped; an empty list returns `""`; the copy comes only from `shared/companyDemand.ts`,
  so a word never differs from the client's.
- **`functions/explore/index.ts`** (new): a Pages Function for `/explore` that reads
  `GET /api/company-demand` through the `API` service binding with `readPublicPageJson` and
  `companyDemandListResponseSchema` (the pattern of `functions/jobs/index.ts:33-56`), injects
  `demandListMarkup` into the prerendered `/explore` document (inside the existing
  `<main data-skipwait-snapshot="explore">`, after the seed list) and serves the document with the
  page's usual headers; when the read is not ok (non-ok status, 404 with the switch off, timeout,
  parse error) it serves `context.next()` unchanged with the same status and never an invented or
  stale entry. Do not hold the document past a short bound on a cold API: reuse the bounded read and
  add the small edge cache the jobs function already uses (`RESULTS_EDGE_CACHE_SECONDS` pattern) or
  an explicit `EXPLORE_DEMAND_WAIT_MS`, whichever keeps a warm answer in the HTML and a cold one
  never slower than today (D-925's streamed bound is the precedent).
- **`server/companyDemandRoutes.ts`**: a per-client in-memory window on the two public GETs only
  (the shape of `server/searchRoutes.ts:44`), with `Retry-After` on 429 and a `COMPANY_DEMAND_RATE_LIMIT`
  constant beside the other demand constants; the admin route is unchanged; keep the response shapes
  and cache headers.
- **`client/public/robots.txt`**: add `Allow: /api/company-demand` beside the D-443 allows (lines
  30-36) and update the comment; the prefix covers both public GETs and no POST route is a crawlable
  URL.
- **`client/public/llms.txt`**: add `GET /api/company-demand` and `GET /api/company-demand/<slug>` to
  the public-read paragraph (line 51) with their shapes, the `public, max-age=300` cache, the
  k-anonymity rule (three or more shows a count, one or two "few", zero absent), the 404 when the
  public switch is off or the company is unknown/hidden, and a sentence that the demand list is also
  in the `/explore` HTML.
- **Red-first tests**:
  - `shared/exploreDemandHtml.test.ts` (new): a `count` and a `few` entry render the exact sentence
    and `/explore/<slug>` link; an empty list renders nothing; a name is escaped (`&`, `<`);
    the two help lines link to `/ask` and `/refer`; a `"none"` entry is never printed.
  - `scripts/exploreDemandFunction.test.ts` (new): a live-shaped answer injects the list into the
    `/explore` HTML; an empty list, a 404, a failed or timed-out read, or an off switch serves today's
    page with the same status and no demand text; the canonical API URL is requested through the
    service binding; the injected section carries no number for a `few` entry.
  - `scripts/robotsTxt.test.ts`: `/api/company-demand` is allowed while the rest of `/api/` stays
    closed.
  - `scripts/llmsTxt.test.ts`: the two endpoints, their shapes and cache are pinned beside the other
    public reads.
  - `server/companyDemandRoutes.test.ts`: the public GETs answer 429 with `Retry-After` past the
    limit and still 200 under it; the admin unlisted route is unchanged.
- **This packet**: Status line and evidence.
- **`docs/plans/tasks/1470-AGENT-READ-demand-list.json`** and **`docs/plans/assignments.json`**:
  row state only.

No switch, environment key, schema, migration, new response shape or field, dependency, price,
money, login, identity, privacy, legal-text or ranking-order change. The person-facing demand list
and line stay as they are (the server-rendered list is the same list and the same words the client
shows; hydration must not render it twice).

## 10/10 precheck (D-437)

- **Any agent or LLM reads the list with a plain fetch:** the `/explore` HTML carries the heading,
  one link and sentence per company with public demand, and the two help lines, exactly matching what
  a person sees; `llms.txt` names the JSON and `robots.txt` allows it.
- **Truth and k-anonymity:** three or more people shows the count, one or two says "A few people",
  zero renders nothing; no person, email, domain, availability or exact small count is printed.
- **Failure stays honest:** any non-ok read, switch-off, timeout or parse error serves today's
  `/explore` page unchanged with the same status; no stale or invented entry.
- **Person view unchanged:** the React page renders the same list as today; no duplicate list after
  hydration, no layout shift at 1280, 390 and 320.
- **Throttle:** a client past the limit gets 429 with `Retry-After`; a person's browse and the app's
  own first read stay inside the limit.
- **No new cost or risk:** one Pages Function over a cached public endpoint and a per-client window
  already patterned in the repo; no new query path, table or key.

## Acceptance

- Red-first tests above; affected suites pass; `pnpm check`, design-token audit, migration lint,
  deploy-trigger check and `pnpm build` pass; required CI green on the exact head (D-082).
- After deploy: `curl https://skipwait.me/explore` contains the demand heading and the live entry
  (`A few people are asking for a referral at Sigmoid.` today, or no entry when nobody is at two or
  more people); `curl https://skipwait.me/robots.txt` allows `/api/company-demand`; `llms.txt` names
  both endpoints; `/api/company-demand` answers 429 with `Retry-After` past the limit.
- After hydration at 1280, 390 and 320 the page shows one demand list, not two, and nothing moved.

## Sources

- Live reads 25 Dec 2026: `GET https://skipwait.me/api/health/ready` → `commitSha`
  `16db0a40e237c65ccb7236d98d48013b4ac25a50`; `GET https://skipwait.me/` meta `git-commit`
  `15e0170d845202b27db2106b99c5d374aaffe33f`; `GET https://skipwait.me/api/company-demand` → 200
  `{"companies":[{"slug":"sigmoid","name":"Sigmoid","demand":{"state":"few"}}]}`;
  `GET https://skipwait.me/api/company-demand/sigmoid` → `{"demand":{"state":"few"}}`;
  `GET https://skipwait.me/explore` → 200, 27,353 bytes, no `Sigmoid` and no `asking for a referral`;
  `GET https://skipwait.me/explore/sigmoid` → 200 with `A few people are asking for a referral at
  Sigmoid.`; `GET https://skipwait.me/robots.txt` → `/api/` disallowed, allows only the D-443 list;
  `GET https://skipwait.me/llms.txt` → no line with "demand".
- Code read 25 Dec 2026 (main `030256147`): `client/src/pages/Explore.tsx:66,595`;
  `client/src/components/demand/CompanyDemandList.tsx`; `client/src/components/demand/useCompanyDemand.ts:24`;
  `scripts/prerender-public-pages.tsx:331-334`; `server/companyDemandRoutes.ts:83-103`;
  `shared/companyDemand.ts:165-186`; `client/public/robots.txt:27-36`; `client/public/llms.txt:51`;
  `server/publicMcp.ts:98,233`; `server/searchRoutes.ts:44`; `shared/search.ts:28`;
  `shared/publicPageRead.ts:3-4`; `functions/jobs/index.ts:29-56`.
- D-443, D-086, D-227, D-374, D-064, D-176, D-153, D-437, D-434, D-200, D-085, D-1262.

## Status

- AGENT-READ-demand-list: done — 932db53d4 — new-provider-14/deepseek/deepseek-v4.1-flash-1214-fre · 3a25 — 2026-12-27 — branch `agent/queue/agent-read-demand-list`: prior lanes (3b82/93b8/b2b4/c290) built `shared/exploreDemandHtml.ts`, `functions/explore/index.ts` (Pages Function reading `/api/company-demand` through the `API` binding with a 1.2 s bound and 30 s edge cache), the per-client 60/min limit with `Retry-After` on the two public demand GETs (`server/companyDemandRoutes.ts`), the `robots.txt` allow, the `llms.txt` lines and the red-first tests; no pull request had been opened. This lane merged latest `origin/main` (`a825d93a5`), verified everything and carried it to a pull request. Focused suites pass on the merged head: `shared/exploreDemandHtml.test.ts` 8, `scripts/exploreDemandFunction.test.ts` 10, `scripts/robotsTxt.test.ts` 6, `scripts/llmsTxt.test.ts` 69, `server/companyDemandRoutes.test.ts` 18; related `scripts/prerenderOutput.test.ts`, `client/src/pages/explore.demandMount.test.tsx`, `client/src/components/demand/companyDemand.test.tsx` 84 (Node 22); `pnpm check` 0, design-token audit OK, migration lint OK, deploy triggers OK, `pnpm build` 0; full `vitest run` 33,329 passed, 8 failed and unrelated (5 pass isolated as load timeouts; 3 are the macOS/git-template script-process tests `branchHygiene`/`syncClone`/`syncTidy`, which fail the same on main at `3b2761dc1`). Landing waits for the live release's open incident (#5808, D-212/D-520 (5)).
- AGENT-READ-demand-list: in progress — new-provider-13/deepseek/deepseek-v4.1-flash-1214-fre · 3b82 — 2026-12-25 — branch `agent/queue/agent-read-demand-list`.
- AGENT-READ-demand-list: todo — registered by CEO review (D-1262) — 2026-12-25.
