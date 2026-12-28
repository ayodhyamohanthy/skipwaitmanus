# SEARCH-split-query-handoff: the location-in-query split works only for the first 20 results — the paged list, "See all jobs" and the alert offer use the raw query and the default country (D-759)

| Field | Value |
|---|---|
| Task / tier | `SEARCH-split-query-handoff` / Tier 2 |
| Lane / branch | `search-split-query-handoff` / `agent/queue/search-split-query-handoff` |
| Checked | main `b85262346`, D-759 |

## Why

A seeker who types a place in the words ("Engineer in Bengaluru") gets the server's inline split
(`splitTrailingLocation`, D-514/D-441): `GET /api/search?q=Engineer+in+Bengaluru&loc=India&locationDetails=1&locDefault=1&typos=1`
answers `locationResult: {"location":"Bengaluru","state":"matched"}` and 20 Engineer jobs ranked
with Bengaluru first. But the rest of the page still uses the raw query and the default country.
Live 19 Dec 2026 (web `1fe9f1173`, API `8e6aab03b`), signed out at 390 on
`/explore?q=Engineer%20in%20Bengaluru`:

- the alert offer says "Sign in to save “Engineer in Bengaluru” in India" — the raw phrase and the
  connection's default country, not `Engineer` in `Bengaluru`;
- the paged list says "1 in Bengaluru · 1 across all locations" and shows one job ("Application
  Engineer, Bengaluru"), because `SearchJobsPaged` is given `query={state.query.trim()}` (raw
  "Engineer in Bengaluru") and `location={rankedLocation}` ("Bengaluru"), so it calls
  `GET /api/jobs/results?q=Engineer%20in%20Bengaluru&loc=Bengaluru` → `total` 1;
- "See all jobs for “Engineer in Bengaluru”" links to
  `/jobs?q=Engineer+in+Bengaluru&location=India` (`seeAll` in `UniversalSearchResults.tsx:89-91`),
  which answers `total` 1 — while `GET /api/jobs/results?q=Engineer&loc=Bengaluru` answers `total`
  11706, `locationTotal` 334.

The server never tells the client the words it actually searched: `searchLocationResultSchema`
(`shared/search.ts:93-96`) carries only `location` and `state`. So the client cannot hand the
split query to the paged list, the "See all jobs" link or the saved-alert offer.

## What to build (`owns`)

1. **Server contract (additive, strict):** add an optional `query` to `locationResult`
   (`searchLocationResultSchema` in `shared/search.ts`): the words the server actually searched
   when it split an inline place from the query (for "Engineer in Bengaluru" → `"Engineer"`), absent
   when no split happened. Keep `location` and `state` unchanged; existing clients stay valid.
2. **Client state:** `universalSearch.ts` exposes the split words (`rankedQuery` or similar from
   `data.locationResult?.query`).
3. **Use the split words and place everywhere the full list is requested:**
   - `SearchJobsPaged` receives the split words (`Engineer`) and the split place (`Bengaluru`), so
     it calls `/api/jobs/results?q=Engineer&loc=Bengaluru` and shows "334 in Bengaluru · 11,706
     across all locations" with the real list;
   - `seeAll` links to `/jobs?q=Engineer&location=Bengaluru`;
   - the alert offer (`SaveSearchAlertButton`) saves `query: "Engineer"`, `location: "Bengaluru"`;
   - with no split, every value stays exactly as today (raw query, explicit location or none).
4. **Tests (red first):** server returns `locationResult.query: "Engineer"` for "Engineer in
   Bengaluru" and omits `query` when there is no split; `universalSearch.test.tsx` covers the split
   state; `SearchJobsPaged.test.tsx` asserts the request uses `q=Engineer&loc=Bengaluru` and the
   count line; `UniversalSearchResults` tests assert the "See all jobs" href and the alert filters;
   no-split cases unchanged.
5. **Captures at 1280 and 390:** `/explore?q=Engineer%20in%20Bengaluru` after the fix (count line,
   list, "See all jobs" link) and `/jobs?q=Engineer&location=Bengaluru`, in
   `design/goal-ui/captures/search-split-query-handoff/`.

No schema, migration, switch, env key, dependency, price, money, login, identity, privacy or
legal-text change.

Owns: `shared/search.ts`, `server/search.ts`, `server/search.test.ts`,
`client/src/pages/explore/universalSearch.ts`,
`client/src/pages/explore/universalSearch.test.tsx`,
`client/src/pages/explore/UniversalSearchResults.tsx`,
`client/src/pages/explore/SearchJobsPaged.tsx`,
`client/src/pages/explore/SearchJobsPaged.test.tsx`,
`docs/plans/SEARCH-split-query-handoff.md`, `docs/plans/assignments.json`.

## 10/10 precheck (D-437)

- **A person typing "Engineer in Bengaluru"** sees the real count and list of Engineer jobs in
  Bengaluru, a "See all jobs" link that opens the same search on `/jobs`, and an alert offer that
  saves the same words and place.
- **Truth:** the count line and the link describe the same query the server ran; no split means no
  change.
- **Money and privacy:** no price, credit, plan, consent, login or identity change.
- **Reversible:** one optional response field and the client reading it; no schema or switch.

## Acceptance

- Live signed-out `/explore?q=Engineer%20in%20Bengaluru` at 1280 and 390 shows "334 in Bengaluru ·
  11,706 across all locations" (or the then-current counts), the Engineer jobs in Bengaluru, a
  "See all jobs" link to `/jobs?q=Engineer&location=Bengaluru`, and the alert offer says
  "Engineer" in "Bengaluru".
- `GET /api/search?q=Engineer+in+Bengaluru&loc=India&locationDetails=1&locDefault=1` answers
  `locationResult: {"location":"Bengaluru","state":"matched","query":"Engineer"}`; a query without
  an inline place omits `query`.
- Focused tests pass; `pnpm check`, token audit, migration lint, deploy triggers and `pnpm build`
  pass; 1280/390 captures in `design/goal-ui/captures/search-split-query-handoff/`.
- No schema, migration, switch, env key, dependency, price, money, login-rule, identity, privacy
  or legal-text change.

## Status

- SEARCH-split-query-handoff: done — 9ced434cf — DeepSeek V4.1 Flash 1214 · 39d5 — 2026-12-19 — branch agent/queue/search-split-query-handoff. `locationResult.query` now carries the words the server actually searched when it split an inline place; `universalSearch.ts` exposes `rankedQuery`, and `UniversalSearchResults` uses the split words and place for `SearchJobsPaged`, the "See all jobs" link and the alert offer (no split keeps today's values). Red-first tests in `server/search.test.ts`, `universalSearch.test.tsx`, `SearchJobsPaged.test.tsx`; focused 3 files / 193 tests and related 6 files / 177 tests pass; `pnpm check`, token audit, migration lint, deploy triggers and `pnpm build` pass; full vitest 25,433 passed / 6 failed (3 known macOS script flakes `branchHygiene`/`syncClone`/`syncTidy`; 3 parallel flakes that pass 85/85, 64/64 and 64/64 alone); captures `explore-split-1280/390.png` and `jobs-split-1280/390.png` (0 overflow, 0 page errors, See all jobs href `/jobs?q=Engineer&location=Bengaluru`, count `334 in Bengaluru · 11,706 across all locations`). Live readback pending the merge and deploys.
