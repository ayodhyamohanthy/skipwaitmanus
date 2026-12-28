# SEO-door-degraded-copy: the server-rendered company door blames the visitor's connection when the careers read failed and claims a "successful careers check" when no board was read

| Field | Value |
|---|---|
| Task / tier | `SEO-door-degraded-copy` / Tier 2 |
| Lane / branch | `seo-door-degraded-copy` / `agent/queue/seo-door-degraded-copy` |
| Depends on | none (shares `shared/companySeoHtml.ts`, `shared/companySeoHtml.test.ts` and `server/companySeoEdge.test.ts` with the stale todo `SEO-company-edge` row, whose edge work landed via PR #2710; whoever lands second merges current main and keeps both changes) |
| Tracked issue | none (measured live on 20 Dec 2026; D-153, D-437, D-443, D-500, D-363) |
| Checked | main `ff9a492fd` (live API `4834fab27`, web `6c6d5c739`, 20 Dec 2026), D-834 |

## Why

D-153 (frozen): names, CTAs and benefit wording state the actual action, outcome and cost plainly, and
promise only what works today. D-443: every public page must be readable by agents and LLMs without our
JavaScript (real HTML facts). D-500: a lookup the server could not finish is not a dead end, and the
degraded screen says "We couldn't reach <Company>'s careers board just now, so we can't say yet which jobs
it lists." with the company's site and **Request a referral at <Company>** (D-363).

The hydrated `/companies/:domain` page already says that (D-500). The server-rendered HTML the edge
returns — what crawlers, no-JS visitors and agents read — does not:

- **Unavailable (503):** "We couldn't load jobs from the careers sources. Check your connection and try
  again, or search for this company." — it blames the visitor's connection for a server-side read failure,
  and its only actions are "Try again" (the same URL) and "Search for <Company>".
- **Empty with no readable board (200):** "No jobs were returned by this successful careers check." — no
  careers source was checked (`sources: []`), so "successful careers check" claims a check that did not
  happen.

Live reads, 20 Dec 2026 (API `4834fab27`, web `6c6d5c739`):

| Read | Answer |
|---|---|
| `GET https://skipwait.me/api/company-seo/worldwide/zomato.com` | 503, `state: "unavailable"`, `checkedAt: null`, `sources: []` |
| `GET https://skipwait.me/api/company-seo/worldwide/zepto.com`, `uber.com` | 503, `state: "unavailable"`, `checkedAt: null` |
| `GET https://skipwait.me/api/discovered-companies/jobs?name=Zomato&domain=zomato.com` | 200, `state: "degraded"` (12.9 s); Zepto 3.9 s, Uber 7.9 s; Swiggy was degraded then settled `none`/200 after the careers-site check cached |
| `GET https://skipwait.me/companies/zomato.com` (server HTML) | "We couldn't load jobs from the careers sources. Check your connection and try again, or search for this company." + "Try again" → `/companies/zomato.com` + primary "Search for Zomato" → `/explore?q=zomato.com` |
| `/companies/zomato.com` after hydration (1280 and 390) | "Get referred at Zomato" + "Request a referral" + "We couldn't check Zomato's careers sources just now, so we can't say which jobs are open." + "Check jobs again" |
| `GET https://skipwait.me/api/company-seo/worldwide/shopify.com`, `flipkart.com` | 200, `state: "empty"`, `sources: []`; server HTML says "No jobs were returned by this successful careers check." |

Source on main `ff9a492fd`:

- `shared/companySeoHtml.ts:59-61` — the unavailable branch copy and the "Try again" link
  (`document.canonicalPath`).
- `shared/companySeoHtml.ts:62-63` — the empty branch: `document.sources.length ? "No jobs were returned by
  these checked careers sources." : "No jobs were returned by this successful careers check."`.
- `client/src/pages/explore/DiscoveredCompanyJobs.tsx:157` — the D-500 degraded wording ("We couldn't reach
  <Company>'s careers board just now, so we can't say yet which jobs it lists."); `:165-166` — the none
  wording ("We can't read <Company>'s job list yet. No listed jobs we can read yet for <Company>. Its jobs
  may be on its own careers site.").
- `client/src/pages/ExploreDiscoveredCompany.tsx:88-91` — the hydrated unavailable/empty wording.
- `shared/companySeoHtml.test.ts:119,129-139` and `server/companySeoEdge.test.ts:358-385` — the tests that
  pin the current wording.

## Steps

1. In `shared/companySeoHtml.ts` `jobsMarkup`, unavailable branch (`:59-61`): replace the copy with the
   D-500 wording — "We couldn't reach <Company>'s careers board just now, so we can't say yet which jobs it
   lists." — keeping the `role="alert"` wrapper, the "Try again" link to `document.canonicalPath`, the
   primary "Search for <Company>" (`/explore?q=<domain>`) and the official website link. Never say "Check
   your connection".
2. In the empty branch with no sources (`:62-63`): replace "No jobs were returned by this successful careers
   check." with "We can't read <Company>'s job list yet. Its jobs may be on its own careers site." (the
   client `none` wording, D-500). Keep "No jobs were returned by these checked careers sources." when
   `sources.length > 0`.
3. Red-first tests in `shared/companySeoHtml.test.ts`: the unavailable page says the honest wording and
   never "Check your connection"; the empty page with no sources says the honest no-readable-board wording
   and never "successful careers check"; the empty page with a source keeps "checked careers sources"; the
   `role="alert"`, "Try again" href, primary href and official website link stay.
4. Red-first tests in `server/companySeoEdge.test.ts`: the 503 edge page carries the honest wording (no
   "Check your connection") and the 200 empty worldwide door carries the honest no-readable-board wording.
5. 1280/390 captures of `/companies/zomato.com` (503) and `/companies/shopify.com` (200 empty) before and
   after in `design/goal-ui/captures/seo-door-degraded-copy/`, with the server HTML text recorded.

## Acceptance

- `shared/companySeoHtml.ts` renders no "Check your connection" and no "successful careers check" on any
  state; the unavailable and empty-with-no-sources pages use the D-500 wording.
- `pnpm check` and the focused Vitest files (`shared/companySeoHtml.test.ts`,
  `server/companySeoEdge.test.ts`) pass; the 1280/390 captures show the new wording.
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal
  or ranking-order change.

## Status

- SEO-door-degraded-copy: in progress — new-provider-19/deepseekv4.1-flash-1214 · 483e — 2026-12-20 — branch agent/queue/seo-door-degraded-copy. Built: `shared/companySeoHtml.ts` unavailable branch says "We couldn’t reach <Company>’s careers board just now, so we can’t say yet which jobs it lists." (never "Check your connection"); empty with no sources says "We can’t read <Company>’s job list yet. Its jobs may be on its own careers site." (never "successful careers check"); empty with a source keeps "checked careers sources"; `role="alert"`, Try again, primary and official website links kept. Red-first `shared/companySeoHtml.test.ts` + `server/companySeoEdge.test.ts` 67/67; `pnpm check`, design-token audit, migration lint, deploy triggers, `pnpm build` green; 1280/390 before/after captures + `manifest.json` + `PROOF.md` in `design/goal-ui/captures/seo-door-degraded-copy/`. Live readback after deploy remains.
- SEO-door-degraded-copy: done — 47bd08371 — verified 2026-12-23 (verification re-sync, D-986) by DeepSeek V4.1 Flash 1214 · e3ce against main `c07ebd1b2` — [PR #3900](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/3900) (head `9597f771b`, merged 2026-12-20T06:06:49Z) is merged as `47bd08371`, an ancestor of main. On main `shared/companySeoHtml.ts` line 61 renders the unavailable branch as "We couldn’t reach <Company>’s careers board just now, so we can’t say yet which jobs it lists." and line 64 renders the empty branch with no sources as "We can’t read <Company>’s job list yet. Its jobs may be on its own careers site." (keeping "No jobs were returned by these checked careers sources." when sources exist); no state renders "Check your connection" or "successful careers check". Focused `shared/companySeoHtml.test.ts` and `server/companySeoEdge.test.ts` pass 75/75 on main and `pnpm check` is clean. The 1280/390 before/after captures, `PROOF.md` and `manifest.json` are present in `design/goal-ui/captures/seo-door-degraded-copy/`. Live: `/companies/zomato.com` now 308-redirects to `/explore/zomato`, whose server HTML carries "We can’t read Zomato’s job list yet. Its jobs may be on its own careers site." (same for `/explore/shopify`, `/explore/zepto`, `/explore/uber`, `/explore/flipkart`), the live `DiscoveredCompanyJobs` chunk carries "We couldn’t reach <Company>’s careers board just now, so we can’t say yet which jobs it lists.", and no live explore HTML or index chunk carries "Check your connection" or "successful careers check". No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal or ranking-order change.
