import { describe, expect, it } from "vitest";
import {
  MAX_ACTIVE_PUSH_INSTALLATIONS,
  MAX_PUSH_UPDATES_PER_UTC_DAY,
  PUSH_STORAGE_BLUEPRINT,
  WEB_PUSH_ENABLED,
  pushEventSchema,
  pushOutcomeSchema,
  pushPreferencesInputSchema,
  pushPreviewInputSchema,
  pushPreviewSchema,
  pushReasonSchema,
  pushStateSchema,
  pushSubscriptionDeleteInputSchema,
  pushSubscriptionInputSchema,
  pushSubscriptionResponseSchema,
} from "./pushNotifications";

const operationId = "11111111-1111-4111-8111-111111111111";
const installationId = "22222222-2222-4222-8222-222222222222";
const subscriptionId = "33333333-3333-4333-8333-333333333333";
const endpoint = "https://fcm.googleapis.com/fcm/send/opaque-token";
const keyId = "a".repeat(64);
// Public NIST P-256 generator point: deterministic, not a provisioned VAPID key.
const x = "6b17d1f2e12c4247f8bce6e563a440f277037d812deb33a0f4a13945d898c296";
const y = "4fe342e2fe1a7f9b8ee7eb4a7c0f9e162bce33576b315ececbb6406837bf51f5";
const field = "ffffffff00000001000000000000000000000000ffffffffffffffffffffffff";
const encodePoint = (hex: string) => Buffer.from(hex, "hex").toString("base64url");
const publicKey = encodePoint(`04${x}${y}`);
const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
const subscription = {
  version: 1,
  operationId,
  installationId,
  expectedGeneration: 0,
  endpoint,
  vapidKeyId: keyId,
  timeZone: "America/Los_Angeles",
};

 describe("push v1 wire contracts", () => {
  it("keeps the feature dark and follows the canonical-person daily and device caps", () => {
    expect(WEB_PUSH_ENABLED).toBe(false);
    expect(MAX_PUSH_UPDATES_PER_UTC_DAY).toBe(1);
    expect(MAX_ACTIVE_PUSH_INSTALLATIONS).toBe(3);
  });

  it("accepts the exact v1 subscription contract and rejects extra, malformed or unsafe fields", () => {
    expect(pushSubscriptionInputSchema.parse(subscription)).toEqual(subscription);
    for (const value of [
      { ...subscription, personId: 7 },
      { ...subscription, email: "private@example.invalid" },
      { ...subscription, role: "referrer" },
      { ...subscription, body: "private notification" },
      { ...subscription, operationId: "not-a-uuid" },
      { ...subscription, installationId: "11111111-1111-4111-7111-111111111111" },
      { ...subscription, expectedGeneration: -1 },
      { ...subscription, expectedGeneration: 0.5 },
      { ...subscription, expectedGeneration: Number.MAX_SAFE_INTEGER + 1 },
      { ...subscription, endpoint: "http://fcm.googleapis.com/fcm/send/token" },
      { ...subscription, endpoint: "https://user:secret@fcm.googleapis.com/fcm/send/token" },
      { ...subscription, endpoint: "https://fcm.googleapis.com:444/fcm/send/token" },
      { ...subscription, endpoint: "https://fcm.googleapis.com/fcm/send/token#fragment" },
      { ...subscription, endpoint: "https://fcm.googleapis.com/fcm/send/token?secret=1" },
      { ...subscription, endpoint: "https://fcm.googleapis.com.evil.invalid/send/token" },
      { ...subscription, endpoint: "https://localhost/send/token" },
      { ...subscription, endpoint: `https://fcm.googleapis.com/${"x".repeat(2048)}` },
      { ...subscription, vapidKeyId: "not-a-key-id" },
      { ...subscription, timeZone: "Mars/Olympus_Mons" },
      { ...subscription, timeZone: "America/Los_Angeles\n" },
    ]) expect(pushSubscriptionInputSchema.safeParse(value).success).toBe(false);
  });

  it("bounds disable operations and successful registration responses", () => {
    const disable = { version: 1, operationId, expectedGeneration: 2 };
    expect(pushSubscriptionDeleteInputSchema.parse(disable)).toEqual(disable);
    for (const value of [
      { ...disable, unexpected: true },
      { ...disable, operationId: "bad" },
      { ...disable, expectedGeneration: -1 },
      { ...disable, expectedGeneration: Number.MAX_SAFE_INTEGER + 1 },
    ]) expect(pushSubscriptionDeleteInputSchema.safeParse(value).success).toBe(false);

    const response = { version: 1, subscriptionId, generation: 1, state: "enabled" };
    expect(pushSubscriptionResponseSchema.parse(response)).toEqual(response);
    for (const value of [
      { ...response, endpoint },
      { ...response, generation: 0 },
      { ...response, generation: Number.MAX_SAFE_INTEGER + 1 },
      { ...response, state: "pending" },
    ]) expect(pushSubscriptionResponseSchema.safeParse(value).success).toBe(false);
  });

  it("validates per-device quiet hours and timezone without weakening email preferences", () => {
    const preferences = {
      version: 1,
      operationId,
      expectedGeneration: 1,
      subscriptionId,
      timeZone: "UTC",
      quietStartMinute: 1320,
      quietEndMinute: 480,
    };
    expect(pushPreferencesInputSchema.parse(preferences)).toEqual(preferences);
    for (const value of [
      { ...preferences, notifyNewAsk: false },
      { ...preferences, email: "private@example.invalid" },
      { ...preferences, quietStartMinute: 480, quietEndMinute: 480 },
      { ...preferences, quietStartMinute: -1 },
      { ...preferences, quietEndMinute: 1440 },
      { ...preferences, quietStartMinute: 1.5 },
      { ...preferences, expectedGeneration: 0 },
      { ...preferences, timeZone: "Not/A_Timezone" },
    ]) expect(pushPreferencesInputSchema.safeParse(value).success).toBe(false);
  });

  it("accepts only safe preview variants and rejects private or arbitrary content", () => {
    expect(pushPreviewInputSchema.safeParse({ version: 1, subscriptionId, generation: 1 }).success).toBe(true);
    for (const value of [
      { version: 1, subscriptionId, generation: 0 },
      { version: 1, subscriptionId, generation: Number.MAX_SAFE_INTEGER + 1 },
      { version: 1, subscriptionId, generation: 1, requestId: 7 },
    ]) expect(pushPreviewInputSchema.safeParse(value).success).toBe(false);

    const safePreviews = [
      { version: 1, kind: "referrer_request", companyLabel: "Acme" },
      { version: 1, kind: "seeker_update" },
      { version: 1, kind: "generic" },
    ];
    for (const preview of safePreviews) expect(pushPreviewSchema.parse(preview)).toEqual(preview);
    for (const preview of [
      { version: 1, kind: "referrer_request", companyLabel: "Acme", requestId: 7 },
      { version: 1, kind: "referrer_request", companyLabel: "Acme\nPrivate text" },
      { version: 1, kind: "referrer_request", companyLabel: "https://example.invalid" },
      { version: 1, kind: "referrer_request", companyLabel: "person@example.invalid" },
      { version: 1, kind: "seeker_update", count: 3 },
      { version: 1, kind: "generic", body: "private notification" },
      { version: 1, kind: "generic", url: "https://skipwait.me/requests/123" },
      { version: 1, kind: "unknown" },
    ]) expect(pushPreviewSchema.safeParse(preview).success).toBe(false);
  });

  it("represents off/unavailable and available state without exposing device data", () => {
    const unavailable = { version: 1, state: "unavailable", reason: "disabled" };
    expect(pushStateSchema.parse(unavailable)).toEqual(unavailable);
    expect(pushStateSchema.safeParse({ ...unavailable, endpoint }).success).toBe(false);
    expect(pushStateSchema.safeParse({ version: 1, state: "unavailable", reason: "enabled" }).success).toBe(false);
    expect(pushStateSchema.safeParse({ version: 1, state: "available", publicKey: "short", vapidKeyId: keyId }).success).toBe(false);
  });

  it("accepts canonical uncompressed P-256 public points without leaking extra state", () => {
    const state = { version: 1, state: "available", publicKey, vapidKeyId: keyId };
    expect(pushStateSchema.parse(state)).toEqual(state);
    const negativeY = (BigInt(`0x${field}`) - BigInt(`0x${y}`)).toString(16).padStart(64, "0");
    expect(pushStateSchema.safeParse({ ...state, publicKey: encodePoint(`04${x}${negativeY}`) }).success).toBe(true);
    for (const extra of [{ endpoint }, { privateKey: "secret" }, { personId: 7 }]) {
      expect(pushStateSchema.safeParse({ ...state, ...extra }).success).toBe(false);
    }
  });

  it.each([
    ["wrong uncompressed prefix", encodePoint(`05${x}${y}`)],
    ["compressed point", encodePoint(`03${x}`)],
    ["truncated point", encodePoint(`04${x}${y}`).slice(0, -2)],
    ["oversized point", encodePoint(`04${x}${y}00`)],
    ["all-zero bytes", "A".repeat(87)],
    ["point at zero", encodePoint(`04${"00".repeat(64)}`)],
    ["off-curve point", encodePoint(`04${x}${y.slice(0, -2)}f4`)],
    ["x outside the field", encodePoint(`04${field}${y}`)],
    ["y outside the field", encodePoint(`04${x}${field}`)],
    ["padding", `${publicKey}=`],
    ["whitespace", `${publicKey}\n`],
    ["non-url alphabet", `+${publicKey.slice(1)}`],
    ...[1, 2, 3].map(bits => [
      `noncanonical padding bits ${bits}`,
      publicKey.slice(0, -1) + alphabet[alphabet.indexOf(publicKey.slice(-1)) + bits],
    ]),
  ])("rejects VAPID %s", (_label, malformedKey) => {
    expect(pushStateSchema.safeParse({ version: 1, state: "available", publicKey: malformedKey, vapidKeyId: keyId }).success).toBe(false);
  });

  it.each(["referrer_request", "referrer_released"])("accepts a required current snapshot epoch including legacy zero for %s", kind => {
    for (const employmentEpoch of [0, 1, 4_294_967_295]) {
      const event = { version: 1, kind, companyId: 7, employmentEpoch };
      expect(pushEventSchema.parse(event)).toEqual(event);
    }
    for (const employmentEpoch of [undefined, null, -1, 0.5, 4_294_967_296]) {
      expect(pushEventSchema.safeParse({ version: 1, kind, companyId: 7, employmentEpoch }).success).toBe(false);
    }
    expect(pushEventSchema.safeParse({ version: 1, kind: "seeker_accepted", employmentEpoch: 0 }).success).toBe(false);
  });

  it("keeps event, reason and outcome values closed and payload-free", () => {
    const referrerEvent = { version: 1, kind: "referrer_request", companyId: 7, employmentEpoch: 3 };
    expect(pushEventSchema.parse(referrerEvent)).toEqual(referrerEvent);
    expect(pushEventSchema.safeParse({ version: 1, kind: "seeker_accepted" }).success).toBe(true);
    expect(pushEventSchema.safeParse({ version: 1, kind: "direct_message" }).success).toBe(false);
    expect(pushEventSchema.safeParse({ ...referrerEvent, requestId: 7 }).success).toBe(false);
    expect(pushEventSchema.safeParse({ ...referrerEvent, employmentEpoch: -1 }).success).toBe(false);
    expect(pushReasonSchema.safeParse("daily_cap").success).toBe(true);
    expect(pushReasonSchema.safeParse("private person@example.invalid").success).toBe(false);
    expect(pushOutcomeSchema.safeParse("accepted").success).toBe(true);
    expect(pushOutcomeSchema.safeParse("provider response body").success).toBe(false);
  });

  it("exposes a static four-table blueprint rather than arbitrary stored JSON", () => {
    expect(Object.keys(PUSH_STORAGE_BLUEPRINT)).toEqual([
      "webPushRecipients", "webPushSubscriptions", "webPushEvents", "webPushDeliveries",
    ]);
    for (const table of Object.values(PUSH_STORAGE_BLUEPRINT)) {
      expect(table.engine).toBe("InnoDB");
      expect(Object.values(table.columns).some(column => column.sqlType.toUpperCase().includes("JSON"))).toBe(false);
    }
  });
});
