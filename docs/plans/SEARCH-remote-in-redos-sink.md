# SEARCH-remote-in-redos-sink

CodeQL alert 315 (`js/polynomial-redos`, security severity high) is open on the whitespace split inside `inPlaceRemoteQuery`, and the fix that closed the company-slug alert does not reach it.

## The alert

- Alert 315, rule `js/polynomial-redos`, security severity **high**, state **open**.
- Most recent instance: `server/jobExplorerStore.ts:911`, on `refs/heads/main` at `a18e50931`, created 2026-12-21T01:33:53Z.
- Message: "This regular expression that depends on a user-provided value may run slow on strings starting with 'remote in ' and with many repetitions of '  '."

## Why 245d5dd2c does not cover it

`245d5dd2c` is the merge of #4305 (`agent/queue/company-slug-redos`) and changes exactly two files: `shared/companies.ts` (+14/-1) and `server/companyDirectoryContract.test.ts` (+13). That is the `deriveCompanySlug` regex from the original finding. It does not touch `shared/jobsResults.ts` or `server/jobExplorerStore.ts`, so the sink this alert names is unchanged.

## The sink

`inPlaceRemoteQuery` in `shared/jobsResults.ts`:

```ts
const tokens = query.trim().split(/\s+/).filter(Boolean);
```

The D-915 path reads `query.q`, then `server/jobExplorerStore.ts:969` calls `inPlaceRemoteQuery(query.q)` and `server/search.ts:1069` and `:1102` call it with a plain `query: string`.

## What bounds it today, and what that does not settle

The jobs-results path bounds `q` before the call: `jobsResultsQuerySchema` declares `q: z.string().trim().max(SEARCH_QUERY_MAX)` (`shared/jobsResults.ts:116`) and `SEARCH_QUERY_MAX = 200` (`shared/search.ts:17`). At 200 characters the polynomial blow-up is negligible, which is why this is low practical risk rather than an outage waiting to happen.

It does not answer the alert, because the bound lives in the caller's schema rather than in the function that runs the regex, and because `server/search.ts` passes a plain string. Unmeasured: whether every caller of `search.ts` bounds its input. That is the reason to move the bound, not to dismiss.

## The fix

Bound the input inside `inPlaceRemoteQuery` before the split, so the guarantee travels with the function:

- slice or reject anything longer than `SEARCH_QUERY_MAX` before `trim().split(/\s+/)`, and keep the existing short-circuit (`tokens.length < 3` returns null) doing the rest;
- do not change the parsing behaviour for any query at or under the cap: same tokens, same `{ place, query }`, same null cases.

## The test

A pathological-shape test in `shared/jobsResults.test.ts`: a query starting `"remote in "` followed by many doubled spaces (well past `SEARCH_QUERY_MAX`), asserting it returns `null` (or the same shape the capped parse produces) **and** finishes fast enough to be a bound rather than a timeout. The shape is the one the alert names, so the test fails before the fix and passes after it.

## Baseline for the `code_scanning` rule

Read 26 Dec 2026 14:00 IST with `GET /repos/{owner}/{repo}/code-scanning/alerts?state=open`, paged at 100: **148 open**, split **12 critical / 122 high / 14 medium** (by `rule.security_severity_level`; by rule severity, 32 error / 116 warning). Unchanged from the 25 Dec 13:56 reading, which is what a diff-scoped merge rule should do: it blocks new alerts, it does not clear the backlog.

The threshold is not in scope here, and neither is whether CodeQL is required.

## Correction (26 Dec 2026)

The alert's line 911 is the D-957 phrase regex, not the split: on the instance commit `a18e50931`,
`server/jobExplorerStore.ts:911` is `const inRemote = /^remote\s+in\s+(.+)$/i.exec(candidate.location)`
(the same regex sits at line 998 on `1a5c0ba0b7`), with an identical copy at `server/search.ts:1077`.
The bound added to `inPlaceRemoteQuery` by PR #5765 is kept, and the flagged regex is replaced by the
linear `remoteInPlace` helper in `shared/jobsResults.ts` (same phrase results, whitespace-only tail
null); alert 315 closes on that follow-up merge.
