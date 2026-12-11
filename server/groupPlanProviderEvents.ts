import { z } from "zod";

// Provider identifiers are not repository UUIDs. Bounds follow the v2 resource docs:
// https://apidocs.chargebee.com/docs/api/transactions/transaction-object
// https://apidocs.chargebee.com/docs/api/invoices/invoice-object
// https://apidocs.chargebee.com/docs/api/subscriptions/subscription-object
const resourceVersionSchema = z.number().int().nonnegative().safe();
const transactionSchema = z.object({
  id: z.string().min(1).max(40),
  resource_version: resourceVersionSchema.optional(),
});
const invoiceSchema = z.object({
  id: z.string().min(1).max(50),
  resource_version: resourceVersionSchema.optional(),
});
const subscriptionSchema = z.object({
  id: z.string().min(1).max(50),
  resource_version: resourceVersionSchema.optional(),
});

/** Local v2 boundary: unrelated provider fields, including PII, are stripped. */
export const groupProviderEventSchema = z.object({
  id: z.string().min(1).max(40),
  api_version: z.literal("v2"),
  event_type: z.string().min(1).max(100),
  occurred_at: z.number().int().nonnegative().safe(),
  content: z.object({
    invoice: invoiceSchema.optional(),
    transaction: transactionSchema.optional(),
    subscription: subscriptionSchema.optional(),
  }),
});
export type GroupProviderEvent = z.infer<typeof groupProviderEventSchema>;

// Chargebee v2 event names and resource-scoped ordering, checked 2026-11-30:
// https://apidocs.chargebee.com/docs/api/events
export const GROUP_PROVIDER_EVENT_TYPES = [
  "payment_succeeded",
  "payment_failed",
  "payment_refunded",
  "invoice_generated",
  "invoice_updated",
  "subscription_created",
  "subscription_renewed",
  "subscription_cancelled",
] as const;

export type GroupProviderResourceVersion = Readonly<{
  kind: "transaction" | "invoice" | "subscription";
  id: string;
  version: number | null;
}>;

const eventResourceKinds = {
  payment_succeeded: "transaction",
  payment_failed: "transaction",
  payment_refunded: "transaction",
  invoice_generated: "invoice",
  invoice_updated: "invoice",
  subscription_created: "subscription",
  subscription_renewed: "subscription",
  subscription_cancelled: "subscription",
} as const satisfies Record<(typeof GROUP_PROVIDER_EVENT_TYPES)[number], GroupProviderResourceVersion["kind"]>;

export type GroupProviderEventOutcome = Readonly<{
  eventId: string;
  eventType: string;
}> & (
  | Readonly<{ supported: true; resource: GroupProviderResourceVersion }>
  | Readonly<{ supported: false; resource: null }>
);

function isSupportedEventType(eventType: string): eventType is keyof typeof eventResourceKinds {
  return Object.prototype.hasOwnProperty.call(eventResourceKinds, eventType);
}

/**
 * Projects resource identity/order only; neither authenticates events nor proves
 * payment settlement. A supported type is not authorization or payment evidence.
 */
export function readGroupProviderEvent(body: unknown): GroupProviderEventOutcome {
  const parsed = groupProviderEventSchema.safeParse(body);
  if (!parsed.success) throw new Error("Invalid Group provider v2 event.");
  const event = parsed.data;
  const identity = { eventId: event.id, eventType: event.event_type };
  if (!isSupportedEventType(event.event_type)) {
    return { ...identity, supported: false, resource: null };
  }
  const kind = eventResourceKinds[event.event_type];
  const resource = event.content[kind];
  if (!resource) throw new Error("Invalid Group provider v2 event.");
  return {
    ...identity,
    supported: true,
    resource: { kind, id: resource.id, version: resource.resource_version ?? null },
  };
}

/**
 * Compare versions only within one resource; equal versions are replays.
 * A false result only means not known stale, never permission to settle or grant.
 * The caller scopes stored resources to the already-authenticated provider site.
 */
export function isStaleGroupProviderEvent(
  incoming: GroupProviderEventOutcome,
  storedResource: GroupProviderResourceVersion | null,
): boolean {
  if (storedResource === null) return false;
  const resource = incoming.resource;
  if (resource === null) return true;
  if (resource.kind !== storedResource.kind || resource.id !== storedResource.id) return false;
  if (resource.version === null) return true;
  if (storedResource.version === null) return false;
  return resource.version <= storedResource.version;
}
