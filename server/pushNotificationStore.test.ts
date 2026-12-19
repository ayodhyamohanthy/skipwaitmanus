import { describe, expect, it } from "vitest";
import {
  PushStoreError, dailyCapConsumed, deleteOperationDigest, enqueuePushNotificationTx,
  isQuietMinute, localMinuteOfDay, nextQuietEnd, preferencesOperationDigest,
  sessionChainIdFromSessionKey, subscriptionOperationDigest, utcDayOf,
  type PushActor, type PushTx,
} from "./pushNotificationStore";
import { pushPreferencesInputSchema, pushSubscriptionDeleteInputSchema, pushSubscriptionInputSchema } from "../shared/pushNotifications";

const CHAIN = "00000000-0000-4000-8000-000000000001";
const ACTOR: PushActor = { canonicalPersonId: 11, recipientUserId: 22, sessionChainId: CHAIN };
const ENDPOINT = "https://fcm.googleapis.com/fcm/send/abc123";

describe("session chain binding", () => {
  it("accepts only an app-issued UUID chain and refuses hosted-only or malformed keys", () => {
    expect(sessionChainIdFromSessionKey(`app:${CHAIN.toUpperCase()}`)).toBe(CHAIN);
    expect(sessionChainIdFromSessionKey("workos:session_01abc")).toBeUndefined();
    expect(sessionChainIdFromSessionKey("app:not-a-uuid")).toBeUndefined();
    expect(sessionChainIdFromSessionKey(undefined)).toBeUndefined();
  });
});

describe("quiet hours and DST", () => {
  const start = 22 * 60, end = 8 * 60;
  it("recognises overnight and same-day quiet windows", () => {
    expect(isQuietMinute(23 * 60, start, end)).toBe(true);
    expect(isQuietMinute(7 * 60 + 59, start, end)).toBe(true);
    expect(isQuietMinute(8 * 60, start, end)).toBe(false);
    expect(isQuietMinute(12 * 60, 9 * 60, 17 * 60)).toBe(true);
    expect(isQuietMinute(17 * 60, 9 * 60, 17 * 60)).toBe(false);
  });

  it("returns the next quiet-end instant or null outside quiet hours", () => {
    expect(localMinuteOfDay(new Date("2026-12-10T17:30:00Z"), "Asia/Kolkata")).toBe(23 * 60);
    expect(nextQuietEnd(new Date("2026-12-10T12:00:00Z"), "UTC", start, end)).toBeNull();
    expect(nextQuietEnd(new Date("2026-12-10T23:00:00Z"), "UTC", start, end)?.toISOString()).toBe("2026-12-11T08:00:00.000Z");
    expect(nextQuietEnd(new Date("2026-12-10T06:00:00Z"), "UTC", start, end)?.toISOString()).toBe("2026-12-10T08:00:00.000Z");
    expect(nextQuietEnd(new Date("2026-12-10T17:30:00Z"), "Asia/Kolkata", start, end)?.toISOString()).toBe("2026-12-11T02:30:00.000Z");
    expect(nextQuietEnd(new Date("2026-12-10T10:00:00Z"), "UTC", 9 * 60, 17 * 60)?.toISOString()).toBe("2026-12-10T17:00:00.000Z");
    expect(() => nextQuietEnd(new Date(), "UTC", 60, 60)).toThrow();
  });

  it("keeps local wall-clock quiet end across DST spring-forward and fall-back", () => {
    // America/New_York springs forward 2026-03-08 02:00 EST -> 03:00 EDT; 01:30 EST is 06:30Z, 08:00 EDT is 12:00Z.
    expect(nextQuietEnd(new Date("2026-03-08T06:30:00Z"), "America/New_York", start, end)?.toISOString()).toBe("2026-03-08T12:00:00.000Z");
    // Falls back 2026-11-01 02:00 EDT -> 01:00 EST; 01:30 EDT is 05:30Z, 08:00 EST is 13:00Z.
    expect(nextQuietEnd(new Date("2026-11-01T05:30:00Z"), "America/New_York", start, end)?.toISOString()).toBe("2026-11-01T13:00:00.000Z");
  });
});

describe("daily cap", () => {
  it("counts one admitted logical update per canonical person per UTC calendar day", () => {
    expect(utcDayOf(new Date("2026-12-16T23:59:59.999Z"))).toBe("2026-12-16");
    expect(dailyCapConsumed(new Date("2026-12-16T00:00:00.000Z"), new Date("2026-12-16T23:59:59.999Z"))).toBe(true);
    expect(dailyCapConsumed(new Date("2026-12-15T23:59:59.999Z"), new Date("2026-12-16T00:00:00.000Z"))).toBe(false);
    expect(dailyCapConsumed(null, new Date("2026-12-16T12:00:00Z"))).toBe(false);
  });
});

describe("operation digests", () => {
  it("bind action, actor, session chain and every input field; a changed replay differs", () => {
    const subscription = pushSubscriptionInputSchema.parse({
      version: 1, operationId: "00000000-0000-4000-8000-000000000002", installationId: "00000000-0000-4000-8000-000000000003",
      expectedGeneration: 0, endpoint: ENDPOINT, vapidKeyId: "a".repeat(64), timeZone: "Asia/Kolkata",
    });
    const base = subscriptionOperationDigest(subscription, ACTOR);
    expect(base).toMatch(/^[a-f0-9]{64}$/);
    expect(subscriptionOperationDigest({ ...subscription, timeZone: "UTC" }, ACTOR)).not.toBe(base);
    expect(subscriptionOperationDigest(subscription, { ...ACTOR, sessionChainId: "00000000-0000-4000-8000-000000000009" })).not.toBe(base);
    const preferences = pushPreferencesInputSchema.parse({
      version: 1, operationId: "00000000-0000-4000-8000-000000000004", expectedGeneration: 1,
      subscriptionId: CHAIN, timeZone: "Asia/Kolkata", quietStartMinute: 1320, quietEndMinute: 480,
    });
    expect(preferencesOperationDigest(preferences, ACTOR)).not.toBe(base);
    expect(preferencesOperationDigest({ ...preferences, quietEndMinute: 420 }, ACTOR)).not.toBe(preferencesOperationDigest(preferences, ACTOR));
    const deletion = pushSubscriptionDeleteInputSchema.parse({
      version: 1, operationId: "00000000-0000-4000-8000-000000000005", expectedGeneration: 1,
    });
    expect(deleteOperationDigest(deletion, ACTOR, CHAIN)).not.toBe(preferencesOperationDigest(preferences, ACTOR));
  });
});

describe("transactional event enqueue", () => {
  function fakeTx(affectedRows = 1, storedId?: string) {
    const values: Array<Record<string, unknown>> = [];
    const tx = {
      insert: () => ({
        values: (row: Record<string, unknown>) => {
          values.push(row);
          return { onDuplicateKeyUpdate: async () => [{ affectedRows }] };
        },
      }),
      select: () => ({ from: () => ({ where: () => ({ limit: async () => [{ id: storedId ?? String(values[0]?.id ?? "stored-event") }] }) }) }),
    };
    return { tx: tx as unknown as PushTx, values };
  }

  it("writes a source event in pending state with a 24-hour expiry and no notification body", async () => {
    const { tx, values } = fakeTx(1);
    const now = new Date("2026-12-16T10:00:00.000Z");
    const result = await enqueuePushNotificationTx(tx, {
      notificationId: 5, canonicalPersonId: 11, recipientUserId: 22, kind: "referrer_request",
      requestId: 7, requestRevision: 2, companyId: 3, employmentEpoch: 0,
    }, now);
    expect(result).toEqual({ eventId: String(values[0]?.id), inserted: true });
    const row = values[0];
    expect(row).toMatchObject({
      notificationId: 5, canonicalPersonId: 11, recipientUserId: 22, kind: "referrer_request",
      requestId: 7, requestRevision: 2, companyId: 3, employmentEpoch: 0,
      state: "pending", admittedAt: null, outcome: null, createdAt: now,
      expiresAt: new Date("2026-12-17T10:00:00.000Z"),
    });
    expect(Object.keys(row ?? {})).not.toContain("title");
    expect(Object.keys(row ?? {})).not.toContain("body");
  });

  it("reports an idempotent replay without inserting a second logical event", async () => {
    const { tx, values } = fakeTx(0, "existing-event");
    expect((await enqueuePushNotificationTx(tx, {
      notificationId: 5, canonicalPersonId: 11, recipientUserId: 22, kind: "seeker_accepted", requestId: 7,
    })).inserted).toBe(false);
    expect(String(values[0]?.id)).not.toBe("existing-event");
  });

  it("rejects referrer events without company/epoch and seeker events that carry them", async () => {
    const { tx } = fakeTx(1);
    await expect(enqueuePushNotificationTx(tx, { notificationId: 1, canonicalPersonId: 1, recipientUserId: 1, kind: "referrer_request", requestId: 1 }))
      .rejects.toBeInstanceOf(PushStoreError);
    await expect(enqueuePushNotificationTx(tx, { notificationId: 1, canonicalPersonId: 1, recipientUserId: 1, kind: "seeker_accepted", requestId: 1, companyId: 2, employmentEpoch: 0 }))
      .rejects.toBeInstanceOf(PushStoreError);
    await expect(enqueuePushNotificationTx(tx, { notificationId: 0, canonicalPersonId: 1, recipientUserId: 1, kind: "seeker_accepted" }))
      .rejects.toBeInstanceOf(PushStoreError);
  });
});
