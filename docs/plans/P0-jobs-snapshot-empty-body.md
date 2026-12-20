# P0-jobs-snapshot-empty-body: the default first page of the jobs catalog answers an empty body from the stored snapshot

| Field | Value |
|---|---|
| Task / tier | `P0-jobs-snapshot-empty-body` / Tier 2 |
| Lane / branch | `jobs-snapshot-empty-body` / `agent/queue/jobs-snapshot-empty-body` |
| Depends on | none |
| Tracked issue | none (measured live on 20 Dec 2026; D-019, D-443, D-153, D-437) |
| Checked | main `150afa3f5` (live API `1bdd8b3e7`, web `1bdd8b3e7`, 20 Dec 2026), D-875 |

## Why

D-019 (basics always work): the jobs catalog's first page must work at all times. D-443: every public
page is readable by agents and LLMs without our JavaScript. The default first page of
`/api/jobs/results` is the one read every visitor, crawler and agent makes, and the server-rendered
`/jobs` page reads the same URL.

Live reads, 20 Dec 2026 (live API `1bdd8b3e7`, web `1bdd8b3e7`):

| Read | Answer |
|---|---|
| `GET https://skipwait.me/api/jobs/results?offset=0` | 200, **0 bytes**, `x-edge-cache: snapshot`, `x-snapshot-stored-at: 2026-12-20T10:03:37.217Z`, `x-snapshot-age-seconds: 1216` |
| `GET .../api/jobs/results?offset=0&location=India` | 200, **0 bytes**, snapshot |
| `GET .../api/jobs/results?offset=0&location=United%20States`, `&location=United%20Kingdom` | 200, **0 bytes**, snapshot |
| `GET .../api/jobs/results?offset=50` | 200, 136,503 bytes (not snapshot-eligible) |
| `GET .../api/jobs/results?sort=relevant&offset=0` | 200, 135,674 bytes |
| `GET .../api/jobs/results?offset=0` with `Authorization: Bearer invalid` | 200, 135,674 bytes (bypasses the snapshot; the container answers) |
| `GET https://skipwait.me/jobs` | 200, 18,313 bytes, `x-skipwait-snapshot: jobs`, no "jobs match this search" text (server-rendered list, total and page links missing) |
| `/jobs` at 1280 in a headless browser | "2984 matches with other filters applied" — the client asks `?location=India&locDefault=1&offset=0`, which is not snapshot-eligible |

Source on main `150afa3f5`:

- `src/pageSnapshots.ts:80-105` — `warmPageSnapshots` stores any `response.status === 200` body without
  checking it is a valid jobs results JSON (the only check is `response.status !== 200 ||
  response.headers.has("set-cookie")` at `:94`, then `options.store.write(...)` at `:99`).
- `src/pageSnapshots.ts:63-72` — `servePageSnapshot` serves the stored body (`new Response(row.body, ...)`
  at `:71`) without a validity check.
- `shared/pageSnapshots.ts:14` — `SNAPSHOT_PATH = "/api/jobs/results"`; `:21` — `SNAPSHOT_MAX_AGE_MS = 90 *
  60_000`; `:35-37` — `snapshotKey`; `:67-70` — `snapshotUsable`.
- `src/worker.ts:166-190` — the hourly warm calls `warmPageSnapshots` with `fetchPage: url =>
  fetchContainerWithStoppedRecovery(container, new Request(url, { headers: { accept: "application/json" } }))`.
- `functions/jobs/index.ts:22-31` — `readResults` parses with `jobsResultsResponseSchema`, so an empty body
  returns null and the page falls back to the app shell.
- `server/jobExplorerRoutes.ts:35-67` — the container route always answers JSON (never an empty 200).
- `shared/pageSnapshots.test.ts:1-40` — has no empty/invalid-body case.

The hourly cron's container fetch at 10:03:37Z returned an empty 200 and the empty body was stored as the
snapshot for the no-location page and every configured country. Every default first-page request then
gets 0 bytes until the next hourly warm or the 90-minute max age.

## Steps

1. In `src/pageSnapshots.ts` `warmPageSnapshots`: validate the fetched body before storing — parse it
   with `jobsResultsResponseSchema` (or a strict non-empty `jobs` array + numeric `total` check). An empty
   or invalid body is never stored and never overwrites an existing row (`stored: false, reason: "invalid
   body"`).
2. In `src/pageSnapshots.ts` `servePageSnapshot`: reject an empty or invalid stored body and return null,
   so the request falls through to the edge cache and the container.
3. Red-first tests in `shared/pageSnapshots.test.ts`: an empty body is not stored; invalid JSON is not
   stored; a good row is not overwritten by a bad one; an empty stored row is not served; a valid row is
   still served with its age.
4. Live readback after deploy: `GET /api/jobs/results?offset=0` answers a valid JSON body with `jobs` and
   `total`; `GET /jobs` server HTML carries the jobs list and count.
5. Note for the fixer: the hourly warm at 11:03:59Z stored another empty body, so the empty 200 repeats
   on every warm tick (not a one-off). Record the body length and the rejection reason in the warm result
   (`stored: false, reason: "invalid body"` / `"empty body"`) so the `[snapshot]` log line shows it; the
   container answers the same URL with 135,674 bytes when the request carries an `Authorization` header
   (bypassing the snapshot), so the guard is the fix and the warm log is the diagnosis.

## Acceptance

- `warmPageSnapshots` never stores an empty or schema-invalid body and never overwrites a good row with a
  bad one; `servePageSnapshot` never serves an empty or invalid stored body.
- `pnpm check` and the focused Vitest file (`shared/pageSnapshots.test.ts`) pass.
- Live readback: `GET /api/jobs/results?offset=0` answers a valid jobs results JSON and `/jobs` server HTML
  carries the list and count.
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal
  or ranking-order change.

## Sources

- Live reads 20 Dec 2026 (live API `1bdd8b3e7`, web `1bdd8b3e7`): the table above.
- `src/pageSnapshots.ts:63-72,80-105`; `shared/pageSnapshots.ts:14,21,35-37,67-70`; `src/worker.ts:166-190`;
  `functions/jobs/index.ts:22-31`; `server/jobExplorerRoutes.ts:35-67`; `shared/pageSnapshots.test.ts`.
- D-019, D-443, D-153, D-437, D-434, D-200, D-085.

## Status

- P0-jobs-snapshot-empty-body: done — 1c10be5a9 — Kimi k3.1 pro · 6381 — 2026-12-21 — branch agent/queue/jobs-snapshot-empty-body. `snapshotBodyProblem` in `src/pageSnapshots.ts` now rejects a 0-byte body ("empty body") and any non-JSON or schema-invalid body ("invalid body") against `jobsResultsResponseSchema` before `warmPageSnapshots` or `storePageSnapshot` writes, so a bad warm never overwrites a good row and the warm result carries the reason for the `[snapshot]` log line; `servePageSnapshot` rejects an empty or invalid D1 or edge-cached body and returns null. Red-first tests in `shared/pageSnapshots.test.ts` (4 new cases failed, then 18/18 pass); `pnpm check`, design-token audit, migration lint, deploy-trigger check, `pnpm build` and scope check pass; full Vitest 28,361 tests: 28,285 passed, 70 skipped, 6 failed (3 known macOS script flakes `branchHygiene`/`syncClone`/`syncTidy`; 3 parallel flakes `groupPlanDelegationRoutes`, `seekerAgentOpenReferrals`, `otpLogin` that pass 51/51 and 27/27 alone); live readback after deploy remains.
