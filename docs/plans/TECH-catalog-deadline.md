# TECH-catalog-deadline

**Status:** done — ff9c9c1f4 · **Lane:** tech-catalog-deadline · **Branch:** agent/instinct/catalog-deadline

## What failed

`GET /api/plans/catalog` answered 503 three times in twelve days: twice on 4 Dec at 8.3s and
once on 16 Dec at 20:06 at 24.6s.

The route asks Chargebee whether each catalog item price exists, is active, is in the
catalog's currency, at the catalog's amount and period (`server/billingAvailability.ts`).
Each probe aborts at 12s, the whole probe is capped at `PROBE_DEADLINE_MS` = 15s, and every
price is probed in parallel. The route answers 503 only when **every** price is unanswerable
**and** this process has never resolved a round: `lastGood` lives in process memory only.

So the three 503s are a provider that did not answer within 12-15s on a process that had no
earlier round to fall back on: a fresh container (cold start after a deploy) paying the whole
probe before failing. That is why the durations are 8.3s and 24.6s rather than a fast
rejection. A warm process serves the last resolved round instead (already tested and shipped
in this file), which is why the same outage is invisible most of the time.

## What a visitor sees

- `/pricing` does not read the catalog at all. It is the static, fetch-free price list
  (`client/src/pages/goal/pricing/GoalPricing.tsx`), so it renders its real numbers during
  one of these 503s.
- `/plans` does read it. On a 503 it renders the page, shows "Billing is temporarily offline.
  Nothing is charged." with a Try again button, and hides the pack and pass purchase sections
  because there is no catalog to sell from. It never shows a stale or invented price.
- The ask composer reads it too; while the catalog is unreadable it has no price to show, so
  it does not quote a cost.

Nothing charges during one of these windows, and no wrong price is ever shown.

## The fix

1. **A response deadline.** The public route now waits at most `responseDeadlineMs` (5s) for
   the probe. Past it, it serves the last round this server resolved; only a server that has
   never resolved one answers 503, and it does so in seconds rather than in 25. The probe
   keeps running, so the next request (the page retries) is warm.
2. **A boot warm-up.** A fresh container resolves one round in the background as it starts,
   with the same credentials and the same probe, so the first visitor usually does not meet
   an empty process at all.

Neither changes what is claimed: availability still comes only from a provider-confirmed
answer, and a stale answer is served `no-store`.

## Proof

- `server/plansCatalogRoutes.test.ts`: a provider that never answers gets a 503 inside the
  deadline (< 2s with a 60ms deadline); a server that already resolved a round serves that
  round when the provider hangs, with `no-store`.
- After deploy: `GET /api/plans/catalog` answers in well under 5s on a cold container, and
  `/plans` renders real prices at 390px and desktop.

## Status

- TECH-catalog-deadline: done — ff9c9c1f4 — verified 2026-12-24 (verification re-sync, D-986) by new-provider-18/deepseekv4.1-flash-1214 · 8f1d against main `5a16e359e` — [PR #2718](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2718) (head `agent/instinct/catalog-deadline`, merged 2026-12-16T15:31:52Z) is merged as `ff9c9c1f4`, an ancestor of main `5a16e359e` and of live API `21c4f7e71` and live web `21c4f7e71`. On main `server/plansCatalogRoutes.ts` carries the 5s `responseDeadlineMs` (line 43), the `lastGood` round fallback (lines 82, 85) and the boot warm-up `warmAvailability` (lines 106, 119); focused `server/plansCatalogRoutes.test.ts` passes 8/8 on main. Live: `GET https://skipwait.me/api/plans/catalog` answered 200 in 2.87s on the first request (11:02 UTC, after the 10:28 UTC deploy of `21c4f7e71`), then 0.70s and 0.79s — all well under the 5s deadline — with real INR prices (`keep_warm` yearly 99900 minor units, `start`, etc.) and `cache-control: public, max-age=300`; `/plans` rendered in Playwright at 390x844 and 1280x840 with the catalog fetch 200 and real prices (Free ₹0, Early to Mid ₹229/month, Mid to Senior ₹899/month, Senior to Executive ₹1,299/month, extra referrals ₹49/₹199/₹399/₹799). No runtime, server, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy or legal-text change.
