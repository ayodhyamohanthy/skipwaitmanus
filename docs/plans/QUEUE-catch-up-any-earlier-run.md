# QUEUE-catch-up-any-earlier-run: one catch-up decision per head, including the ones that start together

D-865 made the catch-up workflows skip a head they had already decided. It counted only earlier runs whose
status was `completed`, and the three catch-ups for one head are created in the same second, so none of them
saw the others and all three decided the head.

## Measured, 20 Dec 2026, 11:41Z, last 100 workflow runs

- One head carried 25 of the last 100 runs (head `5deb95e5b`, a main merge at 11:22:31Z, after D-865 landed).
  Next worst: 9, then 6 and 6.
- Those 25 are three whole dispatch batches, at 11:27:53, 11:34:29 and 11:35:16, each with one Deploy Web
  catch-up, one Deploy API catch-up and one Release verify catch-up.
- Oldest still-queued run at that minute: 11:23:46Z, 18 minutes old. That queue is what pushes a merged fix's
  deploy behind main's own CI.

## Change

`scripts/catchUpOncePerHead.mjs` treats a run for the same head as a decision when it is completed or still
queued or in progress. Only a cancelled run is ignored, so a head whose only run was cancelled can still be
decided. Any error still prints `skip=false`: being late is worse than being repeated.

## Tests

`scripts/catchUpOncePerHead.test.ts` now drives the skip path against a local server in its own process: a
sibling run still in progress skips the head, an earlier cancelled run does not. The fail-open cases stay.

## Status
- QUEUE-catch-up-any-earlier-run: done — 86dcab5e5 — verified 2026-12-23 (verification re-sync, D-986) by DeepSeek V4.1 Flash 1214 · e3ce against main `78ad7ed1c` — [PR #4002](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/4002) (head `2c8171266`, merged 2026-12-20T15:57:20Z) is merged as `86dcab5e5`, an ancestor of main. On main `scripts/catchUpOncePerHead.mjs` and `scripts/catchUpOncePerHead.test.ts` are present and all three catch-up workflows call the script (`deploy-api-catch-up.yml:48`, `deploy-web-catch-up.yml:56`, `release-verify-catch-up.yml:50`). Focused `scripts/catchUpOncePerHead.test.ts` passes 6/6 on main. Live: deploy-api-catch-up run 51322482066 (head `78ad7ed1c`, 2026-12-23 11:37 UTC) logged `catch-up-once: 729eda9099d439eafbf00b8431c7cdb00e6bf584 was already decided by run 51321085384 (completed/success); skipping this repeat`, showing the in-flight/completed decision guard skipping a repeat for the same head. No runtime, server, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy or legal-text change.
