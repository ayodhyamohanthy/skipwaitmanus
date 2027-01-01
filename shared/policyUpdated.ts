/**
 * One source for the public policy dates (owner, 23 Dec 2026): a payment reviewer compares a
 * corrected policy body against its own last-updated line, so a stale date on a page whose body
 * changed is a defect that stalls a review. The date lives here rather than in each page, and a
 * test holds the payment-facing pages to the same day, so the next content change cannot leave one
 * page behind.
 *
 * `paymentPolicies` are the pages Razorpay and any other reviewer reads together: they move as one.
 */
export const PAYMENT_POLICY_UPDATED = "23 Dec 2026";

export const POLICY_UPDATED_AT = {
  terms: PAYMENT_POLICY_UPDATED,
  refunds: PAYMENT_POLICY_UPDATED,
  cancellations: PAYMENT_POLICY_UPDATED,
  guidelines: PAYMENT_POLICY_UPDATED,
  // Not payment-facing; each carries the date its own content last changed.
  about: "October 18, 2026",
  contact: "September 23, 2026",
  shipping: "September 23, 2026",
  support: "December 18, 2026",
  trust: "18 Dec 2026",
} as const;

export type PolicyPageKey = keyof typeof POLICY_UPDATED_AT;

export const PAYMENT_POLICY_PAGES = ["terms", "refunds", "cancellations", "guidelines"] as const satisfies readonly PolicyPageKey[];
