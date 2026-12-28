// Sentry must never receive what people type into sign-in forms (passwords, emails, WorkOS reset tokens), their
// cookies and auth headers, or query strings. This boots the real Sentry SDK over the real seeker password
// routes, with a capturing transport so nothing leaves the process: the SDK records incoming request bodies by
// default, and the route tests mock Sentry out, so only a test like this one can see what is actually sent.
import { randomUUID } from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";
import * as Sentry from "@sentry/node";
import express from "express";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createMemoryDurableLimitStore } from "./_core/memoryDurableLimitStore";
import type { PasswordWorkosClient } from "./_core/passwordWorkosClient";

vi.mock("./db", () => ({ getDb: vi.fn(async () => null), recordOperationalActivity: vi.fn(async () => undefined) }));

const SECRETS = {
  password: "CorrectHorse!42-secret",
  email: "victim@example.com",
  forgotEmail: "forgot.victim@example.com",
  resetToken: "wos_reset_TOKEN_123456",
  newPassword: "BrandNew!Secret9",
  sessionCookie: "SESSIONSECRET123",
  ticketCookie: "TICKETSECRET456",
  bearer: "BEARERSECRET789",
  query: "QUERYSECRET000",
  refererToken: "REFERERTOKEN111",
  apiKey: "sk_live_APIKEYSECRET",
} as const;

type EnvelopeItem = { readonly type: string; readonly payload: Record<string, unknown> };
const wire: string[] = [];
let upstream: http.Server;
let upstreamUrl = "";

/** What the WorkOS SDK throws: its message and rawData name the email. */
function workosFailure(message: string): Error {
  return Object.assign(new Error(message), { name: "GenericServerException", status: 500, requestID: "req_privacy", rawData: { message } });
}

let resetRequested: () => void = () => undefined;
const resetDone = new Promise<void>(resolve => { resetRequested = resolve; });
const client: PasswordWorkosClient = {
  authenticateWithPassword: async ({ email }) => { throw workosFailure(`Upstream failed for ${email}`); },
  createUser: async () => { throw workosFailure("unused"); },
  listUsers: async ({ email }) => {
    // What the SDK does on the wire: the email in the query string, the API key in a header.
    await fetch(`${upstreamUrl}/user_management/users?email=${encodeURIComponent(email)}&limit=1`, { headers: { Authorization: `Bearer ${SECRETS.apiKey}` } });
    return { data: [{ id: "user_1", email, emailVerified: true }] };
  },
  createPasswordReset: async ({ email }) => {
    setImmediate(resetRequested);
    return { passwordResetToken: SECRETS.resetToken, passwordResetUrl: `https://exemplary-refuge-51.authkit.app/reset-password?token=${SECRETS.resetToken}&email=${email}` };
  },
  resetPassword: async () => { throw workosFailure(`Reset failed for ${SECRETS.resetToken}`); },
};

function itemsOf(body: string): EnvelopeItem[] {
  const lines = body.split("\n").filter(line => line.trim() !== "");
  const items: EnvelopeItem[] = [];
  for (let index = 1; index + 1 < lines.length; index += 2) {
    const header: { type?: string } = JSON.parse(lines[index]);
    items.push({ type: header.type ?? "unknown", payload: JSON.parse(lines[index + 1]) });
  }
  return items;
}

function withBrowserHeaders(test: request.Test): request.Test {
  return test
    .set("Origin", "https://skipwait.me")
    .set("Cookie", `app_session_id=${SECRETS.sessionCookie}; pw_verify=${SECRETS.ticketCookie}`)
    .set("Authorization", `Bearer ${SECRETS.bearer}`)
    .set("Referer", `https://skipwait.me/reset-password?token=${SECRETS.refererToken}`);
}

/**
 * The Sentry wire text with only known-random noise blanked, so the payment-leak check reads app values and not the
 * test runner's state: the ephemeral port, hex event/trace/span ids, ISO timestamps, epoch numbers, the sample random
 * and the machine/transport numbers (memory bytes, ports, content length).
 */
function paymentWireNoise(lines: string[]): string {
  return lines.join("\n")
    .replace(/127\.0\.0\.1:\d+/g, "127.0.0.1:<port>")
    .replace(/\b[0-9a-f]{16,}\b/g, "<id>")
    .replace(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z/g, "<iso>")
    .replace(/\b\d{10}(?:\.\d+)?\b/g, "<epoch>")
    // Red main e02e3b93 (28 Dec 2026): the runner's free_memory 14242209792 contains "4242" by chance. Blank these
    // named machine and transport fields and the sample random; a payment value anywhere else on the wire still fails.
    .replace(/("(?:app_memory|free_memory|memory_size|processor_count|processor_frequency|net\.host\.port|net\.peer\.port|http\.request_content_length_uncompressed)":)\d+/g, "$1<machine>")
    .replace(/("sample_rand":")[^"]*(")/g, "$1<rand>$2");
}

beforeAll(async () => {
  upstream = http.createServer((_req, res) => { res.setHeader("Content-Type", "application/json"); res.end('{"data":[]}'); });
  await new Promise<void>(resolve => upstream.listen(0, "127.0.0.1", resolve));
  upstreamUrl = `http://127.0.0.1:${(upstream.address() as AddressInfo).port}`;
  Object.assign(process.env, { SENTRY_DSN: "https://publickey@o0.ingest.sentry.io/0", PUBLIC_BASE_URL: "https://skipwait.me", WORKOS_COOKIE_PASSWORD: "c".repeat(32) });
  const { initServerSentry } = await import("./sentry");
  const transport = (options: Parameters<typeof Sentry.createTransport>[0]) => Sentry.createTransport(options, async ({ body }) => {
    wire.push(typeof body === "string" ? body : new TextDecoder().decode(body));
    return { statusCode: 200 };
  });
  expect(initServerSentry({ transport, tracesSampleRate: 1 })).toBe(true);
});

afterAll(async () => {
  await Sentry.close(2000);
  await new Promise<void>(resolve => upstream.close(() => resolve()));
  delete process.env.SENTRY_DSN;
});

describe("server Sentry privacy (real SDK, real password routes)", () => {
  it("never sends a password, email, reset token, cookie, auth header or query string", async () => {
    const { registerPasswordAuthRoutes } = await import("./_core/passwordAuthRoutes");
    const { flushServerSentry } = await import("./sentry");
    const app = express();
    app.use(express.json());
    registerPasswordAuthRoutes(app, { client, store: createMemoryDurableLimitStore(), emailStanding: async () => "unknown", sendEmail: async () => ({ sent: true, reason: "sent" }), responseFloorMs: 0 });

    const signIn = await withBrowserHeaders(request(app).post(`/api/auth/password/sign-in?debug=${SECRETS.query}`)).send({ email: SECRETS.email, password: SECRETS.password });
    expect(signIn.status).toBe(503);
    const reset = await withBrowserHeaders(request(app).post("/api/auth/password/reset/confirm")).send({ token: SECRETS.resetToken, password: SECRETS.newPassword, confirm: SECRETS.newPassword });
    expect(reset.status).toBe(503);
    // A successful request: sampled transactions carry request data even when nothing fails.
    const forgot = await withBrowserHeaders(request(app).post("/api/auth/password/forgot")).send({ email: SECRETS.forgotEmail });
    expect(forgot.status).toBe(200);
    await resetDone;
    await new Promise(resolve => setTimeout(resolve, 50));
    expect(await flushServerSentry(5000)).toBe(true);

    const items = wire.flatMap(itemsOf);
    const events = items.filter(item => item.type === "event").map(item => item.payload);
    const transactions = items.filter(item => item.type === "transaction").map(item => item.payload);
    // Not vacuous: the three reported failures and the request transactions all reached the transport.
    expect(events.map(event => (event.exception as { values: Array<{ value: string }> }).values[0].value).sort()).toEqual([
      "Seeker password reset failed: temporarily_unavailable",
      "Seeker password sign_in failed: temporarily_unavailable",
      "WorkOS password reset URL is not skipwait.me/reset-password",
    ]);
    expect(transactions.length).toBeGreaterThanOrEqual(3);
    const signInEvent = events.find(event => JSON.stringify(event).includes("sign_in failed"));
    expect((signInEvent?.request as { url?: string } | undefined)?.url).toMatch(/\/api\/auth\/password\/sign-in$/);
    // The outgoing WorkOS-style call was recorded (so its query string really was removed, not just absent).
    const crumbs = events.flatMap(event => (event.breadcrumbs as Array<{ category?: string; data?: Record<string, unknown> }> | undefined) ?? []);
    const upstreamCrumb = crumbs.find(crumb => crumb.category === "http" && String(crumb.data?.url ?? "").endsWith("/user_management/users"));
    expect(upstreamCrumb?.data).toBeDefined();
    expect(upstreamCrumb?.data).not.toHaveProperty("http.query");

    const everything = wire.join("\n");
    for (const [name, secret] of Object.entries(SECRETS)) expect(everything, name).not.toContain(secret);
    for (const email of [SECRETS.email, SECRETS.forgotEmail]) expect(everything).not.toContain(encodeURIComponent(email));
  });

  it("redacts unfurl descriptors from captured messages and exceptions", async () => {
    const { captureServerError, flushServerSentry } = await import("./sentry");
    const secret = randomUUID();
    const descriptor = `/api/invite-unfurl?kind=invite&token=${secret}`;
    captureServerError(new Error(`Unfurl dependency ${descriptor} failed`), { area: "invite_unfurl", dependency: descriptor });
    expect(await flushServerSentry(5000)).toBe(true);
    expect(wire.join("\n")).toContain("invite_unfurl");
    expect(wire.join("\n")).not.toContain(secret);
  });

  it("blanks machine and transport numbers on the wire without hiding a payment value", () => {
    const payload = JSON.stringify({
      contexts: {
        app: { app_memory: 219049984, free_memory: 14242209792 },
        device: { memory_size: 16759402496, free_memory: 14242209792, processor_count: 4 },
      },
      net: { "net.host.port": 39133, "net.peer.port": 35846 },
      sample_rand: "0.42424",
      payment: { amount_minor: 22900, card_last4: "4242" },
    });
    const text = paymentWireNoise([payload]);
    for (const noise of ["14242209792", "219049984", "16759402496", "39133", "35846", "0.42424"]) expect(text).not.toContain(noise);
    expect(text).toContain("22900");
    expect(text).toContain("4242");
  });

  // The Oct 31 alarm named four things: auth headers, cookies, query strings and the caller's IP. The test above
  // proves the first three on the wire for password traffic. This one drives a payment-shaped request that carries
  // a client IP, then asserts those values never reach the transport and that no outgoing payload keeps the
  // containers that would hold them.
  it("sends no payment details, client IP or request containers on a sampled transaction", async () => {
    const { registerPasswordAuthRoutes } = await import("./_core/passwordAuthRoutes");
    const { flushServerSentry } = await import("./sentry");
    const app = express();
    app.use(express.json());
    // A payment-shaped request: the SDK's body capture is route-independent, so this stands in for the real
    // /api/payments/razorpay/order handler (which needs provider config) to prove a checkout payload never rides
    // a sampled transaction if someone re-enables incoming request body capture.
    app.post("/api/payments/razorpay/order", (_req, res) => { res.status(200).json({ ok: true }); });
    registerPasswordAuthRoutes(app, { client, store: createMemoryDurableLimitStore(), emailStanding: async () => "unknown", sendEmail: async () => ({ sent: true, reason: "sent" }), responseFloorMs: 0 });

    const payment = {
      amount_minor: 22900,
      currency: "INR",
      card_last4: "4242",
      cardholder_name: "Ayodhya PAYSECRET",
      chargebee_customer: "cust_PAYSECRET1",
      gateway_transaction: "txn_PAYSECRET2",
      client_ip: "203.0.113.77",
    };
    const before = wire.length;
    const paid = await withBrowserHeaders(request(app).post("/api/payments/razorpay/order"))
      .set("X-Forwarded-For", payment.client_ip)
      .send(payment);
    expect(paid.status).toBe(200);
    await new Promise(resolve => setTimeout(resolve, 50));
    expect(await flushServerSentry(5000)).toBe(true);

    const fresh = wire.slice(before);
    expect(fresh.length).toBeGreaterThan(0);
    const items = fresh.flatMap(itemsOf);
    const payloads = items.map(item => item.payload);
    // Not vacuous: the sampled transaction for the paying request reached the transport.
    expect(payloads.some(payload => String((payload.request as { url?: string } | undefined)?.url ?? "").endsWith("/api/payments/razorpay/order"))).toBe(true);

    // Issue: the wire text also carries random tokens (the ephemeral test-server port, hex event/trace/span ids and
    // timestamps) that can contain a payment test value's digits by chance (port 42429 contains "4242"). Blank only those
    // known-random tokens; any real leak (a quoted value, a header, a message) still fails.
    const everything = paymentWireNoise(fresh);
    for (const [name, value] of Object.entries(payment)) expect(everything, name).not.toContain(String(value));

    for (const payload of payloads) {
      const req = payload.request as { data?: unknown; cookies?: unknown; query_string?: unknown; headers?: Record<string, string> } | undefined;
      if (req) {
        expect(req).not.toHaveProperty("data");
        expect(req).not.toHaveProperty("cookies");
        expect(req).not.toHaveProperty("query_string");
        for (const header of Object.keys(req.headers ?? {})) expect(header.toLowerCase()).not.toMatch(/^(authorization|cookie|x-forwarded-for)$/);
      }
      const user = payload.user as { ip_address?: unknown; email?: unknown } | undefined;
      if (user) {
        expect(user).not.toHaveProperty("ip_address");
        expect(user).not.toHaveProperty("email");
      }
      const traceData = (payload.contexts as { trace?: { data?: Record<string, unknown> } } | undefined)?.trace?.data ?? {};
      for (const key of Object.keys(traceData)) expect(key).not.toMatch(/^(?:http\.client_ip|client\.address|net\.peer\.ip|ip_address)$/i);
    }
  });
});
