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

- Add `server/healthDbPing.ts` with `pingDb(db)`:
  - the two system variables stay a `SELECT` of `@@lower_case_table_names` and `@@max_connections` through the
    drizzle query builder (`select({ v: sql\`@@lower_case_table_names\`, maxConnections: sql\`@@max_connections\` }).from(sql\`dual\`)`
    builds `select @@lower_case_table_names, @@max_connections from dual`) — both are valid system variables;
  - the two connection counts come from MySQL's own `performance_schema.global_status` table (the table behind
    `SHOW GLOBAL STATUS`) through the query builder: a `mysqlSchema("performance_schema").table("global_status", ...)`
    and `inArray(variableName, [...])`, parameterized, with the three case forms of each name (`Threads_connected`,
    `THREADS_CONNECTED`, `threads_connected`; `Max_used_connections`, `MAX_USED_CONNECTIONS`, `max_used_connections`)
    because the table's `VARIABLE_NAME` case varies by server; shaping compares case-insensitively and keeps
    `Value` as reported (string) or `null` when absent;
  - if the status read throws, return the environment row with `threadsConnected: null` and `maxUsedConnections: null`
    so the latency sample and the public `dbRoundTripMs` still work when the optional enrichment fails; a missing
    environment row returns `undefined` as before.
- `server/_core/index.ts`: replace the inline `dbPing` body with `const row = await pingDb(d); if (row) rememberPoolFacts(row); return row ?? undefined;`
  (importing `pingDb` from `../healthDbPing`), keeping the `!d` throw and the route wiring unchanged; do the same in
  the scheduled-job `logPoolFacts` tick at `:575` (`const read = pingDb(d);`, same 3 s race and log line), so
  `[pool-facts]` prints the three numbers again.
- Do not change `server/healthRoutes.ts`, `server/poolFacts.ts`, `server/healthRoutes.test.ts`, the route body
  shape, the 30 s cache or its admin-only `dbConnections` gate; no new route, query parameter, switch,
  environment key or dependency.

## Red-first test (fails before the change)

`server/healthDbPing.test.ts`:
- Reads `server/_core/index.ts` and `server/healthDbPing.ts` and asserts neither contains `@@threads_connected`
  or `@@max_used_connections` (case-insensitive), both call sites (`dbPing` and `logPoolFacts`) route through
  `pingDb`, and `server/healthDbPing.ts` reads `performance_schema.global_status` — fails on `676326c3d1`, where
  the inline statements at `:347` and `:575` read both status variables with `@@`.
- A fake query-builder database shapes `{ v: 0, maxConnections: "151", threadsConnected: "9", maxUsedConnections: "44" }`,
  matches status variable names in mixed, upper and lower case, keeps the environment row with null counts when
  the status read throws, and returns `undefined` when the environment row is absent.
- `registerHealthRoutes` wired to `dbPing: async () => pingDb(fakeDb())` answers `/api/health/latency` 200 with a
  numeric `dbRoundTripMs`, 3 samples and no `dbConnections`.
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

## Status

- P0-health-latency-db-ping: done — c5805386a1 — DeepSeek · 9e83 — 2026-12-30 — branch agent/queue/p0-health-latency-db-ping; added `server/healthDbPing.ts` (`pingDb` reads `@@lower_case_table_names` and `@@max_connections` through the query builder from dual, and `Threads_connected` / `Max_used_connections` from `performance_schema.global_status` via parameterized `inArray`, with a failed status read returning the environment row and null counts), wired `pingDatabaseRoundTrip` and the hourly `logPoolFacts` tick at `server/_core/index.ts:605` to `pingDb(d)` (no `@@` status read remains), and pinned it in `server/healthDbPing.test.ts` (6 tests: source pins, case variants, status-failure fallback, missing env row, route returns numeric dbRoundTripMs + 3 samples); `vitest run server/healthDbPing.test.ts server/healthRoutes.test.ts` 22 passed, `tsc --noEmit` exit 0; live readback and release-verify after deploy reported with `--report` (incident #7081).
