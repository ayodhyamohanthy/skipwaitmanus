import express from "express";
import { generateKeyPairSync } from "node:crypto";
import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  deletePushSubscription, getSafePushPreview, registerPushSubscription, resolvePushActor,
  updatePushPreferences, PushStoreError, type PushActor, type PushDb,
} from "./pushNotificationStore";
import type { PushRuntimeConfig } from "./pushNotificationEndpoint";
import { registerPushNotificationRoutes } from "./pushNotificationRoutes";

vi.mock("./pushNotificationStore", async importOriginal => {
  const actual = await importOriginal<typeof import("./pushNotificationStore")>();
  return {
    ...actual,
    resolvePushActor: vi.fn(),
    registerPushSubscription: vi.fn(),
    deletePushSubscription: vi.fn(),
    updatePushPreferences: vi.fn(),
    getSafePushPreview: vi.fn(),
  };
});

const mocks = {
  actor: vi.mocked(resolvePushActor),
  register: vi.mocked(registerPushSubscription),
  remove: vi.mocked(deletePushSubscription),
  preferences: vi.mocked(updatePushPreferences),
  preview: vi.mocked(getSafePushPreview),
};
const SESSION_KEY = "app:00000000-0000-4000-8000-000000000001";
const ACTOR: PushActor = { canonicalPersonId: 11, recipientUserId: 22, sessionChainId: "00000000-0000-4000-8000-000000000001" };
const SUBSCRIPTION_ID = "00000000-0000-4000-8000-000000000002";
const ENDPOINT = "https://fcm.googleapis.com/fcm/send/abc123";
const { privateKey: testPrivateKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
const exportedJwk = testPrivateKey.export({ format: "jwk" }) as { x?: string; y?: string };
const TEST_PUBLIC_KEY = Buffer.concat([Buffer.from([4]), Buffer.from(exportedJwk.x ?? "", "base64url"), Buffer.from(exportedJwk.y ?? "", "base64url")]).toString("base64url");
const TEST_VAPID_KEY_ID = "a".repeat(64);
const availableConfig: PushRuntimeConfig = {
  state: "ready", publicKey: TEST_PUBLIC_KEY, vapidKeyId: TEST_VAPID_KEY_ID,
  signingKey: {} as never, encryptionKey: Buffer.alloc(32), encryptionKeyFingerprint: "b".repeat(64),
};
const disabledConfig: PushRuntimeConfig = { state: "unavailable", reason: "disabled" };
const subscriptionBody = {
  version: 1, operationId: "00000000-0000-4000-8000-000000000003",
  installationId: "00000000-0000-4000-8000-000000000004", expectedGeneration: 0,
  endpoint: ENDPOINT, vapidKeyId: "a".repeat(64), timeZone: "Asia/Kolkata",
};
const preferencesBody = {
  version: 1, operationId: "00000000-0000-4000-8000-000000000005", expectedGeneration: 1,
  subscriptionId: SUBSCRIPTION_ID, timeZone: "Asia/Kolkata", quietStartMinute: 1320, quietEndMinute: 480,
};
const deleteBody = { version: 1, operationId: "00000000-0000-4000-8000-000000000006", expectedGeneration: 1 };
const previewBody = { version: 1, subscriptionId: SUBSCRIPTION_ID, generation: 1 };

function appWith(config: PushRuntimeConfig, options: { signedIn?: boolean } = {}) {
  const app = express();
  registerPushNotificationRoutes(app, {
    resolveIdentity: async () => options.signedIn === false ? undefined : { account: { id: 22 }, sessionKey: SESSION_KEY },
    config: async () => config,
    database: async () => ({}) as unknown as PushDb,
    now: () => new Date("2026-12-16T12:00:00.000Z"),
  });
  return app;
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.actor.mockResolvedValue(ACTOR);
  mocks.register.mockResolvedValue({ version: 1, subscriptionId: SUBSCRIPTION_ID, generation: 1, state: "enabled" });
  mocks.remove.mockResolvedValue({ version: 1, state: "off" });
  mocks.preferences.mockResolvedValue({
    version: 1, subscriptionId: SUBSCRIPTION_ID, generation: 1, state: "enabled",
    timeZone: "Asia/Kolkata", quietStartMinute: 1320, quietEndMinute: 480,
  });
  mocks.preview.mockResolvedValue({ version: 1, kind: "generic" });
});

describe("GET /api/push/state", () => {
  it("reports the off switch without reading secrets or auth", async () => {
    const response = await request(appWith(disabledConfig)).get("/api/push/state");
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ version: 1, state: "unavailable", reason: "disabled" });
    expect(response.headers["cache-control"]).toBe("private, no-store");
    expect(mocks.actor).not.toHaveBeenCalled();
  });

  it("reports only the public key and key id when available", async () => {
    const response = await request(appWith(availableConfig)).get("/api/push/state");
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ version: 1, state: "available", publicKey: TEST_PUBLIC_KEY, vapidKeyId: TEST_VAPID_KEY_ID });
    expect(JSON.stringify(response.body)).not.toContain(availableConfig.state === "ready" ? availableConfig.encryptionKeyFingerprint : "");
  });
});

describe("POST /api/push/subscriptions", () => {
  it("is unavailable while off, before auth, storage or provider work", async () => {
    const response = await request(appWith(disabledConfig)).post("/api/push/subscriptions")
      .set("Sec-Fetch-Site", "same-origin").send(subscriptionBody);
    expect(response.status).toBe(503);
    expect(response.body).toEqual({ version: 1, state: "unavailable", reason: "disabled" });
    expect(response.headers["cache-control"]).toBe("private, no-store");
    expect(mocks.actor).not.toHaveBeenCalled();
    expect(mocks.register).not.toHaveBeenCalled();
  });

  it("refuses cross-origin and non-JSON posts before validation", async () => {
    const crossOrigin = await request(appWith(availableConfig)).post("/api/push/subscriptions")
      .set("Origin", "https://evil.test").send(subscriptionBody);
    expect(crossOrigin.status).toBe(403);
    const form = await request(appWith(availableConfig)).post("/api/push/subscriptions")
      .set("Sec-Fetch-Site", "same-origin").type("form").send("endpoint=x");
    expect(form.status).toBe(403);
    expect(mocks.register).not.toHaveBeenCalled();
  });

  it("refuses unknown fields and malformed endpoint data", async () => {
    const extra = await request(appWith(availableConfig)).post("/api/push/subscriptions")
      .set("Sec-Fetch-Site", "same-origin").send({ ...subscriptionBody, role: "referrer" });
    expect(extra.status).toBe(400);
    const badEndpoint = await request(appWith(availableConfig)).post("/api/push/subscriptions")
      .set("Sec-Fetch-Site", "same-origin").send({ ...subscriptionBody, endpoint: "https://evil.test/push" });
    expect(badEndpoint.status).toBe(400);
    expect(mocks.actor).not.toHaveBeenCalled();
  });

  it("requires a signed-in identity with a stable session chain", async () => {
    const signedOut = await request(appWith(availableConfig, { signedIn: false })).post("/api/push/subscriptions")
      .set("Sec-Fetch-Site", "same-origin").send(subscriptionBody);
    expect(signedOut.status).toBe(401);
    mocks.actor.mockRejectedValueOnce(new PushStoreError("session_chain_required", "Sign in again"));
    const noChain = await request(appWith(availableConfig)).post("/api/push/subscriptions")
      .set("Sec-Fetch-Site", "same-origin").send(subscriptionBody);
    expect(noChain.status).toBe(403);
    expect(mocks.register).not.toHaveBeenCalled();
  });

  it("returns the strict enabled binding and maps stale keys to the unavailable contract", async () => {
    const ok = await request(appWith(availableConfig)).post("/api/push/subscriptions")
      .set("Sec-Fetch-Site", "same-origin").send(subscriptionBody);
    expect(ok.status).toBe(200);
    expect(ok.body).toEqual({ version: 1, subscriptionId: SUBSCRIPTION_ID, generation: 1, state: "enabled" });
    expect(mocks.register).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ actor: ACTOR, config: availableConfig }));
    mocks.register.mockRejectedValueOnce(new PushStoreError("stale_key", "Refresh"));
    const stale = await request(appWith(availableConfig)).post("/api/push/subscriptions")
      .set("Sec-Fetch-Site", "same-origin").send(subscriptionBody);
    expect(stale.status).toBe(409);
    expect(stale.body).toEqual({ version: 1, state: "unavailable", reason: "configuration_unavailable" });
  });
});

describe("DELETE /api/push/subscriptions/:subscriptionId", () => {
  it("stays available as the authenticated off path even while the switch is off", async () => {
    const response = await request(appWith(disabledConfig)).delete(`/api/push/subscriptions/${SUBSCRIPTION_ID}`)
      .set("Sec-Fetch-Site", "same-origin").send(deleteBody);
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ version: 1, state: "off" });
    expect(mocks.remove).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ subscriptionId: SUBSCRIPTION_ID, actor: ACTOR }));
  });

  it("maps unknown cross-device ids to the neutral off response without leaking", async () => {
    mocks.remove.mockResolvedValueOnce({ version: 1, state: "off" });
    const response = await request(appWith(disabledConfig)).delete(`/api/push/subscriptions/${SUBSCRIPTION_ID}`)
      .set("Sec-Fetch-Site", "same-origin").send(deleteBody);
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ version: 1, state: "off" });
  });
});

describe("POST /api/push/preferences", () => {
  it("is unavailable while off and validates strictly when on", async () => {
    const off = await request(appWith(disabledConfig)).post("/api/push/preferences")
      .set("Sec-Fetch-Site", "same-origin").send(preferencesBody);
    expect(off.status).toBe(503);
    const equalQuiet = await request(appWith(availableConfig)).post("/api/push/preferences")
      .set("Sec-Fetch-Site", "same-origin").send({ ...preferencesBody, quietEndMinute: 1320 });
    expect(equalQuiet.status).toBe(400);
    const ok = await request(appWith(availableConfig)).post("/api/push/preferences")
      .set("Sec-Fetch-Site", "same-origin").send(preferencesBody);
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ version: 1, subscriptionId: SUBSCRIPTION_ID, quietStartMinute: 1320, quietEndMinute: 480 });
  });

  it("denies a foreign subscription without endpoint disclosure", async () => {
    mocks.preferences.mockRejectedValueOnce(new PushStoreError("not_found", "That notification setting is not available"));
    const response = await request(appWith(availableConfig)).post("/api/push/preferences")
      .set("Sec-Fetch-Site", "same-origin").send(preferencesBody);
    expect(response.status).toBe(404);
    expect(JSON.stringify(response.body)).not.toContain(ENDPOINT);
  });
});

describe("POST /api/push/preview", () => {
  it("returns generic while off without reading the database or identity", async () => {
    const response = await request(appWith(disabledConfig)).post("/api/push/preview")
      .set("Sec-Fetch-Site", "same-origin").send(previewBody);
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ version: 1, kind: "generic" });
    expect(mocks.preview).not.toHaveBeenCalled();
    expect(mocks.actor).not.toHaveBeenCalled();
  });

  it("returns the allowlisted referrer class with only a public company label when on", async () => {
    mocks.preview.mockResolvedValueOnce({ version: 1, kind: "referrer_request", companyLabel: "Acme" });
    const response = await request(appWith(availableConfig)).post("/api/push/preview")
      .set("Sec-Fetch-Site", "same-origin").send(previewBody);
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ version: 1, kind: "referrer_request", companyLabel: "Acme" });
  });

  it("requires sign-in when on and turns errors into the generic safe preview", async () => {
    const signedOut = await request(appWith(availableConfig, { signedIn: false })).post("/api/push/preview")
      .set("Sec-Fetch-Site", "same-origin").send(previewBody);
    expect(signedOut.status).toBe(401);
    mocks.preview.mockRejectedValueOnce(new Error("database down"));
    const failed = await request(appWith(availableConfig)).post("/api/push/preview")
      .set("Sec-Fetch-Site", "same-origin").send(previewBody);
    expect(failed.status).toBe(200);
    expect(failed.body).toEqual({ version: 1, kind: "generic" });
  });
});
