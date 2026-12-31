# JOBS-source-failure-state: a successful read clears lastFailure, and failure history stops reading as current

**Registration only · 31 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-15000000000000.md) · `agent/queue/jobs-source-failure-state` · no dependencies. Implementation needs a separate assignment.

**Human:** an operator or health check reading a job source's record sees `status: verified`, a fresh `lastFetchedAt` and a `lastFailure` string from an earlier read, and reads the source as failing. Issue #7566's production read (17:55 IST, 31 Dec 2026, served `74fda109`) shows two healthy rows: `radancy jobs.intuit.com` (verified, 90 postings, fetched 11:21:56Z) with `lastFailure "passing: invalid_payload - the board reports 585 postings and this read parsed none..."` and `workday genpact` (fetched 12:00:27Z) with `lastFailure "throttled: http_error (status 429)"`. The success path never clears the field, and since JOBS-refusal-record (PR #7472) every throttled or refused attempt writes it too. Make the field answer "is this source failing now" and keep the failure history somewhere it cannot be read as the present.

## Evidence (31 Dec 2026; origin/main `c731dfe47806c5f7341a60b65b08fc6f2278b27f`; code, tests and issue #7566 read; production values quoted from the issue, not re-read here)

- **Field contract.** `drizzle/schema.ts:607-609`: `lastFailure` is "what the last failed read said - the kind, the reason and the reader's own detail, truncated to the column". `:615-623` (JOBS-refusal-record): `lastAttemptAt` and `consecutiveRefusals` are "attempt metadata, never board state"; neither touches `status`, `lastFailure`, `lastCount` or `lastFetchedAt`.
- **Success path.** `server/jobSources/catalogSyncStore.ts:774` `applyFetch`; both full read and 304 run the update at `:820-830` which sets `lastFetchedAt`, `lastCount`, `etag`, `updatedAt`, `status: statusAfterSuccessfulFetch(locked.status)`, `consecutiveNotFound: 0`, `lastAttemptAt: now`, `consecutiveRefusals: 0` — no `lastFailure: null`.
- **Failure paths.** `markFetchFailed` (`:838-870`) sets `status` failing/dead and `lastFailure` (`:860-861`, `:867-868`); `noteFetchFailure` (`:872-890`) writes `lastFailure`, `lastAttemptAt`, increments `consecutiveRefusals` while keeping status verified (`:883-887`); `reprobeDead` clears on an alive probe (`:763-765`) and writes on a failed probe (`:768-770`); `setSourceStatus` (`server/jobCatalogRoutes.ts:903-909`) writes an operator reason into `lastFailure` and does not clear it without a reason.
- **Admin readback.** `GET /api/admin/job-sources` (`server/jobCatalogRoutes.ts:450`) maps rows at `:977` with `lastFailure: row.lastFailure ?? null` beside `status` and `lastFetchedAt`, with no failure timestamp; `JobSourceRow` declares it at `:59`. No client component reads `lastFailure` (grep `client/src`: 0 hits); readers are the admin API, the database and any check using `lastFailure IS NOT NULL`.
- **Issue #7566** (open, 31 Dec 2026 12:26 UTC, unlabelled): the two production rows above; both healthy by every other signal. Its fix shape: clear `lastFailure` on a successful read and keep the last failure in its own field (e.g. `lastFailureAt` plus the text moved to `lastFailureText`, or a single `lastFailure` cleared with a separate `previousFailure`), so the field a health check reads answers "is this board failing now" and history stays readable elsewhere.
- **Tests today.** `server/jobSources/catalogSyncStore.test.ts:64,983,997` assert failure text on failing/refused rows; `server/jobCatalogRoutes.test.ts:954-985,1295-1299` assert the operator reason and admin readback; none asserts a successful read clears a prior failure or that history survives it.
- **Not covered** (31 Dec 2026; origin/main `c731dfe478`; rows, decisions, packets, open issues and open PR files/titles checked): issue #7566 has no row, packet, decision or open PR; open PR #6780 touches `server/jobSources/catalogSyncStore.ts` (place-repair path, other lines) and #7437 touches `server/jobCatalogRoutes.ts` (page-open refresh, other lines); neither names `lastFailure`.

## What to build (`owns`)

`server/jobSources/catalogSyncStore.ts`, `server/jobSources/catalogSyncStore.test.ts`, `server/jobCatalogRoutes.ts`, `server/jobCatalogRoutes.test.ts`, `drizzle/schema.ts`, the next free additive migration file under `drizzle/deploy/` if a column is added (`0197` is the next free number on main today), `server/schemaReconcile.ts`, this packet and its row file.

- **Clear the current failure on success.** In `applyFetch`'s success update (`server/jobSources/catalogSyncStore.ts:822-830`), for both a full read and a 304, set `lastFailure: null` (and clear any new failure timestamp) so a row that answered has no failure text. Keep `status`, `lastFetchedAt`, `lastCount`, `etag`, `lastAttemptAt` and `consecutiveRefusals` behaving as today.
- **Keep the history elsewhere.** Preserve the last failure text and when it happened away from the current-state field — for example additive nullable `previousFailure` (varchar 500) and `previousFailureAt`, or the existing durable activity data with the same facts — so history survives a success without being readable as the present. Any new column is nullable and additive, declared in `drizzle/schema.ts` and `server/schemaReconcile.ts`, added by the next free migration number on main with a rollback note, and lands after its migration is verified (migration lint, apply-twice CI, D-082). If no column is added, no migration is needed.
- **Current failure still reads as current.** A failing/dead row keeps its failure text; a throttled/refused attempt (`noteFetchFailure`) still records `lastFailure`, `lastAttemptAt` and `consecutiveRefusals` until the next successful read clears the current failure; `setSourceStatus`'s operator reason follows the same rule; `reprobeDead` stays consistent. No change to how reads fail, which boards are swept, throttling, backoff or dead-source rules.
- **Admin readback is unambiguous.** `GET /api/admin/job-sources` returns `lastFailure: null` on a healthy row and exposes the history/time additively (optional fields when present); the existing strict response schema and tests stay compatible; no new client UI.
- **Red-first pins** in `server/jobSources/catalogSyncStore.test.ts` and `server/jobCatalogRoutes.test.ts`: failure then successful full read clears; failure then 304 clears; refusal on a verified row then successful read clears; a still-failing row keeps its failure; cleared text and time remain readable as history; `setSourceStatus` with and without a reason; admin readback null on the healthy row. Before the change the clear-on-success assertions fail.

**Not in scope:** job eligibility predicates, readers, board admission, sweep scheduling, throttling/backoff, dead-source rules, `jobFreshnessWatchdog` thresholds, admin UI, API shape changes beyond additive optional fields, schema changes other than the additive nullable history column(s) if chosen, switch, environment key, dependency, price, money, login, identity, privacy, legal text or ranking order.

## 10/10 precheck (D-437)

- **Any operator/reader, any surface:** a healthy source's row says no current failure; a failing source still says why; history (text and time) stays readable; the admin JSON stays backward compatible.
- **Truth (D-153, D-086):** the field a check reads answers "failing now"; no invented state, no cleared history.
- **Privacy and fairness:** unchanged; no person, company, request or ranking field touched; failure text keeps its existing redaction (`redactReconcileLogText` in the sync path).
- **No new cost or risk:** no new provider, dependency, switch or spend; a migration, if any, is additive nullable with a rollback note.

## Acceptance

- Red-first pins fail before the change and pass after; `server/jobSources/catalogSyncStore.test.ts`, `server/jobCatalogRoutes.test.ts`, `pnpm check` and required CI on the exact head pass (D-082); if a column is added, migration lint and apply-twice CI pass.
- On production, the rows from issue #7566 (`radancy jobs.intuit.com`, `workday genpact`) after their next successful read report no current failure in `GET /api/admin/job-sources` (or a read-only query), with the prior text/time readable as history; a currently failing board still reports its current failure. Record the read date and served commit.
- No change to read failure rules, sweep scheduling, throttling/backoff, dead-source rules, admin UI, schema beyond the additive nullable history column(s), switch, env key, dependency, price, money, login, identity, privacy, legal text or ranking order.

## Sources

- Code on origin/main `c731dfe478`: `server/jobSources/catalogSyncStore.ts:758-772,774,820-830,838-870,872-890`; `server/jobCatalogRoutes.ts:59,450,903-909,977`; `drizzle/schema.ts:607-609,615-623`; `server/schemaReconcile.ts:1057,1653`; `server/jobSources/sync.ts:556-566`; tests `server/jobSources/catalogSyncStore.test.ts:64,983,997`, `server/jobCatalogRoutes.test.ts:954-985,1295-1299`.
- Issue #7566 (31 Dec 2026 12:26 UTC); decisions D-15000000000000, D-064, D-501, D-1099, D-153, D-086, D-437, D-434, D-200.

## Status

- JOBS-source-failure-state: todo — registered by CEO review (D-085, D-515 stand-in) on origin/main `c731dfe478`, 31 Dec 2026; packet and row only, no runtime change yet.
