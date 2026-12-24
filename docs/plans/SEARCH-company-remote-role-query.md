# SEARCH-company-remote-role-query: "stripe remote software engineer" answers 0 while "remote software engineer at stripe" answers 3

| Field | Value |
|---|---|
| Task / tier | `SEARCH-company-remote-role-query` / Tier 2 |
| Lane / branch | `search-company-remote-role-query` / `agent/queue/search-company-remote-role-query` |
| Packet | `docs/plans/SEARCH-company-remote-role-query.md` |
| Depends on | `SEARCH-company-place-jobs-query` (it edits the same parser path; after it lands, merge current main and keep both changes; shares `shared/jobsResults.ts`, `shared/jobsResults.test.ts`, `server/jobExplorerStore.ts`, `server/jobExplorerStore.test.ts`, `server/jobExplorerRoutes.test.ts`, `server/search.ts`, `server/search.test.ts` with the open search rows) |
| Tracked issue | none (measured live on 20 Dec 2026; D-503, D-783, D-795, D-833, D-966, D-870, D-153, D-437, D-434) |
| Checked | main `d9d5eb90da9d8a0d5356e5fbb7339b7af5721f92` (live API `0b9d70002959824b29621f9a4af378a26b4f3911`, web `baea85aeb889b443f9e520a532f0945d5c28643b`, 20 Dec 2026 22:19 UTC), D-971 |

## Why

A seeker who types a company, says remote, and names a role — "stripe remote software engineer",
"stripe remote engineer", "stripe remote product manager" — gets 0 jobs on `/jobs` and 0 results in the
one search box. The company-first order is the natural one, and every word is meaningful: Stripe is a
listed company, remote is a work mode, and software engineer is the role. The same words reordered
("remote software engineer at stripe") answer 3 jobs on `/jobs` and 50 in the one-box, and the same
company and role with the Remote mode chosen answer the same 3. The one-box can even answer
"stripe remote jobs" with Stripe's 724-job company card, so the seeker gets that company card rather
than a remote answer, while `/jobs` says 0 for the same words.

| Query (live 20 Dec 2026, API `0b9d7000`, web `baea85ae`) | `/api/jobs/results` | `/api/search` | Control |
|---|---|---|---|
| `q=stripe remote software engineer` | `total` 0, no split | kind `job-title`, `total` 0, 0 jobs | `/jobs` `q=stripe software engineer&workMode=remote` 3 and `q=remote software engineer at stripe` 3; one-box `q=stripe software engineer` 50 and `q=remote software engineer at stripe` 50 |
| `q=stripe remote engineer` | 0, no split | kind `job-title`, 0 | `/jobs` `q=remote engineer at stripe` 14; one-box `q=remote engineer at stripe` 157 |
| `q=stripe remote product manager` | 0, no split | kind `job-title`, 0 | `/jobs` `q=remote product manager at stripe` 21; one-box `q=remote product manager at stripe` 57 |
| `q=stripe remote jobs` | 0, `splitQuery: "stripe remote"` | kind `company-name`, 724, 20 jobs | `/jobs` `q=stripe remote` 110 and `q=remote stripe jobs` 110; the D-966 job-word fix may answer this form; it does not touch the no-job-word role form |
| `q=stripe remote` | 110, `splitQuery: "stripe"`, `splitLocation: "remote"` | kind `company-name`, 724 | `/jobs` `q=remote stripe` 110 |
| `q=stripe engineer remote` | 14, `splitQuery: "stripe engineer"`, `splitLocation: "remote"` | kind `job-title`, 157 | this is the trailing-remote control the seeker can already use |
| `q=stripe hybrid jobs` / `q=stripe onsite jobs` | 2 / 588 | kind `job-title`, 2391 / 31320 | both surfaces answer; the remote role query answers 0 |

Source on main `d9d5eb90d`:

- `shared/jobsResults.ts:313` — `placeFirstRemoteQuery("stripe remote software engineer")` reads the
  words before "remote" as the place (the candidate is `place: "stripe"`, `query: "software engineer"`).
  Both callers then confirm that candidate with the gazetteer. "stripe" is a listed company, not a known
  place, so the candidate is rejected and the raw words remain one literal title query.
- `server/jobExplorerStore.ts:826-831` — the D-833 path checks `isKnownPlaceName(candidate.place)` and
  applies the split only when the leading words are a place. The path at `:766` starts with
  `splitLeadingRemoteQuery`, which reads only a leading "remote" or remote-work phrase
  (`shared/jobsResults.ts:497`), never a company before "remote".
- `server/search.ts:955-963` — the one-box D-833 path uses the same `placeFirstRemoteQuery` and the same
  known-place confirmation, so it rejects the same candidate.
- `server/jobExplorerStore.ts:1006` — the D-783 strip path that D-966 changes only runs when a job-search
  word is removed. It can make "stripe remote jobs" split; it cannot see "stripe remote software
  engineer", which has no job-search word. The shared `readWorkModePhrase` already accepts "stripe" as
  the remaining title words for hybrid and onsite; the remote reader has no company-first counterpart.
- `server/jobExplorerStore.ts:438-483` — the existing listed-company readers (`namesListedCompany`, the
  D-843/D-870 company-search resolution) are the right evidence for the company check, not a wider
  "any word before remote is a company" rule.

Unique against the open rows: D-966 (`SEARCH-company-place-jobs-query`) handles a company beside a place
with a job-search word; D-833, D-798, D-915 and D-811 handle place-first or leading remote/hybrid/onsite
phrases and are merged; D-870's company-work phrases ("work at stripe") have no remote role. No open
row or pull request turns a company before "remote" into the Remote mode with the role kept. This row
depends on D-966 only because both edit the same remote split; it must merge current main and keep both
changes.

## What changes

1. In `shared/jobsResults.ts`, add the narrow company-first remote reading or a helper both surfaces
   can use. The caller supplies the listed-company check; do not treat every word before "remote" as a
   company, and do not route a listed company through the gazetteer as a place.
2. In `server/jobExplorerStore.ts`, when the leading words before a remote phrase name a listed company,
   read `<company> remote <role>` as the Remote work mode with the company and role preserved in the
   title query. `/jobs` must answer as `q=<company> <role>&workMode=remote`: 3 for
   `stripe remote software engineer`, 14 for `stripe remote engineer`, 21 for
   `stripe remote product manager`, and 110 for `stripe remote jobs` if D-966 has not already answered
   it. The split must report `splitWorkMode: "remote"` and a company-preserving search, not a location
   called stripe.
3. In `server/search.ts`, apply the same company-first remote check so the one-box answers 50 for
   `stripe remote software engineer`, 157 for `stripe remote engineer`, and 57 for
   `stripe remote product manager`, matching the reordered controls. `stripe remote jobs` remains the
   Stripe company card (724).
4. Red-first tests in `shared/jobsResults.test.ts`, `server/jobExplorerStore.test.ts`,
   `server/jobExplorerRoutes.test.ts`, and `server/search.test.ts`. Preserve every working split in
   the table, including `stripe remote` 110, `stripe engineer remote` 14, `remote software engineer at
   stripe` 3, `stripe software engineer&workMode=remote` 3, `remote` leading-title queries, and the
   hybrid/onsite forms. Re-measure `stripe remote jobs` after D-966 lands; if D-966 answers it, keep a
   regression test and do not change the count.
5. No schema, migration, switch, environment variable, dependency, provider, price, money, login,
   identity, privacy, legal, or ranking change. A listed-company name before "remote" changes only how
   this query is read.

## Acceptance

- Red-first tests fail on current main for the three role queries and pass after the change; the
  controls above stay unchanged.
- Required CI green on the exact head commit, and every required check named in the pull request
  (D-082, D-370). A live read after deploy shows:
  - `GET /api/jobs/results?q=stripe%20remote%20software%20engineer&offset=0` → `total` 3,
    `splitWorkMode` remote, and the same count as `q=stripe%20software%20engineer&workMode=remote`;
  - `GET /api/jobs/results?q=stripe%20remote%20engineer&offset=0` → 14;
  - `GET /api/jobs/results?q=stripe%20remote%20product%20manager&offset=0` → 21;
  - `GET /api/search?q=stripe%20remote%20software%20engineer&offset=0` → `total` 50, kind job-title;
  - `GET /api/search?q=stripe%20remote%20engineer&offset=0` → 157;
  - `GET /api/search?q=stripe%20remote%20product%20manager&offset=0` → 57.
- `pnpm check`, the design-token audit, lint, deploy migration checks, `pnpm build`, and the required
  checks pass as on the current main. Do not merge while main is red (D-082).

## Evidence

- Live reads on 20 Dec 2026, 22:19 UTC, release API `0b9d70002959824b29621f9a4af378a26b4f3911` and
  web `baea85aeb889b443f9e520a532f0945d5c28643b`:
  - `/api/jobs/results`: `?q=stripe%20remote%20software%20engineer` (0, no split),
    `?q=stripe%20remote%20engineer` (0, no split), `?q=stripe%20remote%20product%20manager` (0, no
    split), `?q=stripe%20remote%20jobs` (0, splitQuery "stripe remote"),
    `?q=stripe%20remote` (110, splitQuery "stripe", splitLocation "remote"),
    `?q=stripe%20engineer%20remote` (14), `?q=stripe%20software%20engineer&workMode=remote` (3),
    `?q=remote%20software%20engineer%20at%20stripe` (3), `?q=remote%20engineer%20at%20stripe` (14),
    `?q=remote%20product%20manager%20at%20stripe` (21),
    `?q=stripe%20hybrid%20jobs` (2), `?q=stripe%20onsite%20jobs` (588).
  - `/api/search`: `?q=stripe%20remote%20software%20engineer` (job-title 0),
    `?q=stripe%20remote%20engineer` (job-title 0),
    `?q=stripe%20remote%20product%20manager` (job-title 0),
    `?q=stripe%20software%20engineer` (job-title 50),
    `?q=remote%20software%20engineer%20at%20stripe` (job-title 50),
    `?q=remote%20engineer%20at%20stripe` (job-title 157),
    `?q=remote%20product%20manager%20at%20stripe` (job-title 57),
    `?q=stripe%20remote%20jobs` (company-name 724),
    `?q=stripe%20remote` (company-name 724).
- `shared/jobsResults.ts:277-284,313,497`; `server/jobExplorerStore.ts:438-483,766,826-831,1006`;
  `server/search.ts:955-963`.
- D-503, D-783, D-795, D-833, D-966, D-870, D-153, D-437, D-434, D-200, D-085.

## Status

- SEARCH-company-remote-role-query: done — 86054be2a — DeepSeek V4.1 Flash · 8ae5 — 2026-12-21 — branch agent/queue/search-company-remote-role-query. Built: `shared/jobsResults.ts` gains `companyFirstRemoteQuery` (`<company> remote <role>` -> company plus `<company> <role>` search text, null for bare `remote jobs` forms and no-role/no-company shapes); `server/jobExplorerStore.ts` reads a listed company before `remote` as the Remote work mode with `splitQuery` `<company> <role>` and no `splitLocation` (verified with the existing `namesListedCompanyExactly` reader inside the snapshot; explicit work mode/location and `exact=1` as typed; `stripe remote jobs` keeps the D-966 split `stripe` + `remote` and `stripe remote`/`stripe engineer remote` are unchanged); `server/search.ts` keeps the company in the one-box search text for `<company> remote <role>` only when the leading words exactly name a listed company, so `stripe remote software engineer` searches `stripe software engineer` (total 50, job-title), `stripe remote engineer` 157, `stripe remote product manager` 57, `stripe remote jobs` remains the Stripe company card. Red-first tests in `shared/jobsResults.test.ts`, `server/jobExplorerStore.test.ts`, `server/jobExplorerRoutes.test.ts` and `server/search.test.ts`; those four suites 1759/1759 pass (merged with main including D-966/D-979 changes); `pnpm check`, design-token audit, migration lint, deploy triggers and `pnpm build` pass. Required CI and live readback after deploy pending.
