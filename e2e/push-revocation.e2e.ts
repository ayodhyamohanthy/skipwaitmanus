// PUSH-integration (D-427/D-435, 0143): real-MySQL proof that this-device
// logout revokes only its chain, and that the recipient gate serializes
// revocation/block against a concurrent dispatch connection: revocation wins,
// zero HTTP starts and the unsent handoff is suppressed; a handoff already in
// flight is recorded unknown and never resent. Synthetic keys only.
import { generateKeyPairSync, randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import mysql, { type Connection, type ConnectionOptions } from "mysql2/promise";
import { drizzle } from "drizzle-orm/mysql2";
import { expect, test } from "playwright/test";
import { userBlocks } from "../drizzle/schema";
import {
  enqueuePushNotificationTx, registerPushSubscription, revokePushBindingsTx,
  withPushRecipientGate, type PushActor, type PushDb,
} from "../server/pushNotificationStore";
import { readPushConfig, type PushReadyConfig } from "../server/pushNotificationEndpoint";
import { drainPushNotifications } from "../server/pushNotificationDelivery";

const MIGRATION = readFileSync(new URL("../drizzle/deploy/0143_browser_push.sql", import.meta.url), "utf8");
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ENDPOINT = (n: number) => `https://fcm.googleapis.com/fcm/send/revocation-${n}`;
const AT = new Date("2026-12-16T12:00:00.000Z");
const sqlTime = (value: Date) => value.toISOString().replace("T", " ").replace("Z", "");
const CHAIN_A = uuid(901);
const CHAIN_B = uuid(902);

function testKeys() {
  const { privateKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const jwk = privateKey.export({ format: "jwk" }) as { x?: string; y?: string; d?: string };
  return {
    publicKey: Buffer.concat([Buffer.from([4]), Buffer.from(jwk.x ?? "", "base64url"), Buffer.from(jwk.y ?? "", "base64url")]).toString("base64url"),
    privateKey: jwk.d ?? "",
  };
}

async function readyConfig(): Promise<PushReadyConfig> {
  const keys = testKeys();
  const config = await readPushConfig({
    PUSH_VAPID_PUBLIC_KEY: keys.publicKey, PUSH_VAPID_PRIVATE_KEY: keys.privateKey,
    PUSH_ENDPOINT_ENCRYPTION_KEY: randomBytes(32).toString("hex"),
  }, true);
  if (config.state !== "ready") throw new Error("test configuration not ready");
  return config;
}

const PARENTS = `
CREATE TABLE canonicalPeople (id INT NOT NULL PRIMARY KEY, suspended TINYINT(1) NOT NULL DEFAULT 0, reviewReason VARCHAR(255) NULL);
CREATE TABLE users (id INT NOT NULL PRIMARY KEY, canonicalPersonId INT NULL, suspended TINYINT(1) NOT NULL DEFAULT 0);
CREATE TABLE notifications (id INT NOT NULL AUTO_INCREMENT PRIMARY KEY, userId INT NOT NULL);
CREATE TABLE referralRequests (id INT NOT NULL AUTO_INCREMENT PRIMARY KEY, jobSeekerId INT NOT NULL, referrerId INT NULL, status VARCHAR(32) NOT NULL DEFAULT 'pending');
CREATE TABLE companies (id INT NOT NULL AUTO_INCREMENT PRIMARY KEY, name VARCHAR(160) NOT NULL, status VARCHAR(16) NOT NULL DEFAULT 'listed');
CREATE TABLE profiles (id INT NOT NULL AUTO_INCREMENT PRIMARY KEY, userId INT NOT NULL, workEmailDomain VARCHAR(255) NULL, workEmailVerifiedAt DATETIME NULL, paused TINYINT(1) NOT NULL DEFAULT 0);
CREATE TABLE companyDomains (id INT NOT NULL AUTO_INCREMENT PRIMARY KEY, companyId INT NOT NULL, domain VARCHAR(255) NOT NULL);
CREATE TABLE referrerEmploymentEvents (canonicalPersonId INT NOT NULL, employmentVersion INT UNSIGNED NOT NULL, kind VARCHAR(16) NOT NULL, nextCompanyDomain VARCHAR(255) NULL, PRIMARY KEY (canonicalPersonId, employmentVersion));
CREATE TABLE userBlocks (id INT NOT NULL AUTO_INCREMENT PRIMARY KEY, blockerUserId INT NOT NULL, blockedUserId INT NOT NULL, reason VARCHAR(255) NULL, createdAt DATETIME NULL);
`;

type Ctx = { db: Connection; connect: () => Promise<Connection>; pushDb: PushDb; drizzleFor: (connection: Connection) => PushDb };

async function withDatabase(run: (ctx: Ctx) => Promise<void>) {
  const url = new URL(process.env.E2E_DATABASE_URL || "mysql://root:e2e@127.0.0.1:3306/skipwait");
  if (!["localhost", "127.0.0.1"].includes(url.hostname)) throw new Error("Push revocation proof requires local MySQL");
  const options: ConnectionOptions = {
    host: url.hostname, port: Number(url.port || 3306), user: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password), multipleStatements: true, dateStrings: true,
  };
  const database = `sw_push_rev_${randomUUID().replaceAll("-", "")}`;
  const admin = await mysql.createConnection(options);
  const opened: Connection[] = [];
  let created = false;
  try {
    await admin.query(`CREATE DATABASE \`${database}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
    created = true;
    const connect = async () => {
      const connection = await mysql.createConnection({ ...options, database });
      opened.push(connection);
      await connection.query("SET SESSION sql_mode='STRICT_ALL_TABLES,NO_ENGINE_SUBSTITUTION'; SET SESSION time_zone='+00:00'");
      return connection;
    };
    const db = await connect();
    await db.query(PARENTS);
    await db.query(MIGRATION);
    await seed(db);
    const drizzleFor = (connection: Connection) => drizzle(connection) as unknown as PushDb;
    const pushDb = drizzleFor(db);
    await run({ db, connect, pushDb, drizzleFor });
  } finally {
    for (const connection of opened) { try { await connection.end(); } catch { /* already closed */ } }
    try { if (created) await admin.query(`DROP DATABASE \`${database}\``); } finally { await admin.end(); }
  }
}

async function seed(db: Connection) {
  await db.query("INSERT INTO canonicalPeople (id, suspended, reviewReason) VALUES (1,0,NULL),(2,0,NULL),(3,0,NULL)");
  await db.query("INSERT INTO users (id, canonicalPersonId, suspended) VALUES (10,1,0),(20,2,0),(30,3,0)");
  await db.query("INSERT INTO companies (id, name, status) VALUES (100,'Acme','listed')");
  await db.query("INSERT INTO companyDomains (id, companyId, domain) VALUES (1,100,'acme.com')");
  await db.query("INSERT INTO profiles (id, userId, workEmailDomain, workEmailVerifiedAt, paused) VALUES (1,10,'acme.com','2026-12-01 00:00:00',0)");
  await db.query("INSERT INTO referralRequests (id, jobSeekerId, referrerId, status) VALUES (200,20,10,'pending')");
  await db.query("INSERT INTO notifications (id, userId) VALUES (300,10),(301,20),(302,10)");
}

const actor = (chain: string, userId = 10, personId = 1): PushActor => ({ canonicalPersonId: personId, recipientUserId: userId, sessionChainId: chain });

async function register(pushDb: PushDb, config: PushReadyConfig, input: { chain: string; endpoint: number; operation: number; installation: number }) {
  return registerPushSubscription(pushDb, {
    actor: actor(input.chain), config, now: AT,
    input: {
      version: 1, operationId: uuid(input.operation), installationId: uuid(input.installation),
      expectedGeneration: 0, endpoint: ENDPOINT(input.endpoint), vapidKeyId: config.vapidKeyId, timeZone: "UTC",
    },
  });
}

async function insertAdmittedEvent(db: Connection, input: { id: string; notificationId: number; kind: "referrer_request" | "seeker_accepted" }) {
  const referrer = input.kind === "referrer_request";
  await db.query(
    `INSERT INTO webPushEvents (id, notificationId, canonicalPersonId, recipientUserId, kind, requestId, requestRevision, companyId, employmentEpoch, state, admittedAt, createdAt, expiresAt, outcome)
     VALUES (?, ?, ?, ?, ?, 200, 1, ?, ?, 'admitted', ?, ?, ?, 'admitted')`,
    [input.id, input.notificationId, referrer ? 1 : 2, referrer ? 10 : 20, input.kind, referrer ? 100 : null,
      referrer ? 0 : null, sqlTime(AT), sqlTime(AT), sqlTime(new Date(AT.getTime() + 86_400_000))],
  );
}

async function insertDelivery(db: Connection, input: {
  id: string; eventId: string; subscriptionId: string; state?: "pending" | "submitting"; submitted?: boolean; leaseExpired?: boolean;
}) {
  const state = input.state ?? "pending";
  const createdAt = state === "submitting" ? new Date(AT.getTime() - 300_000) : AT;
  const leaseId = state === "submitting" ? uuid(999) : null;
  const leaseExpiresAt = state === "submitting" ? sqlTime(new Date(AT.getTime() + (input.leaseExpired ? -60_000 : 60_000))) : null;
  const submissionAt = state === "submitting" ? sqlTime(new Date(AT.getTime() - 240_000)) : null;
  await db.query(
    `INSERT INTO webPushDeliveries (id, eventId, subscriptionId, bindingGeneration, state, attemptCount, nextAttemptAt, leaseId, leaseExpiresAt, submissionAt, terminalAt, providerOutcome, createdAt, updatedAt)
     VALUES (?, ?, ?, 1, ?, ?, ?, ?, ?, ?, NULL, NULL, ?, ?)`,
    [input.id, input.eventId, input.subscriptionId, state, state === "submitting" ? 1 : 0, sqlTime(createdAt), leaseId, leaseExpiresAt, submissionAt, sqlTime(createdAt), sqlTime(createdAt)],
  );
}

const row = async <T extends Record<string, unknown>>(db: Connection, sql: string, params: unknown[] = []) => ((await db.query(sql, params))[0] as T[])[0];
const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

test("this-device logout revokes only its chain and suppresses its unsent handoff; the other device still receives", async () => {
  await withDatabase(async ({ db, pushDb }) => {
    const config = await readyConfig();
    const first = await register(pushDb, config, { chain: CHAIN_A, endpoint: 1, operation: 11, installation: 21 });
    const second = await register(pushDb, config, { chain: CHAIN_B, endpoint: 2, operation: 12, installation: 22 });
    await insertAdmittedEvent(db, { id: uuid(301), notificationId: 300, kind: "referrer_request" });
    await insertDelivery(db, { id: uuid(311), eventId: uuid(301), subscriptionId: first.subscriptionId });
    await insertDelivery(db, { id: uuid(312), eventId: uuid(301), subscriptionId: second.subscriptionId });

    const revoked = await pushDb.transaction(tx => revokePushBindingsTx(tx as never, {
      canonicalPersonId: 1, sessionChainId: CHAIN_A, recipientUserId: 10, now: AT,
    }));
    expect(revoked).toBe(1);
    expect(await row(db, "SELECT state, generation, encryptedEndpointEnvelope FROM webPushSubscriptions WHERE id = ?", [first.subscriptionId])).toMatchObject({ state: "revoked", generation: 2, encryptedEndpointEnvelope: null });
    expect(await row(db, "SELECT state, generation FROM webPushSubscriptions WHERE id = ?", [second.subscriptionId])).toMatchObject({ state: "active", generation: 1 });
    expect(await row(db, "SELECT state, terminalAt FROM webPushDeliveries WHERE id = ?", [uuid(311)])).toMatchObject({ state: "suppressed" });
    expect(await row(db, "SELECT state FROM webPushDeliveries WHERE id = ?", [uuid(312)])).toMatchObject({ state: "pending" });

    const sent: string[] = [];
    const fetchOk = (async (url: string) => { sent.push(url); return new Response(null, { status: 201 }); }) as unknown as typeof fetch;
    const drained = await drainPushNotifications({ now: AT, database: pushDb, config, fetchImpl: fetchOk });
    expect(drained.accepted).toBe(1);
    expect(sent).toEqual([ENDPOINT(2)]);
  });
});

test("two real connections race: revocation holding the gate wins and blocks dispatch until commit, then zero HTTP starts", async () => {
  await withDatabase(async ({ db, connect, pushDb, drizzleFor }) => {
    const config = await readyConfig();
    const registered = await register(pushDb, config, { chain: CHAIN_A, endpoint: 11, operation: 31, installation: 41 });
    await insertAdmittedEvent(db, { id: uuid(321), notificationId: 300, kind: "referrer_request" });
    await insertDelivery(db, { id: uuid(331), eventId: uuid(321), subscriptionId: registered.subscriptionId });

    const second = await connect();
    const pushDb2 = drizzleFor(second);
    let signalHeld!: () => void; let release!: () => void;
    const held = new Promise<void>(resolve => { signalHeld = resolve; });
    const gate = new Promise<void>(resolve => { release = resolve; });
    const revocation = pushDb2.transaction(async tx => withPushRecipientGate(tx as never, [1], async () => {
      await revokePushBindingsTx(tx as never, { canonicalPersonId: 1, sessionChainId: CHAIN_A, recipientUserId: 10, now: AT });
      signalHeld();
      await gate;
    }, AT));
    await held;

    const sent: string[] = [];
    const fetchOk = (async (url: string) => { sent.push(url); return new Response(null, { status: 201 }); }) as unknown as typeof fetch;
    let drainDone = false;
    const draining = drainPushNotifications({ now: AT, database: pushDb, config, fetchImpl: fetchOk }).then(result => { drainDone = true; return result; });
    await wait(200);
    expect(drainDone).toBe(false); // blocked on the recipient gate held by the revocation transaction
    release();
    await revocation;
    const result = await draining;
    expect(result.accepted).toBe(0);
    expect(sent).toEqual([]);
    expect(await row(db, "SELECT state, generation, encryptedEndpointEnvelope FROM webPushSubscriptions WHERE id = ?", [registered.subscriptionId])).toMatchObject({ state: "revoked", generation: 2, encryptedEndpointEnvelope: null });
    expect(await row(db, "SELECT state FROM webPushDeliveries WHERE id = ?", [uuid(331)])).toMatchObject({ state: "suppressed" });

    // A handoff that already started (submitting) is not recalled by a later
    // person-wide revocation (suspension/erasure): it is recorded unknown and never resent.
    await insertAdmittedEvent(db, { id: uuid(322), notificationId: 302, kind: "referrer_request" });
    await insertDelivery(db, { id: uuid(332), eventId: uuid(322), subscriptionId: registered.subscriptionId, state: "submitting", leaseExpired: true });
    await pushDb.transaction(tx => revokePushBindingsTx(tx as never, { canonicalPersonId: 1, now: AT }));
    expect(await row(db, "SELECT state, submissionAt FROM webPushDeliveries WHERE id = ?", [uuid(332)])).toMatchObject({ state: "submitting" });
    const later = await drainPushNotifications({ now: new Date(AT.getTime() + 120_000), database: pushDb, config, fetchImpl: fetchOk });
    expect(later.unknown).toBe(1);
    expect(sent).toEqual([]);
    expect(await row(db, "SELECT state, providerOutcome, leaseId FROM webPushDeliveries WHERE id = ?", [uuid(332)])).toMatchObject({ state: "unknown", providerOutcome: "unknown", leaseId: null });
  });
});

test("blocking holds both ascending gates and suppresses dispatch; an employment gap makes old-company events ineligible", async () => {
  await withDatabase(async ({ db, connect, pushDb, drizzleFor }) => {
    const config = await readyConfig();
    const registered = await register(pushDb, config, { chain: CHAIN_A, endpoint: 21, operation: 51, installation: 61 });
    await insertAdmittedEvent(db, { id: uuid(341), notificationId: 300, kind: "referrer_request" });
    await insertDelivery(db, { id: uuid(351), eventId: uuid(341), subscriptionId: registered.subscriptionId });

    const second = await connect();
    const pushDb2 = drizzleFor(second);
    let signalHeld!: () => void; let release!: () => void;
    const held = new Promise<void>(resolve => { signalHeld = resolve; });
    const gate = new Promise<void>(resolve => { release = resolve; });
    const blocking = pushDb2.transaction(async tx => withPushRecipientGate(tx as never, [2, 1], async () => {
      await tx.insert(userBlocks).values({ blockerUserId: 20, blockedUserId: 10, reason: null, createdAt: AT });
      signalHeld();
      await gate;
    }, AT));
    await held;
    const sent: string[] = [];
    const fetchOk = (async (url: string) => { sent.push(url); return new Response(null, { status: 201 }); }) as unknown as typeof fetch;
    let drainDone = false;
    const draining = drainPushNotifications({ now: AT, database: pushDb, config, fetchImpl: fetchOk }).then(result => { drainDone = true; return result; });
    await wait(200);
    expect(drainDone).toBe(false); // blocked on the pair's recipient gates
    release();
    await blocking;
    const blocked = await draining;
    expect(blocked.accepted).toBe(0);
    expect(sent).toEqual([]);
    expect(await row(db, "SELECT state FROM webPushDeliveries WHERE id = ?", [uuid(351)])).toMatchObject({ state: "suppressed" });

    // Employment move/gap: old-company event is ineligible even with a live subscription.
    const chained = await register(pushDb, config, { chain: CHAIN_B, endpoint: 22, operation: 52, installation: 62 });
    await db.query("INSERT INTO referrerEmploymentEvents (canonicalPersonId, employmentVersion, kind, nextCompanyDomain) VALUES (1, 1, 'gap', NULL)");
    const queued = await pushDb.transaction(tx => enqueuePushNotificationTx(tx as never, {
      notificationId: 302, canonicalPersonId: 1, recipientUserId: 10, kind: "referrer_request",
      requestId: 200, requestRevision: 2, companyId: 100, employmentEpoch: 0,
    }, AT));
    expect(queued.inserted).toBe(true);
    const later = await drainPushNotifications({ now: AT, database: pushDb, config, fetchImpl: fetchOk });
    expect(later.accepted).toBe(0);
    expect(later.suppressed).toBeGreaterThanOrEqual(1);
    expect(sent).toEqual([]);
    expect(await row(db, "SELECT state FROM webPushSubscriptions WHERE id = ?", [chained.subscriptionId])).toMatchObject({ state: "active" });
  });
});
