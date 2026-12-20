# SEARCH-tech-word-place-alias: "rust developer", "spring boot developer", "seo manager", "crm developer", "sre engineer", "sql dba" and "mba intern" are split into a place (El Cerrito, Spring, Séguéla, Catarman, Sucre, Duba, Mombasa) and a role word, answering 0 jobs on /jobs and the wrong role's jobs in the one search box

| Field | Value |
|---|---|
| Task / tier | `SEARCH-tech-word-place-alias` / Tier 2 |
| Lane / branch | `search-tech-word-place-alias` / `agent/queue/search-tech-word-place-alias` |
| Packet | `docs/plans/SEARCH-tech-word-place-alias.md` |
| Checked | main `980df56a9` (live API `d218554fa`, web `1210a3618`, read 2026-12-21), D-931 |
| Depends on | none (shares `server/locationSearch.ts` and its tests with the open search rows) |

## Why

D-503 (owner): SkipWait is a global job-search engine. "rust developer", "spring boot
developer", "seo manager", "crm developer", "sre engineer", "sql dba", "mba intern",
"sap analyst", "git engineer", "jira developer", "sdk engineer" and "phd intern" are
everyday job-title searches. The leading and trailing place splitters
(`splitLeadingLocation` and `splitTrailingLocation`, `server/locationSearch.ts:331-399`,
D-815) ask the gazetteer for an exact match, and the bundled gazetteer holds tech-skill
and role words as exact place aliases:

- `rust` → El Cerrito, US (city, alias `Rust`);
- `spring` → Spring, US (city, id 4733624);
- `unity` → Unity, SS (region, id 408650);
- `julia` → Plovdiv, BG (city, alias `Julia`);
- `perl` → Pearl, US (city, alias `Perl`);
- `crystal` → Crystal, US (city, id 5023571);
- `sap` → San Pedro Sula, HN (city, alias `SAP`);
- `ada` → Adana, TR / Ada, US (city, alias `ADA`/`Ada`);
- `zig` → Ziguinchor, SN (city, alias `ZIG`);
- `nim` → Niamey, NE / Nîmes, FR (city, alias `NIM`/`Nim`);
- `pascal` → Salah Bey, DZ (city, alias `Pascal`);
- `erlang` → Erlang, CN (city, id 8417602);
- `basic` → Henderson, US (city, alias `Basic`);
- `git` → Geita, TZ (city, alias `GIT`);
- `sql` → San Carlos, US (city, alias `SQL`);
- `dbt` → Debre Tabor, ET (city, alias `DBT`);
- `rest` → Rasht, IR (city, alias `REST`);
- `bun` → Buenaventura, CO / Boone, US (city, alias `BUN`);
- `cordova` → Córdoba, ES/AR / Cordova, US (city, alias `Cordova`);
- `jira` → Zira, IN (city, alias `jira`);
- `salt` → As Salţ, JO / Salt, ES (city, alias `Salt`);
- `suse` → Shūsh, IR / Shusha, AZ (city, alias `SUSE`);
- `css` → Cassilândia, BR (city, alias `CSS`);
- `sdk` → Sandakan, MY (city, alias `SDK`);
- `gui` → Güiria, VE (city, alias `GUI`);
- `seo` → Séguéla, CI (city, alias `SEO`);
- `crm` → Catarman, PH (city, alias `CRM`);
- `sre` → Sucre, BO (city, alias `SRE`);
- `dba` → Duba, SA (city, alias `DBA`);
- `mba` → Mombasa, KE (city, alias `MBA`);
- `svn` → Slovenia, SI (country, alias `SVN`);
- `cpa` → Harper, LR (city, alias `CPA`);
- `sem` → Selma, US (city, alias `SEM`);
- `swe` → Sweden, SE (country, alias `SWE`);
- `bsa` → Bosaso, SO (city, alias `BSA`);
- `phd` → New Philadelphia, US (city, alias `PHD`);
- `mca` → Macenta, GN (city, alias `MCA`);
- `bca` → Baracoa, CU (city, alias `BCA`);
- `cna` → Cananea, MX (city, alias `CNA`);
- `bsn` → Bossangoa, CF (city, alias `BSN`);
- `slp` → San Luis Potosí, MX (city, alias `SLP`);
- `ceo` → Cela, AO (city, alias `CEO`);
- `cfo` → Confresa, BR (city, alias `CFO`);
- `coo` → Kos, GR / Cotonou, BJ (city, alias `COO`);
- `cio` → Concepción, PY (city, alias `CIO`);
- `cpo` → Copiapó, CL (city, alias `CPO`);
- `cdo` → Cradock, ZA (city, alias `CDO`);
- `svp` → Cuíto, AO (city, alias `SVP`);
- `avp` → Scranton / Wilkes-Barre, US (city, alias `AVP`).

`COMMON_WORD_PLACE_ALIASES` (`server/locationSearch.ts:300`) guards only `media`, `center`,
`centre`, `art`, `ops`, `law`, `mobile`, `ios`, `ml` and `it` (D-829).
`SHORT_JOB_ABBREVIATION_ALIASES` (`:305`) guards only `qa`, `ai`, `hr`, `bi`, `pr`, `pm` and
`sde` (D-876); the open D-906 adds `sr` and `ba`. None of the words above is guarded, so a
leading or trailing tech word splits the query into a place and a role word.

Live on 21 Dec 2026 (main `980df56a9`, API `d218554fa`, web `1210a3618`):

| Query | `/api/jobs/results` | `/api/search` (one box) | Correct count / control |
|---|---|---|---|
| `rust developer` | `total` 0, `splitQuery: "developer"`, `splitLocation: "rust"` | `total` 11877, `locationResult: {"location":"rust","state":"none","query":"developer"}`, first `Developer Experience Program Manager` | `rust` 14; `senior rust developer` 5; `rust developer` + `location=Remote` 8, `location=United States` 7 |
| `rust engineer` | 0, `splitQuery: "engineer"`, `splitLocation: "rust"` | 11877, `locationResult: {"location":"rust","state":"none","query":"engineer"}` | `rust` 14 |
| `rust software engineer` | 0, `splitQuery: "software engineer"`, `splitLocation: "rust"` | 3644, `locationResult: {"location":"rust","state":"none","query":"software engineer"}` | `rust` 14 |
| `developer rust` | 0, `splitQuery: "developer"`, `splitLocation: "rust"` | 11877, `locationResult: {"location":"rust","state":"none","query":"developer"}` | `rust` 14 |
| `spring boot developer` | 0, `splitQuery: "boot developer"`, `splitLocation: "spring"` | 4, `locationResult: {"location":"spring","state":"none","query":"boot developer"}`, first `Senior Backend Developer - Java/Spring Boot` | `spring boot` 3 |
| `unity developer` | 0, `splitQuery: "developer"`, `splitLocation: "unity"` | 11877, `locationResult: {"location":"unity","state":"none","query":"developer"}` | `unity` 2 |
| `julia developer` | 0, `splitQuery: "developer"`, `splitLocation: "julia"` | 11877, `locationResult: {"location":"julia","state":"none","query":"developer"}` | `julia` 0 |
| `perl developer` | 0, `splitQuery: "developer"`, `splitLocation: "perl"` | 11877, `locationResult: {"location":"perl","state":"none","query":"developer"}` | `perl` 0 |
| `crystal developer` | 0, `splitQuery: "developer"`, `splitLocation: "crystal"` | 11877, `locationResult: {"location":"crystal","state":"none","query":"developer"}` | `crystal` 2; `crystal developer` + `location=United States` 1 |
| `sap consultant` | 0, `splitQuery: "consultant"`, `splitLocation: "sap"` | 416, `locationResult: {"location":"sap","state":"none","query":"consultant"}`, first `Consultant - Compliance Quality Assurance` | `sap` 18 |
| `sap analyst` | 0, `splitQuery: "analyst"`, `splitLocation: "sap"` | 901, `locationResult: {"location":"sap","state":"none","query":"analyst"}` | `sap analyst` + `location=United States` 2 (`Sr. SAP S/4HANA Materials & Logistics Configu…`) |
| `sap architect` | 0, `splitQuery: "architect"`, `splitLocation: "sap"` | 846, `locationResult: {"location":"sap","state":"none","query":"architect"}` | `sap architect` + `location=India` 1 (`SAP S/4 HANA Solution Architect`) |
| `sql developer` | 0, `splitQuery: "developer"`, `splitLocation: "sql"` | 11877, `locationResult: {"location":"sql","state":"none","query":"developer"}` | `sql` 4; `sql developer` + `location=United States` 1 |
| `sql dba` | 0, `splitQuery: "sql"`, `splitLocation: "dba"` | 4, `locationResult: {"location":"dba","state":"none","query":"sql"}`, first `BA-Credit Risk & SQL` | `dba` 2 |
| `git engineer` | 0, `splitQuery: "engineer"`, `splitLocation: "git"` | 11877, `locationResult: {"location":"git","state":"none","query":"engineer"}` | `git` 228; `git engineer` + `location=United States` 2, `location=Remote` 4 |
| `seo manager` | 0, `splitQuery: "manager"`, `splitLocation: "seo"` | 7329, `locationResult: {"location":"seo","state":"none","query":"manager"}`, first `Manager, Interchange & Network Fees` | `seo` 66; `seo manager` + `location=United States` 1 |
| `seo analyst` | 0, `splitQuery: "analyst"`, `splitLocation: "seo"` | 901, `locationResult: {"location":"seo","state":"none","query":"analyst"}` | `seo` 66 |
| `crm developer` | 0, `splitQuery: "developer"`, `splitLocation: "crm"` | 11877, `locationResult: {"location":"crm","state":"none","query":"developer"}` | `crm` 33 |
| `sre engineer` | 0, `splitQuery: "engineer"`, `splitLocation: "sre"` | 11877, `locationResult: {"location":"sre","state":"none","query":"engineer"}` | `sre` 29; `sre engineer` + `location=United States` 6, `location=Remote` 9 |
| `dba engineer` | 0, `splitQuery: "engineer"`, `splitLocation: "dba"` | 11877, `locationResult: {"location":"dba","state":"none","query":"engineer"}` | `dba` 2; `dba engineer` + `location=India` 1 |
| `mba intern` | 0, `splitQuery: "intern"`, `splitLocation: "mba"` | 837, `locationResult: {"location":"mba","state":"none","query":"intern"}`, first `Intern Program Manager (12 month contract)` | `mba` 10; `mba intern` + `location=United States` 1, `location=Remote` 1 |
| `rest api developer` | 0, `splitQuery: "api developer"`, `splitLocation: "rest"` | 36, `locationResult: {"location":"rest","state":"none","query":"api developer"}`, first `API Engineer` | `rest` 31 |
| `dbt engineer` | 0, `splitQuery: "engineer"`, `splitLocation: "dbt"` | 11877, `locationResult: {"location":"dbt","state":"none","query":"engineer"}` | `dbt` 4; `dbt engineer` + `location=India` 1, `location=United States` 2 |
| `svn developer` | 1, `splitQuery: "developer"`, `splitLocation: "svn"` | 11877, `locationResult: {"location":"svn","state":"matched","query":"developer"}`, first `Staff Software Engineer, Exchange Platform` | `svn` 0 |
| `cpa manager` | 0, `splitQuery: "manager"`, `splitLocation: "cpa"` | 7329, `locationResult: {"location":"cpa","state":"none","query":"manager"}` | `cpa` 1 |
| `sem manager` | 0, `splitQuery: "manager"`, `splitLocation: "sem"` | 7329, `locationResult: {"location":"sem","state":"none","query":"manager"}` | `sem` 42 |
| `bun developer` | 0, `splitQuery: "developer"`, `splitLocation: "bun"` | 11877, `locationResult: {"location":"bun","state":"none","query":"developer"}` | `bun` 11 |
| `cordova developer` | 0, `splitQuery: "developer"`, `splitLocation: "cordova"` | 11877, `locationResult: {"location":"cordova","state":"none","query":"developer"}` | `cordova` 0 |
| `jira developer` | 0, `splitQuery: "developer"`, `splitLocation: "jira"` | 11877, `locationResult: {"location":"jira","state":"none","query":"developer"}` | `jira` 5; `jira developer` + `location=India` 1 |
| `salt engineer` | 2, `splitQuery: "engineer"`, `splitLocation: "salt"` | 11877, `locationResult: {"location":"salt","state":"matched","query":"engineer"}`, first `Data Center Operations Engineer` | `salt` 7 |
| `suse engineer` | 0, `splitQuery: "engineer"`, `splitLocation: "suse"` | 11877, `locationResult: {"location":"suse","state":"none","query":"engineer"}` | `suse` 0 |
| `css developer` | 0, `splitQuery: "developer"`, `splitLocation: "css"` | 11877, `locationResult: {"location":"css","state":"none","query":"developer"}` | `css` 1 |
| `sdk engineer` | 0, `splitQuery: "engineer"`, `splitLocation: "sdk"` | 11877, `locationResult: {"location":"sdk","state":"none","query":"engineer"}` | `sdk` 9; `sdk engineer` + `location=United States` 4 |
| `gui developer` | 0, `splitQuery: "developer"`, `splitLocation: "gui"` | 11877, `locationResult: {"location":"gui","state":"none","query":"developer"}` | `gui` 9; `gui developer` + `location=United States` 4 |
| `swe engineer` | 105, `splitQuery: "engineer"`, `splitLocation: "swe"` | 11877, `locationResult: {"location":"swe","state":"matched","query":"engineer"}`, first `Engineering Manager` | `swe` 26; `swe engineer` + `location=United States` 1 |
| `bsa analyst` | 0, `splitQuery: "analyst"`, `splitLocation: "bsa"` | 901, `locationResult: {"location":"bsa","state":"none","query":"analyst"}` | `bsa` 3 |
| `phd intern` | 0, `splitQuery: "intern"`, `splitLocation: "phd"` | 837, `locationResult: {"location":"phd","state":"none","query":"intern"}` | `phd` 30; `phd intern` + `location=United States` 17 |
| `mca developer` | 0, `splitQuery: "developer"`, `splitLocation: "mca"` | 11877, `locationResult: {"location":"mca","state":"none","query":"developer"}` | `mca` 0 |
| `bca developer` | 0, `splitQuery: "developer"`, `splitLocation: "bca"` | 11877, `locationResult: {"location":"bca","state":"none","query":"developer"}` | `bca` 0 |
| `cna manager` | 0, `splitQuery: "manager"`, `splitLocation: "cna"` | 7329, `locationResult: {"location":"cna","state":"none","query":"manager"}` | `cna` 0 |
| `bsn manager` | 0, `splitQuery: "manager"`, `splitLocation: "bsn"` | 7329, `locationResult: {"location":"bsn","state":"none","query":"manager"}` | `bsn` 0 |
| `slp manager` | 0, `splitQuery: "manager"`, `splitLocation: "slp"` | 7329, `locationResult: {"location":"slp","state":"none","query":"manager"}` | `slp` 0 |
| `ceo analyst` | 0, `splitQuery: "analyst"`, `splitLocation: "ceo"` | 901, `locationResult: {"location":"ceo","state":"none","query":"analyst"}` | `ceo` 101 |
| `cfo analyst` | 0, `splitQuery: "analyst"`, `splitLocation: "cfo"` | 901, `locationResult: {"location":"cfo","state":"none","query":"analyst"}` | `cfo` 41 |
| `coo manager` | 0, `splitQuery: "manager"`, `splitLocation: "coo"` | 7329, `locationResult: {"location":"coo","state":"none","query":"manager"}` | `coo` 300; `coo manager` + `location=United States` 7 |
| `cio manager` | 0, `splitQuery: "manager"`, `splitLocation: "cio"` | 7329, `locationResult: {"location":"cio","state":"none","query":"manager"}` | `cio` 0 |
| `cpo manager` | 0, `splitQuery: "manager"`, `splitLocation: "cpo"` | 7329, `locationResult: {"location":"cpo","state":"none","query":"manager"}` | `cpo` 35 |
| `cdo analyst` | 0, `splitQuery: "analyst"`, `splitLocation: "cdo"` | 901, `locationResult: {"location":"cdo","state":"none","query":"analyst"}` | `cdo` 1 |
| `svp analyst` | 0, `splitQuery: "analyst"`, `splitLocation: "svp"` | 901, `locationResult: {"location":"svp","state":"none","query":"analyst"}` | `svp` 10 |
| `avp analyst` | 0, `splitQuery: "analyst"`, `splitLocation: "avp"` | 901, `locationResult: {"location":"avp","state":"none","query":"analyst"}` | `avp` 14 |

Rendered signed-out, `/jobs?q=rust%20developer`, `/jobs?q=seo%20manager`, `/jobs?q=crm%20developer`,
`/jobs?q=sre%20engineer`, `/jobs?q=sql%20dba` and `/jobs?q=mba%20intern` show "0 jobs match this
search. No jobs match this search."; `/jobs?q=swe%20engineer` shows 105 Sweden jobs and
`/jobs?q=salt%20engineer` 2 Salt, Spain jobs.

Controls that already work: `rust` alone 14, `senior rust developer` 5, `spring boot` 3,
`sap` 18, `sql` 4, `git` 228, `seo` 66, `crm` 33, `sre` 29, `dba` 2, `mba` 10, `rest` 31,
`dbt` 4, `jira` 5, `salt` 7, `sdk` 9, `gui` 9, `swe` 26, `bsa` 3, `phd` 30, `ceo` 101,
`cfo` 41, `coo` 300, `cpo` 35, `svp` 10, `avp` 14, `cpa` 1, `sem` 42, `bun` 11, `css` 1,
`crystal` 2, `spring` 26, `ada` 70, `pascal` 1, `basic` 1; `qa engineer` 274 and
`hr manager` 83 (D-876); `wave developer` 4 (D-868 company-first reads Wave company jobs) and
`oracle developer` 5 (D-868); `uk engineer` 470, `us engineer` 5526, `uae engineer` 18.

Source on main `980df56a9`:

- `server/locationSearch.ts:300` — `COMMON_WORD_PLACE_ALIASES`; `:305`
  `SHORT_JOB_ABBREVIATION_ALIASES`; `:313-322` `barePlaceQuery` (guard `:320`); `:331-372`
  `splitTrailingLocation` (guard `:362`); `:380-399` `splitLeadingLocation` (guard `:390`).
- `server/data/gazetteer.json` — the exact aliases listed above.
- `server/jobExplorerStore.ts:896-898` — calls `splitTrailingLocation` and
  `splitLeadingLocation`; `server/search.ts:879-888` — the same two calls.
- `server/locationSearch.test.ts:515,560` — D-876's abbreviation tests.

No open row or pull request covers these words: `SEARCH-common-word-place-split` (D-829)
guards `media`, `center`, `centre`, `art`, `ops`, `law`, `mobile`, `ios`, `ml`, `it`;
`SEARCH-abbreviation-place-alias` (D-876) guards `qa`, `ai`, `hr`, `bi`, `pr`, `pm`, `sde`;
`SEARCH-abbreviation-place-alias-more` (D-906, open PR #4047) adds `sr` and `ba`;
`SEARCH-role-company-place-alias` (D-868) reads role + company queries as the company when
the name is a place alias (Wave, Oracle); `SEARCH-tech-skill-queries` (D-775) covers
C++/C#/.NET/Node.js/Next.js/React.js/Vue.js; `JOBS-short-role-word-substring` (D-880, open
PR #3993) covers short role words matching snippet substrings; `SEARCH-place-alias-group-split`
(D-897) covers shared place alias groups; the other open search rows cover other query shapes.

## Ruling

Register Tier 2 row `SEARCH-tech-word-place-alias` (lane `search-tech-word-place-alias`,
branch `agent/queue/search-tech-word-place-alias`, packet
`docs/plans/SEARCH-tech-word-place-alias.md`, `syncedTo: D-931`, dependsOn none): in
`server/locationSearch.ts`, add a reviewed `TECH_WORD_PLACE_ALIASES` set with the 49 words
below and skip a leading or trailing place whose folded location is in it (exact single-word
match, so multi-word places like Spring, Texas and Salt Lake City still split) beside the
existing guards at `:320`, `:362` and `:390` (main `980df56a9`; after the change `:335`,
`:378` and `:407`), so the queries above are searched as typed:

`rust`, `spring`, `unity`, `julia`, `perl`, `crystal`, `sap`, `ada`, `zig`, `nim`, `pascal`,
`erlang`, `basic`, `git`, `sql`, `dbt`, `rest`, `bun`, `cordova`, `jira`, `salt`, `suse`,
`css`, `sdk`, `gui`, `seo`, `crm`, `sre`, `dba`, `mba`, `svn`, `cpa`, `sem`, `swe`, `bsa`,
`phd`, `mca`, `bca`, `cna`, `bsn`, `slp`, `ceo`, `cfo`, `coo`, `cio`, `cpo`, `cdo`, `svp`,
`avp`.

Keep real place splits ("rust developer in london" → `{ query: "rust developer", location:
"london" }`, "engineer in el cerrito" → place El Cerrito, "jobs in spring texas" → place
Spring Texas, "qa engineer in london", "qa engineer remote", "uk engineer", "us engineer",
"uae engineer"), the D-758/D-789/D-810/D-829/D-876/D-906 guards and every
D-756/D-762/D-778/D-793 suggestion unchanged. The two-letter abbreviations (`pe`, `vc`, `np`,
`rn`, `po`, `cs`, `sm`) stay out of this set: D-876/D-906 own the reviewed two-letter
abbreviations and the open D-880 row owns short-word substring matching on `/jobs`.

Red-first tests in `server/locationSearch.test.ts` (extend the D-876 lists at `:515` and
`:560` with the reviewed words; trailing and leading; controls "rust developer in london" →
`{ query: "rust developer", location: "london" }`, "engineer in el cerrito" → place El
Cerrito, "qa engineer", "hr manager", "uk engineer", "us engineer", "uae engineer"),
`server/jobExplorerStore.test.ts` and `server/jobExplorerRoutes.test.ts` (`q=rust developer`
answers the same catalog jobs as the same query with an explicit location and returns no
`splitQuery`/`splitLocation`; `q=spring boot developer`, `q=seo manager`, `q=crm developer`,
`q=sre engineer`, `q=sql dba` and `q=mba intern` likewise; `q=rust developer in london` still
splits London) and `server/search.test.ts` (`q=rust developer` has no `locationResult.query:
"developer"`/`location: "rust"` split and answers `kind: "job-title"` with the catalog's Rust
jobs on the fixture; `q=seo manager`, `q=crm developer`, `q=sre engineer`, `q=sql dba` and
`q=mba intern` likewise; `q=rust developer&loc=India` keeps the explicit location;
`q=rust developer in london` still splits London). Keep every existing fixture unchanged.

## Why 8/10

"rust developer", "spring boot developer", "seo manager", "crm developer", "sre engineer",
"sql dba", "mba intern", "sap analyst", "git engineer", "jira developer", "sdk engineer" and
"phd intern" are everyday job-title searches; the catalog holds 8 remote Rust developer, 3
Spring Boot, 66 SEO, 33 CRM, 29 SRE, 2 DBA, 10 MBA, 18 SAP, 4 SQL, 228 Git, 5 Jira, 9 SDK and
30 PhD jobs, yet `/jobs` answers 0 (or 1-2 wrong-place jobs) and the one search box answers
the whole role's jobs (11,877 engineers/developers, 7,329 managers, 901 analysts) with the
skill silently dropped. **Strongest counterargument:** several words are niche languages
(`zig`, `nim`, `erlang`, `julia`, `perl`, `crystal`, `ada`, `pascal`, `basic`) with 0-2
catalog jobs, and a broad guard touches every search path; but the fix is one reviewed set
checked in the existing three guards, the common words (`rust`, `spring`, `sap`, `sql`, `git`,
`seo`, `crm`, `sre`, `dba`, `mba`, `jira`, `sdk`, `swe`, `phd`, `ceo`/`cfo`/`coo`) carry real
jobs, and returning 11,877 unrelated jobs for "rust developer" is a truth failure (D-153) that
also breaks alerts and counts. Rated 8 not 9 because the catalog holds few jobs for several
niche languages and the two-letter abbreviations stay with D-876/D-906 and D-880.

## Unchanged

No schema, migration, switch, environment key, dependency, provider, price, money, login,
identity, privacy, legal-text or ranking-order change; the `/api/locations` typeahead stays
as today (a person typing a place still gets El Cerrito, Spring, Séguéla and the rest).

## Status

- SEARCH-tech-word-place-alias: in progress — DeepSeek V4.1 Flash 1214 · 9d55 — 2026-12-21 — branch agent/queue/search-tech-word-place-alias. Guard and red-first tests implemented; focused 1565 tests pass; `pnpm check`, token audit, migration lint, deploy triggers and `pnpm build` green; full vitest 28,120 passed with the 3 known macOS temp-path script failures and 2 flaky tests that pass in isolation; PR opened.
