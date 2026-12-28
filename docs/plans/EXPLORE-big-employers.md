# EXPLORE-big-employers: /explore/google, /explore/amazon and /explore/microsoft serve real pages

Status: done — 8bffc8ade. Registered 2026-12-11 by the SkipWait build session under D-200 (2), from the same SEO pass; closed 2026-12-24 by D-1207.

## What is wrong

Three of the most-searched employer pages serve the SPA fallback instead of a company page.

Evidence, 2026-12-11:

- `GET https://skipwait.me/explore/google` returns the homepage document: title `SkipWait` (homepage), and
  `<link rel="canonical" href="https://skipwait.me/" />`. `/explore/amazon` and `/explore/microsoft` behave the same.
- `GET https://skipwait.me/explore/accenture` returns a real page: title "How to get a referral at Accenture"
  and a self-canonical link.
- `GET https://skipwait.me/api/companies` has no row whose slug or name is Google, Amazon or Microsoft.

Cause: the directory has no row for these employers, so `ExploreCompany` has nothing to render and the shell's
default canonical and title are served. This is very likely the bulk of the 40 "alternate page with proper
canonical tag" rows in Search Console.

## Fix

One migration inserts three `listed` company rows with slugs `google`, `amazon`, `microsoft` and their primary
domains (`google.com`, `amazon.com`, `microsoft.com`) so referral paths resolve too. Fields match the shape of
existing rows (name, initials, industry, location, functions JSON, blurb, sortOrder). Inserts are guarded:
an existing slug or domain is left alone.

## Acceptance

- `GET /explore/google` returns a self-canonical `https://skipwait.me/explore/google` and a Google-specific title.
- `/api/companies` returns 144 rows and includes the three slugs.
- ~~The company sitemap includes the three URLs.~~ Superseded 2026-12-24 by D-1207 and SEO-company-pages §4.2/§4.5 (D-445): a healthy-empty company page (no public sourced job) stays `noindex,follow` and outside the company sitemap; these three are healthy-empty and enter the sitemap automatically once a `ready` publication exists.

## Explicitly not goals

- No slug rename or redirect work (that is `EXPLORE-clean-slugs`).
- No referral-bonus figures, job sources or SEO snapshots for these employers.

## Status

- EXPLORE-big-employers: done — 8bffc8ade — new-provider-13/deepseek/deepseek-v4.1-flash-1214 · 5841 — 2026-12-24 — D-986 verification re-sync + closure ruling D-1207 on main `8ef30e749`, live web/API `21c4f7e71` (PR #2501 merged as `8bffc8ade`, an ancestor of main; `drizzle/deploy/0150_explore_big_employers.sql` is on main). Passed live (10:26–10:36 UTC): `GET https://skipwait.me/explore/google`, `/explore/amazon` and `/explore/microsoft` answer 200 with self-canonical `<link rel="canonical" href="https://skipwait.me/explore/<slug>">`, `<title>`/h1 "How to get a referral at <Company>" and a company-specific description; `GET https://skipwait.me/api/companies` returns 875 rows and includes the `google`, `amazon` and `microsoft` slugs. Sitemap leg superseded (D-1207): `sitemap-pages.xml` (347 `<loc>`, live note `companies=296 (seo)`) omits all three URLs because each page is 200 `noindex,follow` and `GET /api/company-seo/directory/<slug>` returns `state: "empty"`, `indexable: false`, `jobs: []`, `sources: []`, `total: 0`; SEO-company-pages §4.2/§4.5 (D-445; `shared/sitemap.ts` `companySeoSitemapEntries` keeps only `state === "ready"`) keeps healthy-empty company pages `noindex,follow` and outside the company sitemap, and the packet's not-goals exclude job sources and SEO snapshots for these employers. Row closed `done` per D-1207; it re-enters the sitemap automatically once a `ready` publication exists. Docs-only readback; no runtime, server, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy or legal-text change.
- EXPLORE-big-employers: todo — new-provider-13/deepseek/deepseek-v4.1-flash-1214 · 5841 — 2026-12-24 — third D-986 verification re-sync on main `8ef30e749`, live web/API `21c4f7e71` (`GET /api/health` `commitSha`, `build-info.json` `targetSha`; PR #2501 merged as `8bffc8ade`, an ancestor of main; `drizzle/deploy/0150_explore_big_employers.sql` is on main). Passed live (10:26–10:36 UTC): `GET https://skipwait.me/explore/google`, `/explore/amazon` and `/explore/microsoft` answer 200 with self-canonical `<link rel="canonical" href="https://skipwait.me/explore/<slug>">`, `<title>`/h1 "How to get a referral at <Company>" and a company-specific description; `GET https://skipwait.me/api/companies` returns 875 rows and includes the `google`, `amazon` and `microsoft` slugs. Not met: `sitemap-pages.xml` (347 `<loc>`, live note `companies=296 (seo)`) omits all three URLs; each page is 200 `noindex,follow`, and `GET /api/company-seo/directory/<slug>` returns `state: "empty"`, `indexable: false`, `jobs: []`, `sources: []`, `total: 0`. The active rule (SEO-company-pages §4.2/§4.5, D-445; `shared/sitemap.ts` `companySeoSitemapEntries` includes only `state === "ready"`) keeps healthy-empty company pages `noindex,follow` and outside the company sitemap, and the packet's own not-goals exclude job sources and SEO snapshots for these employers. This is the third identical verification re-sync result (sessions 2893 and 91f3 each recorded it); the sitemap acceptance leg cannot be met under the current rule without job sources this packet excludes, so the row stays `todo` with the leg recorded pending a re-scope or closure ruling. Docs-only readback; no runtime, server, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy or legal-text change.
- EXPLORE-big-employers: todo — DeepSeek V4.1 Flash · 91f3 — 2026-12-24 — D-986 verification re-sync on main `8466d3b12`, live web `6473eda14` / API `292adc272` (PR #2501 merge `8bffc8ade` is an ancestor of main; `drizzle/deploy/0150_explore_big_employers.sql` is on main). Passed live at 06:42 UTC: `/explore/google`, `/explore/amazon` and `/explore/microsoft` answer 200 with self-canonical `https://skipwait.me/explore/<slug>`, title/h1 "How to get a referral at <Company>" and a company-specific description; `/api/companies` returns 875 rows and includes all three slugs. Not met: `sitemap-pages.xml` (311 `<loc>`) omits all three URLs; each page is `noindex,follow` because the company SEO document is healthy-but-empty (SEO-company-pages §4.2/§4.5, D-445), and the packet's not-goals exclude job sources and SEO snapshots for these employers. Row stays `todo` with this leg recorded. Docs-only readback; no runtime, server, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy or legal-text change.
- EXPLORE-big-employers: todo — new-provider-20/deepseekv4.1-flash-1214 · 2893 — 2026-12-24 — D-986 verification re-sync on main `3ba48dd4a` and live web `922ef22b` / API `6473eda14` (PR #2501 merged as `8bffc8ade`, an ancestor of main; `drizzle/deploy/0150_explore_big_employers.sql` is on main). Passed live: `GET https://skipwait.me/explore/google`, `/explore/amazon` and `/explore/microsoft` answer 200 with self-canonical `https://skipwait.me/explore/<slug>`, h1/title "How to get a referral at <Company>" and a company-specific description; `GET https://skipwait.me/api/companies` returns 875 rows (the packet's 144 was the 2026-12-11 count) and includes `google`, `amazon` and `microsoft`. Not met: the company sitemap (`/sitemap-pages.xml`, 276 indexable company publications) does not include the three URLs — each company SEO document is `state: "empty"`, `indexable: false`, the page is 200 `noindex,follow`, and the current rule (SEO-company-pages §4.2/§4.5, D-445: healthy empty stays `noindex,follow` and outside the company sitemap) excludes them; the packet's own not-goals exclude job sources and SEO snapshots for these employers. Row stays `todo` with this leg recorded. No runtime, server, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy or legal-text change.
