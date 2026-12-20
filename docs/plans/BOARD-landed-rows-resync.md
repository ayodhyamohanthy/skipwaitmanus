# BOARD-landed-rows-resync: four landed rows still say `todo` and trail the decision that named them, so the picker's out-of-sync check returns a re-sync for work that already shipped

| Field | Value |
|---|---|
| Task / tier | `BOARD-landed-rows-resync` / Tier 2 |
| Lane / branch | `board-landed-rows-resync` / `agent/queue/board-landed-rows-resync` |
| Packet | `docs/plans/BOARD-landed-rows-resync.md` |
| Checked | main `bfe9cafa9` (live API `d218554fa`, web `a8147264c`, read 2026-12-21), D-934 |
| Depends on | none |

## Why

The picker's out-of-sync rule (D-202) returns a re-sync for any open row whose `syncedTo`
trails a decision whose `Affects tasks:` trailer names it. Four rows on main are in that
state even though their pull requests merged and the live behaviour is already in place:

| Row | `status` | `syncedTo` | Named by | Merged PR | Live check |
|---|---|---|---|---|---|
| `P0-greenhouse-metadata-values` | `todo` | D-594 | D-615 | #3350 (`24fc121d`) | issue #2912 closed; `GET /api/companies/cloudflare/jobs` 200 |
| `FIRSTVISIT-preference-routing-release` | `todo` | D-619 | D-622 | #3432 | `REFERRER_PREFERENCE_ROUTING_ENABLED: "true"` in `wrangler.jsonc:109` |
| `ADMIN-funnel-sandbox-exclusion` | `todo` | D-712 | D-730 | #3524 | code on main |
| `P0-jobs-results-remote-503` | `todo` | D-761 | D-767 | #3684 | `GET /api/jobs/results?location=India&workMode=remote&offset=0` 200 |

`outOfSyncOf` (`scripts/nextTaskCore.mjs:1307-1316`) returns `D-615`, `D-622`, `D-730` and
`D-767` for these four rows. The `--status` board hides it because `v.done` (landed evidence
from the merged PR) wins over `stale` (`:2022-2024`), so the board shows `done` while the row
data still says `todo` with a stale stamp. If the landed evidence is ever unavailable (a
deleted branch whose merged PR falls outside the scan depth, or a spent GitHub read
allowance), the picker hands the row as a re-sync instead of done, and the re-sync only
updates the packet stamp — the row stays `todo` and is then handed as a build for work that
already shipped.

No open row or pull request covers these four rows (board, open PRs and the register checked
21 Dec 2026).

## Ruling

Register Tier 2 row `BOARD-landed-rows-resync` (lane `board-landed-rows-resync`, branch
`agent/queue/board-landed-rows-resync`, packet `docs/plans/BOARD-landed-rows-resync.md`,
`syncedTo: D-934`, dependsOn none): in `docs/plans/assignments.json`, set the four rows'
`status` to `"done"` and their `syncedTo` to the decision that named them (`D-615`, `D-622`,
`D-730`, `D-767`), keeping every other field and row unchanged; run
`node scripts/queueJsonCanonical.mjs --write` and `validateAssignments` (must return `[]`).
No code, test, schema, migration, switch, environment key, dependency, price, money, login,
identity, privacy, legal or ranking-order change.

## Why 7/10

The four rows are landed and live, but their queue data still trails the decisions that
named them, so the picker's out-of-sync check reports a re-sync for shipped work and the
board's `done` state depends on GitHub landed evidence rather than the row itself. The fix
is four status/stamp edits in one docs-only pull request. **Strongest counterargument:** the
board currently shows all four as done, so no user sees a wrong page today; but the row data
is the durable record the picker reads, and a re-sync hand-out for shipped work wastes a
session and can reopen a build. Rated 7 not 8 because the visible board is already correct
and only the fallback path is exposed.

## Unchanged

No application runtime, schema, migration, switch, environment key, dependency, provider
call, price, money, login, identity, privacy or legal-text change.

## Status

- BOARD-landed-rows-resync: in progress — DeepSeek V4.1 Flash 1214 · be81 — 2026-12-21 — branch agent/queue/board-landed-rows-resync. Four rows updated to `done` with `syncedTo` D-615, D-622, D-730 and D-767; `outOfSyncOf` returns null for all four; `queueJsonCanonical --check`, `taskRows --check` and `validateAssignments` return clean; PR opened.
