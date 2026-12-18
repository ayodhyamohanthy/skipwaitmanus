/// <reference types="vite/client" />
// ALERTS-channels (D-571): schema declarations, encrypted destination store, HTTP routes,
// feature gate and one-per-UTC-day channel delivery. Runs the real Drizzle store against
// server/inMemoryDrizzle.testkit.ts with injected clock, code sender and webhook transport;
// no network, database or external chat message is touched.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { getTableConfig } from "drizzle-orm/mysql-core";
import type { Express, Request } from "express";
import { describe, expect, it } from "vitest";
import {
  alertChannelDeliveries, alertChannelDestinations, canonicalPeople, operationalActivityLogs, users,
} from "../drizzle/schema";
import {
  ALERTS_CHANNELS_ENABLED, ALERT_CHANNELS_PATH, WHATSAPP_ALERTS_ENABLED, WHATSAPP_WEBHOOK_PATH,
  WHATSAPP_VERIFY_CODE_TTL_MS,
} from "../shared/alertChannels";
import { createInMemoryDrizzle, type Row, type Seed } from "./inMemoryDrizzle.testkit";
import { DESIRED_COLUMNS, DESIRED_FOREIGN_KEYS, DESIRED_INDEXES, DESIRED_TABLES } from "./schemaReconcile";
import {
  ALERT_CHANNEL_ACTIVITIES, ALERT_CHANNEL_ACTIVITY_ACTIONS, AlertChannelsStoreError,
  alertChannelDestinationLookup, createAlertChannelsStore, decryptAlertChannelDestination,
  encryptAlertChannelDestination, hashWhatsAppVerificationCode,
} from "./alertChannelsStore";
import {
  ALERT_CHANNELS_WRITE_RATE_LIMIT_PER_MINUTE, createAlertChannelsFeatureGate, isAlertChannelsPath,
  registerAlertChannelsRoutes,
} from "./alertChannelsRoutes";
import {
  ALERT_CHANNEL_DELIVERY_LEASE_MS, classifyWebhookResponse, createAlertChannelDelivery,
} from "./alertChannelsDelivery";
import type { AlertChannelDigestDeliveryInput } from "./alertChannelsDelivery";

const NOW = Date.parse("2026-12-18T10:00:00.000Z");
const SECRET = "fixture-only-alert-channel-secret";
const SLACK_URL = "https://hooks.slack.com/services/T000/B000/XXXXXXXXXXXXXXXX";
const TEAMS_URL = "https://contoso.webhook.office.com/webhookb2/abc123/IncomingWebhook/def456/ghi789";
const PHONE = "+14155550123";

const person = (id: number, extra: Row = {}): Row => ({
  id, normalizedVerifiedEmail: null, suspended: false, reviewReason: null, ...extra,
});
const account = (id: number, canonicalPersonId: number | null, extra: Row = {}): Row => ({
  id, openId: `open-${id}`, canonicalPersonId, email: `account-${id}@example.test`, suspended: false, ...extra,
});

const channelSeed: Seed = [
  [canonicalPeople, [person(10), person(11)]],
  [users, [account(1, 10), account(2, 10, { email: "alias@example.test" }), account(3, 11)]],
  [alertChannelDestinations, []],
  [alertChannelDeliveries, []],
  [operationalActivityLogs, []],
];

function channelFixture(seed: Seed = channelSeed) {
  const nowRef = { value: NOW };
  const f = createInMemoryDrizzle(seed);
  const sentCodes: Array<{ phone: string; code: string }> = [];
  let codeResult: { sent: boolean; reason: string } = { sent: true, reason: "sent" };
  const store = createAlertChannelsStore(f.db as never, {
    now: () => nowRef.value,
    secret: () => SECRET,
    sendVerificationCode: async input => { sentCodes.push(input); return codeResult; },
  });
  return {
    ...f, store, sentCodes, nowRef,
    setCodeResult: (next: { sent: boolean; reason: string }) => { codeResult = next; },
  };
}

function expectStoreError(error: unknown, code: string): void {
  expect(error).toBeInstanceOf(AlertChannelsStoreError);
  expect((error as AlertChannelsStoreError).code).toBe(code);
}

async function catchStoreError(run: () => Promise<unknown>): Promise<AlertChannelsStoreError> {
  try {
    await run();
  } catch (error) {
    expect(error).toBeInstanceOf(AlertChannelsStoreError);
    return error as AlertChannelsStoreError;
  }
  throw new Error("expected an AlertChannelsStoreError");
}

// ------------------------------------------------------------------------------------------------
// 1. Schema declarations match migration 0172
// ------------------------------------------------------------------------------------------------

describe("ALERTS channels storage declarations match migration 0172", () => {
  const migration = readFileSync(join(__dirname, "..", "drizzle", "deploy", "0172_alert_channels.sql"), "utf8");

  it("declares alertChannelDestinations columns, binary types, indexes and FKs exactly", () => {
    const config = getTableConfig(alertChannelDestinations);
    expect(config.name).toBe("alertChannelDestinations");
    expect(config.columns.map(column => column.name)).toEqual([
      "id", "canonicalPersonId", "userId", "channel", "destinationCiphertext", "destinationLookup",
      "destinationHint", "isActive", "verifiedAt", "verificationCodeHash", "verificationExpiresAt",
      "verificationAttempts", "verificationSentAt", "createdAt", "updatedAt",
    ]);
    expect(alertChannelDestinations.channel.getSQLType()).toContain("enum('slack','teams','whatsapp') CHARACTER SET utf8mb4 COLLATE utf8mb4_bin");
    expect(alertChannelDestinations.destinationCiphertext.getSQLType()).toBe("text");
    expect(alertChannelDestinations.destinationLookup.getSQLType()).toContain("char(64) CHARACTER SET ascii COLLATE ascii_bin");
    expect(alertChannelDestinations.destinationHint.getSQLType()).toContain("varchar(120) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin");
    expect(alertChannelDestinations.isActive.default).toBe(true);
    expect(alertChannelDestinations.isActive.notNull).toBe(true);
    expect(alertChannelDestinations.verificationCodeHash.getSQLType()).toContain("char(64) CHARACTER SET ascii COLLATE ascii_bin");
    expect(alertChannelDestinations.verificationAttempts.default).toBe(0);
    expect(alertChannelDestinations.createdAt.getSQLType()).toBe("datetime(3)");
    expect(alertChannelDestinations.updatedAt.getSQLType()).toBe("datetime(3)");
    expect(alertChannelDestinations.createdAt.defaultFn).toBeUndefined();
    expect(alertChannelDestinations.updatedAt.onUpdateFn).toBeUndefined();
    expect(config.indexes.map(index => [index.config.name, Boolean(index.config.unique), index.config.columns.map(column => ("name" in column ? column.name : ""))])).toEqual([
      ["alertChannelDestinations_person_uq", true, ["canonicalPersonId"]],
      ["alertChannelDestinations_channel_lookup_uq", true, ["channel", "destinationLookup"]],
      ["alertChannelDestinations_user_idx", false, ["userId"]],
    ]);
    expect(config.foreignKeys.map(key => key.getName()).sort()).toEqual([
      "alertChannelDestinations_person_fk", "alertChannelDestinations_user_fk",
    ]);
    expect(config.checks).toEqual([]);
  });

  it("declares alertChannelDeliveries columns, unique daily key, indexes and destination FK exactly", () => {
    const config = getTableConfig(alertChannelDeliveries);
    expect(config.name).toBe("alertChannelDeliveries");
    expect(config.columns.map(column => column.name)).toEqual([
      "id", "canonicalPersonId", "destinationId", "channel", "utcDay", "status", "leaseOwner",
      "leaseExpiresAt", "attemptCount", "sentAt", "createdAt", "updatedAt",
    ]);
    expect(alertChannelDeliveries.utcDay.getSQLType()).toContain("char(10) CHARACTER SET ascii COLLATE ascii_bin");
    expect(alertChannelDeliveries.status.getSQLType()).toContain("enum('leased','sent','failed','unknown') CHARACTER SET utf8mb4 COLLATE utf8mb4_bin");
    expect(alertChannelDeliveries.leaseOwner.getSQLType()).toContain("char(36) CHARACTER SET ascii COLLATE ascii_bin");
    expect(alertChannelDeliveries.leaseExpiresAt.getSQLType()).toBe("datetime(3)");
    expect(config.indexes.map(index => [index.config.name, Boolean(index.config.unique), index.config.columns.map(column => ("name" in column ? column.name : ""))])).toEqual([
      ["alertChannelDeliveries_person_day_uq", true, ["canonicalPersonId", "utcDay"]],
      ["alertChannelDeliveries_destination_idx", false, ["destinationId"]],
      ["alertChannelDeliveries_channel_sent_idx", false, ["channel", "sentAt"]],
    ]);
    expect(config.foreignKeys.map(key => key.getName())).toEqual(["alertChannelDeliveries_destination_fk"]);
    expect(config.checks).toEqual([]);
  });

  it("names both tables, every column, every index and every FK in schemaReconcile and migration 0172", () => {
    for (const table of ["alertChannelDestinations", "alertChannelDeliveries"]) {
      expect(DESIRED_TABLES.some(item => item.table === table)).toBe(true);
      expect(migration).toContain(`CREATE TABLE IF NOT EXISTS \`${table}\``);
    }
    const expectedColumns = [
      ...getTableConfig(alertChannelDestinations).columns.map(column => `alertChannelDestinations.${column.name}`),
      ...getTableConfig(alertChannelDeliveries).columns.map(column => `alertChannelDeliveries.${column.name}`),
    ];
    const declaredColumns = DESIRED_COLUMNS.filter(item => item.table.startsWith("alertChannel"))
      .map(item => `${item.table}.${item.column}`);
    expect(declaredColumns.sort()).toEqual(expectedColumns.sort());
    expect(DESIRED_INDEXES.filter(item => item.table.startsWith("alertChannel")).map(item => `${item.table}.${item.name}`)).toEqual([
      "alertChannelDestinations.PRIMARY", "alertChannelDestinations.alertChannelDestinations_person_uq",
      "alertChannelDestinations.alertChannelDestinations_channel_lookup_uq", "alertChannelDestinations.alertChannelDestinations_user_idx",
      "alertChannelDeliveries.PRIMARY", "alertChannelDeliveries.alertChannelDeliveries_person_day_uq",
      "alertChannelDeliveries.alertChannelDeliveries_destination_idx", "alertChannelDeliveries.alertChannelDeliveries_channel_sent_idx",
    ]);
    expect(DESIRED_FOREIGN_KEYS.filter(item => item.table.startsWith("alertChannel"))).toEqual([
      { table: "alertChannelDestinations", column: "canonicalPersonId", referencedTable: "canonicalPeople", referencedColumn: "id" },
      { table: "alertChannelDestinations", column: "userId", referencedTable: "users", referencedColumn: "id" },
      { table: "alertChannelDeliveries", column: "destinationId", referencedTable: "alertChannelDestinations", referencedColumn: "id" },
    ]);
    for (const key of ["alertChannelDestinations_channel_lookup_uq", "alertChannelDeliveries_person_day_uq", "alertChannelDeliveries_destination_fk"]) {
      expect(migration).toContain(key);
    }
  });

  it("keeps both switches dark and never lets a stored ciphertext equal the destination", () => {
    expect(ALERTS_CHANNELS_ENABLED).toBe(false);
    expect(WHATSAPP_ALERTS_ENABLED).toBe(false);
    const encrypted = encryptAlertChannelDestination(SLACK_URL, SECRET);
    expect(encrypted).not.toContain("hooks.slack.com");
    expect(decryptAlertChannelDestination(encrypted, SECRET)).toBe(SLACK_URL);
    expect(decryptAlertChannelDestination(encrypted, "other-secret")).toBeUndefined();
    const [ivPart, dataPart] = encrypted.split(":");
    expect(decryptAlertChannelDestination(`${ivPart}:${(dataPart?.[0] === "A" ? "B" : "A") ?? "A"}${(dataPart ?? "").slice(1)}`, SECRET)).toBeUndefined();
    const lookup = alertChannelDestinationLookup("slack", SLACK_URL, SECRET);
    expect(lookup).toMatch(/^[0-9a-f]{64}$/);
    expect(lookup).not.toContain("hooks.slack.com");
    expect(alertChannelDestinationLookup("slack", SLACK_URL, SECRET)).toBe(lookup);
    expect(alertChannelDestinationLookup("teams", SLACK_URL, SECRET)).not.toBe(lookup);
    expect(alertChannelDestinationLookup("slack", SLACK_URL, "another-secret")).not.toBe(lookup);
    const codeHash = hashWhatsAppVerificationCode(10, "123456", SECRET);
    expect(codeHash).toMatch(/^[0-9a-f]{64}$/);
    expect(codeHash).not.toContain("123456");
    expect(hashWhatsAppVerificationCode(11, "123456", SECRET)).not.toBe(codeHash);
  });
});

// ------------------------------------------------------------------------------------------------
// 2. Encrypted destination store
// ------------------------------------------------------------------------------------------------

describe("alert channel destination store", () => {
  it("connects, replaces, masks and disconnects one destination per canonical person", async () => {
    const f = channelFixture();
    expect(await f.store.getStatus(1)).toEqual({ destination: null });

    const slack = await f.store.connectWebhook(1, "slack", { webhookUrl: SLACK_URL });
    expect(slack.destination).toEqual({ channel: "slack", status: "active", hint: "https://hooks.slack.com/…" });
    expect(await f.store.getStatus(1)).toEqual({ destination: slack.destination });
    // The second account of the same canonical person sees and owns the same destination.
    expect(await f.store.getStatus(2)).toEqual({ destination: slack.destination });
    // Another canonical person sees nothing.
    expect(await f.store.getStatus(3)).toEqual({ destination: null });

    const rows = f.rows(alertChannelDestinations);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      canonicalPersonId: 10, userId: 1, channel: "slack", isActive: true,
      destinationHint: "https://hooks.slack.com/…", destinationLookup: alertChannelDestinationLookup("slack", SLACK_URL, SECRET),
      verificationCodeHash: null, verificationAttempts: 0,
    });
    expect(String(rows[0]?.destinationCiphertext)).not.toContain("hooks.slack.com");
    expect(String(rows[0]?.destinationCiphertext).split(":")).toHaveLength(2);
    expect(rows[0]?.verifiedAt).toEqual(new Date(NOW));

    // Replacing with another channel keeps one row for the person.
    const teams = await f.store.connectWebhook(2, "teams", { webhookUrl: TEAMS_URL });
    expect(teams.destination).toEqual({ channel: "teams", status: "active", hint: "https://contoso.webhook.office.com/…" });
    const replaced = f.rows(alertChannelDestinations);
    expect(replaced).toHaveLength(1);
    expect(replaced[0]).toMatchObject({ channel: "teams", userId: 2, destinationHint: "https://contoso.webhook.office.com/…" });

    // Disconnect is idempotent, keeps the row for the monthly ledger and hides it from GET.
    expect(await f.store.disconnect(1)).toEqual({ destination: null });
    expect(await f.store.getStatus(1)).toEqual({ destination: null });
    expect(await f.store.disconnect(1)).toEqual({ destination: null });
    expect(f.rows(alertChannelDestinations)[0]).toMatchObject({ isActive: false, verificationCodeHash: null, verificationSentAt: null });
    expect(await f.store.getActiveDestinationForPerson(10)).toBeNull();
  });

  it("refuses malformed webhook URLs without echoing the input", async () => {
    const f = channelFixture();
    const invalidSlack = ["http://hooks.slack.com/services/a/b/c", "https://evil.example/services/a", "https://user@hooks.slack.com/services/a", "https://hooks.slack.com/services/a?x=1", `https://hooks.slack.com/${"a".repeat(600)}`];
    for (const webhookUrl of invalidSlack) {
      const error = await catchStoreError(() => f.store.connectWebhook(1, "slack", { webhookUrl }));
      expect(error.code).toBe("invalid_input");
      expect(error.message).not.toContain(webhookUrl);
    }
    const invalidTeams = ["https://evil.example/webhookb2/a", "https://192.168.1.1/webhookb2/a", "http://contoso.webhook.office.com/webhookb2/a", "https://prod-1.eastus.logic.azure.com/workflows/a/triggers/manual/paths/invoke"];
    for (const webhookUrl of invalidTeams) {
      const error = await catchStoreError(() => f.store.connectWebhook(1, "teams", { webhookUrl }));
      expect(error.code).toBe("invalid_input");
    }
    expect(await catchStoreError(() => f.store.connectWebhook(1, "slack", { webhookUrl: SLACK_URL, extra: true }))).toMatchObject({ code: "invalid_input" });
    expect(f.rows(alertChannelDestinations)).toEqual([]);
  });

  it("answers 409 when an active destination belongs to another person and frees an inactive one", async () => {
    const f = channelFixture();
    await f.store.connectWebhook(1, "slack", { webhookUrl: SLACK_URL });
    const conflict = await catchStoreError(() => f.store.connectWebhook(3, "slack", { webhookUrl: SLACK_URL }));
    expect(conflict.code).toBe("destination_taken");
    expect(conflict.status).toBe(409);
    expect(conflict.message).not.toContain("hooks.slack.com");

    await f.store.disconnect(1);
    const moved = await f.store.connectWebhook(3, "slack", { webhookUrl: SLACK_URL });
    expect(moved.destination).toEqual({ channel: "slack", status: "active", hint: "https://hooks.slack.com/…" });
    const rows = f.rows(alertChannelDestinations);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ canonicalPersonId: 11, isActive: true });
  });

  it("encrypts the destination at rest and only decrypts it for the active delivery loader", async () => {
    const f = channelFixture();
    await f.store.connectWebhook(1, "slack", { webhookUrl: SLACK_URL });
    const active = await f.store.getActiveDestinationForPerson(10);
    expect(active).toEqual({ id: 1, channel: "slack", destination: SLACK_URL, hint: "https://hooks.slack.com/…" });
    expect(await f.store.getActiveDestinationForPerson(11)).toBeNull();
    // A tampered ciphertext never becomes a sendable destination.
    f.reset([[canonicalPeople, [person(10), person(11)]], [users, [account(1, 10), account(3, 11)]], [alertChannelDestinations, [{
      id: 1, canonicalPersonId: 10, userId: 1, channel: "slack", destinationCiphertext: "bad:cipher",
      destinationLookup: "a".repeat(64), destinationHint: "https://hooks.slack.com/…", isActive: true,
      verifiedAt: new Date(NOW), verificationCodeHash: null, verificationExpiresAt: null, verificationAttempts: 0,
      verificationSentAt: null, createdAt: new Date(NOW), updatedAt: new Date(NOW),
    }]], [alertChannelDeliveries, []], [operationalActivityLogs, []]]);
    expect(await f.store.getActiveDestinationForPerson(10)).toBeNull();
  });
});

// ------------------------------------------------------------------------------------------------
// 3. WhatsApp verification, STOP and monthly count
// ------------------------------------------------------------------------------------------------

describe("WhatsApp phone verification store", () => {
  it("starts a pending verification with a hashed six-digit code, 10-minute expiry and masked hint", async () => {
    const f = channelFixture();
    const started = await f.store.startWhatsApp(1, { phone: "+1 (415) 555-0123" });
    expect(started.destination).toEqual({ channel: "whatsapp", status: "pending_verification", hint: "phone ending in 23" });
    expect(await f.store.getStatus(1)).toEqual({ destination: { channel: "whatsapp", status: "pending_verification", hint: "phone ending in 23" } });
    expect(f.sentCodes).toHaveLength(1);
    const code = f.sentCodes[0]!.code;
    expect(f.sentCodes[0]!.phone).toBe(PHONE);
    expect(code).toMatch(/^\d{6}$/);
    const row = f.rows(alertChannelDestinations)[0]!;
    expect(row).toMatchObject({
      channel: "whatsapp", isActive: true, verifiedAt: null,
      destinationHint: "phone ending in 23",
      destinationLookup: alertChannelDestinationLookup("whatsapp", PHONE, SECRET),
      verificationCodeHash: hashWhatsAppVerificationCode(10, code, SECRET),
      verificationExpiresAt: new Date(NOW + WHATSAPP_VERIFY_CODE_TTL_MS),
      verificationAttempts: 0,
      verificationSentAt: new Date(NOW),
    });
    expect(String(row.destinationCiphertext)).not.toContain("4155550123");
    expect(String(row.destinationCiphertext)).not.toContain(PHONE);
    expect(JSON.stringify(row)).not.toContain(code);
    expect(JSON.stringify(row)).not.toContain(PHONE);
    // A pending WhatsApp number is never a deliverable destination.
    expect(await f.store.getActiveDestinationForPerson(10)).toBeNull();
  });

  it("throttles resends to one per 60 s and at most three per UTC day per person", async () => {
    const f = channelFixture();
    await f.store.startWhatsApp(1, { phone: PHONE });
    expect(f.sentCodes).toHaveLength(1);
    expect((await catchStoreError(() => f.store.startWhatsApp(2, { phone: PHONE }))).code).toBe("resend_too_soon");
    expect(f.sentCodes).toHaveLength(1);

    f.nowRef.value = NOW + 61_000;
    await f.store.startWhatsApp(2, { phone: PHONE });
    expect(f.sentCodes).toHaveLength(2);
    f.nowRef.value = NOW + 122_000;
    await f.store.startWhatsApp(1, { phone: PHONE });
    expect(f.sentCodes).toHaveLength(3);
    f.nowRef.value = NOW + 183_000;
    expect((await catchStoreError(() => f.store.startWhatsApp(1, { phone: PHONE }))).code).toBe("daily_send_limit");
    expect(f.sentCodes).toHaveLength(3);

    // Next UTC day resets the daily counter.
    f.nowRef.value = NOW + 24 * 60 * 60_000;
    await f.store.startWhatsApp(1, { phone: PHONE });
    expect(f.sentCodes).toHaveLength(4);
  });

  it("activates only on a matching unexpired code, counts wrong attempts up to five and clears the hash", async () => {
    const f = channelFixture();
    await f.store.startWhatsApp(1, { phone: PHONE });
    const code = f.sentCodes[0]!.code;
    const wrong = code === "000000" ? "111111" : "000000";

    const bad = await catchStoreError(() => f.store.verifyWhatsApp(1, { code: wrong }));
    expect(bad.code).toBe("invalid_code");
    expect(f.rows(alertChannelDestinations)[0]?.verificationAttempts).toBe(1);
    expect(await catchStoreError(() => f.store.verifyWhatsApp(1, { code: "12345" }))).toMatchObject({ code: "invalid_input" });

    const ok = await f.store.verifyWhatsApp(2, { code });
    expect(ok.destination).toEqual({ channel: "whatsapp", status: "active", hint: "phone ending in 23" });
    expect(f.rows(alertChannelDestinations)[0]).toMatchObject({
      verifiedAt: new Date(NOW), verificationCodeHash: null, verificationExpiresAt: null, verificationAttempts: 0, verificationSentAt: null,
    });
    expect((await f.store.getActiveDestinationForPerson(10))?.destination).toBe(PHONE);
    expect((await catchStoreError(() => f.store.verifyWhatsApp(1, { code }))).code).toBe("no_pending_verification");
  });

  it("refuses expired codes and blocks verification after five wrong attempts", async () => {
    const expired = channelFixture();
    await expired.store.startWhatsApp(1, { phone: PHONE });
    const expiredCode = expired.sentCodes[0]!.code;
    expired.nowRef.value = NOW + WHATSAPP_VERIFY_CODE_TTL_MS + 1;
    expect((await catchStoreError(() => expired.store.verifyWhatsApp(1, { code: expiredCode }))).code).toBe("invalid_code");

    const attempts = channelFixture();
    await attempts.store.startWhatsApp(1, { phone: PHONE });
    const rightCode = attempts.sentCodes[0]!.code;
    const wrongCode = rightCode === "000000" ? "111111" : "000000";
    for (let index = 0; index < 5; index += 1) {
      expect((await catchStoreError(() => attempts.store.verifyWhatsApp(1, { code: wrongCode }))).code).toBe("invalid_code");
    }
    expect(attempts.rows(alertChannelDestinations)[0]?.verificationAttempts).toBe(5);
    expect((await catchStoreError(() => attempts.store.verifyWhatsApp(1, { code: rightCode }))).code).toBe("too_many_attempts");
  });

  it("replaces a connected webhook while WhatsApp awaits verification and refuses a destination owned by another person", async () => {
    const f = channelFixture();
    await f.store.connectWebhook(1, "slack", { webhookUrl: SLACK_URL });
    await f.store.startWhatsApp(1, { phone: PHONE });
    expect(f.rows(alertChannelDestinations)).toHaveLength(1);
    expect(f.rows(alertChannelDestinations)[0]).toMatchObject({ channel: "whatsapp", isActive: true, verifiedAt: null });

    // Another person cannot start verification for the same phone while it is active on person 10.
    expect((await catchStoreError(() => f.store.startWhatsApp(3, { phone: PHONE }))).code).toBe("destination_taken");

    // Provider failure surfaces a plain error and keeps the pending row for a later retry.
    const failing = channelFixture();
    failing.setCodeResult({ sent: false, reason: "delivery_failed" });
    const error = await catchStoreError(() => failing.store.startWhatsApp(1, { phone: PHONE }));
    expect(error.code).toBe("provider_failed");
    expect(error.message).not.toContain(PHONE);
    expect(failing.rows(alertChannelDestinations)).toHaveLength(1);
  });

  it("deactivates by deterministic phone lookup and counts sent WhatsApp deliveries by UTC month", async () => {
    const f = channelFixture();
    await f.store.startWhatsApp(1, { phone: "+1 (415) 555-0123" });
    await f.store.verifyWhatsApp(1, { code: f.sentCodes[0]!.code });
    const stopped = await f.store.deactivateByWhatsAppPhone("+1 415 555 0123");
    expect(stopped).toMatchObject({ deactivated: true, canonicalPersonId: 10 });
    expect(await f.store.getStatus(1)).toEqual({ destination: null });
    expect(await f.store.getActiveDestinationForPerson(10)).toBeNull();
    expect(await f.store.deactivateByWhatsAppPhone("+1 415 555 0123")).toEqual({ deactivated: false });
    expect(await f.store.deactivateByWhatsAppPhone("not a phone")).toEqual({ deactivated: false });

    f.reset([
      [canonicalPeople, [person(10)]], [users, [account(1, 10)]],
      [alertChannelDestinations, []],
      [alertChannelDeliveries, [
        { id: 1, canonicalPersonId: 1, destinationId: 1, channel: "whatsapp", utcDay: "2026-11-30", status: "sent", leaseOwner: null, leaseExpiresAt: null, attemptCount: 1, sentAt: new Date("2026-11-30T10:00:00.000Z"), createdAt: new Date("2026-11-30T10:00:00.000Z"), updatedAt: new Date("2026-11-30T10:00:00.000Z") },
        { id: 2, canonicalPersonId: 2, destinationId: 1, channel: "whatsapp", utcDay: "2026-12-01", status: "sent", leaseOwner: null, leaseExpiresAt: null, attemptCount: 1, sentAt: new Date("2026-12-01T00:00:00.000Z"), createdAt: new Date("2026-12-01T00:00:00.000Z"), updatedAt: new Date("2026-12-01T00:00:00.000Z") },
        { id: 3, canonicalPersonId: 3, destinationId: 1, channel: "whatsapp", utcDay: "2026-12-18", status: "sent", leaseOwner: null, leaseExpiresAt: null, attemptCount: 1, sentAt: new Date("2026-12-18T10:00:00.000Z"), createdAt: new Date("2026-12-18T10:00:00.000Z"), updatedAt: new Date("2026-12-18T10:00:00.000Z") },
        { id: 4, canonicalPersonId: 4, destinationId: 1, channel: "whatsapp", utcDay: "2026-12-18", status: "failed", leaseOwner: null, leaseExpiresAt: null, attemptCount: 1, sentAt: null, createdAt: new Date("2026-12-18T10:00:00.000Z"), updatedAt: new Date("2026-12-18T10:00:00.000Z") },
        { id: 5, canonicalPersonId: 5, destinationId: 1, channel: "slack", utcDay: "2026-12-18", status: "sent", leaseOwner: null, leaseExpiresAt: null, attemptCount: 1, sentAt: new Date("2026-12-18T10:00:00.000Z"), createdAt: new Date("2026-12-18T10:00:00.000Z"), updatedAt: new Date("2026-12-18T10:00:00.000Z") },
      ]],
      [operationalActivityLogs, []],
    ]);
    expect(await f.store.countWhatsAppSentThisMonth(new Date("2026-12-01T00:00:00.000Z"), new Date("2027-01-01T00:00:00.000Z"))).toBe(2);
  });
});

// ------------------------------------------------------------------------------------------------
// 4. Routes, feature gate and response hygiene
// ------------------------------------------------------------------------------------------------

type Handler = (req: Request, res: FakeResponse, next?: () => void) => unknown;
type Middleware = (req: Request, res: FakeResponse, next: () => void) => unknown;
type FakeResponse = {
  statusCode: number; headers: Record<string, string>; body: unknown; locals: Record<string, unknown>;
  set: (header: string | Record<string, string>, value?: string) => FakeResponse;
  status: (code: number) => FakeResponse; json: (payload: unknown) => FakeResponse; send: (payload: unknown) => FakeResponse;
};

function fakeResponse(): FakeResponse {
  const res: FakeResponse = {
    statusCode: 200, headers: {}, body: undefined, locals: {},
    set(header, value) {
      if (typeof header === "string") res.headers[header.toLowerCase()] = String(value);
      else for (const [key, entry] of Object.entries(header)) res.headers[key.toLowerCase()] = entry;
      return res;
    },
    status(code) { res.statusCode = code; return res; },
    json(payload) { res.body = payload; return res; },
    send(payload) { res.body = payload; return res; },
  };
  return res;
}

function routeHarness(routes: Array<{ method: string; path: string; handlers: Handler[] }>) {
  const call = async (method: string, path: string, options: {
    body?: unknown; query?: Record<string, unknown>; headers?: Record<string, string>; protocol?: string;
  } = {}) => {
    const route = routes.find(item => item.method === method && item.path === path);
    if (!route) throw new Error(`no route ${method} ${path}`);
    const headers = Object.fromEntries(Object.entries(options.headers ?? {}).map(([key, value]) => [key.toLowerCase(), value]));
    const req = {
      method, path, ip: "203.0.113.7", app: { get: () => undefined }, params: {},
      query: options.query ?? {}, body: options.body, protocol: options.protocol ?? "https", headers,
      is: (type: string) => String(headers["content-type"] ?? "").includes(type),
      header: (name: string) => headers[name.toLowerCase()],
      get: (name: string) => (name.toLowerCase() === "host" ? headers.host : headers[name.toLowerCase()]),
    } as unknown as Request;
    const res = fakeResponse();
    for (const handler of route.handlers) {
      let nextCalled = false;
      const result = handler(req, res, () => { nextCalled = true; });
      if (result && typeof (result as Promise<unknown>).then === "function") await result;
      if (!nextCalled) break;
    }
    return res;
  };
  return call;
}

const TRUSTED_JSON = { "content-type": "application/json", origin: "https://skipwait.test", host: "skipwait.test" };
const TRUSTED_DELETE = { origin: "https://skipwait.test", host: "skipwait.test" };

function routeFixture() {
  const f = channelFixture();
  let identity: { account: { id: number } } | undefined = { account: { id: 1 } };
  let limited = false;
  const routes: Array<{ method: string; path: string; handlers: Handler[] }> = [];
  const add = (method: string) => (path: string, ...handlers: Handler[]) => { routes.push({ method, path, handlers }); };
  const app = { get: add("GET"), put: add("PUT"), post: add("POST"), delete: add("DELETE") } as unknown as Express;
  const activities: Array<Record<string, unknown>> = [];
  registerAlertChannelsRoutes(app, {
    resolveIdentity: async () => identity,
    store: () => f.store,
    enabled: () => true,
    whatsappEnabled: () => true,
    recordActivity: async input => { activities.push(input as unknown as Record<string, unknown>); },
    rateLimitMiddleware: (_req, res, next) => {
      if (limited) { res.status(429).json({ error: "Too many requests. Try again in a moment." }); return; }
      next();
    },
  });
  return {
    ...f, activities, routes, call: routeHarness(routes),
    setIdentity: (next: { account: { id: number } } | undefined) => { identity = next; },
    setLimited: (next: boolean) => { limited = next; },
  };
}

describe("alert channels routes and feature gate", () => {
  it("answers 404 before identity or storage while either switch is off", async () => {
    const gateOff = createAlertChannelsFeatureGate(() => false, () => true);
    const channelsOnWhatsAppOff = createAlertChannelsFeatureGate(() => true, () => false);
    const shipped = createAlertChannelsFeatureGate();
    expect(ALERTS_CHANNELS_ENABLED).toBe(false);
    expect(WHATSAPP_ALERTS_ENABLED).toBe(false);
    expect(ALERT_CHANNELS_WRITE_RATE_LIMIT_PER_MINUTE).toBe(60);
    for (const path of [
      ALERT_CHANNELS_PATH, `${ALERT_CHANNELS_PATH}/slack`, `${ALERT_CHANNELS_PATH}/teams`,
      `${ALERT_CHANNELS_PATH}/whatsapp/start`, `${ALERT_CHANNELS_PATH}/whatsapp/verify`, WHATSAPP_WEBHOOK_PATH,
    ]) {
      expect(isAlertChannelsPath(path)).toBe(true);
      const res = fakeResponse();
      let next = false;
      await gateOff({ path } as Request, res as never, () => { next = true; });
      expect(next).toBe(false);
      expect(res.statusCode).toBe(404);
      expect(res.headers["cache-control"]).toBe("private, no-store");
      expect(res.body).toEqual({ error: "Alert channels are not available." });

      const shippedRes = fakeResponse();
      let shippedNext = false;
      await shipped({ path } as Request, shippedRes as never, () => { shippedNext = true; });
      expect(shippedNext).toBe(false);
      expect(shippedRes.statusCode).toBe(404);
    }
    expect(isAlertChannelsPath("/api/seeker-job-alerts")).toBe(false);
    const passThrough = fakeResponse();
    let passNext = false;
    await gateOff({ path: "/api/seeker-job-alerts" } as Request, passThrough as never, () => { passNext = true; });
    expect(passNext).toBe(true);

    for (const path of [`${ALERT_CHANNELS_PATH}/whatsapp/start`, `${ALERT_CHANNELS_PATH}/whatsapp/verify`, WHATSAPP_WEBHOOK_PATH]) {
      const res = fakeResponse();
      let next = false;
      await channelsOnWhatsAppOff({ path } as Request, res as never, () => { next = true; });
      expect(next).toBe(false);
      expect(res.statusCode).toBe(404);
    }
    for (const path of [ALERT_CHANNELS_PATH, `${ALERT_CHANNELS_PATH}/slack`, `${ALERT_CHANNELS_PATH}/teams`]) {
      const res = fakeResponse();
      let next = false;
      await channelsOnWhatsAppOff({ path } as Request, res as never, () => { next = true; });
      expect(next).toBe(true);
    }
  });

  it("connects, replaces, reads, disconnects and never echoes a raw destination", async () => {
    const f = routeFixture();
    const empty = await f.call("GET", ALERT_CHANNELS_PATH);
    expect(empty.statusCode).toBe(200);
    expect(empty.body).toEqual({ destination: null });
    expect(empty.headers["cache-control"]).toBe("private, no-store");

    const slack = await f.call("PUT", `${ALERT_CHANNELS_PATH}/slack`, { body: { webhookUrl: SLACK_URL }, headers: TRUSTED_JSON });
    expect(slack.statusCode).toBe(200);
    expect(slack.body).toEqual({ destination: { channel: "slack", status: "active", hint: "https://hooks.slack.com/…" } });
    expect(JSON.stringify(slack.body)).not.toContain("services/");
    expect(JSON.stringify(slack.body)).not.toContain(SLACK_URL);
    expect(slack.headers["cache-control"]).toBe("private, no-store");
    expect(f.activities.at(-1)).toMatchObject({ action: ALERT_CHANNEL_ACTIVITIES.slackConnected, outcome: "success", metadata: { channel: "slack" } });
    expect(JSON.stringify(f.activities)).not.toContain(SLACK_URL);

    const teams = await f.call("PUT", `${ALERT_CHANNELS_PATH}/teams`, { body: { webhookUrl: TEAMS_URL }, headers: TRUSTED_JSON });
    expect(teams.statusCode).toBe(200);
    expect(teams.body).toEqual({ destination: { channel: "teams", status: "active", hint: "https://contoso.webhook.office.com/…" } });

    const read = await f.call("GET", ALERT_CHANNELS_PATH);
    expect(read.body).toEqual(teams.body);

    const disconnected = await f.call("DELETE", ALERT_CHANNELS_PATH, { headers: TRUSTED_DELETE });
    expect(disconnected.statusCode).toBe(200);
    expect(disconnected.body).toEqual({ destination: null });
    expect((await f.call("GET", ALERT_CHANNELS_PATH)).body).toEqual({ destination: null });
    expect((await f.call("DELETE", ALERT_CHANNELS_PATH, { headers: TRUSTED_DELETE })).statusCode).toBe(200);
  });

  it("answers 401 signed out, 403 for cross-origin or non-JSON writes and 400 for strict invalid input", async () => {
    const f = routeFixture();
    f.setIdentity(undefined);
    for (const [method, path] of [
      ["GET", ALERT_CHANNELS_PATH], ["PUT", `${ALERT_CHANNELS_PATH}/slack`], ["PUT", `${ALERT_CHANNELS_PATH}/teams`],
      ["POST", `${ALERT_CHANNELS_PATH}/whatsapp/start`], ["POST", `${ALERT_CHANNELS_PATH}/whatsapp/verify`], ["DELETE", ALERT_CHANNELS_PATH],
    ] as const) {
      const res = await f.call(method, path, { body: {}, headers: TRUSTED_JSON });
      expect(res.statusCode).toBe(401);
      expect(res.headers["cache-control"]).toBe("private, no-store");
    }
    f.setIdentity({ account: { id: 1 } });
    const badOrigin = await f.call("PUT", `${ALERT_CHANNELS_PATH}/slack`, {
      body: { webhookUrl: SLACK_URL }, headers: { ...TRUSTED_JSON, origin: "https://evil.example" },
    });
    expect(badOrigin.statusCode).toBe(403);
    const formPost = await f.call("PUT", `${ALERT_CHANNELS_PATH}/slack`, {
      body: { webhookUrl: SLACK_URL }, headers: { ...TRUSTED_JSON, "content-type": "application/x-www-form-urlencoded" },
    });
    expect(formPost.statusCode).toBe(403);
    const badDelete = await f.call("DELETE", ALERT_CHANNELS_PATH, { headers: { host: "skipwait.test", origin: "https://evil.example" } });
    expect(badDelete.statusCode).toBe(403);
    const sameOriginDelete = await f.call("DELETE", ALERT_CHANNELS_PATH, { headers: { host: "skipwait.test", "sec-fetch-site": "same-origin" } });
    expect(sameOriginDelete.statusCode).toBe(200);

    const invalidSlack = await f.call("PUT", `${ALERT_CHANNELS_PATH}/slack`, { body: { webhookUrl: "https://evil.example/x" }, headers: TRUSTED_JSON });
    expect(invalidSlack.statusCode).toBe(400);
    expect(String((invalidSlack.body as { error: string }).error)).not.toContain("evil.example");
    const extraField = await f.call("PUT", `${ALERT_CHANNELS_PATH}/slack`, { body: { webhookUrl: SLACK_URL, extra: true }, headers: TRUSTED_JSON });
    expect(extraField.statusCode).toBe(400);
    const badPhone = await f.call("POST", `${ALERT_CHANNELS_PATH}/whatsapp/start`, { body: { phone: "abc" }, headers: TRUSTED_JSON });
    expect(badPhone.statusCode).toBe(400);
    expect(JSON.stringify(badPhone.body)).not.toContain("abc");
    const badCode = await f.call("POST", `${ALERT_CHANNELS_PATH}/whatsapp/verify`, { body: { code: "12" }, headers: TRUSTED_JSON });
    expect(badCode.statusCode).toBe(400);
  });

  it("runs the WhatsApp pending-verification flow with 202 start, verified activation and masked responses", async () => {
    const f = routeFixture();
    const started = await f.call("POST", `${ALERT_CHANNELS_PATH}/whatsapp/start`, { body: { phone: "+1 (415) 555-0123" }, headers: TRUSTED_JSON });
    expect(started.statusCode).toBe(202);
    expect(started.body).toEqual({ destination: { channel: "whatsapp", status: "pending_verification", hint: "phone ending in 23" } });
    const code = f.sentCodes[0]!.code;
    expect(JSON.stringify(started.body)).not.toContain(PHONE);
    expect(JSON.stringify(started.body)).not.toContain(code);
    expect(started.headers["cache-control"]).toBe("private, no-store");

    const pending = await f.call("GET", ALERT_CHANNELS_PATH);
    expect(pending.body).toEqual(started.body);

    const wrong = await f.call("POST", `${ALERT_CHANNELS_PATH}/whatsapp/verify`, { body: { code: code === "000000" ? "111111" : "000000" }, headers: TRUSTED_JSON });
    expect(wrong.statusCode).toBe(400);
    expect(JSON.stringify(wrong.body)).not.toContain(code);

    const verified = await f.call("POST", `${ALERT_CHANNELS_PATH}/whatsapp/verify`, { body: { code }, headers: TRUSTED_JSON });
    expect(verified.statusCode).toBe(200);
    expect(verified.body).toEqual({ destination: { channel: "whatsapp", status: "active", hint: "phone ending in 23" } });
    expect(f.activities.map(entry => entry.action)).toEqual([
      ALERT_CHANNEL_ACTIVITIES.whatsappStarted, ALERT_CHANNEL_ACTIVITIES.whatsappVerified,
    ]);
    const safeActivities = JSON.stringify(f.activities);
    expect(safeActivities).not.toContain(PHONE);
    expect(safeActivities).not.toContain(code);
    expect(safeActivities).not.toContain("5550123");
    expect(ALERT_CHANNEL_ACTIVITY_ACTIONS).toContain(ALERT_CHANNEL_ACTIVITIES.whatsappStopped);
  });

  it("stops a write at the rate limiter without touching storage or in-flight state", async () => {
    const f = routeFixture();
    f.setLimited(true);
    const res = await f.call("PUT", `${ALERT_CHANNELS_PATH}/slack`, { body: { webhookUrl: SLACK_URL }, headers: TRUSTED_JSON });
    expect(res.statusCode).toBe(429);
    expect(res.body).toEqual({ error: "Too many requests. Try again in a moment." });
    expect(f.rows(alertChannelDestinations)).toEqual([]);
    const slackRoute = f.routes.find(route => route.method === "PUT" && route.path === `${ALERT_CHANNELS_PATH}/slack`);
    expect(slackRoute?.handlers).toHaveLength(2);
  });
});

// ------------------------------------------------------------------------------------------------
// 5. One-per-UTC-day channel delivery
// ------------------------------------------------------------------------------------------------

const FACTS = {
  companyItems: [{ companyName: "Acme Labs", companyUrl: "https://skipwait.test/explore/acme" }],
  jobItems: [{ title: "Senior Backend Engineer", companyName: "Acme Labs", locationLine: "Bengaluru · Hybrid", url: "https://skipwait.test/jobs?job=10" }],
};

function deliveryFixture(overrides: Partial<Parameters<typeof createAlertChannelDelivery>[0]> = {}) {
  const nowRef = { value: NOW };
  const f = channelFixture();
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  const activities: Array<Record<string, unknown>> = [];
  let response: () => Promise<unknown> = async () => ({ ok: true, status: 200 });
  const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init });
    return await response();
  }) as unknown as typeof fetch;
  const env: Record<string, string | undefined> = {
    WHATSAPP_CLOUD_API_TOKEN: "fixture-token",
    WHATSAPP_PHONE_NUMBER_ID: "1234567890",
    WHATSAPP_APP_SECRET: "fixture-app-secret",
    WHATSAPP_WEBHOOK_VERIFY_TOKEN: "fixture-verify-token",
    WHATSAPP_ALERT_TEMPLATE_NAME: "skipwait_daily_alert",
    WHATSAPP_VERIFY_TEMPLATE_NAME: "skipwait_verify_code",
    WHATSAPP_MONTHLY_MESSAGE_CAP: "5",
  };
  const deliver = createAlertChannelDelivery({
    enabled: () => true,
    whatsappEnabled: () => true,
    now: () => nowRef.value,
    secret: () => SECRET,
    newLeaseOwner: () => "00000000-0000-4000-8000-000000000001",
    fetchImpl,
    env: () => env,
    recordActivity: async entry => { activities.push(entry as unknown as Record<string, unknown>); },
    captureError: () => undefined,
    ...overrides,
  });
  const input = (canonicalPersonId: number, extra: Partial<AlertChannelDigestDeliveryInput> = {}): AlertChannelDigestDeliveryInput => ({
    db: f.db as never, canonicalPersonId, utcDay: "2026-12-18", companyItems: FACTS.companyItems, jobItems: FACTS.jobItems, nowMs: nowRef.value, ...extra,
  });
  return { ...f, calls, activities, env, deliver, input, nowRef, setResponse: (next: () => Promise<unknown>) => { response = next; } };
}

describe("alert channel digest delivery", () => {
  it("classifies 2xx as sent, non-2xx as failed and network as uncertain", () => {
    expect(classifyWebhookResponse(200)).toBe("sent");
    expect(classifyWebhookResponse(204)).toBe("sent");
    expect(classifyWebhookResponse(500)).toBe("failed");
    expect(classifyWebhookResponse(404)).toBe("failed");
    expect(classifyWebhookResponse("network")).toBe("unknown");
    expect(ALERT_CHANNEL_DELIVERY_LEASE_MS).toBe(15 * 60_000);
  });

  it("delivers one Slack message per person per UTC day, with no destination or token in the payload", async () => {
    const f = deliveryFixture();
    await f.store.connectWebhook(1, "slack", { webhookUrl: SLACK_URL });
    expect(await f.deliver(f.input(10))).toBe("sent");
    expect(f.calls).toHaveLength(1);
    expect(f.calls[0]!.url).toBe(SLACK_URL);
    expect(f.calls[0]!.init?.method).toBe("POST");
    expect(f.calls[0]!.init?.redirect).toBe("error");
    expect(f.calls[0]!.init?.signal).toBeDefined();
    expect((f.calls[0]!.init?.headers as Record<string, string>)["Content-Type"]).toBe("application/json");
    const payload = JSON.parse(String(f.calls[0]!.init?.body)) as { text: string; blocks: unknown[] };
    expect(payload.text).toContain("Acme Labs");
    expect(payload.text).toContain("Senior Backend Engineer");
    expect(payload.text).not.toContain("account-");
    expect(payload.text).not.toContain("unsubscribe?token");
    expect(JSON.stringify(payload)).not.toContain(SLACK_URL);
    expect(payload.blocks.length).toBeGreaterThan(2);

    const rows = f.rows(alertChannelDeliveries);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      canonicalPersonId: 10, destinationId: 1, channel: "slack", utcDay: "2026-12-18",
      status: "sent", leaseOwner: null, leaseExpiresAt: null, attemptCount: 1, sentAt: new Date(NOW),
    });
    expect(f.activities.at(-1)).toMatchObject({
      action: ALERT_CHANNEL_ACTIVITIES.deliverySent, outcome: "success", metadata: { channel: "slack", status: "sent" },
    });
    expect(JSON.stringify(f.activities)).not.toContain(SLACK_URL);

    // Same UTC day again: the unique daily row stops a second message.
    expect(await f.deliver(f.input(10))).toBe("skipped");
    expect(f.calls).toHaveLength(1);
  });

  it("sends a Teams Adaptive Card and never retries a failed or uncertain day", async () => {
    const f = deliveryFixture();
    await f.store.connectWebhook(1, "teams", { webhookUrl: TEAMS_URL });
    expect(await f.deliver(f.input(10))).toBe("sent");
    const payload = JSON.parse(String(f.calls[0]!.init?.body)) as { type: string; attachments: Array<{ contentType: string; content: { type: string } }> };
    expect(payload.type).toBe("message");
    expect(payload.attachments[0]!.contentType).toBe("application/vnd.microsoft.card.adaptive");
    expect(payload.attachments[0]!.content.type).toBe("AdaptiveCard");
    expect(JSON.stringify(payload)).not.toContain(TEAMS_URL);

    const failed = deliveryFixture({ newLeaseOwner: () => "00000000-0000-4000-8000-000000000002" });
    await failed.store.connectWebhook(1, "slack", { webhookUrl: SLACK_URL });
    failed.setResponse(async () => ({ ok: false, status: 500 }));
    expect(await failed.deliver(failed.input(10))).toBe("failed");
    expect(failed.rows(alertChannelDeliveries)[0]).toMatchObject({ status: "failed", leaseOwner: null, leaseExpiresAt: null, sentAt: null });
    expect(await failed.deliver(failed.input(10))).toBe("skipped");
    expect(failed.calls).toHaveLength(1);
    expect(failed.activities.at(-1)).toMatchObject({ action: ALERT_CHANNEL_ACTIVITIES.deliveryFailed, outcome: "failure" });

    const uncertain = deliveryFixture();
    await uncertain.store.connectWebhook(1, "slack", { webhookUrl: SLACK_URL });
    uncertain.setResponse(async () => { throw new Error("network down"); });
    expect(await uncertain.deliver(uncertain.input(10))).toBe("unknown");
    expect(uncertain.rows(alertChannelDeliveries)[0]).toMatchObject({ status: "unknown", leaseOwner: null });
    expect(await uncertain.deliver(uncertain.input(10))).toBe("skipped");
    expect(uncertain.calls).toHaveLength(1);
  });

  it("skips zero-item, missing and pending destinations and closes an expired lease without sending", async () => {
    const f = deliveryFixture();
    expect(await f.deliver(f.input(10))).toBe("skipped");
    await f.store.connectWebhook(1, "slack", { webhookUrl: SLACK_URL });
    expect(await f.deliver(f.input(10, { companyItems: [], jobItems: [] }))).toBe("skipped");
    expect(f.calls).toHaveLength(0);
    expect(f.rows(alertChannelDeliveries)).toHaveLength(0);

    await f.store.startWhatsApp(1, { phone: PHONE });
    expect(await f.deliver(f.input(10))).toBe("skipped");
    expect(f.calls).toHaveLength(0);

    // Fresh lease: another runner is in flight.
    const leased = deliveryFixture();
    await leased.store.connectWebhook(1, "slack", { webhookUrl: SLACK_URL });
    leased.reset([[canonicalPeople, [person(10), person(11)]], [users, [account(1, 10), account(3, 11)]],
      [alertChannelDestinations, leased.rows(alertChannelDestinations)],
      [alertChannelDeliveries, [{
        id: 1, canonicalPersonId: 10, destinationId: 1, channel: "slack", utcDay: "2026-12-18", status: "leased",
        leaseOwner: "another-owner", leaseExpiresAt: new Date(NOW + 60_000), attemptCount: 1, sentAt: null,
        createdAt: new Date(NOW), updatedAt: new Date(NOW),
      }]],
      [operationalActivityLogs, []]]);
    expect(await leased.deliver(leased.input(10))).toBe("skipped");
    expect(leased.calls).toHaveLength(0);
    expect(leased.rows(alertChannelDeliveries)[0]).toMatchObject({ status: "leased", leaseOwner: "another-owner" });

    // Expired lease: uncertain prior send, closed as unknown and never resent that UTC day.
    leased.reset([[canonicalPeople, [person(10), person(11)]], [users, [account(1, 10), account(3, 11)]],
      [alertChannelDestinations, leased.rows(alertChannelDestinations)],
      [alertChannelDeliveries, [{
        id: 1, canonicalPersonId: 10, destinationId: 1, channel: "slack", utcDay: "2026-12-18", status: "leased",
        leaseOwner: "another-owner", leaseExpiresAt: new Date(NOW - 60_000), attemptCount: 1, sentAt: null,
        createdAt: new Date(NOW), updatedAt: new Date(NOW),
      }]],
      [operationalActivityLogs, []]]);
    expect(await leased.deliver(leased.input(10))).toBe("skipped");
    expect(leased.calls).toHaveLength(0);
    expect(leased.rows(alertChannelDeliveries)[0]).toMatchObject({ status: "unknown", leaseOwner: null, leaseExpiresAt: null });
  });

  it("sends a verified WhatsApp template, enforces the monthly cap and refuses unconfigured caps before HTTP", async () => {
    const f = deliveryFixture();
    await f.store.startWhatsApp(1, { phone: PHONE });
    const code = f.sentCodes[0]!.code;
    await f.store.verifyWhatsApp(1, { code });
    expect(await f.deliver(f.input(10))).toBe("sent");
    expect(f.calls).toHaveLength(1);
    expect(f.calls[0]!.url).toBe("https://graph.facebook.com/v21.0/1234567890/messages");
    const payload = JSON.parse(String(f.calls[0]!.init?.body)) as {
      messaging_product: string; to: string; type: string;
      template: { name: string; language: { code: string }; components: Array<{ type: string; parameters?: Array<{ text: string }> }> };
    };
    expect(payload.messaging_product).toBe("whatsapp");
    expect(payload.to).toBe("14155550123");
    expect(payload.type).toBe("template");
    expect(payload.template.name).toBe("skipwait_daily_alert");
    expect(payload.template.language.code).toBe("en_US");
    expect(JSON.stringify(payload)).toContain("Acme Labs");
    expect(JSON.stringify(payload)).not.toContain("account-");
    expect(f.rows(alertChannelDeliveries)[0]).toMatchObject({ channel: "whatsapp", status: "sent" });
    expect(await f.store.countWhatsAppSentThisMonth(new Date("2026-12-01T00:00:00.000Z"), new Date("2027-01-01T00:00:00.000Z"))).toBe(1);

    // Cap reached: person 11 with a verified phone is refused before any HTTP call or row.
    await f.store.startWhatsApp(3, { phone: "+14155550124" });
    await f.store.verifyWhatsApp(3, { code: f.sentCodes[1]!.code });
    f.env.WHATSAPP_MONTHLY_MESSAGE_CAP = "1";
    expect(await f.deliver(f.input(11))).toBe("budget_exhausted");
    expect(f.calls).toHaveLength(1);
    expect(f.rows(alertChannelDeliveries)).toHaveLength(1);

    // Blank or zero cap fails closed without a claim or HTTP call.
    f.env.WHATSAPP_MONTHLY_MESSAGE_CAP = "";
    expect(await f.deliver(f.input(11))).toBe("not_configured");
    f.env.WHATSAPP_MONTHLY_MESSAGE_CAP = "0";
    expect(await f.deliver(f.input(11))).toBe("budget_exhausted");
    expect(f.calls).toHaveLength(1);
    expect(f.rows(alertChannelDeliveries)).toHaveLength(1);
  });

  it("stays inert when the shared switch is off", async () => {
    const f = deliveryFixture({ enabled: () => false });
    await f.store.connectWebhook(1, "slack", { webhookUrl: SLACK_URL });
    expect(await f.deliver(f.input(10))).toBe("skipped");
    expect(f.calls).toHaveLength(0);
    expect(f.rows(alertChannelDeliveries)).toHaveLength(0);
  });
});
