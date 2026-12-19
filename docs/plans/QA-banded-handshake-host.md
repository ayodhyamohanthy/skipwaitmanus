# QA-banded-handshake-host: the live checkout handshake expects the public checkout host (billing.skipwait.me, D-512)

Registered 18 Dec 2026 by `OFFER-early-bird-release` live verification (run [50172950096](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/50172950096)) under D-200.

## Evidence

- D-512 moved every Chargebee hosted-page URL to the public checkout host `billing.skipwait.me` (`server/chargebeeCheckoutHost.ts`, default `billing.skipwait.me`, override `CHARGEBEE_PUBLIC_CHECKOUT_HOST`); Razorpay refuses payments whose origin is the raw `skipwait.chargebee.com` host.
- `scripts/bandedTestCardQa.ts` (handshake mode, lines 663–664) still requires `hostedPageHost` to match `/\.chargebee\.com$/`. On the live release `bb4cc39f6` the demo seeker's click on `Claim Mid to Senior` opened `billing.skipwait.me/...` (the hosted checkout page loading; screenshot `hosted-page-handshake.png` in the run artifact), and the handshake failed with `FAIL: Buy opened billing.skipwait.me, not a Chargebee hosted page` before reading the hosted page title. The checkout itself was initiated; no payment was made.
- The same script accepts both `Buy <Plan>` and the released `Claim <Plan>` labels since `OFFER-early-bird-release`; only the host check is stale.

## Change

- Import `chargebeePublicHost` from `server/chargebeeCheckoutHost.ts`; accept the configured public host (case-insensitive) or a raw `*.chargebee.com` host as fallback; keep refusing any other host with a plain message naming the expected host.
- Update `scripts/bandedTestCardQa.test.ts`: a `billing.skipwait.me` hosted page passes the handshake, a raw Chargebee host still passes, an unrelated host fails with the named expected host; no-payment guarantees unchanged.
- No runtime, provider, price, login or legal-text change.

## Acceptance

- Focused `scripts/bandedTestCardQa.test.ts` passes; required CI green on the exact head.
- A dispatched `Banded TEST-card QA` workflow (`mode=handshake`) on `main` succeeds on the live site: the plan CTA opens `billing.skipwait.me` with the hosted page title and the run records `paid:false`; no card is charged.

## Status

- QA-banded-handshake-host: in progress — DeepSeek V4.1 Flash 1214 · e3ce — 2026-12-18 — branch agent/queue/qa-banded-handshake-host
