# SEARCH-top-employer-first: top-employer searches open a different company first (Meta → Metal, Intel → Solve Intelligence, EY → Beyond Reach Labs, Ola → doola)

| Field | Value |
|---|---|
| Task / tier | `SEARCH-top-employer-first` / Tier 2 |
| Lane / branch | `search-top-employer-first` / `agent/queue/search-top-employer-first` |
| Depends on | none (shares `client/src/pages/Explore.tsx` and `client/src/pages/explore/companySearch.test.tsx` with the todo `SEARCH-universal`, `LOC-typeahead`, `REACH-ui`, `SEARCH-company-careers-query` and `SEARCH-role-at-company` rows; whoever lands second merges current main and keeps both changes) |
| Tracked issue | none (measured live on 20 Dec 2026; D-064, D-501, D-503, D-490, D-498, D-153) |
| Checked | main `922309ef6` (live API `d9f819dee`, web `83ca3b8e6`, 20 Dec 2026), D-797 |

## Why

D-064 (owner): referrer supply is built first at the companies seekers ask for most. The live top-employer
check (`scripts/firstvisit-directory-check.mjs`, 20 Dec 2026, API `d9f819dee`) asks the public search for
50 most-searched employers: 19 listed, 18 discovered-official, **4 listed-other** (the first company is a
different company), 8 degraded and 1 missing. The typeahead always lists directory suggestions before
worldwide discovered companies, whatever the match quality, so for those 4 the seeker sees and opens the
wrong company first and never reaches the top employer's page and its referrer door:

| Query | First typeahead option | Top employer (discovered) | Live read |
|---|---|---|---|
| `Meta` | `Metal` (`metal`, metal.ai) | `Meta Platforms` (meta.com) | `GET /api/search?q=Meta&offset=0`: `companies` `[metal, hofmann-metall-gmbh]`, `discovered` `[Meta Platforms, Meta-Regalbau, Meta]`; `/explore?q=Meta` options: Metal, Hofmann Metall GmbH, Meta Platforms (meta.com), … |
| `Intel` | `Solve Intelligence` (solveintelligence.com) | `Intel` (intel.com) | `GET /api/search?q=Intel&offset=0`: `companies` `[solve-intelligence]`, `discovered` `[Intel]`; `/explore?q=Intel` options: Solve Intelligence, Intel (intel.com) |
| `EY` | `Beyond Reach Labs` (beyondreachlabs.com) | `Ernst & Young` (ey.com) | `GET /api/search?q=EY&offset=0`: `companies` `[beyond-reach-labs, loyalty-key-a-s, priestley-management-company, weekend-fmr-volley]`, `discovered` `[Ernst & Young]`; `/explore?q=EY` options: Beyond Reach Labs, …, Ernst & Young (ey.com) fifth |
| `Ola` | `doola` (doola.com) | none discovered (degraded) | `GET /api/search?q=Ola&offset=0`: `companies` `[doola, taboola]`, `discovered` `[]`; `/explore?q=Ola` options: doola, Taboola |

Pressing Enter takes the top option (B8, D-490), so Enter on `Meta` opens `/explore/metal`, not Meta
Platforms. The discovered list is already ranked by exact/alias relevance (`server/companyDiscoveryRanking.ts`
`rankAndProject`), so `Meta Platforms`, `Intel` and `Ernst & Young` are first in `discovered`; the client
throws that order away by concatenating directory suggestions first.

Source on main `922309ef6`:

- `client/src/pages/Explore.tsx:552-555` — `options = [...suggestions.map(directory), ...discovered.map(discovered)]`:
  every directory suggestion comes before every discovered company, regardless of match quality.
- `client/src/pages/Explore.tsx:581-587` — Enter takes the highlighted option, else `options[0]`, else runs the search.
- `server/companySearch.ts:21-27` — `rank`: 0 name prefix, 1 alias match, 2 name contains; "Metal" starts with
  "meta" → rank 0, so it is a legitimate directory suggestion.
- `server/search.ts:402-406` — `discoveredOnly` keeps worldwide candidates the directory does not hold;
  `server/companyDiscoveryRanking.ts:185-199` — `rankAndProject` puts exact/alias relevance first.
- `client/src/pages/explore/UniversalSearchResults.tsx:30-42` — `namedCompany` matches only an exact name/slug,
  so `Meta` names neither Metal nor Meta Platforms.

No open row or pull request covers this: `SEARCH-company-careers-query` (D-765) strips a company-search word;
`SEARCH-role-at-company` (D-790) treats "at" as a connector; `SEARCH-company-typos` (D-498) corrects a misspelled
name; `SEARCH-remote-prefix-query` (D-772) and `SEARCH-remote-jobs-query` (D-777) handle remote phrases;
`LOC-typeahead` is the location box; none orders a discovered company above a directory suggestion.

## What to build (`owns`)

- **`client/src/pages/explore/companyOptionOrder.ts`** (new, pure): `orderCompanyOptions(query, suggestions, discovered)`
  returns the merged typeahead options sorted by match quality, stable within a quality (directory before
  discovered on a tie, server order kept):
  - **0** exact normalized name (or slug) match (`Meta` vs `Meta`; `Intel` vs `Intel`);
  - **1** whole-word prefix (the first word of the name equals the query, e.g. `Meta` in `Meta Platforms`) or the
    domain label equals the query (`ey.com` → `ey` for `EY`);
  - **2** mid-word prefix (the name starts with the query, e.g. `Metal`);
  - **3** the name contains the query as a whole word; **4** the name contains the query;
  - **5** otherwise (an alias match the client cannot see; keep server order).
  A discovered company moves above a directory suggestion only when its quality is strictly better; a directory
  exact match stays first (`Stripe`, `Wipro`, `Google`).
- **`client/src/pages/Explore.tsx`**: `CompanyTypeahead` builds `options` with `orderCompanyOptions(query, suggestions, discovered)`;
  no other change (Enter, arrows, `aria-activedescendant`, the confirm card and the directory/discovered rendering stay).
- **Red-first tests**: `client/src/pages/explore/companyOptionOrder.test.ts` — `Meta` (Meta Platforms before Metal),
  `Intel` (Intel before Solve Intelligence), `EY` (Ernst & Young ey.com before Beyond Reach Labs), `Ola` (doola,
  Taboola unchanged), `Stripe`/`Wipro`/`Google` (directory exact stays first), a directory alias match keeps its
  place, empty lists, stable ties; `client/src/pages/explore/companySearch.test.tsx` — the typeahead renders
  Meta Platforms first for `Meta` and Enter opens the Meta Platforms confirm card (not `/explore/metal`), Intel
  first for `Intel`, Ernst & Young first for `EY`, Stripe first for `Stripe`.
- **Captures**: `design/goal-ui/captures/search-top-employer-first/` — 1280 and 390 of `/explore?q=Meta` showing
  Meta Platforms (meta.com) first, and `/explore?q=Intel` showing Intel (intel.com) first.
- **This packet**: Status line, evidence.

No server, API shape, schema, migration, switch, environment key, dependency, price, money, login, identity,
privacy, legal or ranking-order change: the server answer is unchanged; only the client's option order changes.

## 10/10 precheck (D-437)

- **A seeker typing Meta, Intel or EY** sees the employer they asked for first and pressing Enter opens it,
  instead of opening Metal, Solve Intelligence or Beyond Reach Labs.
- **Truth:** every option is the same directory suggestion or discovered company the server returned; no company
  is invented or renamed; the domain stays visible on discovered options.
- **No regression:** exact directory matches (`Stripe`, `Wipro`, `Google`), alias matches, the D-756/D-762
  location typeahead, the confirm card, keyboard navigation and the no-match line are unchanged.
- **Failure stays honest:** loading, error, degraded discovery and no-match states are unchanged.
- **No new cost or risk:** one pure client ordering helper and its tests; no new read, provider, dependency,
  table or key.

## Acceptance

- Red-first `client/src/pages/explore/companyOptionOrder.test.ts` and `client/src/pages/explore/companySearch.test.tsx`;
  affected Explore suites pass; `pnpm check`, design-token audit, migration lint, deploy-trigger check and
  `pnpm build` pass; required CI green on the exact head (D-082).
- After deploy, `/explore?q=Meta` lists `Meta Platforms` (meta.com) first (Enter opens its confirm card),
  `/explore?q=Intel` lists `Intel` (intel.com) first, `/explore?q=EY` lists `Ernst & Young` (ey.com) first, and
  `/explore?q=Stripe` keeps `Stripe` first; 1280/390 captures in `design/goal-ui/captures/search-top-employer-first/`.
- No server, API shape, schema, migration, switch, environment key, dependency, price, money, login, identity,
  privacy, legal or ranking-order change.

## Sources

- Live reads 20 Dec 2026 (API `d9f819dee`, web `83ca3b8e6`): `GET /api/search?q=Meta|Intel|EY|Ola&offset=0`;
  `/explore?q=Meta|Intel|EY|Ola` typeahead options; `scripts/firstvisit-directory-check.mjs` 50-employer run
  (19 listed, 18 discovered-official, 4 listed-other, 8 degraded, 1 missing).
- `client/src/pages/Explore.tsx:541-587`; `server/companySearch.ts:21-27`; `server/search.ts:402-406`;
  `server/companyDiscoveryRanking.ts:185-199`; `client/src/pages/explore/UniversalSearchResults.tsx:30-42`;
  `client/src/pages/explore/companySearch.test.tsx`.
- D-064, D-501, D-503, D-490, D-498, D-153, D-437, D-434, D-200, D-085.

## Status

- SEARCH-top-employer-first: built — new-provider-19/deepseekv4.1-flash-1214 · 2680 — 2026-12-20 — branch agent/queue/search-top-employer-first — new pure orderCompanyOptions (client/src/pages/explore/companyOptionOrder.ts) wired into Explore.tsx CompanyTypeahead; red-first companyOptionOrder.test.ts and companySearch.test.tsx; Explore suites 539/539; 4 synthetic 1280/390 captures in design/goal-ui/captures/search-top-employer-first/; full gate and required CI follow the PR.
- Registered by CEO review (D-797), 2026-12-20.
