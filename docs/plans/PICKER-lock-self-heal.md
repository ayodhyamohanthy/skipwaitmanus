# PICKER-lock-self-heal: a killed session must not lock its clone forever

Status: landed 20 Dec 2026. Row `PICKER-lock-self-heal`. Supersedes one behaviour of packet
`PICKER-common-dir-lock` step 4 (landed as #1764): a malformed run-lock record used to be treated as a live
holder at any age, which is fail-closed by design and correct as a safety property, but it has one failure
mode a person has to fix by hand - a session killed mid-write leaves a half-written lock, every later session
in that clone reads WAIT, and nothing in the machine can clear it. He reported it twice on 20 Dec 2026, with
288 todo rows waiting behind it.

## What changed

- A malformed or unreadable lock record is still a live holder **while it is fresh**. Past
  `RUN_LOCK_TAKEOVER_MS` (30 minutes) from the file's own mtime it is treated as a killed session's partial
  write and taken over.
- A live pid whose lock carries a missing, unparseable or future-dated `startedAt` is aged from the file's
  mtime instead of being trusted forever, so clock skew cannot pin a clone either.
- The WAIT message says the lock clears itself once it is 30 minutes old, instead of only telling a person to
  delete the file.

## What did not change

The safety property itself: a fresh malformed lock still refuses, a live pid still holds the lock, and a
holder older than the 15-minute hung bound is still taken over. Nothing deletes another session's file.

## Decision

Recorded as D-845: the no-waits rule (D-470 (3)(c), D-515) against the old fail-closed-at-any-age choice.
