# GATE-dispatch: a starved release gate asks for its own measurement

**Registration only · 25 Dec 2026 · `done` · Tier 2 · P1.** [D-1246](../decisions/D-1246.md) · `scripts/require-green-release.mjs` · landed as PR #5414.

The release gate could refuse a deploy with nothing wrong with the code: the classifier lightens a documentation-only push or merge, so no run inside the gate's window executed the suites, and the refusal read `unmeasured:`. The way out was a person reading the log and dispatching CI by hand.

## What it does

`requestMeasurement` in `scripts/require-green-release.mjs`:

- runs only on a refusal whose reason starts `unmeasured:`, and only from the waiting gate - not `--once`, not `--recovery`;
- dispatches `ci.yml` on `main` once, with a 20 s timeout and no retry;
- appends one line to the refusal saying which tip it measured, that a dispatch cannot measure an older sha, and that the next catch-up releases that tip once the suite has run.

## What it refuses

`MEASURE_WINDOW_MS = 30 * 60_000`. A `workflow_dispatch` run of `ci.yml` on `main` created inside the window makes the gate refuse a second dispatch and name the earlier run's id, time and head. A repeat means commits are repeatedly lightening the suites, which is a signal about the commits, not a no-op to retry. If the dispatch call itself throws, the refusal says the gate could not ask and to dispatch by hand.

## What it is not

Not a waiver. The run still refuses with the same verdict; what changes is that the next catch-up has a measured tip to release. It is also not a way to measure an older commit: a dispatch runs the ref's head, so the line names main's current tip and says why.

## Permissions

`actions: write` on the two `release-gate` jobs only, which the dispatch needs. Every other job keeps `actions: read`.

## First live use

25 Dec 2026, on this repository: the gate refused at `1c25565cf` (a documentation-only merge, nearest measured ancestor `187e84d17`, 11 non-documentation paths changed since, the first `.github/workflows/live-qa.yml`), dispatched a measurement of main's tip `cc9f115a0`, and the catch-up then released `cc9f115a0`. Both halves read afterwards: the API served `cc9f115a0` and the web build reported the same commit.

## Tests

`scripts/requireGreenRelease.test.ts`, 134 passing, five new: one dispatch on a starved refusal; a refusal for a second inside the window; a dispatch again once the window has passed; no dispatch in a recovery; and a failed dispatch surfacing in the refusal.
