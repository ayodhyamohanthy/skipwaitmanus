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
