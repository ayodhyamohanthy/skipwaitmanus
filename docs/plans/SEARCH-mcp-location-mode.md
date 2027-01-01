# SEARCH-mcp-location-mode: keep location scope when sorting

**Registration only · `todo` · Tier 2 · ROADMAP · no dependencies** · [D-1158](../decisions/D-1158.md) · `agent/queue/search-mcp-location-mode`. Implementation needs its own assignment.

**Human / 10/10 target (D-437):** A seeker asking an assistant for the newest jobs in Bengaluru should be able to choose “here first” or “only here” and keep that choice on the next page. Name the scope, distinguish no local matches from an unavailable catalog, and keep real request links. This reduces [uncertainty](../PSYCHOLOGY.md) and supports L1: a relevant job can lead to a referral request. The tool sends nothing.

## What changed with one argument

Anonymous `curl` against `https://skipwait.me`, 2026-12-23 15:13:32–15:14:02 UTC. Including release reads, 15/15 responses were HTTP 200. Web `21e3717c39597fc2f2ab44c95c7e9f1b271e3372`, API `51a7c7cfa54f0594caa835afa26d2fd563016962`, catalog `asOf` 15:00:25Z.

| Read | Arguments | Observed `total` |
| --- | --- | ---: |
| `POST /api/mcp/public`, JSON-RPC `tools/call`, `search_referrals` | `{"query":"software engineer","location":"Bengaluru","offset":0}` | 3,822 in 3/3 |
| Same MCP call | Add only `"sort":"newest"` | 128 in 3/3 |
| `GET /api/jobs/results?q=software%20engineer&sort=newest&offset=0` | `&loc=Bengaluru` (rank) | 3,822 in 3/3 |
| Same GET, bracketing the middle MCP pair | `&location=Bengaluru` instead (filter) | 128 in 2/2 |

Compare totals because the first 10 job URLs match in both HTTP controls. The sample covers one title and place. User impact is unmeasured.

On `c81901947`, `server/publicMcp.ts:42–53,64–83,124–184` counts `sort` as a filter. The tool promises location-first results and advertises `newest` as the default, but supplying it sends the place as strict `location` to the catalog. The job projections also drop the server's place verdicts.

## Contract for the build

Validate optional `locationMode` as `rank` or `filter` in the strict tool arguments. Reject an invalid mode or a mode without a valid `location` before either read. With a place, return the effective `locationMode`; explicit mode wins. If neither argument is present, keep the current response and routing.

| Other arguments when a place is supplied | Mode | Job source |
| --- | --- | --- |
| No sort or narrowing filter | Omitted or `rank` | Keep universal search, including its interpretation of names, links and typos. |
| Sort only (`newest` or `relevant`) | Omitted or `rank` | Catalog with `loc` (rank). |
| Narrowing filter, with or without sort | Omitted | Catalog with `location` (legacy strict behavior, `server/publicMcp.test.ts:69–89`). |
| Narrowing filter, with or without sort | `rank` | Catalog with `loc`, preserving every other filter. |
| Any or none | `filter` | Always read the catalog with strict `location`. |

- A narrowing filter is a validated, nonempty `company`, `workMode`, `level`, `function`, `posted`, `employmentType`, `postedSalary`, `referrer` or `industry`. Neither `sort` nor `offset` counts. Use `jobsResultsQuerySchema` and the existing store with exactly one place key; never forward `locationMode`. Keep universal company, link and typo help alongside catalog jobs.
- For ranked pages request location details from universal search or use the catalog's `loc` result. Project known `locationTotal` and per-job `locationMatch` from the **same** job source, including zero and false. Never infer counts from a page, guess matches from text or substitute universal counts for catalog counts. Ranked `total` covers all places; strict `total` covers only matching jobs there.
- Preserve optional D-748 paging: 10 returned jobs per full MCP page, `nextOffset` based on jobs actually returned and the full applicable total, `null` at the end. Without `offset`, no `nextOffset`; keep catalog `total` and the plain universal answer without totals. Never manufacture missing totals or turn an error into zero matches.
- Explain the choices, defaults and counts in `tools/list` and `client/public/llms.txt` (D-153). Callers relying on sort alone for strict results must send `filter`; existing narrowing-filter calls stay strict. Update `docs/SYSTEM_MAP.md`. No changes to the store, shared queries, ranking algorithm, public read limits, grants, writes, prices or legal text.

## Proof and rollback

1. **Red first:** in `server/publicMcp.test.ts` exercise the table and `tools/list` through JSON-RPC. Assert exact catalog keys and calls, both sorts, empty normalized filters, explicit overrides, no-place compatibility and invalid input with zero reads. Cover first, later and last pages, omitted offset, known zero/false versus unknown, unavailable catalog, typo help and public fields only. Pin the matching MCP guidance in `scripts/llmsTxt.test.ts` without weakening existing checks.
2. Run `pnpm vitest run server/publicMcp.test.ts scripts/llmsTxt.test.ts`, `pnpm check`, `pnpm build` and required CI on the integrated head. No migration, switch or dependency. Roll back by reverting the adapter and corresponding documentation together.
3. **After deployment:** record exact API/web SHAs, UTC time and catalog freshness. Repeat the same three anonymous pairs and HTTP controls. **Pass target: in 3/3 pairs, both MCP totals match that pair's current ranked HTTP total.** Totals may change between pairs. If the catalog changes within a pair, report that comparison as inconclusive. Check explicit `filter` against the strict control, then verify reported modes, known local counts, `tools/list` and `/llms.txt`. Order may differ.

## Status

- SEARCH-mcp-location-mode: done — d3c7bd09d — DeepSeek V4.1 Flash 1214 · e3ce — 2026-12-23 — branch agent/queue/search-mcp-location-mode — [PR #5093](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/5093). `server/publicMcp.ts` validates optional `locationMode` (`rank` or `filter`) and rejects an invalid mode or a mode without a valid `location` before either read; with a place it returns the effective `locationMode` and follows the D-1158 table (no sort or narrowing filter keeps universal search with location details; sort alone ranks in the catalog with `loc`; a narrowing filter stays strict unless `locationMode=rank`; `filter` always reads the catalog with strict `location`), using `jobsResultsQuerySchema` with exactly one place key and never forwarding `locationMode`. Known `locationTotal` and per-job `locationMatch` are projected from the same job source, including zero and false; paging keeps 10 jobs per page, `nextOffset` from jobs actually returned and the full applicable total, `null` at the end, no `nextOffset` without `offset`, catalog `total` always, and never manufactures a missing total. Red-first `server/publicMcp.test.ts` and `scripts/llmsTxt.test.ts` pass 95/95; `pnpm check`, `pnpm build`, token audit, migration lint and deploy triggers pass. `client/public/llms.txt` and `docs/SYSTEM_MAP.md` document the choices, defaults and counts. Required CI and the post-deploy three-pair readback remain.
