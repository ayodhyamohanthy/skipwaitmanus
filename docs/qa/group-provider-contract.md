# Group Plan provider contract (GROUP-provider, packet §6.2)

Scope: the typed Chargebee adapter in `server/groupPlanProvider.ts`, its event projection in
`server/groupPlanProviderEvents.ts`, and their focused tests. Event projection/ordering is checked
locally; this document does not establish overall adapter readiness. It creates no Group SKU,
changes no live customer, price or setting, and performs no payment. `GROUP_PLAN_ENABLED` stays
false and no route calls this adapter yet.

The hosted-page overview was checked 2026-11-25; the subscription, one-time, idempotency and event
sources below were read 2026-11-29 against the official Chargebee documentation. Checkout
shared-component mapping, discount allocation, partial-page recovery and claim-term issues are
**still pending**; no readiness, TEST-site or live proof is claimed.

## 1. Sources read (URL and date)

| Source | Read | What it established |
| --- | --- | --- |
| https://apidocs.chargebee.com/docs/api/hosted_pages | 2026-11-25 | Hosted-page object bounds: `id` ≤ 70 chars, `url` ≤ 250, `pass_thru_content` ≤ 2048, `business_entity_id`/`brand_id` ≤ 50. Checkout URLs (`checkout_new`, `checkout_existing`, `checkout_one_time`) expire after 3 hours; `collect_now`/`manage_payment_sources` after 5 days. |
| https://apidocs.chargebee.com/docs/api/hosted_pages/create-checkout-for-a-new-subscription.md | 2026-11-29 | Subscription checkout fields include `subscription_items[item_price_id][0]`, `subscription_items[quantity][0]`, `discounts[apply_on][0]`, `discounts[amount][0]`, `customer[id]`, `redirect_url`, `cancel_url` and `pass_thru_content`. A recurring discount requires `discounts[duration_type][0]`, which the draft adapter omits. |
| https://apidocs.chargebee.com/docs/api/hosted_pages/checkout-charge-items-and-one-time-charges.md | 2026-11-29 | Found and read the one-time checkout contract: `item_prices[item_price_id][n]`, `item_prices[quantity][n]`, `currency_code`, and fixed-discount `discounts[apply_on][n]`/`discounts[amount][n]`. The `item_prices` must be CHARGE-type items; these fields do not establish that plan items can fund candidate seats through this endpoint. |
| https://apidocs.chargebee.com/docs/api/idempotency.md | 2026-11-29 | Header `chargebee-idempotency-key`, maximum 100 characters; keys are retained for a 30-minute window. A duplicate within the window returns the original response with `chargebee-idempotency-replayed: true`; a key still in flight returns 409 with `retry-after`; different parameters under one key can return 422. Repeating a key after the window is not safe recovery. |
| https://apidocs.chargebee.com/docs/api/events/event-types.md | 2026-11-29 | Documented underscore event names: `payment_succeeded`, `payment_failed`, `payment_refunded`, `invoice_generated`, `invoice_updated`, `subscription_created`, `subscription_renewed`, `subscription_cancelled`. The local allow-list does not infer support from dotted aliases or unrelated resources. |
| https://apidocs.chargebee.com/docs/api/events/event-object.md | 2026-11-29 | The v2 event envelope carries `id`, `api_version`, `event_type`, `occurred_at` and `content`. Ordering uses the relevant resource's nested `resource_version`, not an envelope version. The local projection preserves resource kind/id/version and strips unrelated fields; authentication and settlement are outside this helper. |

## 2. Remaining acceptance and pagination scope

TEST-site acceptance remains **UNVERIFIED**. Reading the endpoint fields does not establish
supported Group composition, paid-seat quantities, discount conservation or a claim-aligned term.
Passing local event fixtures does not resolve these checkout issues.

No list API is used in this row, and no current pagination confirmation is claimed. A later row
that lists invoices or events must read the current pagination contract first.

## 3. Draft mapping — NOT ACCEPTED PROVIDER COMPOSITION (packet §6.2)

The shared immutable `ProviderComponent` now exists in `shared/groupPlanPayment.ts`, including
order/site/environment bindings, amount/currency, provider receipts and term evidence. The adapter
still uses its local three-field projection: `itemPriceId`, `quantity` and `recurring`/`one_time`.
It does not yet consume that shared contract. Its recipient-free input is not proof of valid billing.

| Draft input | Current local mapping | Unproven acceptance |
| --- | --- | --- |
| Single-band group, quantity N | One recurring component on one recurring page | Quantity N is not proven to buy N paid seats. |
| Mixed-band order | All recurring components grouped onto one recurring page | Multiple plan items and their seat economics are not accepted provider composition. |
| One added seat | One recurring component, quantity 1, on one recurring page | An independent full term starting at claim is not proven. |
| Plan plus extra referrals | Split by kind into recurring and one-time pages | This draft split is not proof that the provider requires separate pages. |

Concrete remaining defects:

- `server/catalogSyncDesired.ts:43` declares plan `pricingModel: "flat_fee"`, while `:58`
  declares charge `pricingModel: "per_unit"`. Bulk plan quantity N therefore does not establish
  N paid candidate seats. The CHARGE-only one-time endpoint does not resolve the plan mapping.
- D-413 and `shared/groupPlanPolicy.ts` require a full monthly term starting at `candidate_claim`.
  `checkout_new_for_items` defaults to immediate commencement; no safe prepaid/claim-aligned
  composition has been proven. No catalog, price or term change is authorized by this evidence.
- `groupPageForm` repeats the entire order's `discountAmount` on every page as
  `discounts[apply_on][0]=invoice_amount` and `discounts[amount][0]`. Discount conservation and
  agreement between page totals and the quote are not proven. The recurring form also omits the
  documented `discounts[duration_type][0]` field.
- `createGroupCheckoutPages` accumulates results in a local `opened` array, but a later throw
  loses those results rather than returning partial pages. An earlier provider page may exist
  without being returned; durable partial-page binding and reconciliation are not established.
- Reusing a deterministic key only has the documented replay protection inside 30 minutes.
  Repeating it after that window is not safe page-loss recovery. Cross-page atomicity is not claimed.

## 4. Boundary behaviour the tests pin

`server/groupPlanProvider.test.ts` retains its checkout tests unchanged; the obsolete event
fixtures are replaced by `server/groupPlanProviderEvents.test.ts`. Local checkout assertions
below do not resolve the pending checkout issues or prove provider acceptance:

- **Draft form serialization** for recurring/one-time pages and the fixed discount, including
  that no price or amount field is sent for item lines. These fixtures preserve current behavior;
  they do not establish complete required fields or accepted provider composition.
- **A nonempty, deterministic idempotency key** per intent and page, inside Chargebee's 100-character
  bound, with long intents kept distinct by a content hash.
- **Bounded deadlines**: every request carries an `AbortSignal` (20 s recurring, 25 s one-time).
- **Safe provider response validation**: a malformed `hosted_page` body is rejected as
  `invalid_response` instead of being reported as a page.
- **Wrong-site refusal**: an order whose site differs from the configured site is refused before any
  request, and the test asserts no fetch happened.
- **Idempotency input reuse only**: stubbed retries send the same key. No provider replay is
  exercised; the documented 30-minute replay window is not an after-window recovery guarantee.
- **Provider errors surface** with their status (for example 429) instead of a partial success.

`server/groupPlanProviderEvents.test.ts` pins resource-scoped v2 projection and ordering:

- Payment events select `content.transaction`, invoice events select `content.invoice`, and
  subscription events select `content.subscription`; a supported event missing that resource
  is rejected with a sanitized error. Unrelated resources never substitute for it.
- The boundary requires `api_version: "v2"`, bounded identifiers and nonnegative safe integers
  for timestamps and resource versions. Unknown fields, including provider/customer PII and
  envelope-level versions, are stripped. Missing event id or content is rejected. Output contains
  only event id/type, support and resource.
- Unknown names (including dotted aliases) return `supported: false` and `resource: null`.
- Versions are compared only for the same resource kind and id. Older **or equal** versions are
  stale (equal is a replay); a missing incoming version is unorderable against the same stored
  resource, including an unversioned one. A known version can follow an unversioned stored resource.
- No stored resource means not stale. A different resource identity is not stale regardless of
  version. A null incoming resource is stale against any stored resource, but not against null.
- This is projection/ordering only: event support never establishes authenticity or paid state.

## 5. Local verification

2026-11-29, before implementation: the red-first event/adapter run was **RED: 52 failed,
17 passed**.

2026-11-29: `pnpm vitest run server/groupPlanProviderEvents.test.ts server/groupPlanProvider.test.ts`
passed 88 tests (70 event, 18 existing checkout); `pnpm check` passed. This focused/typecheck
proof is separate from full-gate, required-CI and provider-acceptance evidence.

Token audit, migration lint, deploy-trigger checks and a separate `pnpm build` also **PASS**.
The full gate remains **RED: 12 failed, 10,389 passed, 19 skipped tests; 10 failed,
873 passed, 5 skipped files**. Build was not reached in that chained full-gate run; the
separate build pass does not make the full gate green.

The clean-main comparison used exactly `6aad1cd7b3c0a0e56ba8fe23f73011d15ef8e749`
on the 10 previously failing files: **21 failed, 311 passed tests; 4 failed, 6 passed files**.
Its sanitized failure categories were 19 script tests timing out at 20 seconds and two
assertion failures. Five original full-gate failures reproduced; the other seven server
failures passed on that baseline, so their cause remains **UNEXPLAINED**, not established
as baseline failures or feature regressions.

A six-file feature-focused diagnostic timed out after 120 seconds with SIGTERM (exit 143),
with only the startup banner emitted: **INCONCLUSIVE**, never a pass or fail result.
No further retries were made and no tests were weakened. Full-gate, required-CI and TEST-site
acceptance remain not green; checkout acceptance is still pending.

Only sanitized failure categories and repository-relative path aliases (`scripts/*`, `server/*`)
are recorded here. Evidence artifacts remain local; no raw logs, private paths or credentials
are copied into the repository. The supplied latest-main reference `745341266` contains
admin-money acceptance documentation only and is **not integrated** into this preservation
tree; it does not replace the exact `6aad1cd7b` test base. No production verification is claimed.

## 6. Not claimed

- No TEST-site or live provider call was made by this row. The tests stub `fetch`.
- No Group SKU, item price, customer, subscription, invoice or setting was created or changed.
- No route, flag or UI calls this adapter; `GROUP_PLAN_ENABLED` remains false.
- Cross-page atomicity is explicitly not claimed.
- The event sources and local tests do not prove webhook authentication, durable replay handling
  or paid settlement. Checkout shared-component, discount, partial-page and claim-term issues
  remain pending; no overall adapter readiness or TEST/live proof is claimed.
- Official one-time field documentation is now read, but supported Group composition and TEST-site
  acceptance remain **UNVERIFIED** before any Group sale can be enabled.
