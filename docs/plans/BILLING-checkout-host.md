# BILLING-checkout-host: hosted checkout must open on billing.skipwait.me, not the raw Chargebee origin

Status: owner (D-921, 20 Dec 2026). Registered 2026-12-11 by the SkipWait build session under D-200 (2), because the live
payment failure of 2026-12-09 has no open row and the cause is in shipped code.

## What is broken

Every Chargebee hosted checkout the app opens lands the browser on `skipwait.chargebee.com`, the provider's
own origin, instead of the Chargebee custom domain `billing.skipwait.me` the owner registered on 2026-10-21.

Evidence, 2026-12-11:

- Razorpay, 2026-12-09 21:39 UTC, `risk-notification@razorpay.com`, subject "Payment failed due to attempts
  from unregistered website for MID - SthBAb4Wi3Dalb": attempts to accept payment "from the website domain
  skipwait.chargebee.com which is not registered with Razorpay". That is the decline behind the owner's
  "payment failed" message.
- Razorpay, 2026-12-10 08:39 UTC, `no-reply@razorpay.com`, "Invalid URl provided": the website review was
  opened for `https://billing.skipwait.me` and closed because a different URL was later supplied.
- The owner pasted the failing checkout URL: `https://skipwait.chargebee.com/pages/v4/2cRssxeXY7uSM7i8TRlre8323Rk2vn7k/cart`.
- `server/chargebeeSubscriptionApi.ts`, `server/bandedCheckoutProvider.ts` and `server/chargebee.ts` all return
  `hosted_page.url` exactly as Chargebee's API sends it, so the provider decides the origin the customer hits.
- Both hosts serve the identical page: the same hosted page id answers 200, `Chargebee Checkout`, byte-identical
  document size, on `skipwait.chargebee.com` and on `billing.skipwait.me`. `billing.skipwait.me` is a CNAME to
  `cdu.chargebee.com` and also serves the customer portal.

Consequence: no Razorpay website approval can fix this on its own. Even with `skipwait.me` registered, the
browser still originates the payment on an origin Razorpay refuses, so every live INR attempt declines.

## Fix

One helper, `server/chargebeeCheckoutHost.ts`, rewrites the host of a Chargebee hosted-page URL to the public
billing host (default `billing.skipwait.me`, overridable with `CHARGEBEE_PUBLIC_CHECKOUT_HOST`). It only ever
rewrites hosts under `chargebee.com`, keeps path, query and fragment, and returns anything else untouched. It is
applied at every place the app receives a hosted-page URL (the three checkout paths and the card-validation
manage-payment-sources page), so every surface (plans, packs, referrals, kit, Skippie cards, card validation)
hands the browser the same public origin. The override is declared blank in `.env.example` and forwarded to the
container through `src/worker.ts` `CONTAINER_ENV_KEYS`.

## Acceptance

- A live checkout opens on `https://billing.skipwait.me/pages/...` and the Chargebee page renders there.
- The Razorpay website request names the origin checkout actually uses, with `https://skipwait.me` as the
  business website.
- Unit tests cover the rewrite, the already-public no-op, non-Chargebee hosts, lookalike hosts, plain http,
  unparseable values and the env override.

## Explicitly not goals

- No price, plan, catalog or money-path change; no amount is computed here.
- No change to Chargebee's own configuration; if Chargebee later returns the custom domain itself the helper
  becomes a no-op.
- No change to the reviewer demo accounts (that is the separate reviewer-password reset).

## Status

- BILLING-checkout-host: owner — D-921 (CEO review, 20 Dec 2026) — carrier PR #2473 merged `255827fb0` on 2026-12-10T20:10:34Z; remaining condition: the owner completes a live checkout on `billing.skipwait.me` and Razorpay's written website approval names that origin (D-512, D-065, D-434 (3)).
- BILLING-checkout-host: in progress — new-provider-18/deepseekv4.1-flash-1214 · 8c3f — 2026-12-20 — build-ahead of the owner hold (D-399): wired the packet's `CHARGEBEE_PUBLIC_CHECKOUT_HOST` override through `.env.example` and `src/worker.ts` `CONTAINER_ENV_KEYS` with a config-contract pin, and applied `publicCheckoutUrl` to the fourth hosted-page URL the carrier missed (`createManagePaymentSourcesPage`, the D-079 card-validation page); focused tests 79 pass, `pnpm check` clean; draft PR #4080; row stays owner until the owner's live checkout and Razorpay approval.
- BILLING-checkout-host: owner — Claude Code · e080 — 2026-12-30 — take-over build-ahead (D-399): merged origin/main into the branch and resolved the worker/config conflicts, keeping `CHARGEBEE_PUBLIC_CHECKOUT_HOST` beside `COMPANIES_HOUSE_API_KEY`; the card-page test now stubs the live runtime D-078 guard; focused 5 files 95 tests pass; draft PR #4080; owner acceptance (live checkout on billing.skipwait.me + Razorpay written approval) unchanged.
- BILLING-checkout-host: owner — DeepSeek V4.1 Flash 1214 · 3165 — 2026-12-31 — take-over build-ahead (D-399): merged origin/main cleanly (`364a03ae0`); focused 5 files 95 tests pass (chargebeeCheckoutHost, chargebeeAccountApi, configContract, bandedCheckoutProvider, chargebeeBillingApi); `pnpm check`, token audit, migration lint and deploy triggers pass; draft PR #4080; owner acceptance (live checkout on billing.skipwait.me + Razorpay written approval) unchanged; row stays owner.
