// PUSH-qa (D-427/D-435/D-489): composed real-browser proof. A real Chromium
// service worker runs the shipped `client/public/sw.js` against the real
// Express push routes, the real 0143 MySQL store and a synthetic push event.
// Synthetic delivery injection proves worker behaviour only; a real push
// service/OS display and physical-device checks stay with the release row.
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { generateKeyPairSync, randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import express from "express";
import mysql, { type Connection, type ConnectionOptions } from "mysql2/promise";
import { drizzle } from "drizzle-orm/mysql2";
import { expect, test } from "playwright/test";
import type { Worker } from "playwright";
import {
  deletePushSubscription, enqueuePushNotificationTx, registerPushSubscription,
  type PushActor, type PushDb,
} from "../server/pushNotificationStore";
import { importJWK } from "jose";
import type { PushReadyConfig } from "../server/pushNotificationEndpoint";
import { registerPushNotificationRoutes } from "../server/pushNotificationRoutes";

const SOURCE = readFileSync(new URL("../client/public/sw.js", import.meta.url), "utf8");
const MIGRATION = readFileSync(new URL("../drizzle/deploy/0143_browser_push.sql", import.meta.url), "utf8");
const AT = new Date("2026-12-16T12:00:00.000Z");
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const CHAIN_A = uuid(901);
const CHAIN_B = uuid(902);
const PERSON_A: PushActor = { canonicalPersonId: 1, recipientUserId: 10, sessionChainId: CHAIN_A };
const PERSON_B: PushActor = { canonicalPersonId: 2, recipientUserId: 20, sessionChainId: CHAIN_B };
const NOTE_CANARY = "PRIVATE-REQUEST-NOTE-CANARY";
const TEST_KEY_ID = "b".repeat(64);
const FALLBACK = "Open SkipWait to check your updates.";

const PARENTS = `
CREATE TABLE canonicalPeople (id INT NOT NULL PRIMARY KEY, suspended TINYINT(1) NOT NULL DEFAULT 0, reviewReason VARCHAR(255) NULL);
CREATE TABLE users (id INT NOT NULL PRIMARY KEY, canonicalPersonId INT NULL, suspended TINYINT(1) NOT NULL DEFAULT 0);
CREATE TABLE notifications (id INT NOT NULL AUTO_INCREMENT PRIMARY KEY, userId INT NOT NULL);
CREATE TABLE referralRequests (id INT NOT NULL AUTO_INCREMENT PRIMARY KEY, jobSeekerId INT NOT NULL, referrerId INT NULL, status VARCHAR(32) NOT NULL DEFAULT 'pending', privateNote VARCHAR(160) NULL);
CREATE TABLE companies (id INT NOT NULL AUTO_INCREMENT PRIMARY KEY, name VARCHAR(160) NOT NULL, status VARCHAR(16) NOT NULL DEFAULT 'listed');
CREATE TABLE profiles (id INT NOT NULL AUTO_INCREMENT PRIMARY KEY, userId INT NOT NULL, workEmailDomain VARCHAR(255) NULL, workEmailVerifiedAt DATETIME NULL, paused TINYINT(1) NOT NULL DEFAULT 0);
CREATE TABLE companyDomains (id INT NOT NULL AUTO_INCREMENT PRIMARY KEY, companyId INT NOT NULL, domain VARCHAR(255) NOT NULL);
CREATE TABLE referrerEmploymentEvents (canonicalPersonId INT NOT NULL, employmentVersion INT UNSIGNED NOT NULL, kind VARCHAR(16) NOT NULL, nextCompanyDomain VARCHAR(255) NULL, PRIMARY KEY (canonicalPersonId, employmentVersion));
CREATE TABLE userBlocks (id INT NOT NULL AUTO_INCREMENT PRIMARY KEY, blockerUserId INT NOT NULL, blockedUserId INT NOT NULL, reason VARCHAR(255) NULL, createdAt DATETIME NULL);
`;

function testKeys() {
  const { privateKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const jwk = privateKey.export({ format: "jwk" }) as { x?: string; y?: string; d?: string };
  return {
    publicKey: Buffer.concat([Buffer.from([4]), Buffer.from(jwk.x ?? "", "base64url"), Buffer.from(jwk.y ?? "", "base64url")]).toString("base64url"),
    privateKey: jwk.d ?? "",
    x: jwk.x ?? "",
    y: jwk.y ?? "",
  };
}

/** Synthetic ready configuration for the composed proof; fixed test-only key identifiers. */
async function readyConfig(): Promise<PushReadyConfig> {
  const keys = testKeys();
  const signingKey = await importJWK({ kty: "EC", crv: "P-256", x: keys.x, y: keys.y, d: keys.privateKey, ext: true }, "ES256");
  return {
    state: "ready", publicKey: keys.publicKey, vapidKeyId: TEST_KEY_ID, signingKey,
    encryptionKey: randomBytes(32), encryptionKeyFingerprint: "f".repeat(64),
  };
}

async function withDatabase(run: (db: Connection, pushDb: PushDb) => Promise<void>) {
  const url = new URL(process.env.E2E_DATABASE_URL || "mysql://root:e2e@127.0.0.1:3306/skipwait");
  if (!["localhost", "127.0.0.1"].includes(url.hostname)) throw new Error("Push browser proof requires local MySQL");
  const options: ConnectionOptions = {
    host: url.hostname, port: Number(url.port || 3306), user: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password), multipleStatements: true, dateStrings: true,
  };
  const database = `sw_push_browser_${randomUUID().replaceAll("-", "")}`;
  const admin = await mysql.createConnection(options);
  let connection: Connection | undefined;
  let created = false;
  try {
    await admin.query(`CREATE DATABASE \`${database}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
    created = true;
    connection = await mysql.createConnection({ ...options, database });
    await connection.query("SET SESSION sql_mode='STRICT_ALL_TABLES,NO_ENGINE_SUBSTITUTION'; SET SESSION time_zone='+00:00'");
    await connection.query(PARENTS);
    await connection.query(MIGRATION);
    await connection.query("INSERT INTO canonicalPeople (id, suspended, reviewReason) VALUES (1,0,NULL),(2,0,NULL)");
    await connection.query("INSERT INTO users (id, canonicalPersonId, suspended) VALUES (10,1,0),(20,2,0)");
    await connection.query("INSERT INTO companies (id, name, status) VALUES (100,'Acme','listed')");
    await connection.query("INSERT INTO companyDomains (id, companyId, domain) VALUES (1,100,'acme.com')");
    await connection.query("INSERT INTO profiles (id, userId, workEmailDomain, workEmailVerifiedAt, paused) VALUES (1,10,'acme.com','2026-12-01 00:00:00',0)");
    await connection.query("INSERT INTO referralRequests (id, jobSeekerId, referrerId, status, privateNote) VALUES (200,20,10,'pending',?)", [NOTE_CANARY]);
    await connection.query("INSERT INTO notifications (id, userId) VALUES (300,10)");
    await run(connection, drizzle(connection) as unknown as PushDb);
  } finally {
    try { if (connection) await connection.end(); }
    finally { try { if (created) await admin.query(`DROP DATABASE \`${database}\``); } finally { await admin.end(); } }
  }
}

type PreviewHit = { body: unknown; contentType: string | undefined; status: number; cacheControl: string; origin: string | undefined; secFetchSite: string | undefined };

function pushApp(db: Connection, config: PushReadyConfig, hits: PreviewHit[]) {
  const pushDb = drizzle(db) as unknown as PushDb;
  const app = express();
  app.get("/sw.js", (_req, res) => { res.type("application/javascript").send(SOURCE); });
  const page = (heading: string) => `<!doctype html><html><body><h1>${heading}</h1><script>
    navigator.serviceWorker.register('/sw.js').then(() => { document.documentElement.dataset.swReady = 'true'; });
  </script></body></html>`;
  app.get("/", (_req, res) => { res.type("text/html").send(page("Push QA")); });
  app.get("/queue", (_req, res) => { res.type("text/html").send(page("Queue")); });
  app.get("/alerts", (_req, res) => { res.type("text/html").send(page("Alerts")); });
  // The shipped worker precaches its offline shell; every asset answers so installation can activate.
  const shell = new Set(["/offline", "/manifest.webmanifest", "/brand/favicon.svg", "/brand/icon-192.png", "/brand/icon-512.png", "/brand/icon-maskable.png"]);
  app.use((req, res, next) => { if (req.method === "GET" && shell.has(req.path)) { res.type("text/plain").send("ok"); return; } next(); });
  app.use((req, res, next) => {
    if (req.path === "/api/push/preview") {
      res.on("finish", () => {
        hits.push({
          body: req.body, contentType: req.headers["content-type"], status: res.statusCode,
          cacheControl: String(res.getHeader("cache-control") ?? ""), origin: req.headers.origin, secFetchSite: req.headers["sec-fetch-site"],
        });
      });
    }
    next();
  });
  registerPushNotificationRoutes(app, {
    resolveIdentity: async req => {
      const cookie = req.headers.cookie ?? "";
      if (/(?:^|;\s*)pushqa=person-1(?:;|$)/.test(cookie)) return { account: { id: 10 }, sessionKey: `app:${CHAIN_A}` };
      if (/(?:^|;\s*)pushqa=person-2(?:;|$)/.test(cookie)) return { account: { id: 20 }, sessionKey: `app:${CHAIN_B}` };
      return undefined;
    },
    config: async () => config,
    database: async () => pushDb,
    now: () => AT,
  });
  return app;
}

type Shown = { title: string; body: unknown; destination: unknown };

async function seedBinding(worker: Worker, subscriptionId: string, generation: number) {
  await worker.evaluate(async binding => {
    const database = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("skipwait-push", 1);
      request.onupgradeneeded = () => { try { request.result.createObjectStore("binding"); } catch { /* already created */ } };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction("binding", "readwrite");
      transaction.objectStore("binding").put(binding, "current");
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
    });
  }, { subscriptionId, generation });
}

async function deliverPush(worker: Worker, payload: string): Promise<Shown[]> {
  return worker.evaluate(async data => {
    const scope = self as unknown as { __pushQaShown?: Shown[] };
    scope.__pushQaShown = [];
    const registration = self.registration;
    const original = registration.showNotification.bind(registration);
    registration.showNotification = async (title, options) => {
      const shaped = options as { body?: unknown; data?: { destination?: unknown } } | undefined;
      scope.__pushQaShown!.push({ title, body: shaped?.body ?? null, destination: shaped?.data?.destination ?? null });
    };
    try {
      const event = new Event("push") as Event & { data?: { text: () => string }; waitUntil?: (promise: Promise<unknown>) => void };
      event.data = { text: () => data };
      let pending: Promise<unknown> | undefined;
      event.waitUntil = promise => { pending = promise; };
      self.dispatchEvent(event);
      if (pending) await pending;
      return scope.__pushQaShown;
    } finally {
      registration.showNotification = original;
    }
  }, payload);
}

async function clickPush(worker: Worker, destination: string | undefined) {
  await worker.evaluate(async target => {
    // A synthetic NotificationEvent has no user activation, so Chromium refuses WindowClient.focus()
    // with InvalidAccessError. A real notification click carries one; wrap only focus in this same
    // worker evaluation so the worker's real matchAll/navigate path runs with its chosen destination.
    const scope = self as unknown as { __pushQaFocusWrapped?: boolean };
    if (!scope.__pushQaFocusWrapped) {
      scope.__pushQaFocusWrapped = true;
      const original = self.clients.matchAll.bind(self.clients);
      self.clients.matchAll = (async options => (await original(options)).map(client => ({
        url: client.url,
        focus: async () => { try { await client.focus(); } catch { /* synthetic click has no user activation */ } },
        navigate: (url: string) => client.navigate(url),
      }))) as unknown as typeof self.clients.matchAll;
    }
    const event = new Event("notificationclick") as Event & { notification?: unknown; waitUntil?: (promise: Promise<unknown>) => void };
    event.notification = { close: () => undefined, data: target === undefined ? undefined : { destination: target } };
    let pending: Promise<unknown> | undefined;
    event.waitUntil = promise => { pending = promise; };
    self.dispatchEvent(event);
    if (pending) await pending;
  }, destination);
}

test("composed browser, worker, routes and MySQL: safe preview, cross-account deny, hidden-company fallback, click path and one-tap off", async ({ browser }) => {
  await withDatabase(async (db, pushDb) => {
    const config = await readyConfig();
    const registered = await registerPushSubscription(pushDb, {
      actor: PERSON_A, config, now: AT,
      input: { version: 1, operationId: uuid(201), installationId: uuid(301), expectedGeneration: 0, endpoint: "https://fcm.googleapis.com/fcm/send/qa-browser-1", vapidKeyId: TEST_KEY_ID, timeZone: "UTC" },
    });
    expect(registered).toMatchObject({ version: 1, generation: 1, state: "enabled" });
    const enrolled = await pushDb.transaction(tx => enqueuePushNotificationTx(tx as never, {
      notificationId: 300, canonicalPersonId: 1, recipientUserId: 10, kind: "referrer_request",
      requestId: 200, requestRevision: 1, companyId: 100, employmentEpoch: 0,
    }, AT));
    expect(enrolled.inserted).toBe(true);
    await db.query("UPDATE webPushEvents SET state='admitted', outcome='admitted', admittedAt='2026-12-16 12:00:00.000' WHERE id=?", [enrolled.eventId]);

    const hits: PreviewHit[] = [];
    const server = createServer(pushApp(db, config, hits));
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
    const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const context = await browser.newContext({ serviceWorkers: "allow" });
    try {
      await context.addCookies([{ name: "pushqa", value: "person-1", url: origin, httpOnly: true, sameSite: "Lax" }]);
      const page = await context.newPage();
      const workerPromise = context.waitForEvent("serviceworker");
      await page.goto(`${origin}/`);
      await page.waitForFunction(() => document.documentElement.dataset.swReady === "true");
      await workerPromise;
      // The client's active worker is the one allowed to focus/navigate it; wait for activation + clients.claim().
      await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
      const workers = context.serviceWorkers();
      const worker = workers[workers.length - 1];
      if (!worker) throw new Error("No active service worker after registration");
      await seedBinding(worker, registered.subscriptionId, registered.generation);

      // Zero-body wake: the payload canary never reaches the preview, the notification or the DB.
      const first = await deliverPush(worker, "PAYLOAD-CANARY");
      expect(first).toEqual([{ title: "New referral request at Acme", body: FALLBACK, destination: "/queue" }]);
      expect(hits).toHaveLength(1);
      expect(hits[0].status).toBe(200);
      expect(hits[0].contentType).toContain("application/json");
      expect(hits[0].cacheControl).toBe("private, no-store");
      expect(hits[0].body).toEqual({ version: 1, subscriptionId: registered.subscriptionId, generation: registered.generation });
      expect(hits[0].origin === origin || hits[0].secFetchSite === "same-origin").toBe(true);
      const rendered = JSON.stringify(first);
      for (const canary of [NOTE_CANARY, "PAYLOAD-CANARY", registered.subscriptionId, "requestId"]) expect(rendered).not.toContain(canary);

      // Account switch on the same browser: the old owner's binding never names Acme to person 2.
      await context.addCookies([{ name: "pushqa", value: "person-2", url: origin, httpOnly: true, sameSite: "Lax" }]);
      const foreign = await deliverPush(worker, "person-2 payload");
      expect(foreign).toEqual([{ title: "SkipWait", body: FALLBACK, destination: "/alerts" }]);
      expect(hits).toHaveLength(2);
      expect(JSON.stringify(foreign)).not.toContain("Acme");

      // Back to the owner: a hidden company returns the fixed generic class, never its name.
      await context.addCookies([{ name: "pushqa", value: "person-1", url: origin, httpOnly: true, sameSite: "Lax" }]);
      await db.query("UPDATE companies SET status='hidden' WHERE id=100");
      const hidden = await deliverPush(worker, "");
      expect(hidden).toEqual([{ title: "SkipWait", body: FALLBACK, destination: "/alerts" }]);
      await db.query("UPDATE companies SET status='listed' WHERE id=100");

      // Real notification click: the fixed same-origin destination is focused/navigated; an unsafe one falls back to /alerts.
      await clickPush(worker, "/queue");
      await page.waitForURL(`${origin}/queue`, { timeout: 10_000 });
      await clickPush(worker, "https://evil.example/queue");
      await page.waitForURL(`${origin}/alerts`, { timeout: 10_000 });
      expect(new URL(page.url()).origin).toBe(origin);

      // One-tap off: owner deletes the binding via the real store; endpoint material is cleared and the next wake is generic.
      const off = await deletePushSubscription(pushDb, {
        actor: PERSON_A, subscriptionId: registered.subscriptionId, now: AT,
        input: { version: 1, operationId: uuid(202), expectedGeneration: 1 },
      });
      expect(off).toEqual({ version: 1, state: "off" });
      const [rows] = await db.query("SELECT state, encryptedEndpointEnvelope AS envelope, encryptionKeyFingerprint AS fingerprint FROM webPushSubscriptions WHERE id = ?", [registered.subscriptionId]);
      expect(rows).toEqual([{ state: "revoked", envelope: null, fingerprint: null }]);
      const afterOff = await deliverPush(worker, "");
      expect(afterOff).toEqual([{ title: "SkipWait", body: FALLBACK, destination: "/alerts" }]);
      expect(hits).toHaveLength(4);
      expect(hits.every(hit => hit.cacheControl === "private, no-store")).toBe(true);
    } finally {
      await context.close();
      await new Promise<void>(resolve => server.close(() => resolve()));
    }
  });
});
