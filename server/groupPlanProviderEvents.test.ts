import { describe, expect, it } from "vitest";
import {
  isStaleGroupProviderEvent,
  readGroupProviderEvent,
  type GroupProviderResourceVersion,
} from "./groupPlanProviderEvents";

type ResourceKind = GroupProviderResourceVersion["kind"];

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
    expect(() => readGroupProviderEvent(withoutId)).toThrow("Invalid Group provider v2 event.");
    expect(() => readGroupProviderEvent(withoutContent)).toThrow("Invalid Group provider v2 event.");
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
    })).toThrow("Invalid Group provider v2 event.");
  });

  it.each(eventResources)("refuses %s with another resource instead of %s", (eventType, kind) => {
    const wrongKind = kind === "invoice" ? "subscription" : "invoice";
    expect(() => readGroupProviderEvent(providerEvent(eventType, wrongKind))).toThrow(
      "Invalid Group provider v2 event.",
    );
  });

  it.each(eventResources)("requires the %s resource identity (%s)", (eventType, kind) => {
    for (const value of [{}, { id: "" }, { id: null }, { id: 7 }, null]) {
      expect(() => readGroupProviderEvent({
        ...providerEvent(eventType, kind),
        content: { [kind]: value },
      })).toThrow("Invalid Group provider v2 event.");
    }
  });

  it.each([
    ["payment_succeeded", "transaction", 40],
    ["invoice_generated", "invoice", 50],
    ["subscription_created", "subscription", 50],
  ] as const)("uses provider ID bounds for %s (%s, %s)", (eventType, kind, maxLength) => {
    const payload = providerEvent(eventType, kind);
    expect(readGroupProviderEvent({
      ...payload, content: { [kind]: { id: "x".repeat(maxLength) } },
    }).resource?.id).toBe("x".repeat(maxLength));
    expect(() => readGroupProviderEvent({
      ...payload, content: { [kind]: { id: "x".repeat(maxLength + 1) } },
    })).toThrow("Invalid Group provider v2 event.");
  });

  it.each(eventResources)("keeps an absent %s resource version unorderable", (eventType, kind) => {
    expect(readGroupProviderEvent(providerEvent(eventType, kind, null))).toStrictEqual({
      eventId: "ev_group_fixture",
      eventType,
      supported: true,
      resource: resource(kind, null),
    });
  });

  it.each([
    "customer_changed", "payment.succeeded", "payment.failed", "payment.refunded",
    "invoice.paid", "invoice.updated", "subscription.created", "subscription.renewed",
    "subscription.cancelled", "constructor", "__proto__",
  ] as const)("does not infer support or a resource for %s", eventType => {
    expect(readGroupProviderEvent(providerEvent(eventType, "transaction"))).toStrictEqual({
      eventId: "ev_group_fixture", eventType, supported: false, resource: null,
    });
  });

  it("returns unsupported for an unknown type without a known resource", () => {
    expect(readGroupProviderEvent({
      ...providerEvent("customer_changed", "transaction"),
      content: { customer: { id: "customer_fixture", email: "private@example.test" } },
    })).toStrictEqual({
      eventId: "ev_group_fixture", eventType: "customer_changed", supported: false, resource: null,
    });
  });

  it.each([{ api_version: "v1" }, { api_version: "v3" }, {}] as const)(
    "refuses a non-v2 envelope: %j", apiVersion => {
      const { id, object, event_type, occurred_at, content } = providerEvent("payment_succeeded", "transaction");
      expect(() => readGroupProviderEvent({ id, object, event_type, occurred_at, content, ...apiVersion })).toThrow(
        "Invalid Group provider v2 event.",
      );
    },
  );

  it.each(eventResources)("ignores an envelope version for %s", (eventType, kind) => {
    expect(readGroupProviderEvent({
      ...providerEvent(eventType, kind), resource_version: 999_999,
    })).toStrictEqual({
      eventId: "ev_group_fixture", eventType, supported: true, resource: resource(kind, 20),
    });
  });

  it.each(eventResources)("does not substitute an envelope version for an absent %s version", (eventType, kind) => {
    expect(readGroupProviderEvent({
      ...providerEvent(eventType, kind, null), resource_version: 999_999,
    })).toStrictEqual({
      eventId: "ev_group_fixture", eventType, supported: true, resource: resource(kind, null),
    });
  });

  it.each(eventResources)("refuses invalid nested %s versions (%s)", (eventType, kind) => {
    for (const version of [-1, Number.MAX_SAFE_INTEGER + 1, 1.5, NaN, Infinity, "20", null]) {
      expect(() => readGroupProviderEvent({
        ...providerEvent(eventType, kind),
        resource_version: 20,
        content: { [kind]: { id: `${kind}_fixture`, resource_version: version } },
      })).toThrow("Invalid Group provider v2 event.");
    }
  });

  it.each([0, Number.MAX_SAFE_INTEGER])("preserves a safely represented resource version %s", version => {
    expect(readGroupProviderEvent(providerEvent("payment_succeeded", "transaction", version)).resource).toStrictEqual(
      resource("transaction", version),
    );
  });

  it.each([
    { id: "" }, { id: "x".repeat(41) }, { event_type: "" }, { occurred_at: -1 },
    { occurred_at: 1.5 }, { occurred_at: Number.MAX_SAFE_INTEGER + 1 }, { content: null },
  ])("refuses an invalid event envelope: %j", fields => {
    expect(() => readGroupProviderEvent({
      ...providerEvent("payment_succeeded", "transaction"), ...fields,
    })).toThrow("Invalid Group provider v2 event.");
  });

  it("projects a multi-resource v2 payment without inferring settlement or exposing PII", () => {
    expect(readGroupProviderEvent({
      ...providerEvent("payment_succeeded", "transaction", 1_795_910_400_010),
      source: "api",
      user: "private@example.test",
      origin_user: "private@example.test",
      content: {
        transaction: {
          id: "txn_fixture", object: "transaction", resource_version: 1_795_910_400_010,
          customer_id: "customer_fixture", subscription_id: "sub_fixture", type: "payment",
          status: "success", amount: 449, currency_code: "USD", masked_card_number: "************1111",
        },
        invoice: {
          id: "inv_fixture", object: "invoice", resource_version: 1_795_910_400_020,
          status: "paid", amount_paid: 449, currency_code: "USD",
          billing_address: { first_name: "Private", last_name: "Fixture" },
        },
        subscription: {
          id: "sub_fixture", object: "subscription", resource_version: 1_795_910_400_030,
          status: "active", current_term_start: 1_795_910_400, current_term_end: 1_798_502_400,
        },
        customer: {
          id: "customer_fixture", object: "customer", email: "private@example.test",
          first_name: "Private", last_name: "Fixture", phone: "+12025550123",
        },
      },
    })).toStrictEqual({
      eventId: "ev_group_fixture", eventType: "payment_succeeded", supported: true,
      resource: resource("transaction", 1_795_910_400_010, "txn_fixture"),
    });
  });

  it("returns only the invoice projection, never additional customer PII", () => {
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

  it("does not leak invalid values, unrelated PII or Zod issues in errors", () => {
    const payload = providerEvent("payment_succeeded", "transaction");
    for (const invalid of [
      { ...payload, api_version: "private@example.test" },
      { ...payload, content: { transaction: { id: "txn_fixture", resource_version: "private@example.test" } } },
      { ...payload, content: { customer: { email: "private@example.test", phone: "+12025550123" } } },
    ]) {
      let caught: unknown;
      try {
        readGroupProviderEvent(invalid);
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(Error);
      expect((caught as Error).message).toBe("Invalid Group provider v2 event.");
      expect(String(caught)).not.toContain("private@example.test");
      expect(String(caught)).not.toContain("+12025550123");
      expect(caught).not.toHaveProperty("issues");
      expect(caught).not.toHaveProperty("cause");
    }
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
    expect(incoming.supported).toBe(false);
    expect(isStaleGroupProviderEvent(incoming, storedResource)).toBe(stale);
  });

  it.each(eventResources)("permits a first %s without inferring payment state", (eventType, kind) => {
    const incoming = readGroupProviderEvent(providerEvent(eventType, kind));
    expect(isStaleGroupProviderEvent(incoming, null)).toBe(false);
  });

  it.each(eventResources)("orders %s only against the same %s", (eventType, kind) => {
    const incoming = readGroupProviderEvent(providerEvent(eventType, kind, 20));
    expect(isStaleGroupProviderEvent(incoming, resource(kind, 21))).toBe(true);
    expect(isStaleGroupProviderEvent(incoming, resource(kind, 20))).toBe(true);
    expect(isStaleGroupProviderEvent(incoming, resource(kind, 19))).toBe(false);
    expect(isStaleGroupProviderEvent(incoming, resource(kind, Number.MAX_SAFE_INTEGER, "different_fixture"))).toBe(false);
    const unversioned = readGroupProviderEvent(providerEvent(eventType, kind, null));
    expect(isStaleGroupProviderEvent(unversioned, resource(kind, 20))).toBe(true);
    expect(isStaleGroupProviderEvent(unversioned, resource(kind, 20, "different_fixture"))).toBe(false);
  });

  it("does not suppress another invoice, transaction or subscription after a newer resource", () => {
    for (const [eventType, kind] of eventResources) {
      const stored = resource(kind, 1_795_910_400_999, `${kind}_previous`);
      const payload = providerEvent(eventType, kind, 1_795_910_400_001);
      const incoming = readGroupProviderEvent({
        ...payload,
        content: { [kind]: { id: `${kind}_next`, resource_version: 1_795_910_400_001 } },
      });
      expect(isStaleGroupProviderEvent(incoming, stored)).toBe(false);
    }
  });

  it("treats equal safe boundary versions as replays without arithmetic", () => {
    for (const version of [0, Number.MAX_SAFE_INTEGER]) {
      const incoming = readGroupProviderEvent(providerEvent("payment_succeeded", "transaction", version));
      expect(isStaleGroupProviderEvent(incoming, resource("transaction", version))).toBe(true);
    }
  });
});
