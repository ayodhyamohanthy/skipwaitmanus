# JOBS-1930-location-state-codes: US state codes must resolve to their US state, not a foreign country

- **Row:** `JOBS-1930-location-state-codes` · Tier 2 · lane `jobs-1930-location-state-codes` · branch `agent/queue/jobs-1930-location-state-codes`
- **Registered by:** D-628 CEO review (Dec 19 2026), issue #1930, D-464, D-583, D-594, D-595, D-625, D-153, D-547
- **Owns:** `server/jobPlaces.ts`, `server/jobPlaces.test.ts`, `server/jobPlaceFacets.test.ts`, `docs/plans/JOBS-1930-location-state-codes.md`, `docs/plans/assignments.json`

## Goal contribution

A seeker filtering jobs by a US state (Georgia, Pennsylvania, Arizona, California, Washington) must find every job in that state, and a seeker filtering another country (Gabon, Azerbaijan, Burkina Faso, Canada) must not be shown US state-code jobs. This is search trust (D-360, D-153) and the D-464 worldwide location contract.

## Evidence (live reads, Dec 19 2026)

Live `GET https://skipwait.me/api/jobs/results` returns 36,702 jobs and 2,193 location labels. Bare USPS state codes from boards (for example Samsara's `["AZ","FL","GA","PA","TX"]`, Ennoble Care's `"... County, GA"`, Altos Labs' `"San Francisco Bay Area, CA"`) are mis-resolved by `server/jobPlaces.ts`:

- `option("GA")` → `place | Gabon`; `option("AZ")` → `Azerbaijan`; `option("PA")` → `Pa, Boucle du Mouhoun, Burkina Faso`; `option("WA")` → `Wa, Upper West, Ghana`; `option("CA")` → `Canada`; and 20 more state codes resolve to foreign countries or tiny cities (`AL`→Albania, `AR`→Argentina, `CO`→Colombia, `DE`→Germany, `ID`→Indonesia, `IL`→Israel, `IN`→India, `KY`→Cayman Islands, `LA`→Laos, `MA`→Morocco, `MD`→Moldova, `ME`→Montenegro, `MN`→Mongolia, `MO`→Macao, `MS`→Montserrat, `MT`→Malta, `NC`→New Caledonia, `NE`→Niger, `SC`→Seychelles, `SD`→Sudan, `TN`→Tunisia, `VA`→Vatican; `NY`→New York City is acceptable city output only for a different raw value).
- Live `GET /api/jobs/results?location=Gabon` returns 32 jobs, 32/32 returned, 26 with raw `GA`/Georgia; the rest are EWOR's genuine Gabon/Libreville jobs. The Gabon facet count is 32 and 30 of them are US Georgia jobs; Samsara has 15 jobs among them.
- `GET /api/jobs/results?location=Azerbaijan` returns 30 jobs (all raw `AZ` state lists); 0 of the 30 appear under `location=Arizona, United States` (178 jobs). `GET /api/jobs/results?location=Pa, Boucle du Mouhoun, Burkina Faso` returns 38 jobs; 0 appear under `location=Pennsylvania, United States` (184 jobs).
- `GET /api/jobs/results?location=Canada` returns 1,643 jobs; its first page includes Altos Labs' `["San Francisco Bay Area, CA"]` and 6 of 50 US-looking locations, because the trailing `CA` resolves to Canada when the first part (`San Francisco Bay Area`) is not a gazetteer place.
- Facet labels on the unfiltered read include `Gabon` 32, `Azerbaijan` 30, `Pa, Boucle du Mouhoun, Burkina Faso` 38, `Wa, Upper West, Ghana` 81, `Canada` 1,643 alongside `Georgia, United States` 247, `Pennsylvania, United States` 184, `California, United States` 3,219.

## Root cause

`server/jobPlaces.ts`:

- `extraNames` already adds each US region's postal code (`US-GA` → `GA`, `US-PA` → `PA`) to `byTerm`, so the resolver intends state codes to work.
- `candidatesFor(part)` then returns a same-named place before any alias (`named` first): `PA` matches the city `Pa` (Burkina Faso) and `WA` matches the city `Wa` (Ghana). When no place name matches, a unique country among the candidates wins (`countries.length === 1 ? countries : direct`): the country ISO alias `GA` (Gabon), `AZ` (Azerbaijan), `CA` (Canada), `IN` (India), `DE` (Germany) etc. discards the US region that shares the term.
- `sourceIdsOnce` with an unknown first part (`San Francisco Bay Area, CA`) falls through to the trailing part and resolves it with the same broken country preference.

## Required behaviour

1. In `server/jobPlaces.ts`, a bare two-letter USPS state code (the 50 states plus DC; folded case-insensitively) resolves to that US region when it is a location part on its own or the qualifier after an unmatched venue name. It must beat a country ISO alias and a same-named city: `GA` → Georgia, United States; `PA` → Pennsylvania, United States; `WA` → Washington, United States; `AZ` → Arizona, United States; `CA` → California, United States; `DE` → Delaware, United States. This also fixes `San Francisco Bay Area, CA` → California.
2. Keep full names unchanged: `Georgia` alone stays ambiguous (country Georgia and US state, as the existing test pins), `Georgia, United States` and `Germany`/`India`/`Canada` still resolve to the named country/state, and qualified cities (`Lancaster, PA`, `Atlanta, GA`) keep resolving to their city.
3. `option()` labels a state-code location with its state label (`Georgia, United States`, `Pennsylvania, United States`, `Arizona, United States`, `California, United States`, `Washington, United States`), never a foreign country or an unrelated city. Facets then count those jobs under the state because facets compile the option label through the same matcher.
4. `matcher()`/`compile()`:
   - `location=Georgia, United States`, `Pennsylvania, United States`, `Arizona, United States`, `California, United States`, `Washington, United States` match jobs whose raw locations are `GA`, `PA`, `AZ`, `CA`, `WA` (including Samsara's multi-state list and Ennoble Care's county strings).
   - `location=Gabon`, `Azerbaijan`, `Pa, Boucle du Mouhoun, Burkina Faso`, `Wa, Upper West, Ghana` and `location=Canada` no longer return US state-code jobs; genuine `Gabon` / `Libreville`, `Azerbaijan`, `Canada` jobs still match.

## Out of scope / unchanged

No schema, migration, API shape, route, response field, ranking, scoring, switch, environment key, dependency, price, money, login, identity, privacy, legal or copy change. No change to `server/jobSources/greenhouse.ts` (row `JOBS-1930-location-places` normalizes source strings there) or `server/jobPlaceFacets.ts` unless a focused test needs only a fixture.

## Acceptance and proof

- Red-first tests in `server/jobPlaces.test.ts` with a fixture that includes the country/city collisions and the US regions: option labels, `compile`/`matcher` positives and negatives from the live strings above (`["AZ","FL","GA","PA","TX"]`, `["San Francisco Bay Area, CA"]`, `Georgia, United States` `resolve(["Georgia"])` stays empty).
- `server/jobPlaceFacets.test.ts` case: state-code jobs count under `Georgia, United States` / `Pennsylvania, United States`, not under `Gabon` / `Pa, Boucle du Mouhoun, Burkina Faso`.
- Focused suites green, `pnpm check` clean, required CI green, normal protected landing.
- After deploy: live readback of `GET /api/jobs/results` facets and the queries above; record the before/after counts (before: Gabon 32, Azerbaijan 30, Burkina Faso label 38, Wa Ghana 81; `Arizona, United States` overlap with Azerbaijan 0/30) in the PR and close issue #1930 only when the Location labels are whole place names (D-625 still owns the source-string label class).

## Status

- JOBS-1930-location-state-codes: in progress — DeepSeek V4.1 Flash 1214 · e3ce — 2026-12-19 — branch agent/queue/jobs-1930-location-state-codes.
- Evidence: red-first `server/jobPlaces.test.ts` and `server/jobPlaceFacets.test.ts` failed on the new state-code pins (GA→Gabon, AZ→Azerbaijan, PA→Pa, WA→Wa, CA→Canada, Washington, United States compile []); `server/jobPlaces.ts` now resolves a bare USPS state code (50 states + DC) to its US region ahead of a country ISO alias or same-named city, both standalone and as a trailing qualifier after an unmatched venue, keeps full names and qualified cities (`Georgia` ambiguous, `Lancaster, PA`, `Pa, Boucle du Mouhoun, Burkina Faso`), and compiles a qualified state name to its region even when US cities share the name. Focused `jobPlaces`/`jobPlaceFacets` 26/26 and the nine related place/search suites 281/281 pass; real-gazetteer readback: GA→Georgia, United States, AZ→Arizona, United States, PA→Pennsylvania, United States, WA→Washington, United States, CA→California, United States, DE→Delaware, United States, IN→Indiana, United States, TX→Texas, United States, `San Francisco Bay Area, CA`→California, United States, `Washington, United States` compile [region Washington]. Live facet/query readback follows the deploy.
