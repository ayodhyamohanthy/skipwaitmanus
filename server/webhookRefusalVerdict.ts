// SCANNER-NOISE (owner, 28 Dec 2026): what one or more refused Chargebee webhook requests mean.
//
// Anyone can POST to /api/chargebee/webhook, so a 401 recorded on our side is not by itself
// evidence that Chargebee was refused. On 27 Dec the single refusal the daily money check counted
// came from a generic client that had probed the same path with GET a moment earlier, while
// Chargebee's own event list showed nothing delivered for six days. An alarm that fires on internet
// scanners is an alarm that gets skimmed, and the secret-drift rule it exists for dies with it.
//
// So a refusal is a finding only when Chargebee's own delivery log shows a failed delivery in the
// same window. With no provider evidence it stays a finding, worded as unverified, because a silent
// drift on a live money path is worse than one alarm that says it could not check.
export type WebhookRefusalVerdict =
  /** Nothing was refused; say nothing. */
  | { kind: "none" }
  /** A finding: a real provider delivery failed, or the provider could not be read to rule one out. */
  | { kind: "finding"; providerFailedDeliveries: number | null }
  /** A refusal with no provider delivery behind it: still counted, in the coverage lines, never a finding. */
  | { kind: "coverage" };

export function webhookRefusalVerdict(refused: number, providerFailedDeliveries: number | null): WebhookRefusalVerdict {
  if (!(refused > 0)) return { kind: "none" };
  if (providerFailedDeliveries === null) return { kind: "finding", providerFailedDeliveries: null };
  if (providerFailedDeliveries > 0) return { kind: "finding", providerFailedDeliveries };
  return { kind: "coverage" };
}
