# JOBS-1930-location-fragments: finish the Location filter cleanup — pipe lists, Remote-Friendly and bracket lists (issue #1930)

| Field | Value |
|---|---|
| Task / tier | `JOBS-1930-location-fragments` / Tier 2 |
| Lane / branch | `jobs-1930-location-fragments` / `agent/queue/jobs-1930-location-fragments` |
| Depends on | none (uses the existing Greenhouse location parser) |
| Tracked issue | [#1930](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/1930) |
| Checked | main `b575df0a3`, D-594 |

## Why

Issue #1930 (open; labels `bug`, `ai-tester`) expects "Every location label is a whole place name".
PR #1995 fixed the `or` fragments and PR #3318 (`JOBS-1930-location-labels`, merged `9d22b5960`, D-583)
fixed the `in`/`from` qualifier after a work-mode word. The shared parser
(`parseGreenhouseLocation`, reused by Ashby and Lever) still emits broken labels on live data.

Measured on 2026-12-18 against `https://skipwait.me` (live API `8cff43165`):

- `GET /api/jobs/results` (19,927 jobs, 444 companies) `facets.locations` has 1,345 labels, including
  `CA | New York City` (280), `CA | Seattle` (61), `(United States | Canada)` (37), `WA | New York City` (36),
  `NS Only)` (36), `Friendly (Travel-Required) | San Francisco` (28), `NY | Washington, DC` (26),
  `AU: Melbourne: (260 Burwood Rd)` (25), `AU: Sydney (45 Clarence St)` (19).
- `GET /api/companies/anthropic/jobs` (41 location facets) includes `CA | New York City`, `CA | Seattle`,
  `WA | New York City`, `NY | Washington, DC`, `CA | Washington, DC`, `Friendly (Travel-Required) | San Francisco`,
  `Friendly (Travel Required) | Canada`, `Friendly (Travel-Required) | Washington, DC`.
- The same parsed labels appear on job rows and in the public MCP `search_referrals` answer.
- A sample of 250 live jobs across offsets 0 / 500 / 5000 / 10000 / 15000 had 16 (6.4%) with at least one
  broken label.
- `GET /api/companies/xero/jobs` shows address-style labels split mid-bracket:
  `"UK: Manchester (Landmark, St Peter's Square, 1 Oxford St)"` → `["UK: Manchester (Landmark", "St Peter's Square", "1 Oxford St)"]`;
  `"UK: London Remote Worker"` → `["UK: London   Worker"]`.

Reproduced on main `ccdd7b18f` with `parseGreenhouseLocation`:

| Raw value (live board string) | Current output |
|---|---|
| `San Francisco, CA \| New York City, NY` | `["San Francisco", "CA \| New York City, NY"]` |
| `San Francisco, CA \| New York City, NY \| Seattle, WA` | `["San Francisco", "CA \| New York City", "NY \| Seattle, WA"]` |
| `Remote-Friendly (Travel Required), United States` | `["Friendly (Travel Required), United States"]` (workMode `remote`) |
| `Remote-Friendly, United States` | `["Friendly, United States"]` |
| `Victoria, Australia \| Remote-Friendly, Australia` | `["Victoria", "Australia \|  -Friendly, Australia"]` |
| `Remote-Friendly (Travel-Required) \| San Francisco, CA` | `["Friendly (Travel-Required) \| San Francisco, CA"]` |
| `Canada - (ON, AB, BC, NS Only)` | `["Canada - (ON", "AB", "BC", "NS Only)"]` |
| `United States \|` | `["United States \|"]` |
| `(United States \| Canada)` | `["(United States \| Canada)"]` |
| `UK: Manchester (Landmark, St Peter's Square, 1 Oxford St)` | `["UK: Manchester (Landmark", "St Peter's Square", "1 Oxford St)"]` |

Root cause in `server/jobSources/greenhouse.ts` (`parseGreenhouseLocation`):

1. A location list is split only on `;`, `/` and `or`; `|` (a common Ashby/Greenhouse separator,
   "San Francisco, CA | New York City, NY") is never a separator, so following places get glued to the
   state code of the previous one ("CA | New York City, NY") and a dangling `|` survives.
2. `\b(?:remote|hybrid)\b` strips `Remote` out of the hyphenated compound `Remote-Friendly`, leaving
   `-Friendly` / `Friendly` in the place text and producing `"Australia |  -Friendly, Australia"`.
3. Commas inside parentheses are split like list commas, so a bracketed region list or address becomes
   fragments ("Canada - (ON", "AB", "BC", "NS Only)"; "UK: Manchester (Landmark", "St Peter's Square").

## What to build (`owns`)

- **`server/jobSources/greenhouse.ts`** (`parseGreenhouseLocation`):
  - treat `|` as a location-list separator at top level and inside parentheses
    (`(United States | Canada)` → `["United States", "Canada"]`; `United States |` → `["United States"]`;
    `San Francisco, CA | New York City, NY` → `["San Francisco", "New York"]`;
    `San Francisco, CA | New York City, NY | Seattle, WA` → `["San Francisco", "New York", "Seattle"]`).
  - do not remove `remote`/`hybrid` inside a hyphenated compound (`Remote-Friendly`): treat a
    `Remote-Friendly` phrase (with any adjoining parenthesised qualifier such as `(Travel Required)`) as
    the work-mode phrase, set `workMode: "remote"`, and remove the whole phrase while keeping the place
    (`Remote-Friendly (Travel Required), United States` → `["United States"]`, workMode `remote`;
    `Remote-Friendly, United States` → `["United States"]`;
    `Victoria, Australia | Remote-Friendly, Australia` → `["Victoria", "Australia"]`;
    `Remote-Friendly (Travel-Required) | San Francisco, CA` → `["San Francisco"]`).
  - never split on a comma inside parentheses; treat a parenthesised region-code list after a place as a
    qualifier and drop it (`Canada - (ON, AB, BC, NS Only)` → `["Canada"]`), while keeping a single
    parenthesised place qualifier as today (`Germany (Berlin or Hybrid); Remote` → `["Germany (Berlin)"]`).
  - keep every current fixture's output unchanged (notably `Remote from the US` → `["US"]`, `Remote` →
    `["Remote"]`, `Chicago or Remote or Seattle` → the two cities, placeholders unchanged). No change to
    other sources, matching, filters, API shapes, facet computation or stored rows.
- **`server/jobSources/greenhouse.test.ts`**: red-first cases using the live strings above; assert no
  output label contains `|`, no label contains `Friendly`, and no label is a fragment of a bracketed list;
  keep every existing fixture.
- **This packet**: status line and evidence.
- **`docs/plans/assignments.json`**: row state only.

No other files are in this row. PRs must not change other sources, search ranking, filters, API shapes or
stored rows: a parser fix reaches the catalog on the next board sync of each affected company (the hourly
sweep re-reads the boards); live readback happens after the affected boards re-sync.

## 10/10 precheck (D-437)

- **Any visitor** on `/explore/<company>` or `/jobs` reads whole place names in the Location filter and on
  job rows instead of `CA | New York City`, `Friendly (Travel-Required) | San Francisco` or `NS Only)`.
- **Truth:** the parser only removes a separator, a mode phrase or a bracketed region list; it never
  guesses a place (an unknown place stays as written) and every existing fixture keeps its output.
- **No new cost or block risk:** one parser change, no provider read, sync budget or scheduler change.
- **Privacy:** only already-public job fields are touched; no person, price, legal, login, identity or
  money rule changes.

## Acceptance

- Red-first `server/jobSources/greenhouse.test.ts` and the affected job-source/route suites pass;
  `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass; required CI
  green on the exact head.
- After deploy and the affected boards' next sync, live readback of `GET https://skipwait.me/api/companies/anthropic/jobs`
  and `GET https://skipwait.me/api/jobs/results` shows no `|` labels, no `Friendly` labels and no
  bracketed fragments; issue #1930 closes only on that matching live readback (D-547). PR body carries
  `Refs #1930`, never a closing keyword.
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy or
  legal-text change.

## Sources

- Live reads 2026-12-18 (API `8cff43165`): `GET https://skipwait.me/api/jobs/results` (total 19,927; facets),
  `GET https://skipwait.me/api/companies/anthropic/jobs`, `GET https://skipwait.me/api/companies/xero/jobs`,
  `POST https://skipwait.me/api/mcp/public` `search_referrals`; `parseGreenhouseLocation` on main `ccdd7b18f`.
- `server/jobSources/greenhouse.ts` (`parseGreenhouseLocation`), `server/jobSources/greenhouse.test.ts`,
  `server/jobSources/ashby.ts`, `server/jobSources/lever.ts`, `server/jobSources/sync.ts`,
  `server/jobSources/catalogSyncStore.ts`, `shared/jobsResults.ts`.
- Issue #1930; PR #1995; PR #3318 (merge `9d22b5960`); D-583, D-547, D-153, D-424, D-432.

## Status

- JOBS-1930-location-fragments: done — d10158251 — new-provider-11/deepseek/deepseek-v4.1-flash-1214-fre · 66fb — 2026-12-18 — branch agent/queue/jobs-1930-location-fragments — parseGreenhouseLocation now treats | as a top-level and parenthesised list separator, removes the whole Remote-Friendly (with parenthesised qualifier)/Remote Worker work-mode phrase, respects commas inside parentheses, drops parenthesised region-code lists and splits pipe lists with unknown city/country pairs (Victoria, Australia | Remote-Friendly, Australia → Victoria, Australia); red-first 12 live-string cases plus invariant check (no |, Friendly, unmatched parentheses); 555 affected job-source/facet/route tests pass; pnpm check, design-token audit, migration lint, deploy triggers and build pass; exact-head CI, landing and live Anthropic/global facets readback remain pending.
