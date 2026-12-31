# LOC-typeahead-state-qualified: "New York, NY", "San Francisco, CA" and other City, ST queries answer no location suggestions (D-816)

| Field | Value |
|---|---|
| Task / tier | `LOC-typeahead-state-qualified` / Tier 2 |
| Lane / branch | `loc-typeahead-state-qualified` / `agent/queue/loc-typeahead-state-qualified` |
| Packet | `docs/plans/LOC-typeahead-state-qualified.md` |
| Checked | main `aa5903a03`, D-816 |
| Depends on | none (shares `server/locationSearch.ts`, `server/locationSearch.test.ts` and `server/jobPlaces.ts` with the open `LOC-typeahead-country-names`, `LOC-typeahead-shared-name` and `LOC-typeahead-city-match` rows; whoever lands second merges current main and keeps both changes) |

## Why

D-464/D-441: the location box takes any city, region or country. People type US, Canadian and
Australian cities with their state or province code after a comma ("New York, NY", "San
Francisco, CA", "Austin, TX", "Toronto, ON", "Sydney, NSW"), and the job filter's place resolver
already parses a comma-separated qualifier (`parseLocation` in `server/jobPlaces.ts:158-171`).
The location typeahead (`GET /api/locations?q=`) answers nothing for every such query, and the
filter resolves some of them to a fraction of the city's jobs.

Live 20 Dec 2026 (API `4834fab27`, main `aa5903a03`):

| Read | Answer |
|---|---|
| `GET /api/locations?q=New%20York%2C%20NY` | `suggestions: []` |
| `GET /api/locations?q=San%20Francisco%2C%20CA` | `suggestions: []` |
| `GET /api/locations?q=Austin%2C%20TX` | `suggestions: []` |
| `GET /api/locations?q=Seattle%2C%20WA` | `suggestions: []` |
| `GET /api/locations?q=Boston%2C%20MA` | `suggestions: []` |
| `GET /api/locations?q=Chicago%2C%20IL` | `suggestions: []` |
| `GET /api/locations?q=Los%20Angeles%2C%20CA` | `suggestions: []` |
| `GET /api/locations?q=Toronto%2C%20ON` | `suggestions: []` |
| `GET /api/locations?q=Vancouver%2C%20BC` | `suggestions: []` |
| `GET /api/locations?q=Sydney%2C%20NSW` | `suggestions: []` |
| `GET /api/locations?q=Melbourne%2C%20VIC` | `suggestions: []` |
| `GET /api/locations?q=New%20York` | `New York` [region], `New York City, New York, United States` [city], … |
| `GET /api/locations?q=San%20Francisco` | `San Francisco` [city bare name], `San Francisco, California, United States` [city], … |
| `GET /api/jobs/results?location=New%20York%2C%20NY` | `total` 7 (vs `location=New%20York` 3422) |
| `GET /api/jobs/results?location=San%20Francisco%2C%20CA` | `total` 3 (vs `location=San%20Francisco` 4665) |
| `GET /api/jobs/results?location=Austin%2C%20TX` | `total` 320 (vs `location=Austin` 528) |
| `GET /api/jobs/results?location=Sydney%2C%20NSW` | `total` 158 (vs `location=Sydney` 300) |
| `GET /api/jobs/results?location=Seattle%2C%20WA` | `total` 968 (same as `location=Seattle` 968) |

Source on main `aa5903a03`:

- `server/locationSearch.ts:15-75` — `findLocationSuggestions` calls `places.search(query)` on the
  gazetteer index; "New York, NY" matches no name, asciiName or alias, so no suggestion is returned.
- `server/jobPlaces.ts:184-199` — `candidatesFor("New York")` returns the region New York (its
  canonical name wins over the city's alias "New York"), and `matchesQualifier` (`:200-203`) checks
  the candidate's ancestors' terms only, not its own region code, so the qualifier "NY" does not
  match the region and `narrowedOnce` returns nothing; the filter then falls back to text matching
  (7 jobs).
- `server/jobPlaces.ts:58-75` — `US_STATE_CODES` and `PROVINCE_CODES` already hold the state and
  province codes the resolver knows.

No open row or pull request covers this: `LOC-typeahead-country-names` (D-793) is everyday country
names; `LOC-typeahead-shared-name` (D-778) is a bare name shared by a region and another place;
`LOC-typeahead-new-york` (D-762) is the bare New York suggestion; `LOC-typeahead-city-match`
(D-756) is the full City, Region, Country label matching few jobs; `LOC-inline-country-alias`
(D-804) is the inline country splitter.

## What to build (`owns`)

- **`server/locationSearch.ts`**: in `findLocationSuggestions`, parse a trailing state or province
  code after a comma ("New York, NY", "San Francisco, CA", "Austin, TX", "Toronto, ON", "Sydney,
  NSW", "Melbourne, VIC") and suggest the matching gazetteer city (and its Remote-in-country
  suggestion when it is a country) using the same codes the job place resolver knows
  (`US_STATE_CODES` and `PROVINCE_CODES` in `server/jobPlaces.ts`, shared from one table, never
  copied); keep the existing exact/prefix ranking, the D-756/D-762/D-778/D-793 rules, `Remote` and
  every existing suggestion unchanged; a query with no state or province code is unchanged.
- **`server/jobPlaces.ts`**: make the qualifier match a candidate's own region code too, so
  `location=New York, NY` resolves to the New York region/city (3422) and `San Francisco, CA` to
  San Francisco (4665), `Austin, TX` to Austin (528), `Sydney, NSW` to Sydney (300); keep the
  qualified-query precision (`Dublin, IE` stays Dublin, Ireland; `Dublin, US` stays Dublin, Ohio)
  and every existing place resolution unchanged.
- **Red-first tests**: `server/locationSearch.test.ts` for the City, ST queries above and unchanged
  `New York`, `San Francisco`, `Ontario`, `UK`, `India`, `Remote`, `London`, `Bengaluru`;
  `server/jobPlaces.test.ts` for the filter totals above and unchanged `Dublin, IE`, `Dublin, US`,
  `New York`, `San Francisco`, `Bengaluru, India`.
- **This packet**: Status line, evidence.

No schema, migration, switch, environment key, dependency, price, money, login, identity,
privacy, legal or ranking-order change.

## 10/10 precheck (D-437)

- **A seeker typing "New York, NY" or "San Francisco, CA"** in the location box gets the city
  suggestion and the same jobs the bare city gives, instead of no suggestion and 7 or 3 jobs.
- **Truth:** the suggestions come from the bundled gazetteer; no place is invented; a qualified
  foreign city stays precise.
- **No regression:** the D-756/D-762/D-778/D-793 suggestions, the D-804 inline splitter and every
  existing place resolution stay as today.
- **Failure stays honest:** an unknown state code still suggests nothing.

## Acceptance

- Red-first `server/locationSearch.test.ts` and `server/jobPlaces.test.ts`; affected suites pass;
  `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass;
  required CI green on the exact head (D-082).
- After deploy, `GET /api/locations?q=New%20York%2C%20NY` suggests New York City / New York;
  `q=San%20Francisco%2C%20CA` suggests San Francisco, California, United States; `q=Austin%2C%20TX`
  suggests Austin, Texas, United States; `GET /api/jobs/results?location=New%20York%2C%20NY`
  answers 3422 (same as `location=New%20York`), `San%20Francisco%2C%20CA` 4665, `Austin%2C%20TX`
  528, `Sydney%2C%20NSW` 300; `location=Dublin%2C%20IE` and `location=Dublin%2C%20US` stay
  precise.
- No schema, migration, switch, environment key, dependency, price, money, login, identity,
  privacy, legal or ranking-order change.

## Sources

- Live reads 20 Dec 2026 (API `4834fab27`, main `aa5903a03`): `GET /api/locations?q=New%20York%2C%20NY|San%20Francisco%2C%20CA|Austin%2C%20TX|Seattle%2C%20WA|Boston%2C%20MA|Chicago%2C%20IL|Los%20Angeles%2C%20CA|Toronto%2C%20ON|Vancouver%2C%20BC|Sydney%2C%20NSW|Melbourne%2C%20VIC|New%20York|San%20Francisco`; `GET /api/jobs/results?location=New%20York%2C%20NY|New%20York|San%20Francisco%2C%20CA|San%20Francisco|Austin%2C%20TX|Austin|Sydney%2C%20NSW|Sydney|Seattle%2C%20WA|Seattle`.
- `server/locationSearch.ts:15-75`; `server/jobPlaces.ts:58-75,158-171,184-203`; `server/gazetteer.ts`.
- D-464, D-441, D-756, D-762, D-778, D-793, D-804, D-153, D-437, D-434, D-200, D-085.

## Status

- LOC-typeahead-state-qualified: in progress — new-provider-19/deepseekv4.1-flash-1214 · 2680 — 2026-12-20 — branch agent/queue/loc-typeahead-state-qualified
- 20 Dec 2026: registered by CEO review D-816 (new-provider-19/deepseekv4.1-flash-1214 · 2680)
  under D-464, D-441, D-756, D-762, D-778, D-793, D-804, D-153, D-437, D-434, D-200, D-085;
  docs-only carrier, no build yet.
- 31 Dec 2026: refined by bug #7413 (Claude Code · db76). The D-816 bare-name widening now takes only stored
  text that resolves to no place, and a text term found inside a longer part naming another known place no
  longer matches ("york" in "New York", "orleans" in "New Orleans", "virginia" in "West Virginia"); a part
  that names a place inside one the term names still matches ("Mexico City" in Mexico). Live on API
  `b6953ef31` the "York, England, United Kingdom" option had counted 4,266 jobs, all at New York. The facet
  counter (`server/jobPlaceFacets.ts`) asks the same rule (`JobPlaceResolver.textMatches`), so each option's
  count stays what choosing it shows.
