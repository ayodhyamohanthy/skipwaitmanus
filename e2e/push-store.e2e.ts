// PUSH-backend (D-427/D-435, 0143): real-MySQL proof of the push store.
// Covers schema readiness, registration/replay/generation fencing, endpoint
// non-transfer, installation cap, preferences, owner-scoped off, eligibility,
// safe preview, UTC-day cap, quiet-hour deferral, fenced handoff and unknown
// never resending. Synthetic VAPID/encryption keys only; no provider call.
import { generateKeyPairSync, randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import mysql, { type Connection } from "mysql2/promise";
import { drizzle } from "drizzle-orm/mysql2";
import { expect, test } from "playwright/test";
import { validatePushSchema } from "../server/schemaReconcile";
import {
  deletePushSubscription, enqueuePushNotificationTx, getSafePushPreview,
  isPushRecipientEligible, registerPushSubscription,
  revokePushBindingsTx, updatePushPreferences, type PushActor, type PushDb,
} from "../server/pushNotificationStore";
import { readPushConfig, type PushReadyConfig } from "../server/pushNotificationEndpoint";
import { drainPushNotifications } from "../server/pushNotificationDelivery";
import { expirePushData } from "../server/pushNotificationSweep";

const MIGRATION = readFileSync(new URL("../drizzle/deploy/0143_browser_push.sql", import.meta.url), "utf8");
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ENDPOINT = (n: number) => `https://fcm.googleapis.com/fcm/send/token-${n}`;
const AT = new Date("2026-12-16T12:00:00.000Z");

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
    PUSH_VAPID_PUBLIC_KEY: keys.publicKey,
    PUSH_VAPID_PRIVATE_KEY: keys.privateKey,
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
CREATE TABLE userBlocks (id INT NOT NULL AUTO_INCREMENT PRIMARY KEY, blockerUserId INT NOT NULL, blockedUserId INT NOT NULL);
`;

async function withDatabase(run: (db: Connection, pushDb: PushDb) => Promise<void>) {
  const url = new URL(process.env.E2E_DATABASE_URL || "mysql://root:e2e@127.0.0.1:3306/skipwait");
  if (!["localhost", "127.0.0.1"].includes(url.hostname)) throw new Error("Push store proof requires local MySQL");
  const options = {
    host: url.hostname, port: Number(url.port || 3306), user: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password), multipleStatements: true, dateStrings: true,
  };
  const database = `sw_push_${randomUUID().replaceAll("-", "")}`;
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
    await seed(connection);
    const pushDb = drizzle(connection) as unknown as PushDb;
    await run(connection, pushDb);
  } finally {
    try { if (connection) await connection.end(); }
    finally { try { if (created) await admin.query(`DROP DATABASE \`${database}\``); } finally { await admin.end(); } }
  }
}

async function seed(db: Connection) {
  await db.query("INSERT INTO canonicalPeople (id, suspended, reviewReason) VALUES (1,0,NULL),(2,0,NULL),(3,0,NULL)");
  await db.query("INSERT INTO users (id, canonicalPersonId, suspended) VALUES (10,1,0),(20,2,0),(21,2,0),(30,3,0)");
  await db.query("INSERT INTO companies (id, name, status) VALUES (100,'Acme','listed')");
  await db.query("INSERT INTO companyDomains (id, companyId, domain) VALUES (1,100,'acme.com')");
  await db.query("INSERT INTO profiles (id, userId, workEmailDomain, workEmailVerifiedAt, paused) VALUES (1,10,'acme.com','2026-12-01 00:00:00',0)");
  await db.query("INSERT INTO referralRequests (id, jobSeekerId, referrerId, status) VALUES (200,20,10,'pending')");
  await db.query("INSERT INTO notifications (id, userId) VALUES (300,10),(301,10),(302,10),(303,10),(304,10),(305,10)");
}

const person1: PushActor = { canonicalPersonId: 1, recipientUserId: 10, sessionChainId: uuid(1) };
const person2: PushActor = { canonicalPersonId: 2, recipientUserId: 20, sessionChainId: uuid(2) };
const person3: PushActor = { canonicalPersonId: 3, recipientUserId: 30, sessionChainId: uuid(3) };

function subscriptionInput(operation: number, installation: number, endpoint = ENDPOINT(1), expectedGeneration = 0, config: PushReadyConfig) {
  return {
    version: 1 as const, operationId: uuid(operation), installationId: uuid(installation), expectedGeneration,
    endpoint, vapidKeyId: config.vapidKeyId, timeZone: "UTC",
  };
}

test("readiness validates the four migrated push tables against the locked blueprint", async () => {
  await withDatabase(async (_db, pushDb) => {
    const checks = await validatePushSchema(pushDb as unknown as Parameters<typeof validatePushSchema>[0]);
    expect(checks.length).toBeGreaterThan(20);
    expect(checks.filter(check => !check.ok)).toEqual([]);
  });
});

test("registration, replay, generation fence, endpoint ownership, installation cap, preferences and owner-scoped off", async () => {
  await withDatabase(async (db, pushDb) => {
    const config = await readyConfig();
    const first = await registerPushSubscription(pushDb, {
      actor: person1, input: subscriptionInput(101, 201, ENDPOINT(1), 0, config), config, now: AT,
    });
    expect(first).toMatchObject({ version: 1, generation: 1, state: "enabled" });
    const replay = await registerPushSubscription(pushDb, {
      actor: person1, input: subscriptionInput(101, 201, ENDPOINT(1), 0, config), config, now: AT,
    });
    expect(replay).toEqual(first);
    await expect(registerPushSubscription(pushDb, {
      actor: person1, input: { ...subscriptionInput(101, 201, ENDPOINT(1), 0, config), timeZone: "Asia/Kolkata" }, config, now: AT,
    })).rejects.toMatchObject({ code: "conflict" });
    await expect(registerPushSubscription(pushDb, {
      actor: person1, input: subscriptionInput(102, 201, ENDPOINT(1), 0, config), config, now: AT,
    })).rejects.toMatchObject({ code: "stale_generation" });
    const second = await registerPushSubscription(pushDb, {
      actor: person1, input: subscriptionInput(103, 201, ENDPOINT(2), 1, config), config, now: AT,
    });
    expect(second).toMatchObject({ subscriptionId: first.subscriptionId, generation: 2 });
    const stored = (await db.query("SELECT state, generation, encryptedEndpointEnvelope, encryptionKeyFingerprint, endpointDigest FROM webPushSubscriptions WHERE id = ?", [first.subscriptionId]))[0] as Array<Record<string, unknown>>;
    expect(stored).toHaveLength(1);
    expect(stored[0]?.generation).toBe(2);
    expect(Buffer.isBuffer(stored[0]?.encryptedEndpointEnvelope)).toBe(true);
    expect(JSON.stringify(stored)).not.toContain("token-2");

    await expect(registerPushSubscription(pushDb, {
      actor: person2, input: subscriptionInput(104, 202, ENDPOINT(2), 0, config), config, now: AT,
    })).rejects.toMatchObject({ code: "endpoint_in_use" });

    const third = await registerPushSubscription(pushDb, {
      actor: person1, input: subscriptionInput(105, 203, ENDPOINT(3), 0, config), config, now: AT,
    });
    const fourth = await registerPushSubscription(pushDb, {
      actor: person1, input: subscriptionInput(106, 204, ENDPOINT(4), 0, config), config, now: AT,
    });
    expect(third.generation).toBe(1);
    expect(fourth.generation).toBe(1);
    await expect(registerPushSubscription(pushDb, {
      actor: person1, input: subscriptionInput(107, 205, ENDPOINT(5), 0, config), config, now: AT,
    })).rejects.toMatchObject({ code: "installation_cap" });

    await expect(updatePushPreferences(pushDb, {
      actor: person1, input: {
        version: 1, operationId: uuid(301), expectedGeneration: 1, subscriptionId: first.subscriptionId,
        timeZone: "Asia/Kolkata", quietStartMinute: 1320, quietEndMinute: 480,
      }, now: AT,
    })).rejects.toMatchObject({ code: "stale_generation" });
    const preferences = await updatePushPreferences(pushDb, {
      actor: person1, input: {
        version: 1, operationId: uuid(302), expectedGeneration: 2, subscriptionId: first.subscriptionId,
        timeZone: "Asia/Kolkata", quietStartMinute: 1320, quietEndMinute: 480,
      }, now: AT,
    });
    expect(preferences).toMatchObject({ timeZone: "Asia/Kolkata", quietStartMinute: 1320, quietEndMinute: 480, generation: 2 });
    await expect(updatePushPreferences(pushDb, {
      actor: person2, input: {
        version: 1, operationId: uuid(303), expectedGeneration: 2, subscriptionId: first.subscriptionId,
        timeZone: "UTC", quietStartMinute: 1320, quietEndMinute: 480,
      }, now: AT,
    })).rejects.toMatchObject({ code: "not_found" });

    const foreignOff = await deletePushSubscription(pushDb, {
      actor: person2, subscriptionId: first.subscriptionId,
      input: { version: 1, operationId: uuid(304), expectedGeneration: 2 }, now: AT,
    });
    expect(foreignOff).toEqual({ version: 1, state: "off" });
    const stillActive = (await db.query("SELECT state, generation FROM webPushSubscriptions WHERE id = ?", [first.subscriptionId]))[0] as Array<Record<string, unknown>>;
    expect(stillActive[0]).toMatchObject({ state: "active", generation: 2 });

    const off = await deletePushSubscription(pushDb, {
      actor: person1, subscriptionId: first.subscriptionId,
      input: { version: 1, operationId: uuid(305), expectedGeneration: 2 }, now: AT,
    });
    expect(off).toEqual({ version: 1, state: "off" });
    const revoked = (await db.query("SELECT state, generation, encryptedEndpointEnvelope, encryptionKeyFingerprint FROM webPushSubscriptions WHERE id = ?", [first.subscriptionId]))[0] as Array<Record<string, unknown>>;
    expect(revoked[0]).toMatchObject({ state: "revoked", generation: 3, encryptedEndpointEnvelope: null, encryptionKeyFingerprint: null });
    const replayOff = await deletePushSubscription(pushDb, {
      actor: person1, subscriptionId: first.subscriptionId,
      input: { version: 1, operationId: uuid(306), expectedGeneration: 99 }, now: AT,
    });
    expect(replayOff).toEqual({ version: 1, state: "off" });

    const revokedAll = await pushDb.transaction(tx => revokePushBindingsTx(tx as never, { canonicalPersonId: 1, now: AT }));
    expect(revokedAll).toBe(2);
    const remaining = (await db.query("SELECT COUNT(*) AS n FROM webPushSubscriptions WHERE canonicalPersonId = 1 AND state = 'active'"))[0] as Array<{ n: number }>;
    expect(Number(remaining[0]?.n)).toBe(0);
  });
});

test("eligibility, safe preview, daily cap, quiet deferral and fenced acceptance", async () => {
  await withDatabase(async (db, pushDb) => {
    const config = await readyConfig();
    const registered = await registerPushSubscription(pushDb, {
      actor: person1, input: subscriptionInput(401, 501, ENDPOINT(11), 0, config), config, now: AT,
    });
    const event = await pushDb.transaction(tx => enqueuePushNotificationTx(tx as never, {
      notificationId: 300, canonicalPersonId: 1, recipientUserId: 10, kind: "referrer_request",
      requestId: 200, requestRevision: 1, companyId: 100, employmentEpoch: 0,
    }, AT));
    expect(event.inserted).toBe(true);
    const replay = await pushDb.transaction(tx => enqueuePushNotificationTx(tx as never, {
      notificationId: 300, canonicalPersonId: 1, recipientUserId: 10, kind: "referrer_request",
      requestId: 200, requestRevision: 1, companyId: 100, employmentEpoch: 0,
    }, AT));
    expect(replay).toEqual({ eventId: event.eventId, inserted: false });

    // Eligibility fails closed on block, pause, suspension and stale/ended employment.
    expect(await isPushRecipientEligible(pushDb, {
      canonicalPersonId: 1, recipientUserId: 10, kind: "referrer_request", companyId: 100, employmentEpoch: 0, requestId: 200,
    })).toBe(true);
    await db.query("INSERT INTO userBlocks (id, blockerUserId, blockedUserId) VALUES (1, 20, 10)");
    expect(await isPushRecipientEligible(pushDb, { canonicalPersonId: 1, recipientUserId: 10, kind: "referrer_request", companyId: 100, employmentEpoch: 0, requestId: 200 })).toBe(false);
    await db.query("DELETE FROM userBlocks");
    await db.query("UPDATE profiles SET paused = 1 WHERE userId = 10");
    expect(await isPushRecipientEligible(pushDb, { canonicalPersonId: 1, recipientUserId: 10, kind: "referrer_request", companyId: 100, employmentEpoch: 0, requestId: 200 })).toBe(false);
    await db.query("UPDATE profiles SET paused = 0 WHERE userId = 10");
    await db.query("INSERT INTO referrerEmploymentEvents (canonicalPersonId, employmentVersion, kind, nextCompanyDomain) VALUES (1, 1, 'gap', NULL)");
    expect(await isPushRecipientEligible(pushDb, { canonicalPersonId: 1, recipientUserId: 10, kind: "referrer_request", companyId: 100, employmentEpoch: 0, requestId: 200 })).toBe(false);
    await db.query("DELETE FROM referrerEmploymentEvents");
    expect(await isPushRecipientEligible(pushDb, { canonicalPersonId: 1, recipientUserId: 10, kind: "seeker_accepted", companyId: null, employmentEpoch: null, requestId: 200 })).toBe(false);

    // Admit the event directly and prove the safe preview's allowlisted classes only.
    await db.query("UPDATE webPushEvents SET state = 'admitted', outcome = 'admitted', admittedAt = '2026-12-16 12:00:00.000' WHERE id = ?", [event.eventId]);
    expect(await getSafePushPreview(pushDb, {
      actor: person1, subscriptionId: registered.subscriptionId, generation: 1, config, now: AT,
    })).toEqual({ version: 1, kind: "referrer_request", companyLabel: "Acme" });
    expect(await getSafePushPreview(pushDb, {
      actor: { ...person1, sessionChainId: uuid(77) }, subscriptionId: registered.subscriptionId, generation: 1, config, now: AT,
    })).toEqual({ version: 1, kind: "generic" });
    expect(await getSafePushPreview(pushDb, {
      actor: person2, subscriptionId: registered.subscriptionId, generation: 1, config, now: AT,
    })).toEqual({ version: 1, kind: "generic" });
    await db.query("UPDATE companies SET status = 'hidden' WHERE id = 100");
    expect(await getSafePushPreview(pushDb, {
      actor: person1, subscriptionId: registered.subscriptionId, generation: 1, config, now: AT,
    })).toEqual({ version: 1, kind: "generic" });
    await db.query("UPDATE companies SET status = 'listed' WHERE id = 100");

    // Quiet hours defer admission's delivery until quiet end; then acceptance is terminal.
    await updatePushPreferences(pushDb, {
      actor: person1, input: {
        version: 1, operationId: uuid(601), expectedGeneration: 1, subscriptionId: registered.subscriptionId,
        timeZone: "UTC", quietStartMinute: 700, quietEndMinute: 800,
      }, now: AT,
    });
    await db.query("DELETE FROM webPushEvents WHERE id = ?", [event.eventId]);
    await db.query("DELETE FROM webPushDeliveries");
    const waiting = await pushDb.transaction(tx => enqueuePushNotificationTx(tx as never, {
      notificationId: 301, canonicalPersonId: 1, recipientUserId: 10, kind: "referrer_request",
      requestId: 200, requestRevision: 2, companyId: 100, employmentEpoch: 0,
    }, AT));
    expect(waiting.inserted).toBe(true);
    const sent: string[] = [];
    const fetchOk = (async (url: string) => { sent.push(url); return new Response(null, { status: 201 }); }) as unknown as typeof fetch;
    const drained = await drainPushNotifications({ now: AT, database: pushDb, config, fetchImpl: fetchOk });
    expect(drained.admitted).toBe(1);
    expect(sent).toEqual([]);
    const deferred = (await db.query("SELECT state, nextAttemptAt FROM webPushDeliveries"))[0] as Array<Record<string, unknown>>;
    expect(deferred[0]?.state).toBe("pending");
    expect(String(deferred[0]?.nextAttemptAt)).toMatch(/13:20:00/);
    const afterQuiet = new Date("2026-12-16T13:20:00.000Z");
    const delivered = await drainPushNotifications({ now: afterQuiet, database: pushDb, config, fetchImpl: fetchOk });
    expect(delivered.accepted).toBe(1);
    expect(sent).toEqual([ENDPOINT(11)]);
    const acceptedRow = (await db.query("SELECT state, providerOutcome, submissionAt, terminalAt FROM webPushDeliveries"))[0] as Array<Record<string, unknown>>;
    expect(acceptedRow[0]).toMatchObject({ state: "accepted", providerOutcome: "accepted" });
    expect(acceptedRow[0]?.submissionAt).not.toBeNull();
    expect(acceptedRow[0]?.terminalAt).not.toBeNull();

    // Second event on the same UTC day is suppressed by the 1/day cap without a delivery.
    const nextEvent = await pushDb.transaction(tx => enqueuePushNotificationTx(tx as never, {
      notificationId: 302, canonicalPersonId: 1, recipientUserId: 10, kind: "referrer_released",
      requestId: 200, requestRevision: 3, companyId: 100, employmentEpoch: 0,
    }, afterQuiet));
    const capped = await drainPushNotifications({ now: afterQuiet, database: pushDb, config, fetchImpl: fetchOk });
    expect(capped.suppressed).toBe(1);
    const cappedEvent = (await db.query("SELECT state, outcome FROM webPushEvents WHERE id = ?", [nextEvent.eventId]))[0] as Array<Record<string, unknown>>;
    expect(cappedEvent[0]).toMatchObject({ state: "suppressed", outcome: "suppressed" });
    expect(sent).toEqual([ENDPOINT(11)]);

    // Next UTC day resets the person cap.
    const nextDay = new Date("2026-12-17T14:00:00.000Z");
    await pushDb.transaction(tx => enqueuePushNotificationTx(tx as never, {
      notificationId: 303, canonicalPersonId: 1, recipientUserId: 10, kind: "referrer_request",
      requestId: 200, requestRevision: 4, companyId: 100, employmentEpoch: 0,
    }, nextDay));
    const nextDayDrain = await drainPushNotifications({ now: nextDay, database: pushDb, config, fetchImpl: fetchOk });
    expect(nextDayDrain.accepted).toBe(1);
  });
});

test("unknown submission never resends, prepared attempts recover as unknown, waters expire", async () => {
  await withDatabase(async (db, pushDb) => {
    const config = await readyConfig();
    await registerPushSubscription(pushDb, { actor: person1, input: subscriptionInput(701, 801, ENDPOINT(21), 0, config), config, now: AT });
    await pushDb.transaction(tx => enqueuePushNotificationTx(tx as never, {
      notificationId: 300, canonicalPersonId: 1, recipientUserId: 10, kind: "referrer_request",
      requestId: 200, requestRevision: 1, companyId: 100, employmentEpoch: 0,
    }, AT));
    const failFetch = (async () => { throw new Error("network lost after submission"); }) as unknown as typeof fetch;
    const first = await drainPushNotifications({ now: AT, database: pushDb, config, fetchImpl: failFetch });
    expect(first.unknown).toBe(1);
    const unknownRow = (await db.query("SELECT state, providerOutcome, attemptCount, terminalAt FROM webPushDeliveries"))[0] as Array<Record<string, unknown>>;
    expect(unknownRow[0]).toMatchObject({ state: "unknown", providerOutcome: "unknown", attemptCount: 1 });
    expect(unknownRow[0]?.terminalAt).not.toBeNull();
    let resendCalls = 0;
    const okFetch = (async () => { resendCalls += 1; return new Response(null, { status: 201 }); }) as unknown as typeof fetch;
    await drainPushNotifications({ now: new Date(AT.getTime() + 60_000), database: pushDb, config, fetchImpl: okFetch });
    expect(resendCalls).toBe(0);

    // A prepared attempt whose lease expired is uncertain, never pending.
    await db.query("DELETE FROM webPushDeliveries");
    const event = (await db.query("SELECT id FROM webPushEvents LIMIT 1"))[0] as Array<{ id: string }>;
    await db.query("INSERT INTO webPushDeliveries (id, eventId, subscriptionId, bindingGeneration, state, attemptCount, nextAttemptAt, leaseId, leaseExpiresAt, submissionAt, terminalAt, providerOutcome, createdAt, updatedAt) SELECT ?, ?, id, 1, 'submitting', 1, ?, ?, ?, ?, NULL, NULL, ?, ? FROM webPushSubscriptions LIMIT 1",
      [uuid(950), event[0]?.id, "2026-12-16 12:00:00.000", uuid(951), "2026-12-16 12:00:30.000", "2026-12-16 12:00:00.000", "2026-12-16 12:00:00.000", "2026-12-16 12:00:00.000"]);
    const recovered = await drainPushNotifications({ now: new Date(AT.getTime() + 60_000), database: pushDb, config, fetchImpl: okFetch });
    expect(recovered.unknown).toBe(1);
    expect(resendCalls).toBe(0);
    const repaired = (await db.query("SELECT state, providerOutcome, leaseId FROM webPushDeliveries WHERE id = ?", [uuid(950)]))[0] as Array<Record<string, unknown>>;
    expect(repaired[0]).toMatchObject({ state: "unknown", providerOutcome: "unknown", leaseId: null });

    // Expired events and subscriptions are swept while the switch is off.
    await db.query("UPDATE webPushEvents SET state = 'pending', outcome = NULL, admittedAt = NULL, expiresAt = '2026-12-16 12:00:01.000'");
    await db.query("UPDATE webPushSubscriptions SET expiresAt = '2026-12-16 00:00:00.000', lastOperationId = NULL, lastOperationDigest = NULL");
    await expirePushData(pushDb, new Date("2026-12-16T13:00:00.000Z"));
    const swept = (await db.query("SELECT state, outcome FROM webPushEvents LIMIT 1"))[0] as Array<Record<string, unknown>>;
    expect(swept[0]).toMatchObject({ state: "expired", outcome: "expired" });
    const sweptSub = (await db.query("SELECT state, encryptedEndpointEnvelope, encryptionKeyFingerprint FROM webPushSubscriptions LIMIT 1"))[0] as Array<Record<string, unknown>>;
    expect(sweptSub[0]).toMatchObject({ state: "revoked", encryptedEndpointEnvelope: null, encryptionKeyFingerprint: null });
  });
});
