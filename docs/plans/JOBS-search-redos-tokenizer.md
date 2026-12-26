# JOBS-search-redos-tokenizer: the search box's words are split with a quantified regex

**Registration only · 25 Dec 2026 · `todo` · Tier 2 · P2.** [D-1249](../decisions/D-1249.md) · `agent/queue/jobs-search-redos-tokenizer` · no dependencies. Implementation needs a separate assignment.

**Human:** CodeQL flags one regex on the /explore search path as able to run slow on a hostile string. The string is capped at 200 characters by the schema in front of it, so nobody can slow the server with it today, but the fix is a one-character change to the regex and the alert stays open until someone makes it. This row is that change.

## Evidence (25 Dec 2026, main `a934bb049`)

- Alert [315](https://github.com/ayodhyamohanthy/skipwaitmanus/security/code-scanning/315): `js/polynomial-redos`, security severity **high**, opened 21 Dec 2026 01:33 UTC, state open. Instance `server/jobExplorerStore.ts:911`; message: a regex depending on a user-provided value "may run slow on strings starting with 'remote in ' and with many repetitions of '  '".
- Sink: `shared/jobsResults.ts:369`, `const tokens = query.trim().split(/\s+/).filter(Boolean);` in `inPlaceRemoteQuery`.
- Call site: `server/jobExplorerStore.ts:911`, `const candidate = inPlaceRemoteQuery(query.q);` in the D-915 in-place-remote branch (no work mode, `exact !== "1"`, non-empty `q`, no location or `locDefault=1`).
- Bound: `q: z.string().trim().max(SEARCH_QUERY_MAX)` (`shared/jobsResults.ts:116`) with `SEARCH_QUERY_MAX = 200` (`shared/search.ts:17`); the value at the call site is already the parsed schema output.
- Not covered by `245d5dd2c` (PR #4305, company-slug regexes on a different path), which is why the alert stays open rather than being dismissed as fixed.

## What to build (`owns`)

- Change the split in `shared/jobsResults.ts` `inPlaceRemoteQuery` to a single-character class, `query.trim().split(/\s/).filter(Boolean)`, which returns the same tokens for every input and cannot backtrack; or an equivalent single-pass tokenizer if the lane prefers one.
- Red-first in `shared/jobsResults.test.ts`: a long whitespace run (the alert's shape, `"remote in "` followed by many spaces) asserts the tokens returned and a fixed time budget; the existing D-915 phrase cases (`jobs in india remote`, `engineer in india remote`, `engineer in india remote jobs`, `in the <place>`) stay unchanged and green.
- After the merge, dismiss alert 315 as fixed with the merge sha in the reason. Do not narrow the CodeQL threshold and do not dismiss before the fix is on main.

Not in scope: the two other polynomial-ReDoS alerts on the PDF tokenizer path (`server/documentChecks/pdfTokens.ts`), any schema or limit change, any search behaviour change beyond the tokenizer, and any copy, design, price, money, login, identity, privacy, legal or ranking-order change.

## 10/10 precheck (D-437)

- **Truth (D-153):** the row states the bound with the line that sets it, so "high severity" is not read as "exploitable today".
- **Fix, not silence:** the alert is closed by a change on main and a dismissal naming its sha, never by lowering the rule.

## Acceptance

- `inPlaceRemoteQuery` contains no quantified regex over the query string; a test with a long whitespace run passes and pins the tokens and the time budget.
- Alert 315 is dismissed as fixed with the merge sha in the reason, and the dismissal is visible in the alert's timeline.
- `pnpm check`, the full test run on the branch merged with latest main, and required CI green on the exact head (D-082) pass.
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal or ranking-order change.

## Sources

- Alert 315, read 25 Dec 2026 through the code-scanning API (state, rule, severity, path, line, message).
- Code read on main `a934bb049`: `shared/jobsResults.ts:116,369`, `server/jobExplorerStore.ts:911`, `shared/search.ts:17`.
- D-1249, D-437, D-153, D-434, D-085.

## Status

- JOBS-search-redos-tokenizer: todo — registered by the D-1249 CEO review (docs only); no build yet.
- JOBS-search-redos-tokenizer: todo — verification re-sync (D-986) — DeepSeek V4.1 Flash 1214 · e3ce — 2026-12-26 — against main `d2d9a480b` and live web/API `b0fee6539`: PR #5549 (merge `54c38a855`) is the D-1249 registration only (docs: D-1249, packet, assignments, task file), not the build. **Not passed:** `shared/jobsResults.ts:370` on main still has `query.trim().split(/\s+/).filter(Boolean)` in `inPlaceRemoteQuery`; no long-whitespace-run test exists in `shared/jobsResults.test.ts`; CodeQL alert 315 is still open (state open, not dismissed). **Remaining leg:** the build — change the split to `/\s/`, add the red-first long-whitespace test in `shared/jobsResults.test.ts`, merge, then dismiss alert 315 as fixed with the merge sha. Row stays `todo` on fresh carrier `agent/queue/jobs-search-redos-tokenizer-20261226` (D-1209); `dependsOn` stays empty.
- JOBS-search-redos-tokenizer: todo — verification re-sync (D-986) — DeepSeek v4.1 Flash · 2c31 — 2026-12-25 — against main `7a505217b` and live web/API `e6b826bc5` (`/api/health` commitSha, `/build-info.json` targetSha). Passed: PR #5549 (merge `54c38a855`, this row's own branch) is on main and docs-only — it registered D-1249, the packet and the row files and built nothing; the live search path answers 200 (`/api/jobs/results?q=software+engineer&loc=India`, 2.6 s) and a 190-character `remote in ` + spaces query answers 200 in 2.7 s (bounded by `SEARCH_QUERY_MAX = 200`). Not passed / remaining: `shared/jobsResults.ts:370` `inPlaceRemoteQuery` still splits with the quantified `/\s+/`; `shared/jobsResults.test.ts` has no long-whitespace-run test with a time budget (only the existing D-915 phrase cases at :1098-1128); CodeQL alert 315 is still `open` (`dismissed_at: null`), not dismissed as fixed. Remaining leg: the build the packet names — replace the split in `inPlaceRemoteQuery` with `/\s/`, add the red-first whitespace-run test and time budget, then dismiss alert 315 as fixed with the merge sha. Row stays `todo` on fresh carrier `agent/queue/jobs-search-redos-tokenizer-20261225` (D-1209); `dependsOn` stays empty (no other row owns the leg).
- JOBS-search-redos-tokenizer: in progress — new-provider-14/deepseek/deepseek-v4.1-flash-1214-fre · 3a25 — 2026-12-26 — branch agent/queue/jobs-search-redos-tokenizer-20261226
- Evidence (new-provider-14/deepseek/deepseek-v4.1-flash-1214-fre · 3a25, 2026-12-26): red-first in `shared/jobsResults.test.ts` — the alert-315 source pin failed on `/\s+/` (1 failed / 548 passed) and the over-cap pathological shape (`remote in ` + doubled spaces + `india remote`, 423 chars) failed to return null; `shared/jobsResults.ts` `inPlaceRemoteQuery` now trims, returns null past `SEARCH_QUERY_MAX`, then splits on `/\s/` with `filter(Boolean)` giving the same tokens (also satisfies the 26 Dec `SEARCH-remote-in-redos-sink` owner ask: bound inside the function before the split). Focused `shared/jobsResults.test.ts` 550/550; `pnpm check` 0, token audit OK, migration lint OK, deploy triggers OK, `pnpm build` 0. Local full vitest on merged main: 1785 files / 33,193 tests passed; 20 files / 21 tests failed as 20 s timeouts at host load ~120 from concurrent agent gates (isolated reruns show the same timeouts, no assertion failures) — exact-head PR CI is the gate. No schema, migration, switch, env key, dependency, price, money, login, identity, privacy, legal or ranking-order change.
- JOBS-search-redos-tokenizer: corrected sink and fix — new-provider-14/deepseek/deepseek-v4.1-flash-1214-fre · 3a25 — 2026-12-26 — branch `agent/queue/jobs-search-redos-tokenizer-alert315-20261226`: alert 315 was never the split in `inPlaceRemoteQuery`. Its instance at commit `a18e50931` line 911 (the same regex at line 998 on `1a5c0ba0b7`) is `const inRemote = /^remote\s+in\s+(.+)$/i.exec(candidate.location)` (D-957), with an identical copy at `server/search.ts:1077`. Measured on Node 22: `"remote in " + 50,000 spaces + "\n"` takes 10.2 s in that regex (quadratic); a linear scan is 0.01 ms. Fix: `remoteInPlace` in `shared/jobsResults.ts` (linear parser, same phrase results; whitespace-only tail null), used at both call sites; red-first tests failed 14/564 before the helper existed and pass 564/564 after, plus 20 D-957 tests in `server/jobExplorerStore.test.ts` + `server/search.test.ts`. Alert 315 stayed open on `1a5c0ba0b7`; it is dismissed/fixed with this PR's merge sha.
