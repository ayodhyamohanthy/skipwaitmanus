# Group Plan provider contract (GROUP-provider, packet §6.2)

Scope: the typed Chargebee adapter in `server/groupPlanProvider.ts` and its tests in
`server/groupPlanProvider.test.ts`. The November 29 checkout repair is dormant preparation, not
complete GROUP-provider acceptance. Recurring and mixed compositions are refused before HTTP;
only one one-time charge-item page may be opened. No Group SKU, live customer, price or setting
is changed, no payment is made, and no route or enabled Group switch calls this adapter.

Original source review: 2026-11-25. The two checkout parameter pages below were rechecked on
2026-11-29. Documentation, mocked HTTP tests and unrun provider TEST acceptance are separate evidence.

## 1. Sources read (URL and date)

| Source | Read | What it established |
| --- | --- | --- |
| https://apidocs.chargebee.com/docs/api/hosted_pages | 2026-11-25 | Hosted-page object bounds: `id` ≤ 70 chars, `url` ≤ 250, `pass_thru_content` ≤ 2048, `business_entity_id`/`brand_id` ≤ 50. Checkout URLs (`checkout_new`, `checkout_existing`, `checkout_one_time`) expire after 3 hours; `collect_now`/`manage_payment_sources` after 5 days. |
| https://apidocs.chargebee.com/docs/api/hosted_pages/create-checkout-for-a-new-subscription.md | 2026-11-29 | Subscription checkout also supports charge-item fields; separate endpoints do not imply a two-page requirement. Omitting `subscription[start_date]` starts immediately. Subscription discounts require `duration_type`. This does not establish independent candidate terms starting on claim under D-413. |
| https://apidocs.chargebee.com/docs/api/hosted_pages/checkout-charge-items-and-one-time-charges.md | 2026-11-29 | `/hosted_pages/checkout_one_time_for_items` accepts `item_prices[item_price_id][n]` and quantities only for item prices whose `item_type` is `charge`; fixed `invoice_amount` discounts are documented. |
| https://apidocs.chargebee.com/docs/api/idempotency | 2026-11-25 | Header `chargebee-idempotency-key`; keys are retained for a 30-minute window; a duplicate returns the original response with `chargebee-idempotency-replayed: true`; a key still in flight returns 409 with `retry-after`; different parameters under one key can return 422. |
| https://apidocs.chargebee.com/docs/api/events | 2026-11-25 | Event `id` ≤ 40 chars, `occurred_at` in UTC seconds, `content` object. Deduplicate by `id` and retain processed ids for about 3 days 7 hours; order deliveries by `resource_version` and ignore an older one. Chargebee retries non-2XX deliveries for up to 2 days, with a final retry around 3 days 7 hours, so duplicates are expected. Verify by re-fetching the event, basic auth or a secret in the URL, and its published IPs. |

## 2. What could not be verified today, and what stands in

| Gap | Why | What the adapter does instead |
| --- | --- | --- |
| Claim-start recurring composition | No demonstrated provider mechanism binds each candidate's full monthly term to their later claim, including mixed plans or a one-seat addition. Immediate checkout does not prove that behavior. | Every order containing a recurring component throws `unsupported_composition` before any provider call. No substitute billing model or discount duration is invented. |
| One-time provider TEST acceptance | The endpoint's parameter documentation is now available, but no Group TEST request was run. The input's `one_time` label alone does not prove provider catalog item type or quote economics. | The caller must supply catalog-verified charge-item prices and bind the immutable quote/component intent. TEST field acceptance, exact charged totals and durable recovery remain unverified before activation. |
| The event-type catalogue page | `https://apidocs.chargebee.com/docs/api/event_types` returned HTTP 404 on 2026-11-25. | `GROUP_PROVIDER_EVENT_TYPES` lists only types this repository already handles elsewhere (`invoice.paid`, `payment.succeeded`, `payment.failed`, `refund.*`). Any other type is reported as `supported: false` and never inferred. |
| The pagination page | `https://apidocs.chargebee.com/docs/api/pagination` returned HTTP 404 on 2026-11-25. | This row makes no list call, so pagination is out of scope. A later row that lists invoices or events must read the current pagination contract first. |

Mock success establishes serialization only, not provider acceptance, catalog validity, paid evidence
or candidate terms. Group sales remain off while those proofs are unfinished.

## 3. Component mapping (packet §6.2)

The application boundary accepts only declared order/component/customer keys, shared site/currency/
minor-unit/quantity primitives, nonblank identities and unique item prices. Recipient lists are rejected.

| Order shape | Current safe behavior | Pages opened |
| --- | --- | --- |
| Single-band group (one or multiple recurring seats) | `unsupported_composition`; claim-start terms unproven | 0 |
| Mixed-band recurring order | `unsupported_composition`; no assumed multi-plan subscription | 0 |
| One added recurring seat | `unsupported_composition`; no invented alignment or immediate term | 0 |
| Recurring plan plus extra referrals | `unsupported_composition`, including discounted orders | 0 |
| Pure one-time charge items | All confirmed components on one one-time page | 1 |

This is a conservative application restriction, not a documented provider two-page limit.
Supported plans return `requiresSeparatePages: false`. No multipage checkout is attempted, so the
full discount cannot repeat across pages and a second-page failure cannot hide an earlier page.
The adapter does not return partial-page evidence or report any order paid. `groupPageForm` remains
a pure serializer; its retained recurring fields are unreachable from the checkout HTTP path and
do not constitute a complete or supported subscription request.

Item unit prices are not overridden. The supplied approved fixed discount is serialized once as
`discounts[apply_on][0]=invoice_amount` and `discounts[amount][0]` in whole minor units on the single
one-time page. This is not proof the provider total matches the quote; catalog/amount checks and
durable component binding remain checkout/settlement work. No SKU, price or commercial default is
introduced. A missing or blank policy version is rejected before a provider call.

## 4. Boundary behaviour the tests pin

`server/groupPlanProvider.test.ts` retains the serializer, idempotency, response and error controls
and adds checkout safety regressions:

- **Pre-provider refusal** for single/multiple recurring seats, multiple plan prices and mixed
  discounted orders; strict unknown-key, blank-identity, site, duplicate-item and numeric validation.
- **Exact form fields** for the supported one-time page and its single full discount; the retained
  recurring serializer test is not evidence of reachable recurring checkout.
- **A nonempty, deterministic idempotency key** per intent and page, inside Chargebee's 100-character
  bound, with long intents kept distinct by a content hash.
- **Bounded deadline**: one-time HTTP requests carry an `AbortSignal` (25 s in the adapter).
- **Safe provider response validation**: a malformed `hosted_page` body is rejected as
  `invalid_response` instead of being reported as a page.
- **Wrong-site refusal**: an order whose site differs from the configured site is refused before any
  request, and the test asserts no fetch happened.
- **Page-loss recovery**: a retried call reuses the same key, so Chargebee replays the same page
  inside its 30-minute window rather than opening a second one.
- **Provider errors surface** with their status (for example 429) instead of a partial success.
- **Existing synthetic event tests** remain unchanged in this checkout-only repair; real event names
  and resource-scoped ordering are not established by those fixtures.

## 5. Not claimed

- No TEST-site or live provider call was made by this row. The tests stub `fetch`.
- No Group SKU, item price, customer, subscription, invoice or setting was created or changed.
- No route, flag or UI calls this adapter; `GROUP_PLAN_ENABLED` remains false.
- Recurring composition, independent candidate claim-start terms and complete shared-component
  integration remain unverified; recurring/mixed checkout is unavailable rather than simulated.
- No multipage atomicity, partial-page recovery, exact provider charge, paid allocation, grant or
  end-to-end Group flow is claimed. Provider TEST acceptance and event repair remain unfinished.
