# JOBS-cache-log-key-privacy: the JOBS_CACHE_LOG instrument prints the raw search words in its log line (D-481, D-160000000000)

**Registration only · 31 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-160000000000.md) · `agent/queue/jobs-cache-log-key-privacy` · no dependencies. Implementation needs a separate assignment.

**Human:** a person searches for something they would not want written in a server log — a company they are quietly leaving for, a visa or salary phrase, a personal circumstance. PR #7511's facet-cache instrument prints the cache key in plain text on every `/api/jobs/results` read when `JOBS_CACHE_LOG` is on, and the cache key is a JSON array of the search words, location and company filters. The switch is off today, but the concurrent finishing row for it (`JOBS-cache-instrument`, D-101000000000, PR #7530) plans to set `JOBS_CACHE_LOG=1` in production to run the probe — this row makes the line safe first, while keeping the probe's same-query check.

## Evidence (31 Dec 2026; origin/main `bc13018a67da0d128d4a5f453f4d497c8b06a459`; code, config, rows and open pull requests read)

- **The line and the key.** `server/jobExplorerStore.ts:1087` calls `logFacetCacheRead(cacheState, cacheKey, sizeAtLookup, facetCache.size, cached === undefined ? null : Math.round(cachedAge))`. `cacheKey` is `facetCacheKey(query)` (`:917`), and `facetCacheKey` is `JSON.stringify([query.q, query.location ?? null, query.loc ?? null, [...(query.company ?? [])].sort(), query.workMode ?? null, query.level ?? null, query.function ?? null, query.posted ?? null, query.employmentType ?? null, query.postedSalary ?? null, query.referrer ?? null, query.industry ?? null])` (`:134-140`). `logFacetCacheRead` (`:110-131`) writes `key: key.length > 240 ? `${key.slice(0, 240)}...` : key` (`:114`) into the line and prints `console.log(`[jobs-cache] ${JSON.stringify(line)}`)` (`:128`). The source comment at `:127` ("no query words beyond the cache key that was already computed") confirms the key is the query words.
- **When it prints.** `facetCacheLoggingOn()` (`server/jobExplorerStore.ts:100-103`) reads `process.env.JOBS_CACHE_LOG` per call; only `"1"` or `"true"` turns the line on. Today `wrangler.jsonc:103-106` has `"JOBS_CACHE_LOG": "false"`, forwarded at `src/worker.ts:44-46`, declared at `.env.example:89-91` (PR #7520, `75d3968c31`; "naming the state, the key" and "An instrument, not a setting anyone should leave on"). So nothing is logged on main now; the exposure starts the moment the switch is switched on.
- **It is about to be switched on.** D-101000000000 (PR #7530, open) registers `JOBS-cache-instrument`, whose packet tells the builder to "run the probe once on production (set `"JOBS_CACHE_LOG": "1"` in `wrangler.jsonc` in a reviewed PR, wait for exact-release verification, run the same `/api/jobs/results` read twice inside 60 s, read the two `[jobs-cache]` lines from the container logs ... restore `false` ...)". During that window every `/api/jobs/results` read for every user prints their search words, location and company filters into the container logs.
- **The repo's own rule bars it.** `docs/BRIEF.md:54`: "Logs/Sentry: no tokens, query strings, personal data, single-use links." `AGENTS.md:657`: "scrub tokens, query strings, personal data, credentials, and single-use links." The results route already follows that rule: `server/jobExplorerRoutes.ts:81-83` "the words are never touched" and `:91` "SQL/Zod errors can embed user input. Report a closed reason, not the raw error or request." Even the error path carries no user input.
- **Not covered.** Checked on main `bc13018a6` across `docs/plans/rows/`, `docs/plans/`, `docs/decisions/`, open issues and every open PR's files and titles: no row, packet or decision names this; PR #7525 (D-100000000000) and PR #7530 (D-101000000000) register the shifted line refs and the probe/removal row only and do not mention the key, the query words or privacy; the `JOBS-cache-instrument` packet and row repeat the line's fields without noting they carry `q`.
- **Shared-file overlap declared (D-314).** The concurrent `JOBS-cache-instrument` row (D-101000000000, PR #7530, open, not on main) also owns `server/jobExplorerStore.ts`. This row changes only `logFacetCacheRead` (and its test); if that row removes the instrument first, this row closes citing its commit; if the probe lands first, this mask must land before the switch is turned on with real traffic.

## What to build (`owns`)

`server/jobExplorerStore.ts`, `server/jobExplorerStore.test.ts`, this packet and its row file.

- **Mask the key in `logFacetCacheRead`.** Replace the plain-text `key` field with a short stable non-reversible fingerprint of the full cache key — for example `createHash("sha256").update(key, "utf8").digest("hex").slice(0, 12)` (`node:crypto`, the idiom at `server/_core/durableRateLimit.ts:54`). Drop the 240-character truncation (no longer needed). Keep `state`, `sizeBefore`, `size`, `ageMs`, `ttlMs`, `pid` and `uptimeMs` unchanged, and keep the line silent while `facetCacheLoggingOn()` is false. Correct the comment at `:127` so it says the fingerprint carries no query words.
- **Red-first tests in `server/jobExplorerStore.test.ts`** (capture `console.log` with the switch on): the logged line is valid JSON after `[jobs-cache] `, carries the fingerprint and distinct `state` values, and contains none of the query's words, location or company text; the same query read twice prints the same fingerprint; a different query prints a different fingerprint; with `JOBS_CACHE_LOG` off, nothing is logged. Check how the existing suite drives `readJobResults`/`facetCache` and reuse it.
- **Gate.** `pnpm check`; `server/jobExplorerStore.test.ts`; the full gate in `AGENTS.md` §How to ship; required CI on the exact head merged with main (D-082).

**Not in scope:** the probe, removing the switch or instrument (that is `JOBS-cache-instrument`, D-101000000000), any facet-cache read/write behaviour, switch values, `wrangler.jsonc`, `src/worker.ts`, `.env.example`, schema, migration, env key, dependency, price, money, login rule, identity, privacy-policy/legal text or ranking order.

## 10/10 precheck (D-437)

- **Privacy (the point):** with `JOBS_CACHE_LOG` on, the line identifies a cache entry by a short fingerprint only — no search word, location or company filter is written to the logs; with it off, nothing is logged.
- **Probe still works:** two reads of the same query print the same fingerprint, so the two `[jobs-cache]` lines can still be matched; `state` (`hit`|`miss_stale`|`miss_absent`), `sizeBefore`, `size`, `ageMs` and `pid` are unchanged.
- **Truth (D-153, D-068):** the change is the log key field only; no cache behaviour and no runtime response changes.
- **Empty, error, offline:** a missing/off switch logs nothing; a cache read failure takes its existing error path unchanged.

## Acceptance

- Red-first test fails on main `bc13018a6` (the line contains the query's words when the switch is on) and passes after (only the fingerprint, same query same fingerprint, different query different fingerprint, off prints nothing); `pnpm check` and the existing suite stay green; required CI on the exact head passes (D-082).
- Diff limited to `server/jobExplorerStore.ts` (`logFacetCacheRead` and its comment), `server/jobExplorerStore.test.ts`, this packet and its row file; no switch value, config, schema, migration, env key, dependency, price, money, login, identity, privacy policy/legal text or ranking-order change.

## Sources

- Code and config on origin/main `bc13018a6`: `server/jobExplorerStore.ts:95-103,110-131,134-140,917,923-924,1087`; `server/jobExplorerRoutes.ts:81-83,91`; `server/_core/durableRateLimit.ts:54`; `wrangler.jsonc:103-106`; `src/worker.ts:44-46`; `.env.example:89-91`.
- Rules: `docs/BRIEF.md:54`; `AGENTS.md:657`.
- PR #7511 (`a87626040`, the instrument); PR #7520 (`75d3968c31`, `.env.example` declaration only); PR #7525 (D-100000000000, `FLAGS-stale-line-refs-4` only); PR #7530 (D-101000000000, `JOBS-cache-instrument` + `FLAGS-stale-line-refs-4`); `server/jobExplorerStore.test.ts`.
- Decisions and rows: D-160000000000, D-481, D-153, D-437, D-434, D-200, D-085, D-515; D-101000000000 (concurrent, open), D-100000000000 (concurrent, open).

## Status

- JOBS-cache-log-key-privacy: todo — registered by CEO review (D-085, D-515 stand-in), 31 Dec 2026, origin/main `bc13018a6`, session DeepSeek V4.1 Flash · c798.
- JOBS-cache-log-key-privacy: in progress — DeepSeek · 5201 — 2026-12-31 — branch agent/queue/jobs-cache-log-key-privacy
- JOBS-cache-log-key-privacy: done — 959d7ce6dd — DeepSeek · 5201 — 2026-12-31 — branch agent/queue/jobs-cache-log-key-privacy. `logFacetCacheRead` now logs `key` as a 12-hex sha256 fingerprint of the full cache key (no query words, location or company filter; the 240-char truncation is dropped), keeping `state`, `sizeBefore`, `size`, `ageMs`, `ttlMs`, `pid`, `uptimeMs` and the off switch unchanged. Red first: the new fingerprint test failed on the raw key (`["visa sponsorship relocation","Dublin",...["acme"]...]`) and passes after; `server/jobExplorerStore.test.ts` 653/653; `pnpm check`, token audit, migration lint, deploy triggers and `pnpm build` pass; full vitest 37,422 passed with 10 failures (3 known macOS script-test env failures, `server/referrerSearch.test.ts` failing on clean main `b029f94a6e`, and 3 parallel-load flakes passing serially). Exact-head CI follows.
