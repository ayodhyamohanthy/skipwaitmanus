# EXPLORE-location-url: a shared /explore search link loses the city (location is only in localStorage)

Registered by the CEO review of 19 Dec 2026 (D-602, D-200, D-010, D-026, D-360, D-441). Tier 2,
lane `explore-location-url`, branch `agent/queue/explore-location-url`.

## Evidence (live, 19 Dec 2026, API `ee6d7ece3`, web `b575df0a3`)

`/explore` keeps the search words in the URL (`?q=`) so a reload or shared link reopens the same
search, but the location lives only in localStorage (`savePreferredLocation`):

| Live read | Result |
| --- | --- |
| `GET /explore?q=Engineer&location=Bengaluru` | page shows "in India" and "Matching jobs in India" — the `location` param is ignored |
| Click the "Engineer in Bengaluru" chip on `/explore` | URL becomes `/explore?q=Engineer`; body shows "in Bengaluru" only because the browser saved it |
| `GET /jobs?q=frontend+developer&location=Bengaluru` | `/jobs` keeps `location` in the URL and filters correctly |

Code facts: `exploreSearchHref` (`client/src/pages/Explore.tsx:62-66`) only sets or deletes `q`;
`Explore.tsx` reads `q` and `company` from the URL, while the location comes only from
`useDefaultedPreferredLocation()` (localStorage or the network country default). The comment at
`Explore.tsx:93-94` says the URL keeps `/explore?q=` in step "so a reload or shared link reopens
the same title-plus-city search", but the shared link does not carry the city: the recipient sees
their own default location instead. `explore.test.tsx` pins the search box and directory but not a
location URL. No open row or PR covers this (`LOC-typeahead` and `SEARCH-universal` own
`Explore.tsx` for location suggestions and one-box parsing, not URL state).

## What to build (`owns`)

1. **`client/src/pages/Explore.tsx`**: carry the chosen location in the URL as `location`
   (for example `/explore?q=Engineer&location=Bengaluru`). On load, a `location` URL param wins
   over the saved preference and is saved as the preferred location; changing the location (typed,
   Try: chip, Use my location) updates the URL; Clear removes the param; `q`, `company` and the
   hash are preserved. With no `location` param and no saved preference, the existing country
   default stays unchanged.
2. **`client/src/pages/explore.test.tsx`**: red-first pins — `exploreSearchHref` keeps `location`
   alongside `q`; `/explore?q=Engineer&location=Bengaluru` applies Bengaluru; changing and clearing
   the location updates the URL; a shared URL reopens the same city.
3. **This packet**: Status line and evidence.

No server, route, API-shape, copy, price, money, login, identity, privacy, legal, matching or
ranking change; no new dependency, switch or environment key. Shares `Explore.tsx` and
`explore.test.tsx` with the open `LOC-typeahead` and `SEARCH-universal` rows.

## 10/10 precheck (D-437)

- **Truth:** the URL shows the same search and city the page is using; a shared link opens the
  same results for the recipient.
- **Any device:** phone and desktop use the same URL state; reload, back/forward and paste all
  keep the city.
- **No cost or block risk:** one client-side URL param; no request, table, switch or dependency.
- **Privacy:** the location is the public place label the seeker already chose; no coordinates or
  personal data enter the URL.

## Acceptance

- Red-first `client/src/pages/explore.test.tsx` passes; `pnpm check`, design-token audit, migration
  lint, deploy-trigger check, `pnpm build`, scope-check and required CI green on the exact head.
- After merge, live `/explore?q=Engineer&location=Bengaluru` shows Bengaluru and the Try: chip
  URL carries `location=Bengaluru`.

## Sources

- Live reads on 19 Dec 2026: `/explore?q=Engineer&location=Bengaluru`, `/explore` Try: chip,
  `/jobs?q=frontend+developer&location=Bengaluru`.
- `client/src/pages/Explore.tsx:62-66,93-100,116-132,257-259`; `client/src/lib/preferredLocation.ts`;
  `client/src/pages/explore.test.tsx`.
- D-360, D-441, D-508, D-514, D-434, D-437.

## Status

- EXPLORE-location-url: in progress — DeepSeek V4.1 Flash 1214 · e3ce — 2026-12-19 — branch
  agent/queue/explore-location-url.
- Evidence: red-first `client/src/pages/explore.test.tsx` failed on the three new pins (`exploreSearchHref`
  ignored `location`, the shared URL did not apply Bengaluru, and typing/clearing did not update the
  URL); `exploreSearchHref(currentHref, query, location?)` now carries `location`, a valid `location`
  URL param wins over the saved preference and is saved before the default lookup, and the URL stays
  in step on typed, Try: chip, Use my location and Clear. Focused `explore.test.tsx` 54/54 and the
  related `universalSearch`, `useLocationDefault` and `JobsResultsPage` suites 108/108 pass.
