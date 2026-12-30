# P0-health-latency-db-ping: `/api/health/latency` returns `dbRoundTripMs: null` on live since the pool-headroom-facts ping SQL reads MySQL status variables with `@@`

Registered by CEO review D-500000 (D-085, D-515 stand-in, live breakage), 30 Dec 2026, origin/main
`676326c3d1`, live API `f3933543c8e20f7b7f1e97d4d7467d6d23ab7396`. Tier 2, P0 (live breakage + title),
`syncedTo: D-500000`, `dependsOn: []`. `Fixes incident: #7081`.

**Human:** the live release cannot be verified — release-verify's check "`/api/health/latency` reaches the
database" fails with `dbRoundTripMs null` on every deploy since the pool-headroom-facts change shipped, and an
incident opens each time. The same endpoint is how the team measures database round-trip latency and pool
headroom, so both the release gate and that measurement are dead until the ping reads MySQL's status variables
the way MySQL allows.

## Evidence, 30 Dec 2026

- **Live readback (cache-busted, repeated).** `GET https://skipwait.me/api/health/latency` answers
  `200 {"ok":true,"dbRoundTripMs":null,"samplesMs":[]}` while `GET /api/health` answers 200 with
  `commitSha f3933543c8e20f7b7f1e97d4d7467d6d23ab7396` and `GET /api/health/ready` answers
  `{"ok":true,"state":"ready"}` (its product probe reads the directory and one company page). The database is
  reachable; the ping fails before a sample is recorded.
- **Last good and first bad read.** release-verify run 52691768642 at 06:10:02Z (API `6288c1db`) printed
  `PASS  /api/health/latency reaches the database — dbRoundTripMs 91`. `6288c1db` (PR #7049, 05:07:00Z) does
  not contain `9a00eaf88a` (PR #7047, 05:08:26Z); `f3933543` (PR #7052, 05:23:19Z) does. Verify run
  52693876382 at 06:26:10Z (expected web/API `f3933543`) printed
  `FAIL  /api/health/latency reaches the database — dbRoundTripMs null` (other 17 checks passed) and opened
  incident [#7081](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/7081) at 06:26:15Z.
- **The statement.** `9a00eaf88a` (`perf/pool-headroom-facts`, a715931aaf + 5ad5bf59cb + 61c07f2dfb +
  64fd62af41) changed `server/_core/index.ts:347` from `SELECT @@lower_case_table_names AS v` to
  `SELECT @@lower_case_table_names AS v, @@max_connections AS maxConnections, @@threads_connected AS threadsConnected, @@max_used_connections AS maxUsedConnections`.
  In MySQL 8.0 `max_connections` is a system variable, but `Threads_connected` and `Max_used_connections` are
  server status variables, read with `SHOW [GLOBAL] STATUS` (MySQL 8.0 Reference Manual, Server Status
  Variables). `SELECT @@threads_connected` / `SELECT @@max_used_connections` fails with
  `ERROR 1193 (HY000): Unknown system variable`.
- **The same broken SELECT is in the hourly pool-facts tick.** `server/_core/index.ts:575` (`logPoolFacts` in
  `registerScheduledJobsRoutes`) runs `SELECT @@max_connections AS maxConnections, @@threads_connected AS
  threadsConnected, @@max_used_connections AS maxUsedConnections` inside `try { ... } catch { console.warn("[pool-facts]
  unavailable reason=read_failed"); }`. It fails the same way, so the hourly `[pool-facts]` log line prints
  `unavailable reason=read_failed` instead of the ceiling, live count and peak. A repository grep for
  `@@threads_connected` / `@@max_used_connections` on `676326c3d1` returns only `server/_core/index.ts:347` and
  `:575`.
- **What the route does with the throw.** `server/healthRoutes.ts:112` wraps the three pings in
  `try { ... } catch {}`; an error leaves `samples` empty, `dbRoundTripMs` becomes `null` (`:116`) and the 30 s
  cache stores that empty snapshot (`:114`) — so repeated calls in the window also answer null.
- **Why tests missed it.** `server/healthRoutes.test.ts` mocks `deps.dbPing` (returns the shape) and never
  executes the SQL; `perf/pool-headroom-facts` recorded no live readback of `/api/health/latency`.
- **Not covered elsewhere.** No row, packet, decision or open PR names #7081 or the ping SQL (checked on
  origin/main `676326c3d1`, `docs/plans/rows/` and open PR file lists).

## What to build (`owns`)

`server/_core/index.ts`, `server/healthDbPing.ts`, `server/healthDbPing.test.ts`, this packet and its row file.

- Add `server/healthDbPing.ts` with the ping's SQL and row shaping:
  - `DB_PING_ENV_SQL = "SELECT @@lower_case_table_names AS v, @@max_connections AS maxConnections"` — system
    variables only, read with `@@` (both valid).
  - `DB_PING_STATUS_SQL = "SHOW GLOBAL STATUS WHERE Variable_name IN ('Threads_connected', 'Max_used_connections')"`
    — MySQL status variables, read the only way MySQL allows. Run it on the same `d.execute(sql.raw(...))` path
    (drizzle's mysql2 session uses `client.query` text protocol), after the environment row.
  - `pingDb(execute)` returns `{ v, maxConnections, threadsConnected, maxUsedConnections }` shaped from
    `result[0]` rows (`SHOW GLOBAL STATUS` rows carry `Variable_name` and `Value`): case-insensitive match on
    `Variable_name`, `Value` as reported (string) or `null` when absent. If the status statement throws,
    return the environment row with `threadsConnected: null` and `maxUsedConnections: null` so the latency
    sample and the public `dbRoundTripMs` still work when the optional enrichment fails.
- `server/_core/index.ts`: replace the inline `dbPing` body with `pingDb(statement => d.execute(sql.raw(statement)))`
  (importing from `../healthDbPing`), keeping the `!d` throw and the route wiring unchanged; do the same in the
  scheduled-job `logPoolFacts` tick at `:575` (same `pingDb`, same 3 s race and log line), so `[pool-facts]` prints
  the three numbers again.
- Do not change `server/healthRoutes.ts`, `server/poolFacts.ts`, `server/healthRoutes.test.ts`, the route body
  shape, the 30 s cache or its admin-only `dbConnections` gate; no new route, query parameter, switch,
  environment key or dependency.

## Red-first test (fails before the change)

`server/healthDbPing.test.ts`:
- Reads `server/_core/index.ts` and asserts it contains no `@@threads_connected` and no `@@max_used_connections`
  (case-insensitive) anywhere and that both call sites (`dbPing` and `logPoolFacts`) use `pingDb` — fails on
  `676326c3d1`, where the inline statements at `:347` and `:575` read both status variables with `@@`.
- A fake `execute` that throws `Unknown system variable` for any `@@` read of a status variable, answers the
  environment SELECT and the `SHOW GLOBAL STATUS` statement: `pingDb(fake)` returns
  `{ v: 0, maxConnections: "151", threadsConnected: "9", maxUsedConnections: "44" }`.
- `pingDb` when the status statement throws returns the environment row with null connection counts (the ping
  still records a sample); a missing environment row returns `undefined`.
- Existing `server/healthRoutes.test.ts` stays green unchanged.

## 10/10 precheck (D-437)

- **Truth (D-153):** the endpoint reports a real round-trip number again and the admin-only connection facts
  are read from MySQL's status variables; the public body is unchanged.
- **Failure paths:** a status-statement error no longer nulls the latency sample; the environment SELECT error
  still yields `dbRoundTripMs: null` as before (route test pins it).
- **Privacy (D-100 A-11):** no schema setting or connection number enters a public body; the existing route
  tests stay green.
- **Money, identity, legal:** untouched.

## Acceptance

- The red-first pins fail on `676326c3d1` and pass after the change: `npx vitest run server/healthDbPing.test.ts server/healthRoutes.test.ts --maxWorkers=1` (Node 22), `pnpm check`, required CI on the exact head (D-082).
- After landing and the Deploy API run: `curl -s https://skipwait.me/api/health/latency` answers a numeric
  `dbRoundTripMs` with `samplesMs` of length 3, and the next release-verify run passes; the workflow's
  "Release verified" step closes incident #7081 (D-409).
- Report with the live body and the passing release-verify run link; the row is marked done when the live
  readback and verify pass.

## Out of scope / unchanged

No change to `server/healthRoutes.ts`, `server/poolFacts.ts`, `server/healthRoutes.test.ts`, the route's 30 s
cache policy, the admin-only gate, any other health route, copy, price, money, schema, migration, switch,
environment key, dependency, login, identity, privacy, legal text or ranking. No existing row, hold,
dependency, ownership or branch changes.

## Read receipt

Written by D-500000 on origin/main `676326c3d1` (30 Dec 2026). Read `server/_core/index.ts`,
`server/healthRoutes.ts`, `server/healthRoutes.test.ts`, `server/poolFacts.ts`, `scripts/releaseSmokeCore.mjs`,
`scripts/release-smoke.mjs`, `.github/workflows/release-verify.yml`, `scripts/nextTaskCore.mjs`
(`releaseFixTasks`), live `/api/health`, `/api/health/ready`, `/api/health/latency`, release-verify run
52691768642 and 52693876382, and issue #7081.
