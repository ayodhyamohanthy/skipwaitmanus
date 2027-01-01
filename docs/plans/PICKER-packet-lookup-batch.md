# PICKER-packet-lookup-batch: one listing answers every packet check

| Field | Value |
|---|---|
| Task / tier | `PICKER-packet-lookup-batch` / Tier 2 |
| Lane / branch | `picker-packet-lookup-batch` / `agent/queue/picker-packet-lookup-batch` |
| Packet | `docs/plans/PICKER-packet-lookup-batch.md` |
| Checked | main `1ee103c11`, D-1056 (D-520, D-324) |
| Depends on | none |

## Why

Owner, 16 Dec 2026 (D-520): recover build speed. Measured on a complete clone of main on 22 Dec, the picker's
`validateAssignments` checks that every row's packet exists by spawning `git cat-file -e <commit>:<packet>` once per
packet: 1,456 rows, 742 distinct packets, **7.5 s of every read pass**, and a read pass happens on every claim,
every heartbeat and every status. That is most of the time a session waits before it is handed work.

## What to build (`owns`)

- **`scripts/next-task.mjs`**: `packetExistsAt` answers every packet from one `git ls-tree -r --name-only <commit>`,
  read on the first question so a run that never asks pays nothing. A listing that cannot be read falls back to the
  per-path check rather than guessing; the commit check and the export's contract are unchanged.
- **`scripts/nextTaskPacketLookup.test.ts`** (new): every packet is answered from one listing and no per-packet spawn
  happens; an unreadable listing falls back to the per-path check; a short or non-hex commit is still refused.
- **This packet**, **`docs/plans/assignments.json`**.

No other files are owned. No eligibility, ordering, decision, product, API, schema, money or settings change.

## Acceptance

- Before and after on the real repository, same result: **7.5 s → 0.13 s**, `errors=0` both times.
- `scripts/nextTaskPacketLookup.test.ts` and `scripts/nextTask.test.ts` pass; required CI green on the exact head.

## Status

- PICKER-packet-lookup-batch: review — Instinct register lane — 2026-12-22 — branch
  `agent/queue/picker-packet-lookup-batch` — measured on main `1ee103c11`: per-path `git cat-file -e` 7.5 s,
  one `git ls-tree -r` 0.0 s, end-to-end `validateAssignments` 7.5 s → 0.13 s with the same zero errors.
