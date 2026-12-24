import { generateKeyPairSync, randomBytes } from "node:crypto";
import { decodeProtectedHeader, importJWK, jwtVerify } from "jose";
import { describe, expect, it, vi } from "vitest";
import { pushStateSchema } from "../shared/pushNotifications";
import {
  PUSH_VAPID_CONTACT, classifyPushResponse, createVapidAuthorization,
  isApprovedPushEndpoint, openPushEndpoint, parseRetryAfterMs, pushStateOf,
  readPushConfig, sealPushEndpoint, sendZeroBodyPush, vapidKeyIdOf,
} from "./pushNotificationEndpoint";

const ENDPOINT = "https://fcm.googleapis.com/fcm/send/abc123";
const SUBSCRIPTION = "00000000-0000-4000-8000-000000000001";

function testKeys() {
  const { privateKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const jwk = privateKey.export({ format: "jwk" }) as { x?: string; y?: string; d?: string };
  if (!jwk.x || !jwk.y || !jwk.d) throw new Error("JWK export failed");
  const publicKey = Buffer.concat([Buffer.from([4]), Buffer.from(jwk.x, "base64url"), Buffer.from(jwk.y, "base64url")]).toString("base64url");
  return { jwk, publicKey, privateKey: jwk.d };
}

function testEnv() {
  const keys = testKeys();
  return {
    keys,
    env: {
      PUSH_VAPID_PUBLIC_KEY: keys.publicKey,
      PUSH_VAPID_PRIVATE_KEY: keys.privateKey,
      PUSH_ENDPOINT_ENCRYPTION_KEY: randomBytes(32).toString("hex"),
    },
  };
}

describe("push runtime configuration", () => {
  it("reports disabled without touching secrets while the switch is off", async () => {
    const { env } = testEnv();
    expect(await readPushConfig(env, false)).toEqual({ state: "unavailable", reason: "disabled" });
    expect(await readPushConfig({}, false)).toEqual({ state: "unavailable", reason: "disabled" });
  });

  it("fails closed when any key is missing or malformed", async () => {
    const { env } = testEnv();
    for (const patch of [
      { PUSH_VAPID_PUBLIC_KEY: "" }, { PUSH_VAPID_PRIVATE_KEY: "" }, { PUSH_ENDPOINT_ENCRYPTION_KEY: "" },
      { PUSH_VAPID_PUBLIC_KEY: "not-a-key" }, { PUSH_VAPID_PRIVATE_KEY: "short" },
      { PUSH_ENDPOINT_ENCRYPTION_KEY: "abcd" },
      { PUSH_ENDPOINT_ENCRYPTION_KEY: randomBytes(16).toString("hex") },
    ]) {
      const config = await readPushConfig({ ...env, ...patch }, true);
      expect(config).toEqual({ state: "unavailable", reason: "configuration_unavailable" });
    }
  });

  it("refuses a private key that does not match the declared public key", async () => {
    const first = testEnv(), second = testEnv();
    const config = await readPushConfig({ ...first.env, PUSH_VAPID_PRIVATE_KEY: second.keys.privateKey }, true);
    expect(config).toEqual({ state: "unavailable", reason: "configuration_unavailable" });
  });

  it("returns the public key and key id through the strict state contract when ready", async () => {
    const { env, keys } = testEnv();
    const config = await readPushConfig(env, true);
    expect(config.state).toBe("ready");
    if (config.state !== "ready") return;
    expect(config.vapidKeyId).toBe(vapidKeyIdOf(keys.publicKey));
    const state = pushStateSchema.parse(pushStateOf(config));
    expect(state).toEqual({ version: 1, state: "available", publicKey: keys.publicKey, vapidKeyId: config.vapidKeyId });
    expect(JSON.stringify(state)).not.toContain(keys.privateKey);
    expect(JSON.stringify(state)).not.toContain(env.PUSH_ENDPOINT_ENCRYPTION_KEY);
  });
});

describe("approved push endpoints", () => {
  it("accepts only the three approved HTTPS push-service origins without query, fragment or userinfo", () => {
    for (const endpoint of [
      "https://fcm.googleapis.com/fcm/send/token",
      "https://fcm.googleapis.com:443/fcm/send/token",
      "https://updates.push.services.mozilla.com/wpush/v2/token",
      "https://web.push.apple.com/QJ3-abc",
    ]) expect(isApprovedPushEndpoint(endpoint), endpoint).toBe(true);
    for (const endpoint of [
      "http://fcm.googleapis.com/fcm/send/token",
      "https://fcm.googleapis.com.evil.test/fcm/send/token",
      "https://evil.test/fcm.googleapis.com/send/token",
      "https://user@fcm.googleapis.com/fcm/send/token",
      "https://fcm.googleapis.com/fcm/send/token?x=1",
      "https://fcm.googleapis.com/fcm/send/token#frag",
      "https://fcm.googleapis.com/",
      "https://fcm.googleapis.com/fcm/send/ ",
      "https://fcm.googleapis.com/" + "a".repeat(1800),
      "https://127.0.0.1/fcm/send/token",
      "",
    ]) expect(isApprovedPushEndpoint(endpoint), endpoint).toBe(false);
  });
});

describe("endpoint envelope encryption", () => {
  const key = randomBytes(32);
  it("round-trips an approved endpoint and binds subscription id and generation as AAD", () => {
    const sealed = sealPushEndpoint(ENDPOINT, { subscriptionId: SUBSCRIPTION, generation: 1 }, key);
    expect(openPushEndpoint(sealed, { subscriptionId: SUBSCRIPTION, generation: 1 }, key)).toBe(ENDPOINT);
    expect(openPushEndpoint(sealed, { subscriptionId: SUBSCRIPTION, generation: 2 }, key)).toBeNull();
    expect(openPushEndpoint(sealed, { subscriptionId: "00000000-0000-4000-8000-000000000002", generation: 1 }, key)).toBeNull();
    expect(openPushEndpoint(sealed, { subscriptionId: SUBSCRIPTION, generation: 1 }, randomBytes(32))).toBeNull();
  });

  it("rejects tampering and malformed envelopes", () => {
    const sealed = sealPushEndpoint(ENDPOINT, { subscriptionId: SUBSCRIPTION, generation: 1 }, key);
    const tampered = Buffer.from(sealed);
    tampered[tampered.length - 1] = (tampered[tampered.length - 1] ?? 0) ^ 0xff;
    expect(openPushEndpoint(tampered, { subscriptionId: SUBSCRIPTION, generation: 1 }, key)).toBeNull();
    expect(openPushEndpoint(Buffer.from("short"), { subscriptionId: SUBSCRIPTION, generation: 1 }, key)).toBeNull();
    expect(openPushEndpoint(null, { subscriptionId: SUBSCRIPTION, generation: 1 }, key)).toBeNull();
    expect(() => sealPushEndpoint("https://evil.test/x", { subscriptionId: SUBSCRIPTION, generation: 1 }, key)).toThrow();
  });
});

describe("VAPID authorization", () => {
  it("signs an ES256 JWT with the exact endpoint origin, contact subject and at most 12 hours", async () => {
    const { env, keys } = testEnv();
    const config = await readPushConfig(env, true);
    expect(config.state).toBe("ready");
    if (config.state !== "ready") return;
    const nowMs = Date.parse("2026-12-16T12:00:00Z");
    const auth = await createVapidAuthorization({ endpoint: ENDPOINT, config, nowMs });
    expect(auth.authorization).toBe(`vapid t=${auth.token}, k=${keys.publicKey}`);
    expect(auth.audience).toBe("https://fcm.googleapis.com");
    expect(decodeProtectedHeader(auth.token)).toMatchObject({ alg: "ES256", typ: "JWT" });
    const publicJwk = { kty: "EC", crv: "P-256", x: keys.jwk.x, y: keys.jwk.y };
    const verified = await jwtVerify(auth.token, await importJWK(publicJwk, "ES256"), { audience: "https://fcm.googleapis.com", currentDate: new Date(nowMs) });
    expect(verified.payload.sub).toBe(PUSH_VAPID_CONTACT);
    expect(verified.payload.iat).toBe(Math.floor(nowMs / 1000));
    expect((verified.payload.exp ?? 0) - (verified.payload.iat ?? 0)).toBeLessThanOrEqual(12 * 60 * 60);
    expect(auth.expiresAtSeconds).toBeLessThanOrEqual(Math.floor(nowMs / 1000) + 12 * 60 * 60);
  });
});

describe("zero-body push delivery", () => {
  const nowMs = Date.parse("2026-12-16T12:00:00Z");
  it("sends a POST with no body, no redirects and the VAPID/TTL/Urgency headers", async () => {
    const fetchImpl = vi.fn(async () => new Response(null, { status: 201 }));
    const outcome = await sendZeroBodyPush({ endpoint: ENDPOINT, authorization: "vapid t=token, k=key", fetchImpl, nowMs });
    expect(outcome).toEqual({ kind: "accepted" });
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(ENDPOINT);
    expect(init.method).toBe("POST");
    expect(init.redirect).toBe("manual");
    expect(init.body).toBeUndefined();
    expect(init.headers).toMatchObject({ Authorization: "vapid t=token, k=key", TTL: "60", Urgency: "normal" });
  });

  it("classifies provider answers without reading their bodies", () => {
    expect(classifyPushResponse(201, null, nowMs)).toEqual({ kind: "accepted" });
    expect(classifyPushResponse(404, null, nowMs)).toEqual({ kind: "endpoint_gone" });
    expect(classifyPushResponse(410, null, nowMs)).toEqual({ kind: "endpoint_gone" });
    expect(classifyPushResponse(429, "120", nowMs)).toEqual({ kind: "retryable_rejection", retryAfterMs: 120_000 });
    expect(classifyPushResponse(429, null, nowMs)).toEqual({ kind: "retryable_rejection", retryAfterMs: 60_000 });
    expect(classifyPushResponse(503, null, nowMs)).toEqual({ kind: "unknown" });
    expect(classifyPushResponse(503, "30", nowMs)).toEqual({ kind: "retryable_rejection", retryAfterMs: 30_000 });
    expect(classifyPushResponse(401, null, nowMs)).toEqual({ kind: "configuration_error", status: 401 });
    expect(classifyPushResponse(403, null, nowMs)).toEqual({ kind: "configuration_error", status: 403 });
    expect(classifyPushResponse(400, null, nowMs)).toEqual({ kind: "rejected" });
    expect(classifyPushResponse(413, null, nowMs)).toEqual({ kind: "rejected" });
    expect(classifyPushResponse(302, null, nowMs)).toEqual({ kind: "rejected" });
    expect(classifyPushResponse(202, null, nowMs)).toEqual({ kind: "unknown" });
  });

  it("bounds Retry-After and treats a thrown network/timeout failure as unknown, never a retryable rejection", async () => {
    expect(parseRetryAfterMs("10", nowMs)).toBe(10_000);
    expect(parseRetryAfterMs("999999999", nowMs)).toBe(24 * 60 * 60 * 1000);
    expect(parseRetryAfterMs(new Date(nowMs + 5_000).toUTCString(), nowMs)).toBe(5_000);
    expect(parseRetryAfterMs("not-a-date", nowMs)).toBeUndefined();
    const fetchImpl = vi.fn(async () => { throw new Error("network down"); });
    expect(await sendZeroBodyPush({ endpoint: ENDPOINT, authorization: "vapid t=x, k=y", fetchImpl })).toEqual({ kind: "unknown" });
    expect(await sendZeroBodyPush({ endpoint: "https://evil.test/x", authorization: "vapid t=x, k=y", fetchImpl })).toEqual({ kind: "rejected" });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
});
