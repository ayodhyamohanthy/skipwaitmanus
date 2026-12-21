# Job-board discovery toolkit (D-570, D-606)

Finds public job boards (Greenhouse, Ashby, Lever, Workable) that companies' own sites, search engines or the
Common Crawl index name, proves each one with the repo's own `createBoardProof` (D-424 (3)), and turns the proven ones
into entries of `server/jobsIndexSeedBoards.ts`. The hourly sweep then admits those companies, and the hourly catalog
sync reads their jobs from the boards' free public feeds.

**Rules (D-570, D-452 (4), D-469, D-501).** Public facts only. A raw discovered list never enters the repository: only
entries whose board passed the proof, re-run with the sweep's polite reader before landing. Workday, SmartRecruiters,
Rippling, LinkedIn, Indeed, Naukri, Glassdoor and other aggregators stay unread. Never get past a site's blocking (no
stealth or enhanced proxies). Paid credits only from accounts the owner provides, one account at a time, never past
the balance, never a card charge (D-204).

All working files go to `.discovery/` at the repo root (git-ignored), or to `$DISCOVERY_DIR`. Create it first:
`mkdir -p .discovery`. The Python scripts use only the standard library; run them with `python3 -I`. The `.mts`
scripts run with `pnpm exec tsx` from the repo root.

## Sources

| Script | Source | Cost | Output |
|---|---|---|---|
| `cc_raw.py` | Common Crawl raw index files: downloads `cluster.idx` once, then range-reads only the CDX blocks of the board hosts from `data.commoncrawl.org` (works when the index server is overloaded; set `CRAWL` for a newer crawl) | free | `cc-boards.jsonl` (host, token) |
| `cc_fetch.py` | Common Crawl URL index (`CC-MAIN-2026-51`; update `IDX` for a newer crawl from `https://index.commoncrawl.org/collinfo.json`) | free, one request at a time | `cc-boards.jsonl` (host, token) |
| `collect.py` + `build.py` | Wikidata companies with an official website (CC0) | free | `wd/*.json`, `companies.json` |
| `pipeline.py` | Firecrawl map + crawl of each company's own careers pages (robots.txt respected) | Firecrawl credits | `results.jsonl` |
| `pass2.py` | Firecrawl scrape of careers pages the crawl missed | Firecrawl credits | `results2.jsonl` |
| `pass3.py` | Firecrawl search restricted to board hosts | Firecrawl credits | `results3.jsonl` |
| `ctx_companies.py`, `ctx_boards.py` | context.dev company index and board-host search | context.dev credits | `ctx-companies.jsonl`, `ctx-boards.jsonl` |
| `exa_run.py` | Exa search restricted to board hosts (`CAP` = dollar stop) | Exa credits | `exa-results.jsonl` |

Keys are network secrets on the cloud environment (`api.firecrawl.dev`, `api.context.dev`, `api.exa.ai`); scripts
send `Authorization: Bearer proxy-injected` and the proxy adds the key. Never put a key in a file.

## Proof and entries

1. Boards that come with a company (pipeline/pass2/pass3/ctx): build `verify-in.json` (name, domain, country,
   provider, token; keep only tokens matching the company's name or domain label, or linked from its own site) and run
   `pnpm exec tsx scripts/jobs-discovery/verify.mts` -> `verify-out.jsonl`.
2. Boards that come without a company (Exa, Common Crawl): `verify_exa.mts` reads each board's own evidence, takes the
   official domain it names (website or a non-board job host) and proves it by that domain with an untrusted name.
   For Common Crawl, write the tokens in the same shape `verify_exa.mts` reads (`exa-results.jsonl` lines with a
   `boards` array of `[site, token]`; sites are `greenhouse.io`, `ashbyhq.com`, `lever.co` and `eu.lever.co` for
   `jobs.eu.lever.co` boards), or adapt its input step. Set `CONC` and `PACE_MS` to pace requests: a burst of
   Greenhouse reads answers `http_error` (429), so a paced retry of the failed rows recovers them.
3. `gen3.py` writes `seed-boards-body3.ts`: one entry per proven board with open jobs, most jobs first, skipping
   companies already listed, aggregators, staffing firms, test boards, shared hosts and boards over 1,500 jobs. Set
   `EXTRA_SEED` to a seed file whose names and domains are skipped too (for example the earlier batch's branch while
   building ahead of it).
4. Append the entries to `server/jobsIndexSeedBoards.ts`, run `pnpm exec tsx scripts/jobs-discovery/polite.mts` (the
   sweep's own polite reader over every recorded board) and drop any entry that is not listed through its recorded
   board. Record the totals in `docs/plans/JOBS-engine.md` and land through the batch's queue row.

The sandbox reaches the board APIs through the agent proxy; `verify.mts`, `verify_exa.mts` and `polite.mts` use a
proxy-aware fetch for that reason (the production guarded fetch resolves DNS itself). Allowed hosts needed:
`boards-api.greenhouse.io`, `api.ashbyhq.com`, `jobs.ashbyhq.com`, `api.lever.co`, `jobs.lever.co`,
`api.eu.lever.co`, `jobs.eu.lever.co`, and for Common Crawl `index.commoncrawl.org` and `data.commoncrawl.org`.
