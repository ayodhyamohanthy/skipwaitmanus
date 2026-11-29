import { describe, expect, it } from "vitest";
import { isStaleGroupProviderEvent, readGroupProviderEvent } from "./groupPlanProvider";

type ResourceKind = "transaction" | "invoice" | "subscription";

const eventResources = [
  ["payment_succeeded", "transaction"],
  ["payment_failed", "transaction"],
  ["payment_refunded", "transaction"],
  ["invoice_generated", "invoice"],
  ["invoice_updated", "invoice"],
  ["subscription_created", "subscription"],
  ["subscription_renewed", "subscription"],
  ["subscription_cancelled", "subscription"],
] as const;

function resource(kind: ResourceKind, version: number | null, id = `${kind}_fixture`) {
  return { kind, id, version };
}

function providerEvent(eventType: string, kind: ResourceKind, version: number | null = 20) {
  return {
    id: "ev_group_fixture",
    object: "event",
    api_version: "v2",
    event_type: eventType,
    occurred_at: 1_795_910_400,
    content: {
      [kind]: {
        id: `${kind}_fixture`,
        object: kind,
        ...(version === null ? {} : { resource_version: version }),
      },
    },
  };
}

describe("Group provider v2 event projection", () => {
  it("rejects an absent event id or content", () => {
    const payload = providerEvent("payment_succeeded", "transaction");
    const { id: _id, ...withoutId } = payload;
    const { content: _content, ...withoutContent } = payload;
    expect(() => readGroupProviderEvent(withoutId)).toThrow();
    expect(() => readGroupProviderEvent(withoutContent)).toThrow();
  });

  it.each(eventResources)("reads %s from its %s resource", (eventType, kind) => {
    expect(readGroupProviderEvent(providerEvent(eventType, kind))).toStrictEqual({
      eventId: "ev_group_fixture",
      eventType,
      supported: true,
      resource: resource(kind, 20),
    });
  });

  it.each(eventResources)("refuses %s without its %s resource", (eventType, kind) => {
    expect(() => readGroupProviderEvent({
      ...providerEvent(eventType, kind),
      content: { customer: { id: "customer_fixture", object: "customer" } },
    })).toThrow();
  });

  it.each(eventResources)("keeps an absent %s resource version unorderable", (eventType, kind) => {
    expect(readGroupProviderEvent(providerEvent(eventType, kind, null))).toStrictEqual({
      eventId: "ev_group_fixture",
      eventType,
      supported: true,
      resource: resource(kind, null),
    });
  });

  it.each(["customer_changed", "payment.succeeded", "invoice.paid"] as const)(
    "does not infer support or a resource for %s",
    eventType => {
      expect(readGroupProviderEvent(providerEvent(eventType, "transaction"))).toStrictEqual({
        eventId: "ev_group_fixture", eventType, supported: false, resource: null,
      });
    },
  );

  it.each([{ api_version: "v1" }, {}] as const)("refuses a non-v2 envelope: %j", apiVersion => {
    const { id, object, event_type, occurred_at, content } = providerEvent("payment_succeeded", "transaction");
    expect(() => readGroupProviderEvent({ id, object, event_type, occurred_at, content, ...apiVersion })).toThrow();
  });

  it.each(eventResources)("ignores an envelope version for %s", (eventType, kind) => {
    expect(readGroupProviderEvent({
      ...providerEvent(eventType, kind), resource_version: 999_999,
    })).toStrictEqual({
      eventId: "ev_group_fixture", eventType, supported: true, resource: resource(kind, 20),
    });
  });

  it("does not substitute an envelope version for an absent nested version", () => {
    expect(readGroupProviderEvent({
      ...providerEvent("payment_succeeded", "transaction", null), resource_version: 999_999,
    })).toStrictEqual({
      eventId: "ev_group_fixture", eventType: "payment_succeeded",
      supported: true, resource: resource("transaction", null),
    });
  });

  it.each([
    ["transaction", "payment_succeeded", -1],
    ["transaction", "payment_succeeded", Number.MAX_SAFE_INTEGER + 1],
    ["invoice", "invoice_generated", -1],
    ["invoice", "invoice_generated", Number.MAX_SAFE_INTEGER + 1],
    ["subscription", "subscription_created", -1],
    ["subscription", "subscription_created", Number.MAX_SAFE_INTEGER + 1],
    ["transaction", "payment_succeeded", 1.5],
  ] as const)("refuses invalid %s versions (%s, %s)", (kind, eventType, version) => {
    expect(() => readGroupProviderEvent(providerEvent(eventType, kind, version))).toThrow();
  });

  it("returns only the event projection, never additional customer PII", () => {
    const payload = providerEvent("invoice_generated", "invoice");
    expect(readGroupProviderEvent({
      ...payload,
      content: {
        ...payload.content,
        customer: {
          id: "customer_fixture", object: "customer", email: "private@example.test",
          first_name: "Private", last_name: "Fixture", phone: "+12025550123",
        },
      },
    })).toStrictEqual({
      eventId: "ev_group_fixture", eventType: "invoice_generated",
      supported: true, resource: resource("invoice", 20),
    });
  });
});

describe("Group provider resource-scoped event ordering", () => {
  it.each([
    ["older version", 19, resource("transaction", 20), true],
    ["equal version replay", 20, resource("transaction", 20), true],
    ["higher version", 21, resource("transaction", 20), false],
    ["missing incoming version", null, resource("transaction", 20), true],
    ["both versions missing on the same resource", null, resource("transaction", null), true],
    ["known incoming version with unversioned stored resource", 20, resource("transaction", null), false],
    ["different resource kind", 19, resource("invoice", Number.MAX_SAFE_INTEGER, "transaction_fixture"), false],
    ["different resource ID", 19, resource("transaction", Number.MAX_SAFE_INTEGER, "other_fixture"), false],
    ["unversioned incoming, different kind", null, resource("invoice", Number.MAX_SAFE_INTEGER, "transaction_fixture"), false],
    ["unversioned incoming, different ID", null, resource("transaction", Number.MAX_SAFE_INTEGER, "other_fixture"), false],
    ["first versioned event", 20, null, false],
    ["first unversioned event", null, null, false],
  ] as const)("handles %s", (_label, version, storedResource, stale) => {
    const incoming = readGroupProviderEvent(providerEvent("payment_succeeded", "transaction", version));
    expect(isStaleGroupProviderEvent(incoming, storedResource)).toBe(stale);
  });

  it.each([
    [resource("transaction", 20), true],
    [resource("transaction", null), true],
    [null, false],
  ] as const)("treats a null incoming resource as unorderable against %j", (storedResource, stale) => {
    const incoming = readGroupProviderEvent(providerEvent("customer_changed", "transaction"));
    expect(isStaleGroupProviderEvent(incoming, storedResource)).toBe(stale);
  });

  it.each(eventResources)("permits a first %s without inferring payment state", (eventType, kind) => {
    const incoming = readGroupProviderEvent(providerEvent(eventType, kind));
    expect(isStaleGroupProviderEvent(incoming, null)).toBe(false);
  });
});
