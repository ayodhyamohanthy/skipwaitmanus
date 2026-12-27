# DEPLOY-gate-poll-backoff: the deploy product probe polls two production routes every 10 s for up to ten minutes; double the wait up to 60 s

| Field | Value |
|---|---|
| Task / tier | `DEPLOY-gate-poll-backoff` / Tier 2 |
| Lane / branch | `deploy-gate-poll-backoff` / `agent/queue/deploy-gate-poll-backoff` |
| Depends on | none |
| Tracked issue | #5811 (open, 26 Dec 2026, no labels) |
| Checked | main `33515b00b`, D-1332 |

**Human:** While a deploy waits for a cold container, the gate asks production whether the product answers yet. Today it asks the same two routes every 10 seconds, up to ~60 times each over ten minutes. A doubling wait (10, 20, 40, then 60 seconds) tells the same story with about a quarter of the requests and still finishes at the same second when the first 200 arrives.

## Why

Issue [#5811](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/5811) (26 Dec 2026) measured the deploy gate's product probe:

- `scripts/deploy-cloudflare-gated.sh:65-91` defines `poll_product()`. Its `while` loop probes `/api/companies` and then `/api/company-seo/directory/$slug` through the version override, and both wait paths `sleep 10` (`:76` for the list branch, `:86` for the directory branch), bounded by `PRODUCT_TIMEOUT_SECONDS` (default 600, `:66`). One waiting deploy can issue up to ~60 `/api/companies` reads and ~60 directory reads against production, while the directory route's own cache lifetime is 60 s.
- The issue corrects two misreadings: the loop runs only while a deploy is in flight, so the cost is bounded per deploy rather than 8,640 requests a day; and `slug` is `rows[0]` of `/api/companies` (`skipwait` today), not the slug that produced the directory 503 volume it was investigated alongside. The probe itself stays: `/api/health/ready` answered 200 while `/api/company-seo/directory/<slug>` served 503 (`:54-63`), so gating on the health endpoint was gating on the container's opinion of itself.
- The requested change: a doubling interval (10, 20, 40, 60, then 60 s) asks the same question with a fraction of the requests and does not finish later in the case that matters (the first 200); keep one log line per attempt and keep the probe. The issue calls it not urgent, with no user-visible effect.
- Existing pins live in `scripts/deployGatedProductProbe.test.ts:13-50`: the `/api/companies` rows assertion, warm -> product -> promote order, the version-override header on both probes and the rollback on failure.
- **Not covered:** no row, packet, decision or open pull request names #5811 or `poll_product` on main `33515b00b` (checked 27 Dec 2026).

## What to build (`owns`)

- **`scripts/deploy-cloudflare-gated.sh`**, inside `poll_product()` only:
  - add a local `delay=10` (pick a name that is not a shell builtin; the packet suggests `delay`);
  - replace both `sleep 10` calls (`:76` and `:86`) with `sleep "$delay"`;
  - after each wait, double up to the ceiling: `delay=$(( delay < 60 ? delay * 2 : 60 ))`, so the waits are 10, 20, 40, 60, 60, … seconds;
  - keep the first probe immediate, `PRODUCT_TIMEOUT_SECONDS` (600), both `echo` lines, the `::error::` line, the probe routes, `--max-time` values, the version-override header, the `PRODUCT_SLUG` assignment and the function's return codes byte-for-byte.
- **`scripts/deployGatedProductProbe.test.ts`**: keep every existing test unchanged and add red-first assertions over the `poll_product` block (slice from `poll_product(){` to the closing `}`):
  - no fixed `sleep 10` remains in the block;
  - a local `delay=10` exists;
  - both wait branches sleep `"$delay"` (two occurrences);
  - the cap line `delay=$(( delay < 60 ? delay * 2 : 60 ))` is present;
  - an executable bash check pulls that assignment line from the script and applies it from `delay=10` five times, expecting `10 20 40 60 60`.
- **This packet** Status line, **`docs/plans/tasks/1496-DEPLOY-gate-poll-backoff.json`** and **`docs/plans/rows/<n>-DEPLOY-gate-poll-backoff.json`** (via `node scripts/taskRows.mjs --write`).

**Not in scope:** routes, `/api/health/ready`, cache lifetimes, `curl` timeouts, the deploy target policy (`REL-web-follows-api`), `poll_cloudflare_readiness`, workflows, or any runtime, server, UI, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change.

## 10/10 precheck (D-437)

- **Anyone waiting on a deploy:** a healthy release still passes the gate at the same moment it does today (the first probe is immediate and the wait never exceeds 60 s); a genuinely failed deploy still holds at 100% and rolls back as before.
- **Truth:** the probe still asserts both routes answer 200 through the new version; the log still prints every attempt and the error line is unchanged.
- **Empty, error, offline:** every failure path (list non-200, empty rows, directory non-200/empty body, timeout) stays exactly as it is today; only the interval changes.
- **Cost and risk:** up to ten minutes of waiting now issues about 13–14 probes per route (0 s, 10, 30, 70, 130, then every 60 s) instead of about 60, and each attempt still respects `--max-time` and the version override.
- **No side effects:** one shell function's wait schedule and one static/executable test; no workflow, secret, provider or user-visible change.

## Acceptance

- Red-first: the new test fails on main (fixed `sleep 10` present, no `delay` schedule) and passes after the change; `scripts/deployGatedProductProbe.test.ts` and the other `scripts/*deploy*.test.ts` suites stay green; `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass; required CI green on the exact head (D-082).
- No route, health probe, cache, timeout, workflow, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change.

## Sources

- Issue #5811; main `33515b00b`: `scripts/deploy-cloudflare-gated.sh:54-63,65-91,76,86,172`; `scripts/deployGatedProductProbe.test.ts:13-50`.
- D-153, D-434, D-437, D-200, D-085.

## Status

- DEPLOY-gate-poll-backoff: done — abe8d02f7 — ZCode DeepSeek · 7738 — 2026-12-27 — branch agent/queue/deploy-gate-poll-backoff. `poll_product` now starts at a local `delay=10`, sleeps `"$delay"` at both wait points and grows it after each wait clamped to 60 s (`delay=$(( delay * 2 > 60 ? 60 : delay * 2 ))`; waits 10, 20, 40, 60, 60 s). The packet's literal `delay < 60 ? delay * 2 : 60` doubles 40 to 80, contradicting its stated 60 s ceiling and `10 20 40 60 60` schedule, so the clamp is corrected. Red-first `scripts/deployGatedProductProbe.test.ts`: 3 new assertions failed on main, 7/7 pass after; `pnpm check`, token audit, migration lint, deploy triggers and `pnpm build` pass; full local vitest 33,696 passed / 6 failed (3 known macOS git-hook/path scripts, 2 server tests pass 36/36 alone, `decisionIdAssign` fails on main's pending decision files), 70 skipped; required CI and live readback pending.
