# DEPLOY-rollback-outcome-truth: rollback verification asserts a state it never read (#6845, #6911)

**Registration only · 30 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-170000.md) · `agent/queue/deploy-rollback-outcome-truth` · no dependencies. Implementation needs a separate assignment.

**Human:** After a Deploy API run issues a rollback and the readiness poll times out, the run prints "Re-deploy the previous release with rollback.yml" — but production may actually be serving the newly promoted release, healthy. Followed, that guidance takes a healthy production backwards.

## Evidence (30 Dec 2026, origin/main `2a10185ad6`; incidents, runs and owner comment read)

- **#6845 (incident, created 29 Dec 2026 14:54:56Z, closed 14:57:54Z as a false negative by the owner).** Deploy API run `52541399508` on `69667b0de63e95306db9b23242f99733e139b8f3`:
  - `14:44:39Z ##[error]Release 69667b0de63e95306db9b23242f99733e139b8f3 is promoted but /explore/stripe answered 503; rolling production back to version 2a4bdc4a-a3cc-4623-aea3-4d9247716f2f`
  - `14:54:55Z ##[error]Readiness timeout after 600s attempts=28 finalHTTP=200 sha=69667b0de63e state=ready`
  - `14:54:55Z ##[error]Rollback to 2a4bdc4a-a3cc-4623-aea3-4d9247716f2f was issued but production does not answer eed519b787607a1c33bdd920c9807088e4885511; the container image may still be the new one. Re-deploy the previous release with rollback.yml`
  - The owner's closing comment: production at 20:26 IST answered `GET /api/health/ready` 200 `state: ready` `commitSha: 69667b0de…`, `/explore/stripe` 200 (0.50 s, 77,694 bytes), `/jobs` 200, `/api/companies/stripe` 200, `/build-info.json` `targetSha: 69667b0de…`; `migrate-db` logged 0 applied. Ruling: "Closing as a **false negative**. The run failed, and production is serving the release the run deployed, correctly." … "The part that is a real defect, tracked separately: The run printed **'Re-deploy the previous release with rollback.yml'** as guidance. Followed, that takes a healthy production backwards, because the run asserted a state it had not verified. That belongs in its own row about the incident message, not here. Also noted there: the readiness probe read 200 on its final attempt (`finalHTTP=200 sha=69667b0de state=ready`) and still timed out after 600 s over 28 attempts, so the timeout is not measuring what it claims to."
- **#6911 (incident, created 29 Dec 2026 19:20:42Z, closed 19:43:51Z when the next deploy succeeded at `5c81dcb211816d85a47c1ff5c8d363e856a7d4fd`, run `52596552534`) is the same chain.** Deploy API run `52590641181` on `e7f576759b28caf147235d9c57e721cbe34d68a5`:
  - `19:10:26Z ##[error]Release e7f576759b28caf147235d9c57e721cbe34d68a5 is promoted but /explore/stripe answered 503; rolling production back to version d1d73c6e-a36c-43d0-8375-945789158fc8`
  - `19:20:41Z ##[error]Readiness timeout after 600s attempts=37 finalHTTP=200 sha=e7f576759b28 state=ready`
  - `19:20:41Z ##[error]Rollback to d1d73c6e-a36c-43d0-8375-945789158fc8 was issued but production does not answer 9f363c82d87e5fb50e0b44756c71d6031a00e98b; the container image may still be the new one. Re-deploy the previous release with rollback.yml`
- **Code, origin/main `2a10185ad6`.**
  - `scripts/deploy-cloudflare-gated.sh` `rollback_to_current()` (`:128-142`): re-states `"${current}@100%"` (`:131`), polls `poll_cloudflare_readiness "$READY_URL" "$before_sha"` with `ROLLBACK_TIMEOUT_SECONDS:-600` (`:136`), then on timeout prints `Rollback to $current was issued but production does not answer $before_sha; the container image may still be the new one. Re-deploy the previous release with rollback.yml` (`:140`) and exits 1 — without reading what production actually answers. Called at `:169`, `:175`, `:235`, `:240`. The comment at `:101-110` records that a versions rollback cannot move a container image (DEPLOY-container-image-needs-deploy; only `deploy` moves containers), which is why production kept answering `EXPECTED_SHA` on both runs.
  - `scripts/poll-cloudflare-readiness.sh` `poll_cloudflare_readiness` (`:5-48`): returns 0 only when `status == 200 && sha == expected && state == ready` (`:33`); the timeout line (`:47`) is `Readiness timeout after ${timeout}s attempts=$attempt finalHTTP=$last_status sha=${last_sha:0:12} state=$last_state` — it never names the expected sha, so HTTP 200 `state: ready` on another sha reads as a readiness failure.
- **Tests today.** `scripts/deployContainerImagePath.test.ts` executes the real gated script with stubbed `wrangler` and `curl` (including a `fail` scenario); `scripts/deployGatedProductProbe.test.ts:50-58` pins the rollback function's first lines and `exit 1`; `scripts/poll-cloudflare-readiness.test.sh` checks exit codes only and discards output. No test asserts what the timeout or rollback messages say or that a state is read after the rollback poll.
- **Not covered** (30 Dec 2026, origin/main `2a10185ad6`; `docs/plans/rows/`, `docs/decisions/` and open pull requests' changed files checked): no row, packet, decision or open PR names #6845, #6911, `rollback_to_current`, "production does not answer", or "Re-deploy the previous release with rollback.yml"; no open PR touches `scripts/deploy-cloudflare-gated.sh` or `scripts/poll-cloudflare-readiness.sh`. `REL-rollback-skew` (row 0681) is the readiness skew wait, not the rollback outcome message.

## What to build (`owns`)

`scripts/deploy-cloudflare-gated.sh`, `scripts/poll-cloudflare-readiness.sh`, `scripts/deployContainerImagePath.test.ts`, `scripts/deployGatedProductProbe.test.ts`, `scripts/poll-cloudflare-readiness.test.sh`, this packet and its row file.

- **`scripts/deploy-cloudflare-gated.sh` `rollback_to_current`** — after `poll_cloudflare_readiness "$READY_URL" "$before_sha"` fails, read `$READY_URL` once (with `--max-time 20`) and parse the HTTP status, `commitSha` and `state` from the JSON body:
  - HTTP 200, `state: ready`, `commitSha == EXPECTED_SHA`: print an `::error::` line that names the rollback as **not taking** and production as still answering the promoted release `$EXPECTED_SHA` (state ready), not the previous `$before_sha`; do **not** print "Re-deploy the previous release with rollback.yml"; exit 1.
  - HTTP 200, `state: ready`, `commitSha == before_sha`: print that the rollback is verified (production answers `$before_sha` again on version `$current`); exit 1.
  - any other answer (unreachable, non-200, other sha, not ready): keep the existing sentence, extended with what production actually answered (HTTP status and sha/state when readable), then the rollback.yml guidance; exit 1.
  - Keep `rollback_to_current`'s first lines and its `exit 1` (pinned by `deployGatedProductProbe.test.ts:50-58`).
- **`scripts/poll-cloudflare-readiness.sh`** — on timeout, when `last_status == 200 && last_state == ready && last_sha != expected`, print an `::error::` line that names the seen ready sha and the expected sha (short shas) as an identity mismatch instead of the generic readiness-timeout line; every other timeout keeps the existing wording. Exit codes and all polling semantics stay unchanged.
- **Red-first tests (fail on origin/main `2a10185ad6`):**
  - `scripts/deployContainerImagePath.test.ts` (the stubbed `wrangler`/`curl` harness that executes the real script): a scenario where the page probe answers 503, the rollback is issued and `/api/health/ready` keeps answering `EXPECTED_SHA` ready — output names `EXPECTED_SHA` as still serving and contains no "Re-deploy the previous release with rollback.yml"; a scenario answering `before_sha` ready says the rollback is verified; an unreadable/other answer keeps the guidance and includes the actual answer.
  - `scripts/poll-cloudflare-readiness.test.sh`: capture the output of a sequence ending `200|application/json|other|ready` while `expected` is `good`; the timeout line names the expected `good` and the seen sha; existing exit-code cases stay green.
  - `scripts/deployGatedProductProbe.test.ts` stays green.
- **Not in scope:** no change to when a rollback is triggered or to the readiness acceptance rule (`status == 200 && sha == expected && state == ready`), the rollback command (`versions deploy "${current}@100%" -y`), deploy paths, timeouts, routes, responses, client code, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal text or ranking order.

## 10/10 precheck (D-437)

- **Truth (D-153):** makes the release-failure message state what was measured; no user-facing sentence changes.
- **Any phone / accessibility:** no layout, control or copy change.
- **Empty, error, offline:** the rollback path already fails closed (exit 1); the added read is one HTTP request on that failure path only and a failed read falls into the "any other answer" branch.

## Acceptance

- Red-first tests fail on origin/main `2a10185ad6` and pass after; `scripts/deployContainerImagePath.test.ts`, `scripts/deployGatedProductProbe.test.ts` and `scripts/poll-cloudflare-readiness.test.sh` stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, focused vitest and `pnpm build` pass; required CI on the exact head is green (D-082). No deploy or live readback is owed for a `scripts/`-only change.
- No change to any deploy trigger, rollback command, readiness acceptance rule, timeout, route, response, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal text or ranking order.

## Sources

- Incidents #6845 (run `52541399508`, commit `69667b0de63e95306db9b23242f99733e139b8f3`, owner closing comment) and #6911 (run `52590641181`, commit `e7f576759b28caf147235d9c57e721cbe34d68a5`).
- Code on origin/main `2a10185ad6`: `scripts/deploy-cloudflare-gated.sh:101-142,169,175,235,240`; `scripts/poll-cloudflare-readiness.sh:5-48`; `scripts/deployContainerImagePath.test.ts`; `scripts/deployGatedProductProbe.test.ts:50-58`; `scripts/poll-cloudflare-readiness.test.sh`.
- D-212, D-437, D-153, D-434, D-200, D-085, D-515.

## Status

- DEPLOY-rollback-outcome-truth: done — 5fda5de21e — DeepSeek V4.1 Flash · bb75 (takeover from DeepSeek · c4cf) — 2026-12-30 — branch agent/queue/deploy-rollback-outcome-truth — rollback_to_current reads production after the rollback poll: a ready EXPECTED_SHA is named as the promoted release still serving (rollback did not take, no rollback.yml guidance), a ready before_sha is verified, any other answer keeps the guidance plus the actual HTTP/sha/state; poll_cloudflare_readiness names an identity mismatch with expected and seen sha on timeout; red-first deployContainerImagePath.test.ts (2 new cases fail on main's scripts, pass after) and poll-cloudflare-readiness.test.sh (deterministic virtual clock, identity-mismatch pin); focused 13/13 and sh pass, `pnpm check`, token audit, migration lint, deploy triggers and `pnpm build` pass; exact-head CI remains.
