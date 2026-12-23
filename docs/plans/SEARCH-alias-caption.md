# SEARCH-alias-caption

**Row:** `SEARCH-alias-caption` · **Tier:** 2 · **Lane:** `search-alias-caption` · **Registered by:** D-1026

## Status

- `SEARCH-alias-caption`: done — 4106abc7e — DeepSeek V4.1 Flash · a41f — 2026-12-22 — branch `agent/queue/search-alias-caption`. The owner's exact caption renders above the results, above the Explore company typeahead options, and in the `/jobs` catalog (including its empty answer); it is absent when the name itself matched. Red-first focused tests: `universalSearch.test.tsx`, `companySearch.test.tsx` and `discovery.goal.test.tsx`, 3 files / 215 tests green; `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` green on the merged head; exact-head CI and the live readback follow at PR landing.

## The wording, from the owner (21 Dec 2026)

When a search answer carries `aliasFor`, show **one quiet line above the results**:

> Showing {name} for {query}.

As a caption, not a correction: no exclamation, no explanation of why, no button, no "Search instead for". The same
shape wherever it appears, including an empty state. A person who typed the short name should see at a glance that the
company they got is the one they meant, and move on; a line that over-explains turns a helpful note into an apology.

## What is already in place

- `aliasResolution` (`server/companySearch.ts`) reports which company an alias resolved, and only when the answer came
  from an alias rather than a name.
- `aliasFor: { query, slug, name }` rides on **both** search answers - `GET /api/companies/search` and `/api/search`
  (`shared/companies.ts`, `shared/search.ts`), because the page's search state is built from the universal answer.
- `client/src/pages/explore/universalSearch.ts` maps it into the search state.

## What is missing, and where to look

The line renders in the results view and does **not** render in the typeahead path. The state that path consumes is
built in a second place - that is the first thing to find. A caption wired but unproven was reverted rather than
shipped; do not repeat that.

## Done means

A test proves the caption renders in both paths, with the text exactly `Showing {name} for {query}.`, and that it is
absent when the name itself matched.
