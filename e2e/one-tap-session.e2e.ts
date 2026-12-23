// Issue #2935 (P0): Google One Tap answered 200 `{ signedIn: true }` and the reloaded page was still signed out.
// The real path, end to end, on the local e2e MySQL: the real ceremony and the real Google ID-token verifier (a
// local test key stands in for Google's JWKS), the real WorkOS identity resolver over fixtures shaped like the
// WorkOS management API (list users by email, a user's identities, external id, create), the real
// completeWorkosLogin, then the real cookie -> identity resolution a reloaded page asks for. No provider is called.
import express from "express";
import type { AddressInfo } from "node:net";
import { createServer, type Server } from "node:http";
import { createHash, randomUUID } from "node:crypto";
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT, type JWTVerifyGetKey } from "jose";
import request from "supertest";
import { expect, test } from "playwright/test";

const target = new URL(process.env.E2E_DATABASE_URL || "mysql://root:e2e@127.0.0.1:3306/skipwait");
if (!["localhost", "127.0.0.1"].includes(target.hostname) || target.pathname !== "/skipwait") {
  throw new Error("One Tap session proof requires the local E2E database");
}
process.env.DATABASE_URL = target.href;
process.env.JWT_SECRET = process.env.E2E_JWT_SECRET || "e2e-only-session-secret-not-used-anywhere-else";
process.env.VITE_APP_ID = "skipwait";

const clientId = "e2e-one-tap-client-id.apps.googleusercontent.com";
const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

type WireUser = { object: "user"; id: string; email: string; email_verified: boolean; external_id: string | null; first_name: string | null; last_name: string | null };
type WorkosFixture = { users: WireUser[]; identities: Map<string, { idp_id: string; type: string; provider: string }[]> };

/** WorkOS management API, as the resolver reads it (issue #2914 shapes); anything else is a 500 so a drift fails loudly. */
function workosFetch(fixture: WorkosFixture): typeof fetch {
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  return (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    if (url.origin !== "https://api.workos.com") return json(500, { message: "unexpected host" });
    const path = url.pathname;
    if (path === "/user_management/users" && (init?.method ?? "GET") === "GET") {
      const email = (url.searchParams.get("email") ?? "").toLowerCase();
      return json(200, { object: "list", data: fixture.users.filter(user => user.email.toLowerCase() === email).slice(0, 2), list_metadata: { before: null, after: null } });
    }
    if (path === "/user_management/users" && init?.method === "POST") {
      const body = JSON.parse(String(init.body)) as { email: string; email_verified: boolean; external_id: string };
      const user: WireUser = { object: "user", id: `user_${randomUUID().replaceAll("-", "").slice(0, 26)}`, email: body.email, email_verified: body.email_verified, external_id: body.external_id, first_name: null, last_name: null };
      fixture.users.push(user);
      return json(201, user);
    }
    const external = /^\/user_management\/users\/external_id\/(.+)$/.exec(path);
    if (external) {
      const user = fixture.users.find(candidate => candidate.external_id === decodeURIComponent(external[1] ?? ""));
      return user ? json(200, user) : json(404, { message: "User not found.", code: "entity_not_found", entity_id: decodeURIComponent(external[1] ?? "") });
    }
    const identities = /^\/user_management\/users\/([^/]+)\/identities$/.exec(path);
    if (identities) return json(200, fixture.identities.get(decodeURIComponent(identities[1] ?? "")) ?? []);
    return json(500, { message: `unexpected ${init?.method ?? "GET"} ${path}` });
  }) as typeof fetch;
}

/** Waits until the wall clock is in the second half of a second: a JS timestamp there rounds UP in a MySQL TIMESTAMP(0). */
async function lateInSecond() {
  const ms = Date.now() % 1000;
  await sleep(ms < 550 ? 550 - ms : 1550 - ms);
}

let keys: Awaited<ReturnType<typeof generateKeyPair>>;
let getKey: JWTVerifyGetKey;

async function oneTapApp(fixture: WorkosFixture) {
  const { registerGoogleOneTapRoutes, resolveWorkosIdentity } = await import("../server/_core/workosAuth");
  const { createGoogleOneTapCeremony } = await import("../server/_core/googleOneTapCeremony");
  const { createGoogleOneTapVerifier } = await import("../server/_core/googleOneTap");
  const { createGoogleOneTapIdentityResolver, createGoogleOneTapWorkosClient } = await import("../server/_core/googleOneTapIdentity");
  const app = express();
  app.use(express.json());
  registerGoogleOneTapRoutes(app, {
    enabled: () => true,
    // The real ceremony on the real durable MySQL store, with the real verifier pinned to a local test key.
    ceremony: createGoogleOneTapCeremony({ secret: "e2e-one-tap-ceremony-secret-0123456789abcdef", verifier: createGoogleOneTapVerifier({ clientId, getKey }) }),
    resolver: createGoogleOneTapIdentityResolver({ client: createGoogleOneTapWorkosClient({ apiKey: "sk_test_e2e_fixture_only", fetch: workosFetch(fixture) }) }),
  });
  // What the reloaded page asks: the same resolver tRPC's createContext uses for auth.me.
  app.get("/whoami", async (req, res) => {
    const identity = await resolveWorkosIdentity(req);
    res.json(identity ? { signedIn: true, id: identity.account.id, email: identity.account.email } : { signedIn: false });
  });
  const server: Server = createServer(app);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { server, origin, agent: request.agent(server) };
}

async function signInWithOneTap(input: { fixture: WorkosFixture; subject: string; email: string }) {
  const { server, origin, agent } = await oneTapApp(input.fixture);
  try {
    const ceremony = await agent.post("/api/auth/one-tap/ceremony").set("Origin", origin).send({});
    expect(ceremony.status).toBe(200);
    const nonce = String(ceremony.body.nonce);
    const seconds = Math.floor(Date.now() / 1000);
    const credential = await new SignJWT({ email: input.email, email_verified: true, nonce })
      .setProtectedHeader({ alg: "RS256", kid: "e2e-google-key" }).setIssuer("https://accounts.google.com").setAudience(clientId)
      .setSubject(input.subject).setIssuedAt(seconds - 5).setExpirationTime(seconds + 300).sign(keys.privateKey);
    await lateInSecond();
    const verify = await agent.post("/api/auth/one-tap/verify").set("Origin", origin).send({ credential, returnTo: "/explore" });
    // The browser reloads here (DeviceAutoPrompt navigates to redirectTo); the cookie jar carries app_session_id.
    const reloaded = await agent.get("/whoami");
    return { verify, reloaded };
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
}

test.beforeAll(async () => {
  keys = await generateKeyPair("RS256");
  getKey = createLocalJWKSet({ keys: [{ ...await exportJWK(keys.publicKey), kid: "e2e-google-key", alg: "RS256" }] });
});

test("a first-time Google One Tap account is signed in after the reload", async () => {
  const email = `one.tap.first.${randomUUID().slice(0, 8)}@gmail.com`;
  const fixture: WorkosFixture = { users: [], identities: new Map() };
  const { verify, reloaded } = await signInWithOneTap({ fixture, subject: `g-first-${randomUUID()}`, email });
  expect(verify.status, JSON.stringify(verify.body)).toBe(200);
  expect(verify.body).toEqual({ signedIn: true, redirectTo: "/explore" });
  expect(reloaded.body).toMatchObject({ signedIn: true, email });
});

test("a returning One Tap account (WorkOS user with the Google identity) is signed in after the reload", async () => {
  const email = `one.tap.back.${randomUUID().slice(0, 8)}@gmail.com`;
  const subject = `g-back-${randomUUID()}`;
  const user: WireUser = { object: "user", id: `user_${randomUUID().replaceAll("-", "").slice(0, 26)}`, email, email_verified: true, external_id: null, first_name: "Fictional", last_name: "Returner" };
  const fixture: WorkosFixture = { users: [user], identities: new Map([[user.id, [{ idp_id: subject, type: "OAuth", provider: "GoogleOAuth" }]]]) };
  const { resolveLoginIdentity } = await import("../server/db");
  // The account was made by an earlier sign-in of the same WorkOS user (e.g. Continue with Google), seconds ago.
  const existing = await resolveLoginIdentity({ provider: "workos", subject: user.id, openId: `workos_${user.id}`, email, emailVerified: true, name: "Fictional Returner", loginMethod: "workos" });
  await sleep(1100);
  const { verify, reloaded } = await signInWithOneTap({ fixture, subject, email });
  expect(verify.status, JSON.stringify(verify.body)).toBe(200);
  expect(reloaded.body).toEqual({ signedIn: true, id: existing.id, email });
});

test("an existing SkipWait email-code seeker who first uses One Tap lands in the same account, signed in", async () => {
  const { resolveLoginIdentity } = await import("../server/db");
  const email = `one.tap.code.${randomUUID().slice(0, 8)}@gmail.com`;
  const existing = await resolveLoginIdentity({ provider: "email_code", subject: email, openId: `email_${createHash("sha256").update(email).digest("hex").slice(0, 40)}`, email, emailVerified: true, name: "Fictional Code Seeker", loginMethod: "email_code" });
  await sleep(1100);
  const fixture: WorkosFixture = { users: [], identities: new Map() };
  const { verify, reloaded } = await signInWithOneTap({ fixture, subject: `g-code-${randomUUID()}`, email });
  expect(verify.status, JSON.stringify(verify.body)).toBe(200);
  expect(reloaded.body).toEqual({ signedIn: true, id: existing.id, email });
});
