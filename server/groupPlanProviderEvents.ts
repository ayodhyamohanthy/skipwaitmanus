import { z } from "zod";

const resourceSchema = z.object({
  id: z.string().min(1).max(100),
  resource_version: z.number().int().nonnegative().safe().optional(),
});

/** Local v2 boundary: unrelated provider fields, including PII, are stripped. */
export const groupProviderEventSchema = z.object({
  id: z.string().min(1).max(40),
  api_version: z.literal("v2"),
  event_type: z.string().min(1).max(100),
  occurred_at: z.number().int().nonnegative().safe(),
  content: z.object({
    invoice: resourceSchema.optional(),
    transaction: resourceSchema.optional(),
    subscription: resourceSchema.optional(),
  }),
});
export type GroupProviderEvent = z.infer<typeof groupProviderEventSchema>;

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

/** Projects resource identity/order only; neither authenticates nor settles payment. */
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
  if (!resource) throw new Error("Group provider event is missing its required resource.");
  return {
    ...identity,
    supported: true,
    resource: { kind, id: resource.id, version: resource.resource_version ?? null },
  };
}

/** Compare versions only within one resource; equal versions are replays. */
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
