# BEST-BETS-cold-load: a slow first load is not called broken on the referrer's home

| Field | Value |
|---|---|
| Task / tier | `BEST-BETS-cold-load` / Tier 2 (client only) |
| Lane / branch | `best-bets-cold-load` / `agent/queue/BEST-BETS-cold-load` |
| Depends on | none |
| Checked | main `8bb870a` (23 Dec 2026), `client/src/components/home/BestBets.tsx` |

## Why

`BEST_BETS_TIMEOUT_MS` bounds the section at 5 s (SCORECARD-best-bets-bound, owner, 21 Dec 2026). On a cold phone
load that bound can fire while the endpoint is healthy (measured 1.9 s), and the section then shows the same red
"We could not load your best bets. Try again." as a real outage, with no automatic retry, on the first screen a
referrer sees.

## What changed (`owns`)

- **`client/src/components/home/BestBets.tsx`**: the bound stays, per attempt. A cold miss retries once before
  anything renders as failed; a request that runs out of its own bound raises `BestBetsTimeoutError` and renders its
  own words ("Your best bets are taking longer than usual. Check your connection, then try again."), while a server
  answer or unreadable payload keeps the failure copy. Leaving the page retries nothing. The read is the exported
  `loadBestBets()` so the retry rule is testable without a DOM.
- **`BestBets.test.tsx`**: the hanging-fetch case expects the slow copy after two attempts; the explicit retry case
  expects the automatic retry before the alert; four `loadBestBets` cases cover second-attempt success, both
  attempts timing out, a server error keeping the failure words, and an already-aborted caller retrying nothing.

No server, schema, route, price, money, login or switch change.

## Status

- BEST-BETS-cold-load: in progress — Instinct · 23 Dec 2026 — branch `agent/queue/BEST-BETS-cold-load`; the
  lane's bundle applied as files because its unified diff did not apply to `8bb870a` (its base), 12/12 focused
  tests green and scoped `tsc` clean. Full CI and the 1280/390 captures remain.
