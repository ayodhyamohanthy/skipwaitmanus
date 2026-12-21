/**
 * The hosted pages a Chargebee v2 paid event must be matched against.
 *
 * A plan checkout and a credit-pack checkout live in different intent tables
 * (`subscriptionCheckoutIntents` and `paymentFulfillments`), and a v2 event
 * carries no hosted page and no pass-through content, so the resolver has to
 * search both. Searching only pack intents is why a paid plan invoice could
 * never find the page that started it.
 */
export type PendingIntentRow = { hostedPageId: string | null };

export async function pendingHostedPageIdsForPayment(readers: {
  paymentIntents: () => Promise<PendingIntentRow[]>;
  subscriptionIntents: () => Promise<PendingIntentRow[]>;
}): Promise<string[]> {
  const [paymentIntents, subscriptionIntents] = await Promise.all([readers.paymentIntents(), readers.subscriptionIntents()]);
  const ids: string[] = [];
  for (const row of [...paymentIntents, ...subscriptionIntents]) {
    if (row.hostedPageId && !ids.includes(row.hostedPageId)) ids.push(row.hostedPageId);
  }
  return ids;
}
