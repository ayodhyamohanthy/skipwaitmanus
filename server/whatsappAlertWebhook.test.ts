/// <reference types="vite/client" />
// ALERTS-channels (D-571): Meta WhatsApp webhook contract. GET answers the verification
// challenge only with the configured token; POST verifies X-Hub-Signature-256 over the bounded
// raw body before JSON, acts only on STOP/UNSUBSCRIBE text, records a phone-free activity and
// sends no auto-reply. Express + supertest hit the real raw-body parser; no network is touched.
import { createHmac } from "node:crypto";
import express from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { WHATSAPP_WEBHOOK_PATH } from "../shared/alertChannels";
import { ALERT_CHANNEL_ACTIVITIES } from "./alertChannelsStore";
import {
  MAX_WHATSAPP_WEBHOOK_BYTES, WHATSAPP_WEBHOOK_RATE_LIMIT_PER_MINUTE, extractWhatsAppStopPhones,
  registerWhatsAppWebhookRoutes, verifyWhatsAppWebhookSignature, type WhatsAppWebhookDeps,
} from "./whatsappAlertWebhook";

const NOW = Date.parse("2026-12-18T10:00:00.000Z");
const APP_SECRET = "fixture-app-secret";
const VERIFY_TOKEN = "fixture-verify-token";
const PHONE_DIGITS = "14155550123";

const sign = (raw: string | Buffer, secret: string = APP_SECRET): string =>
  `sha256=${createHmac("sha256", secret).update(raw).digest("hex")}`;

const payloadOf = (messages: unknown[]): string => JSON.stringify({
  object: "whatsapp_business_account",
  entry: [{ id: "1", changes: [{ field: "messages", value: { messaging_product: "whatsapp", messages } }] }],
});
const textMessage = (body: string, from = PHONE_DIGITS): Record<string, unknown> => ({
  from, id: "wamid.1", timestamp: "1734516000", type: "text", text: { body },
});

function webhookFixture(overrides: Partial<WhatsAppWebhookDeps> = {}) {
  const calls: Array<{ phone: string; nowMs?: number }> = [];
  const activities: Array<Record<string, unknown>> = [];
  const errors: Array<{ message: string; context: Record<string, string> }> = [];
  const env: Record<string, string | undefined> = {
    WHATSAPP_APP_SECRET: APP_SECRET,
    WHATSAPP_WEBHOOK_VERIFY_TOKEN: VERIFY_TOKEN,
    WHATSAPP_MONTHLY_MESSAGE_CAP: "5",
  };
  let active = new Set([PHONE_DIGITS]);
  const store = {
    deactivateByWhatsAppPhone: async (phone: string, nowMs?: number) => {
      calls.push({ phone, nowMs });
      if (!active.has(phone)) return { deactivated: false };
      active = new Set([...active].filter(item => item !== phone));
      return { deactivated: true, destinationId: 7 };
    },
  };
  const app = express();
  registerWhatsAppWebhookRoutes(app, {
    enabled: () => true,
    whatsappEnabled: () => true,
    env: () => env,
    store: () => store,
    recordActivity: async entry => { activities.push(entry as unknown as Record<string, unknown>); },
    now: () => NOW,
    captureError: (error, context) => { errors.push({ message: error.message, context }); },
    ...overrides,
  });
  return { app, calls, activities, errors, env };
}

describe("WhatsApp webhook signature and STOP extraction", () => {
  it("verifies X-Hub-Signature-256 over exact raw bytes and refuses malformed headers or empty secrets", () => {
    const raw = Buffer.from(payloadOf([textMessage("STOP")]), "utf8");
    const signature = sign(raw);
    expect(verifyWhatsAppWebhookSignature(raw, signature, APP_SECRET)).toBe(true);
    expect(verifyWhatsAppWebhookSignature(raw, signature.toUpperCase().replace("SHA256=", "sha256="), APP_SECRET)).toBe(true);
    expect(verifyWhatsAppWebhookSignature(raw, sign(raw, "wrong-secret"), APP_SECRET)).toBe(false);
    expect(verifyWhatsAppWebhookSignature(Buffer.from(`${raw.toString("utf8")} `), signature, APP_SECRET)).toBe(false);
    expect(verifyWhatsAppWebhookSignature(raw, undefined, APP_SECRET)).toBe(false);
    expect(verifyWhatsAppWebhookSignature(raw, "sha256=abc", APP_SECRET)).toBe(false);
    expect(verifyWhatsAppWebhookSignature(raw, signature, "  ")).toBe(false);
    expect(verifyWhatsAppWebhookSignature(raw, `md5=${"a".repeat(64)}`, APP_SECRET)).toBe(false);
  });

  it("extracts only trimmed STOP or UNSUBSCRIBE text messages and ignores everything else", () => {
    const payload = JSON.parse(payloadOf([
      textMessage(" stop "),
      textMessage("UNSUBSCRIBE", "14155550000"),
      textMessage("Stop please"),
      textMessage("hello"),
      { from: "14155550001", type: "image", image: { id: "x" } },
      { from: "14155550002", type: "text" },
      { from: "14155550003", type: "text", text: { body: "stop" } },
    ])) as unknown;
    expect(extractWhatsAppStopPhones(payload)).toEqual(["14155550123", "14155550000", "14155550003"]);
    expect(extractWhatsAppStopPhones({})).toEqual([]);
    expect(extractWhatsAppStopPhones({ entry: "bad" })).toEqual([]);
    expect(extractWhatsAppStopPhones(null)).toEqual([]);
  });
});

describe("WhatsApp webhook routes", () => {
  it("answers the verification challenge only with the configured token and mode", async () => {
    const f = webhookFixture();
    const ok = await request(f.app).get(WHATSAPP_WEBHOOK_PATH).query({
      "hub.mode": "subscribe", "hub.verify_token": VERIFY_TOKEN, "hub.challenge": "challenge-123",
    });
    expect(ok.status).toBe(200);
    expect(ok.text).toBe("challenge-123");
    expect(ok.headers["cache-control"]).toBe("private, no-store");

    const wrong = await request(f.app).get(WHATSAPP_WEBHOOK_PATH).query({
      "hub.mode": "subscribe", "hub.verify_token": "wrong-token", "hub.challenge": "challenge-123",
    });
    expect(wrong.status).toBe(403);
    expect(wrong.body).toEqual({ error: "Verification failed." });
    const wrongMode = await request(f.app).get(WHATSAPP_WEBHOOK_PATH).query({
      "hub.mode": "unsubscribe", "hub.verify_token": VERIFY_TOKEN, "hub.challenge": "challenge-123",
    });
    expect(wrongMode.status).toBe(403);
    const noChallenge = await request(f.app).get(WHATSAPP_WEBHOOK_PATH).query({
      "hub.mode": "subscribe", "hub.verify_token": VERIFY_TOKEN,
    });
    expect(noChallenge.status).toBe(403);
    const unsafeChallenge = await request(f.app).get(WHATSAPP_WEBHOOK_PATH).query({
      "hub.mode": "subscribe", "hub.verify_token": VERIFY_TOKEN, "hub.challenge": "<script>alert(1)</script>",
    });
    expect(unsafeChallenge.status).toBe(403);
    expect(WHATSAPP_WEBHOOK_RATE_LIMIT_PER_MINUTE).toBe(300);
    expect(f.app._router.stack.filter((layer: { route?: { path?: string } }) => layer.route?.path === WHATSAPP_WEBHOOK_PATH).length).toBe(2);
  });

  it("answers 404 while either switch is off, for GET and POST", async () => {
    const off = webhookFixture({ enabled: () => false });
    expect((await request(off.app).get(WHATSAPP_WEBHOOK_PATH).query({
      "hub.mode": "subscribe", "hub.verify_token": VERIFY_TOKEN, "hub.challenge": "c",
    })).status).toBe(404);
    const raw = payloadOf([textMessage("STOP")]);
    const post = await request(off.app).post(WHATSAPP_WEBHOOK_PATH)
      .set("Content-Type", "application/json").set("X-Hub-Signature-256", sign(raw)).send(raw);
    expect(post.status).toBe(404);
    expect(off.calls).toEqual([]);

    const whatsappOff = webhookFixture({ whatsappEnabled: () => false });
    expect((await request(whatsappOff.app).get(WHATSAPP_WEBHOOK_PATH).query({
      "hub.mode": "subscribe", "hub.verify_token": VERIFY_TOKEN, "hub.challenge": "c",
    })).status).toBe(404);
    expect((await request(whatsappOff.app).post(WHATSAPP_WEBHOOK_PATH)
      .set("Content-Type", "application/json").set("X-Hub-Signature-256", sign(raw)).send(raw)).status).toBe(404);
  });

  it("fails closed when the webhook secret or verify token is not configured", async () => {
    const noVerify = webhookFixture({ env: () => ({ WHATSAPP_APP_SECRET: APP_SECRET }) });
    expect((await request(noVerify.app).get(WHATSAPP_WEBHOOK_PATH).query({
      "hub.mode": "subscribe", "hub.verify_token": VERIFY_TOKEN, "hub.challenge": "c",
    })).status).toBe(503);

    const noSecret = webhookFixture({ env: () => ({ WHATSAPP_WEBHOOK_VERIFY_TOKEN: VERIFY_TOKEN }) });
    const raw = payloadOf([textMessage("STOP")]);
    expect((await request(noSecret.app).post(WHATSAPP_WEBHOOK_PATH)
      .set("Content-Type", "application/json").set("X-Hub-Signature-256", sign(raw)).send(raw)).status).toBe(503);
  });

  it("deactivates on a signed STOP, records a phone-free activity and sends no auto-reply", async () => {
    const f = webhookFixture();
    const raw = payloadOf([textMessage("  stop  "), textMessage("UNSUBSCRIBE", "14155550000")]);
    const res = await request(f.app).post(WHATSAPP_WEBHOOK_PATH)
      .set("Content-Type", "application/json").set("X-Hub-Signature-256", sign(raw)).send(raw);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ received: true });
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(f.calls).toEqual([
      { phone: PHONE_DIGITS, nowMs: NOW },
      { phone: "14155550000", nowMs: NOW },
    ]);
    expect(f.activities).toHaveLength(1);
    expect(f.activities[0]).toMatchObject({
      action: ALERT_CHANNEL_ACTIVITIES.whatsappStopped, outcome: "success",
      resourceType: "alert_channel_destination", resourceId: 7, metadata: { channel: "whatsapp" },
    });
    const serialized = JSON.stringify({ body: res.body, activities: f.activities });
    expect(serialized).not.toContain(PHONE_DIGITS);
    expect(JSON.stringify(res.body)).not.toContain("stop");
    expect(serialized).not.toContain("UNSUBSCRIBE");
    // A redelivered STOP is idempotent and records no second activity.
    const again = await request(f.app).post(WHATSAPP_WEBHOOK_PATH)
      .set("Content-Type", "application/json").set("X-Hub-Signature-256", sign(raw)).send(raw);
    expect(again.status).toBe(200);
    expect(f.activities).toHaveLength(1);
  });

  it("ignores signed messages that are not STOP/UNSUBSCRIBE and malformed signed JSON without side effects", async () => {
    const f = webhookFixture();
    for (const raw of [payloadOf([textMessage("hello there")]), payloadOf([textMessage("STOPPED")]), "{not json"]) {
      const res = await request(f.app).post(WHATSAPP_WEBHOOK_PATH)
        .set("Content-Type", "application/json").set("X-Hub-Signature-256", sign(raw)).send(raw);
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ received: true });
    }
    expect(f.calls).toEqual([]);
    expect(f.activities).toEqual([]);
  });

  it("rejects missing or invalid signatures with 403, oversized bodies with 413 and never calls the store", async () => {
    const f = webhookFixture();
    const raw = payloadOf([textMessage("STOP")]);
    expect((await request(f.app).post(WHATSAPP_WEBHOOK_PATH).set("Content-Type", "application/json").send(raw)).status).toBe(403);
    expect((await request(f.app).post(WHATSAPP_WEBHOOK_PATH)
      .set("Content-Type", "application/json").set("X-Hub-Signature-256", sign(raw, "wrong-secret")).send(raw)).status).toBe(403);
    const big = payloadOf([textMessage("x".repeat(MAX_WHATSAPP_WEBHOOK_BYTES + 200))]);
    const oversized = await request(f.app).post(WHATSAPP_WEBHOOK_PATH)
      .set("Content-Type", "application/json").set("X-Hub-Signature-256", sign(big)).send(big);
    expect(oversized.status).toBe(413);
    expect(oversized.body).toEqual({ error: "Request body is too large." });
    expect(f.calls).toEqual([]);
  });

  it("answers a generic 500 and reports a closed error when the store fails", async () => {
    const errors: Array<{ message: string; context: Record<string, string> }> = [];
    const f = webhookFixture({
      store: () => ({ deactivateByWhatsAppPhone: async () => { throw new Error(`db failure for ${PHONE_DIGITS}`); } }),
      captureError: (error, context) => { errors.push({ message: error.message, context }); },
    });
    const raw = payloadOf([textMessage("STOP")]);
    const res = await request(f.app).post(WHATSAPP_WEBHOOK_PATH)
      .set("Content-Type", "application/json").set("X-Hub-Signature-256", sign(raw)).send(raw);
    expect(res.status).toBe(500);
    expect(res.body).toEqual({ error: "Webhook processing retry required" });
    expect(errors).toEqual([{ message: "WhatsApp webhook processing failed", context: { area: "alert_channels", route: "whatsapp_webhook" } }]);
    expect(JSON.stringify(errors)).not.toContain(PHONE_DIGITS);
  });
});
