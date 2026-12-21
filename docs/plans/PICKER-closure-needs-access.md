# PICKER-closure-needs-access

**Row:** `PICKER-closure-needs-access` · **Tier:** 2 · **Lane:** `picker-closure-needs-access` · **Registered by:** D-1028

## The gap, in one sentence

A row whose **closure needs something no agent holds** - an admin session, a password, a second person's account - is
claimable by every rule the picker has, so it is handed out, worked, and then discovered to be unclosable halfway
through.

Two live examples from 21 Dec 2026, both real:

- **`P0-email-code-server`** - the code is written, the migration is live, the readback route exists, and the row
  still cannot close because closing it needs one admin session to request a code and read the row back. Every
  agent on the board is claimable-eligible for it and none of them can finish it.
- **The reviewer password** - the same shape: the work is done when someone with the credential performs the step,
  and no lane holds it.

## What to model

A **blocker kind** on the row, with the thing it needs named, so the picker can rank it as owner-held instead of
handing it out. The shape to decide in the build, roughly:

- a field on the task, e.g. `needsAccess: "admin-session" | "owner-credential" | "<named thing>"`, with a required
  reason string naming what is needed and who is expected to have it;
- the picker treats a row carrying it as **owner-held** for hand-out purposes while the access does not exist, and
  says why in its output, so the lane that reads the pick knows before it starts;
- the row still counts as open, still counts in the counts, and does not silently become invisible - the failure mode
  to avoid is a blocker that hides work rather than ranking it.

## The bar

- A test proving a row with the field is **not handed out as ordinary work**, and that the pick says what it waits
  for.
- A test proving it **is** handed out again once the field is cleared, without any other change.
- The two live examples above carry the field, and the picker's output names them as owner-held rather than leaving
  them in the claimable count.

## Not this row

Deciding *who* holds the access. That is the owner's, and the row exists so the board stops pretending every
claimable row is finishable.
