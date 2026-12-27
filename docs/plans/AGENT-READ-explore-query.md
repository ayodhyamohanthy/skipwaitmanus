# AGENT-READ-explore-query: a plain fetch of the landing's search URL (`/explore?q=…`) returns a shell that answers nothing

**Registration only · 28 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-1392.md) · `agent/queue/agent-read-explore-query` · no dependencies. Implementation needs a separate assignment.

**Human:** A seeker types "stripe" (or "designer") into the landing search box and gets `/explore?q=stripe`; the app hydrates and shows Stripe. The same URL, fetched by an assistant asked "who can refer me at Stripe?", by a crawler, or by an LLM reading the page, returns the same 27,963-byte document every time — the generic "Get referred." snapshot plus six demand-list companies — with nothing that answers "stripe", a title that names no query, and canonical `/explore`. The sibling `/jobs?q=` already prerenders its query answer and `/api/search` already answers this one.

## Evidence (28 Dec 2026, main `ee5ae3425`; live `curl`)

- `GET https://skipwait.me/explore?q=stripe` → 200, 27,963 bytes, 0 occurrences of `stripe`; `<title>Find a referral — skipwait.me</title>`; `<link rel="canonical" href="https://skipwait.me/explore">`. The same 27,963 bytes for `?q=designer` and `?q=nurse`; body is `<main data-skipwait-snapshot="explore"><h1>Get referred.</h1>…` plus the demand list's six company links (`go-neutrinos`, `merkle`, `sigmoid`, `skipwait`, `tcs`, `wipro`).
- `GET https://skipwait.me/jobs?q=designer` → 127,914 bytes vs `GET https://skipwait.me/jobs?q=nurse` → 49,634 bytes (`functions/jobs/index.ts` prerenders the query's answer).
- `GET https://skipwait.me/api/search?q=stripe` → 200 `{"kind":"company-name","query":"stripe","companies":[{"slug":"stripe","name":"Stripe","initials":"S","industry":"Financial infrastructure","location":"Global","functions":[…],"blurb":"Find a warmer path into Stripe through verified employees.",…`.
- Homepage form: `<form class="sw-search-form" role="search" … action="/explore" method="get">`; the mirror script (`scripts/prerender-public-pages.tsx:168`) keeps `action="/explore"` and `name="q"` for a typed query.
- `functions/explore/index.ts:69-90` (`onRequest`) reads only `/api/company-demand` (bounded by `EXPLORE_DEMAND_WAIT_MS` 1200 ms, edge-cached 30 s) and injects `injectExploreDemandList` (`shared/exploreDemandHtml.ts:55`); it never reads the request URL's `q`. The explore snapshot is static (`scripts/prerender-public-pages.tsx:348-351`).
- The answer exists only in the browser: `client/src/pages/Explore.tsx:128` reads `q` from the URL and `client/src/pages/explore/universalSearch.ts:147` calls `GET /api/search` (`server/searchRoutes.ts:29`) after hydration.
- **Not covered** (main `ee5ae3425`; board rows and open pull requests checked): `AGENT-READ-demand-list` (done) added the demand list only; `AGENT-READ-company-pages` (done) is `/explore/<slug>`; `AGENT-READ-robots-public-reads` (open PR #6186) is `robots.txt`; `SEARCH-universal` (todo, P0) is the one-box interaction; no row or open PR names the `/explore?q=` HTML answer.

## What to build (`owns`)

- **`functions/explore/index.ts`** — in `onRequest`, when `new URL(context.request.url).searchParams.get("q")` is a non-empty query the search contract accepts (trimmed, ≤ 200 characters), read `GET ${apiOrigin}/api/search?q=<encoded query>` through `readPublicPageJson` under a bounded `waitAtMost` (1200 ms, the demand read's shape) and edge-cached per query for 30 s (the demand read's cache shape). Inject the answer into the explore snapshot, beside the demand list, from a pure helper; set the document's `<title>` and meta description to name the query (e.g. `Stripe referrals — skipwait.me`) and leave `canonical` on `/explore` (no new indexable pages). Keep the demand-list injection and the existing hydration path intact.
- **`shared/exploreQueryHtml.ts`** — pure helpers: render the answer section from the `/api/search` response (company answer: name, blurb, industry, location, functions and a link to `/explore/<slug>`; job-title answer: the top results — role title, company, link to its company page — plus a link to `/jobs?q=<query>`), escape all query and API text, inject into the explore snapshot, and rewrite `<title>`/meta description; return null when the snapshot anchor is missing or the answer shape is unrecognised (caller serves today's page).
- **`shared/exploreQueryHtml.test.ts`** (red first) — escapes query and company text (`<script>`, `&`, quotes); renders the company answer with its `/explore/<slug>` link; renders top role results with their links and the `/jobs?q=` link; returns null when the snapshot anchor is missing; names the title/description and leaves canonical `/explore`.
- **`scripts/exploreQueryFunction.test.ts`** (red first, the `scripts/exploreDemandFunction.test.ts` harness shape) — mocked API/env: `?q=stripe` injects Stripe facts and `/explore/stripe` and names the title; `?q=designer` injects top results and `/jobs?q=designer`; no `q`, empty or over-long `q`, an unreadable/empty search answer, and a timeout each return today's HTML unchanged (byte-for-byte on the no-`q` path).
- **`docs/plans/AGENT-READ-explore-query.md`**, **its row file** — row state only.

**Not in scope:** no server route, API contract, schema, migration, switch, environment key, dependency, price, money, login-rule, identity, privacy, legal-text or ranking-order change; no change to how the client renders or hydrates the search; no new indexable URL (canonical stays `/explore`); no copy claiming a referral, a match or an outcome beyond the facts `/api/search` returns.

## 10/10 precheck (D-437)

- **Any reader, agent or LLM:** a plain fetch of `/explore?q=stripe` carries Stripe's public facts and the `/explore/stripe` link; `?q=designer` carries top role results and `/jobs?q=designer`; title and description name the query.
- **Any failure:** timeout, unreadable body, unknown answer shape, empty or over-long query all serve today's page; the document is never held past the 1200 ms bound.
- **Truth (D-153):** the injected facts come from the same public `/api/search` the app calls; text is escaped; no new promise.
- **Phone and a11y:** the injected answer is a heading, a list of real links and text; no layout change to the hydrated page; canonical unchanged.

## Acceptance

- Red-first tests in `shared/exploreQueryHtml.test.ts` and `scripts/exploreQueryFunction.test.ts` fail before the change and pass after; existing `shared/exploreDemandHtml.test.ts` and `scripts/exploreDemandFunction.test.ts` stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, `pnpm build` and the full test run on the branch merged with latest main pass; required CI green on the exact head (D-082).
- Live after deploy: `curl https://skipwait.me/explore?q=stripe` contains "Stripe" and a link to `/explore/stripe` and a query-naming title; `curl https://skipwait.me/explore?q=designer` contains top results and `/jobs?q=designer`; `curl https://skipwait.me/explore` (no `q`) is byte-identical to today; canonical stays `/explore`.
- No server route, API contract, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change.

## Sources

- Live, 28 Dec 2026: `https://skipwait.me/`; `https://skipwait.me/explore?q=stripe`, `?q=designer`, `?q=nurse`; `https://skipwait.me/jobs?q=designer`, `?q=nurse`; `https://skipwait.me/api/search?q=stripe`; `https://skipwait.me/explore`.
- Code on main `ee5ae3425`: `functions/explore/index.ts:69-90`; `shared/exploreDemandHtml.ts:55`; `scripts/prerender-public-pages.tsx:168,348-351`; `client/src/pages/Explore.tsx:128`; `client/src/pages/explore/universalSearch.ts:147`; `server/searchRoutes.ts:29`.
- Tests: `shared/exploreDemandHtml.test.ts`; `scripts/exploreDemandFunction.test.ts`.
- D-443, D-153, D-437, D-434, D-085, D-515, D-200.

## Status

- AGENT-READ-explore-query: done — DeepSeek V4.1 Flash · 6211 — 2026-12-28 — branch agent/queue/agent-read-explore-query: `functions/explore/index.ts` now reads `GET /api/search?q=` for a trimmed non-empty `q` (≤200 chars) under `EXPLORE_SEARCH_WAIT_MS` 1200 ms, edge-cached per query for 30 s, and injects the answer beside the demand list from `shared/exploreQueryHtml.ts` (company facts + `/explore/<slug>` link; top role results + `/jobs?q=` link; title/description name the query; canonical stays `/explore`); every failure/unknown/empty/over-long query serves today's page byte-for-byte; red-first new tests `shared/exploreQueryHtml.test.ts` 9/9 and `scripts/exploreQueryFunction.test.ts` 13/13, existing `exploreDemandHtml.test.ts` 8/8 and `exploreDemandFunction.test.ts` 10/10; `pnpm check`, token audit, migration lint, deploy triggers and `pnpm build` pass; live `curl` readback pending deploy.
