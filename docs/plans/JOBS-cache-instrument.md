# JOBS-cache-instrument: the new JOBS_CACHE_LOG switch is off with no finishing row, and the facet-cache probe it exists for has no owner

**Registration only · 31 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-101000000000.md) · `agent/queue/jobs-cache-instrument` · no dependencies. Implementation needs a separate assignment.

**Human:** a session or the owner reading `docs/plans/FINAL-open-all.md` for every switch and what flips it finds a new off switch, `JOBS_CACHE_LOG`, with no row; the facet cache that should have served 23 of 24 identical reads inside its 60-second window has no row that runs the probe the switch was built for; and `.env.example` does not declare the key the Worker forwards, so `server/configContract.test.ts` is red on main.

## Evidence (31 Dec 2026; origin/main `0f0ff991d5`; code, config, rows, decisions and open pull requests read)

- **The switch.** `wrangler.jsonc:103-106`: the comment "JOBS-cache-instrument (31 Dec 2026): off. \"1\" prints one structured line per /api/jobs/results read with the facet-cache state, key, map size, pid and process uptime, for a probe that has to say why a repeated search is not served from the cache. Off because every search would print and search is the traffic." and `"JOBS_CACHE_LOG": "false"`. Read per call in `server/jobExplorerStore.ts:100-102` (`facetCacheLoggingOn`, true only for `"1"`/`"true"`), emitted by `logFacetCacheRead` (`:110-127`) and called once per results read (`:1087`) with `state` (`hit`, `miss_stale`, `miss_absent`), `key`, `sizeBefore`, `size`, `ageMs`, `ttlMs`, `pid` and `uptimeMs`; forwarded to the container at `src/worker.ts:44-46` (`CONTAINER_ENV_KEYS`).
- **Where it came from.** PR #7511 (`a876260407`, merged 31 Dec 2026 09:16Z), "jobs: instrument the facet cache, off unless JOBS_CACHE_LOG is set": the 24 samples behind the 1,046 ms p50 were one query repeated 1.2-1.5 s apart inside the cache's 60 s TTL (`JOB_EXPLORER_FACET_CACHE_TTL_MS` / `JOB_EXPLORER_FACET_CACHE_MAX`, `server/jobExplorerStore.ts:92-93`) and every one paid the full cold path — "One line per read settles which"; "**Not permanent on purpose**"; "Probe once deployed and a container restart is possible: set JOBS_CACHE_LOG=1, run the same search twice inside 60 seconds, read the two lines. No timing, no burst."
- **No finishing row and no decision.** Checked on `0f0ff991d5` across `docs/plans/rows/`, `docs/decisions/`, `docs/plans/`, the open issues and every open pull request's files and titles: no row, packet, decision, issue or open PR names `JOBS_CACHE_LOG`, `JOBS-cache-instrument` or the probe. The switch is on no deliberate-off list. PR #7520 (`fix/env-example-jobs-cache-log`, merged as `75d3968c31`) adds the `.env.example` declaration only and registers no row.
- **The config-contract red on main.** `.env.example` never declares `JOBS_CACHE_LOG` while `wrangler.jsonc` and `src/worker.ts` carry it, so `server/configContract.test.ts` fails on main from 09:16Z: "undeclared config keys (add to .env.example): JOBS_CACHE_LOG" and "worker passthrough keys missing from .env.example: JOBS_CACHE_LOG". PR #7520 declares the key with the purpose note (merged as `75d3968c31`).
- **Not covered:** no row, packet, decision, issue or open PR names the probe; `PERF-jobs-results-latency` (row 0063, done) predates the cache comment and owns no probe; `JOBS-search-scale` (done) set the 400 ms facet target and the cache; no open pull request touches `server/jobExplorerStore.ts`, `wrangler.jsonc` or `src/worker.ts` for this switch except PR #7520's `.env.example` line (merged `75d3968c31`).

## What to build (`owns`)

`server/jobExplorerStore.ts`, `src/worker.ts`, `wrangler.jsonc`, `.env.example`, `server/configContract.test.ts`, `docs/plans/JOBS-cache-instrument.md`, `docs/plans/rows/101000000000-JOBS-cache-instrument.json`.

1. **Declare the key.** Confirm `JOBS_CACHE_LOG=` is in `.env.example` with its purpose note (PR #7520's line, merged as `75d3968c31`; if it is absent, add it here) and `server/configContract.test.ts` passes.
2. **Run the probe once on production.** In a reviewed PR set `"JOBS_CACHE_LOG": "1"` in `wrangler.jsonc` vars (the deploy restarts the container), wait for the exact-release verification, run the same `/api/jobs/results` read twice inside 60 s (no timing, no burst), read the two `[jobs-cache]` lines from the production container logs (the Cloudflare dashboard is the owner's account per D-434 (3), unless a session holds a log read path), and record the two lines' `state`, `key`, `sizeBefore`, `size`, `ageMs`, `ttlMs`, `pid` and `uptimeMs` in the packet Status. Then restore `"JOBS_CACHE_LOG": "false"` in a follow-up PR (rollback).
3. **Record the verdict.** `hit`: the cache serves within its 60 s TTL. `miss_stale`: the repeats fell outside the TTL or the key carries age. `miss_absent` within one pid: the write path never stored the entry. `miss_absent` across two pids (or a changed pid between the reads): the container restarted between them. If the cache is not serving repeated reads, register the cache-fix row naming the cause the two lines show; do not fix the cache here.
4. **Retire the diagnostic.** After the verdict, remove the switch and its code: `JOBS_CACHE_LOG` from `wrangler.jsonc`, `facetCacheLoggingOn`/`logFacetCacheRead` and the call at `server/jobExplorerStore.ts:1087`, the passthrough at `src/worker.ts:46`, the `.env.example` line — comment-only removal, leaving the cache itself (TTL 60 s, max 500, keying) untouched — or record in the packet Status why it stays.

## Acceptance

- `.env.example` declares `JOBS_CACHE_LOG` (blank) with its purpose note and `server/configContract.test.ts` passes; `wrangler.jsonc` keeps `"JOBS_CACHE_LOG": "false"` except during the probe.
- The probe ran once on production on a commit containing `a876260407`: the two `[jobs-cache]` lines (`state`, `key`, `sizeBefore`, `size`, `ageMs`, `ttlMs`, `pid`, `uptimeMs`) are recorded in the packet Status and `JOBS_CACHE_LOG` is restored to `"false"`.
- The verdict is recorded; if the cache is not serving, the cache-fix row is registered naming the state the probe showed.
- The diagnostic is retired (switch, logging function, call, passthrough and `.env.example` line removed) or the reason it stays is recorded.
- No change to `/api/jobs/results` behaviour, cache semantics, response schema, filters, counts, sort or routes; no schema, migration, dependency, price, money, login, identity, privacy, legal text or ranking-order change.

**Not in scope:** `server/jobExplorerStore.ts` cache semantics (TTL, max, key) beyond the probe; `/api/jobs/*` response shape; catalog; search ranking or filters; other switches; prices; money; login; identity; privacy; legal text; schema; migration; dependency.

## Sources

- Code on origin/main `0f0ff991d5`: `wrangler.jsonc:103-106`; `server/jobExplorerStore.ts:92-93,95-127,1079,1087`; `src/worker.ts:44-46`; `.env.example`; `server/configContract.test.ts`.
- PRs: #7511 (merged `a876260407`), #7520 (merged `75d3968c31`, `.env.example` declaration only).
- Decisions: D-101000000000, D-481, D-153, D-437, D-434, D-200, D-085, D-515.

## Status

- JOBS-cache-instrument: todo — registered by CEO review (D-085, D-515 stand-in — the D-481 final-version list: a switched-off feature with no finishing row), 31 Dec 2026, origin/main `0f0ff991d5`.
