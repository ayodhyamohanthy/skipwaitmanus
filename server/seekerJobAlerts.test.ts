/// <reference types="vite/client" />
// ALERTS-backend (D-455, D-475): contracts, store, routes, one-click unsubscribe, digest sweep.
// Runs the real Drizzle store and sweep against server/inMemoryDrizzle.testkit.ts with an injected
// clock, email sender and place matcher; no network, real mailbox or database is touched.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { getTableName } from "drizzle-orm";
import { getTableConfig } from "drizzle-orm/mysql-core";
import type { Express, Request } from "express";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  alertChannelDeliveries, alertChannelDestinations, catalogJobs, canonicalPeople, companies, companyDomains,
  companyJobSources, operationalActivityLogs, profiles, seekerAlertDigestReceipts, seekerAlerts, seekerJobAlerts, users,
} from "../drizzle/schema";
import {
  ALERTS_DIGEST_ENABLED, MAX_DIGEST_JOB_ITEMS, SEEKER_ALERT_UNSUBSCRIBE_PATH,
  digestUtcDay, savedJobAlertSchema, seekerAlertUnsubscribeHeaders,
  signSeekerAlertUnsubscribeToken, verifySeekerAlertUnsubscribeToken,
} from "../shared/seekerJobAlerts";
import { createInMemoryDrizzle, type Row, type Seed } from "./inMemoryDrizzle.testkit";
import { createSeekerJobAlertsStore, SEEKER_JOB_ALERT_REQUEST_ACTION, SeekerJobAlertsStoreError } from "./seekerJobAlertsStore";
import { createSeekerJobAlertsFeatureGate, isSeekerJobAlertsPath, registerSeekerJobAlertsRoutes, unsubscribeRateLimitedResponse } from "./seekerJobAlertsRoutes";
import {
  buildDigestEmailMessage, classifyDelivery, createSeekerAlertsDigestSweep, DIGEST_LEASE_MS,
  domainsOverlap, type DigestEmailInput,
} from "./seekerJobAlertsSweep";
import { DESIRED_COLUMNS, DESIRED_FOREIGN_KEYS, DESIRED_INDEXES, DESIRED_TABLES } from "./schemaReconcile";
import { createTransactionalEmailSender } from "./emailDelivery";
import { alertChannelDestinationLookup, encryptAlertChannelDestination } from "./alertChannelsStore";
import { ALERT_CHANNEL_ACTIVITIES } from "./alertChannelsStore";
import { COMPANY_REFERRAL_DEMAND_ACTION, COMPANY_REFERRAL_DEMAND_RESOURCE } from "./companyReferralDemandRoutes";
import { COMPANY_REFERRAL_DEMAND_NOTIFIED_ACTION } from "./companyReferralDemandJoin";
import { companyReferralDemandJoinedLine } from "../shared/companyReferralDemand";

const NOW = Date.parse("2026-12-17T10:00:00.000Z");
const YESTERDAY = Date.parse("2026-12-16T10:00:00.000Z");
const SECRET = "fixture-only-alert-signing-secret";
const LIMIT_3 = async () => 3;

// ------------------------------------------------------------------------------------------------
// Fixtures
// ------------------------------------------------------------------------------------------------

const person = (id: number, extra: Row = {}): Row => ({
  id, normalizedVerifiedEmail: null, suspended: false, reviewReason: null, ...extra,
});
const account = (id: number, canonicalPersonId: number | null, extra: Row = {}): Row => ({
  id, openId: `open-${id}`, canonicalPersonId, email: `account-${id}@example.test`, suspended: false, ...extra,
});
const alertRow = (id: number, canonicalPersonId: number, userId: number, extra: Row = {}): Row => ({
  id, canonicalPersonId, userId, query: "Backend Engineer", location: null, workMode: null, companySlug: null,
  paused: false, lastMatchedJobId: 0, lastDigestAt: null,
  createdAt: new Date("2026-12-10T00:00:00.000Z"), updatedAt: new Date("2026-12-10T00:00:00.000Z"), ...extra,
});
const watchRow = (id: number, userId: number, companyDomain: string, extra: Row = {}): Row => ({
  id, userId, companyDomain, paused: false, notifiedAt: null, createdAt: new Date("2026-12-01T00:00:00.000Z"), ...extra,
});
const referrerProfile = (id: number, userId: number, workEmailDomain: string, verifiedAt: Date, extra: Row = {}): Row => ({
  id, userId, accountType: "referrer", workEmailDomain, workEmailVerifiedAt: verifiedAt, paused: false, ...extra,
});
const companyRow = (id: number, slug: string, name: string, extra: Row = {}): Row => ({
  id, slug, name, status: "listed", initials: "XX", industry: "Tech", location: "Remote", functions: "[]", blurb: "", sortOrder: id, ...extra,
});
const sourceRow = (id: number, companyId: number, status: "verified" | "unverified" | "failing" = "verified"): Row => ({
  id, companyId, provider: "greenhouse", boardToken: `board-${id}`, evidenceUrl: "https://boards.example/board", status,
  verifiedAt: status === "verified" ? new Date("2026-11-01T00:00:00.000Z") : null,
});
const domainRow = (id: number, companyId: number, domain: string, isPrimary = false): Row => ({
  id, companyId, domain, isPrimary,
});
const jobRow = (id: number, companyId: number, sourceId: number, title: string, extra: Row = {}): Row => ({
  id, companyId, sourceId, externalId: `ext-${id}`, title, rawLocation: "Bengaluru",
  locations: JSON.stringify(["Bengaluru", "Karnataka, IN"]), workMode: "hybrid", department: null,
  jobFunction: null, level: 3, applyUrl: `https://boards.example/jobs/${id}`, snippet: "",
  publishedAt: new Date("2026-12-15T00:00:00.000Z"), createdAt: new Date("2026-12-15T00:00:00.000Z"),
  updatedAt: new Date("2026-12-15T00:00:00.000Z"), firstSeenAt: new Date("2026-12-15T00:00:00.000Z"),
  lastSeenAt: new Date("2026-12-15T00:00:00.000Z"), closedAt: null, ...extra,
});
const receiptRow = (canonicalPersonId: number, utcDay: string, extra: Row = {}): Row => ({
  id: 1, canonicalPersonId, utcDay, itemCount: 1, status: "sent", leaseOwner: null, leaseExpiresAt: null,
  createdAt: new Date(`${utcDay}T10:00:00.000Z`), ...extra,
});

const storeSeed: Seed = [
  [canonicalPeople, [person(10), person(11), person(20), person(21)]],
  [users, [
    account(1, 10, { email: "seeker@example.test" }),
    account(2, 10, { email: "alias@example.test" }),
    account(3, 11, { email: "other@example.test" }),
    account(4, 20, { email: "referrer@example.test" }),
  ]],
  [seekerJobAlerts, [
    alertRow(1, 10, 1, { query: "Backend Engineer", location: "Bengaluru", workMode: "hybrid", createdAt: new Date("2026-12-10T00:00:00.000Z") }),
    alertRow(2, 10, 2, { query: "Product Designer", location: null, workMode: null, createdAt: new Date("2026-12-11T00:00:00.000Z") }),
    alertRow(3, 11, 3, { query: "Data Scientist", location: null, workMode: null, createdAt: new Date("2026-12-09T00:00:00.000Z") }),
  ]],
  [seekerAlerts, [
    watchRow(1, 1, "acme.example"),
    watchRow(2, 2, "beta.example"),
    watchRow(3, 3, "other.example"),
  ]],
  [operationalActivityLogs, []],
  [seekerAlertDigestReceipts, []],
];

function storeFixture(seed: Seed = storeSeed, limit: number | null = 3, nowMs = NOW) {
  const f = createInMemoryDrizzle(seed);
  const store = createSeekerJobAlertsStore(f.db as never, { now: () => nowMs, alertLimit: async () => limit });
  return { ...f, store };
}

// ------------------------------------------------------------------------------------------------
// 1. Schema declarations, reconciliation metadata and migration 0147
// ------------------------------------------------------------------------------------------------

describe("ALERTS storage declarations match migration 0147", () => {
  const migration = readFileSync(join(__dirname, "..", "drizzle", "deploy", "0147_seeker_job_alerts.sql"), "utf8");

  it("declares seekerJobAlerts columns, binary text types, indexes and both FKs exactly", () => {
    const config = getTableConfig(seekerJobAlerts);
    expect(config.name).toBe("seekerJobAlerts");
    expect(config.columns.map(column => column.name)).toEqual([
      "id", "canonicalPersonId", "userId", "query", "location", "workMode", "companySlug",
      "paused", "lastMatchedJobId", "lastDigestAt", "createdAt", "updatedAt",
    ]);
    expect(seekerJobAlerts.query.getSQLType()).toContain("varchar(120) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin");
    expect(seekerJobAlerts.location.getSQLType()).toContain("varchar(120) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin");
    expect(seekerJobAlerts.workMode.getSQLType()).toContain("ENUM('remote','hybrid','onsite') CHARACTER SET utf8mb4 COLLATE utf8mb4_bin");
    expect(seekerJobAlerts.companySlug.getSQLType()).toContain("varchar(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin");
    expect(seekerJobAlerts.paused.default).toBe(false);
    expect(seekerJobAlerts.paused.notNull).toBe(true);
    expect(seekerJobAlerts.lastMatchedJobId.default).toBe(0);
    expect(seekerJobAlerts.lastDigestAt.getSQLType()).toBe("datetime(3)");
    expect(seekerJobAlerts.createdAt.getSQLType()).toBe("datetime(3)");
    expect(seekerJobAlerts.updatedAt.getSQLType()).toBe("datetime(3)");
    expect(seekerJobAlerts.createdAt.defaultFn).toBeUndefined();
    expect(seekerJobAlerts.updatedAt.defaultFn).toBeUndefined();
    expect(seekerJobAlerts.updatedAt.onUpdateFn).toBeUndefined();
    expect(config.indexes.map(index => [index.config.name, index.config.unique, index.config.columns.map(c => ("name" in c ? c.name : ""))])).toEqual([
      ["seekerJobAlerts_person_paused_idx", false, ["canonicalPersonId", "paused"]],
      ["seekerJobAlerts_user_idx", false, ["userId"]],
    ]);
    expect(config.foreignKeys.map(key => {
      const reference = key.reference();
      return {
        name: key.getName(), onDelete: key.onDelete, onUpdate: key.onUpdate,
        columns: reference.columns.map(column => column.name),
        referencedTable: getTableName(reference.foreignTable),
        referencedColumns: reference.foreignColumns.map(column => column.name),
      };
    })).toEqual([
      { name: "seekerJobAlerts_person_fk", onDelete: "restrict", onUpdate: "restrict", columns: ["canonicalPersonId"], referencedTable: "canonicalPeople", referencedColumns: ["id"] },
      { name: "seekerJobAlerts_user_fk", onDelete: "cascade", onUpdate: "restrict", columns: ["userId"], referencedTable: "users", referencedColumns: ["id"] },
    ]);
  });

  it("declares seekerAlertDigestReceipts columns and the unique daily receipt without FKs or CHECKs", () => {
    const config = getTableConfig(seekerAlertDigestReceipts);
    expect(config.name).toBe("seekerAlertDigestReceipts");
    expect(config.columns.map(column => column.name)).toEqual([
      "id", "canonicalPersonId", "utcDay", "itemCount", "status", "leaseOwner", "leaseExpiresAt", "createdAt",
    ]);
    expect(seekerAlertDigestReceipts.utcDay.getSQLType()).toContain("char(10) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin");
    expect(seekerAlertDigestReceipts.status.getSQLType()).toContain("ENUM('leased','sent','failed') CHARACTER SET utf8mb4 COLLATE utf8mb4_bin");
    expect(seekerAlertDigestReceipts.leaseOwner.getSQLType()).toContain("char(36) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin");
    expect(seekerAlertDigestReceipts.leaseExpiresAt.getSQLType()).toBe("datetime(3)");
    expect(config.indexes.map(index => [index.config.name, Boolean(index.config.unique)])).toEqual([
      ["seekerAlertDigestReceipts_person_day_uq", true],
    ]);
    expect(config.foreignKeys).toEqual([]);
    expect(config.checks).toEqual([]);
  });

  it("names both tables, every column, every index and every FK in schemaReconcile", () => {
    for (const table of ["seekerJobAlerts", "seekerAlertDigestReceipts"]) {
      expect(DESIRED_TABLES.some(item => item.table === table)).toBe(true);
      expect(migration).toContain(`CREATE TABLE IF NOT EXISTS ${table}`);
    }
    const expectedColumns = [
      ...getTableConfig(seekerJobAlerts).columns.map(column => `seekerJobAlerts.${column.name}`),
      ...getTableConfig(seekerAlertDigestReceipts).columns.map(column => `seekerAlertDigestReceipts.${column.name}`),
    ];
    const declaredColumns = DESIRED_COLUMNS.filter(item => item.table === "seekerJobAlerts" || item.table === "seekerAlertDigestReceipts")
      .map(item => `${item.table}.${item.column}`);
    expect(declaredColumns.sort()).toEqual(expectedColumns.sort());
    expect(DESIRED_INDEXES.filter(item => item.table === "seekerJobAlerts" || item.table === "seekerAlertDigestReceipts").map(item => `${item.table}.${item.name}`)).toEqual([
      "seekerJobAlerts.PRIMARY", "seekerJobAlerts.seekerJobAlerts_person_paused_idx", "seekerJobAlerts.seekerJobAlerts_user_idx",
      "seekerAlertDigestReceipts.PRIMARY", "seekerAlertDigestReceipts.seekerAlertDigestReceipts_person_day_uq",
    ]);
    expect(DESIRED_FOREIGN_KEYS.filter(item => item.table === "seekerJobAlerts")).toEqual([
      { table: "seekerJobAlerts", column: "canonicalPersonId", referencedTable: "canonicalPeople", referencedColumn: "id" },
      { table: "seekerJobAlerts", column: "userId", referencedTable: "users", referencedColumn: "id" },
    ]);
    for (const key of ["seekerJobAlerts_person_fk", "seekerJobAlerts_user_fk", "seekerAlertDigestReceipts_person_day_uq", "seekerJobAlerts_person_paused_idx"]) {
      expect(migration).toContain(key);
    }
  });
});

describe("transactional email optional headers (RFC 8058)", () => {
  const saved = { key: process.env.ZEPTOMAIL_API_KEY, from: process.env.ZEPTOMAIL_FROM_EMAIL, resend: process.env.RESEND_API_KEY, alertFrom: process.env.ERROR_ALERT_FROM_EMAIL };
  afterEach(() => {
    for (const [name, value] of [["ZEPTOMAIL_API_KEY", saved.key], ["ZEPTOMAIL_FROM_EMAIL", saved.from], ["RESEND_API_KEY", saved.resend], ["ERROR_ALERT_FROM_EMAIL", saved.alertFrom]] as const) {
      if (value === undefined) delete process.env[name]; else process.env[name] = value;
    }
  });

  it("passes headers as ZeptoMail mime_headers and Resend headers, and omits them when absent", async () => {
    const headers = seekerAlertUnsubscribeHeaders(await signSeekerAlertUnsubscribeToken(SECRET, {
      canonicalPersonId: 10, scope: "all", issuedAt: "2026-12-17T09:00:00.000Z",
    }));
    process.env.ZEPTOMAIL_API_KEY = "test-key"; process.env.ZEPTOMAIL_FROM_EMAIL = "noreply@skipwait.me"; delete process.env.RESEND_API_KEY;
    const zeptoFetch = vi.fn(async () => new Response("{}", { status: 200 }));
    await createTransactionalEmailSender({ fetchImpl: zeptoFetch as unknown as typeof fetch })({ to: "a@acme.example", subject: "s", text: "t", headers });
    const zeptoBody = JSON.parse((zeptoFetch.mock.calls[0] as unknown as [string, { body: string }])[1].body);
    expect(zeptoBody.mime_headers).toEqual(headers);

    delete process.env.ZEPTOMAIL_API_KEY; delete process.env.ZEPTOMAIL_FROM_EMAIL;
    process.env.RESEND_API_KEY = "test-key"; process.env.ERROR_ALERT_FROM_EMAIL = "alerts@skipwait.me";
    const resendFetch = vi.fn(async () => new Response("{}", { status: 200 }));
    await createTransactionalEmailSender({ fetchImpl: resendFetch as unknown as typeof fetch })({ to: "a@acme.example", subject: "s", text: "t", headers });
    const resendBody = JSON.parse((resendFetch.mock.calls[0] as unknown as [string, { body: string }])[1].body);
    expect(resendBody.headers).toEqual(headers);

    const plainFetch = vi.fn(async () => new Response("{}", { status: 200 }));
    await createTransactionalEmailSender({ fetchImpl: plainFetch as unknown as typeof fetch })({ to: "a@acme.example", subject: "s", text: "t" });
    const plainBody = JSON.parse((plainFetch.mock.calls[0] as unknown as [string, { body: string }])[1].body);
    expect(plainBody.headers).toBeUndefined();
    expect(plainBody.mime_headers).toBeUndefined();
  });
});

// ------------------------------------------------------------------------------------------------
// 2. Store: ownership, limits, duplicates, durable idempotency, unsubscribe scopes
// ------------------------------------------------------------------------------------------------

describe("seeker job alerts store", () => {
  it("lists only the caller's canonical person newest first with strict wire rows", async () => {
    const { store } = storeFixture();
    const alerts = await store.list(1);
    expect(alerts.map(alert => alert.id)).toEqual([2, 1]);
    expect(alerts[0]).toEqual({
      id: 2, query: "Product Designer", location: null, workMode: null, companySlug: null,
      paused: false, lastMatchedJobId: 0, lastSentAt: null, createdAt: "2026-12-11T00:00:00.000Z",
    });
    expect(savedJobAlertSchema.parse(alerts[0])).toEqual(alerts[0]);
    // A second account of the same canonical person sees the same searches; another person does not.
    expect((await store.list(2)).map(alert => alert.id)).toEqual([2, 1]);
    expect((await store.list(3)).map(alert => alert.id)).toEqual([3]);
  });

  it("refuses an account without a canonical person and unknown users", async () => {
    const f = storeFixture([...storeSeed, [users, [...(storeSeed.find(([t]) => t === users)?.[1] ?? []), account(9, null)]]]);
    await expect(f.store.list(9)).rejects.toMatchObject({ code: "account_not_ready", status: 403 });
    await expect(f.store.create(99, { query: "Backend Engineer", location: null, workMode: null, companySlug: null, idempotencyKey: "550e8400-e29b-41d4-a716-446655440000" }))
      .rejects.toMatchObject({ code: "account_not_ready" });
  });

  it("creates a saved search, replays the same idempotency key with 200 semantics and rejects a duplicate search with another key", async () => {
    const { store, rows } = storeFixture();
    const input = { query: "Site Reliability Engineer", location: "Pune", workMode: "remote" as const, companySlug: null, idempotencyKey: "550e8400-e29b-41d4-a716-446655440000" };
    const created = await store.create(1, input);
    expect(created.replayed).toBe(false);
    expect(created.alert).toMatchObject({ query: "Site Reliability Engineer", location: "Pune", workMode: "remote", paused: false, lastMatchedJobId: 0, lastSentAt: null, createdAt: "2026-12-17T10:00:00.000Z" });
    const after = rows(seekerJobAlerts);
    expect(after).toHaveLength(4);
    expect(after[3]).toMatchObject({ canonicalPersonId: 10, userId: 1, paused: false });
    const requestLog = rows(operationalActivityLogs)[0];
    expect(requestLog?.action).toBe(SEEKER_JOB_ALERT_REQUEST_ACTION);
    expect(JSON.parse(String(requestLog?.metadata)).idempotencyKey).toBe(input.idempotencyKey);

    const replay = await store.create(1, input);
    expect(replay.replayed).toBe(true);
    expect(replay.alert).toEqual(created.alert);
    expect(rows(seekerJobAlerts)).toHaveLength(4);
    // A retry from another account of the same canonical person replays the same alert.
    const replayOtherAccount = await store.create(2, input);
    expect(replayOtherAccount).toEqual({ alert: created.alert, replayed: true });

    // Same search with different case/whitespace and a new key is still the search the person saves.
    await expect(store.create(1, { ...input, query: "  site   RELIABILITY engineer ", idempotencyKey: "550e8400-e29b-41d4-a716-446655440001" }))
      .rejects.toMatchObject({ code: "duplicate_search", status: 400, message: "You already save this search." });
  });

  it("rejects invalid input and enforces the saved-search limit, freeing a slot on delete", async () => {
    const { store } = storeFixture(storeSeed, 3);
    await expect(store.create(1, { query: "x", location: null, workMode: null, companySlug: null, idempotencyKey: "550e8400-e29b-41d4-a716-446655440000" }))
      .rejects.toMatchObject({ code: "invalid_input", status: 400 });
    await expect(store.create(1, { query: "Backend Engineer", location: null, workMode: null, companySlug: null, idempotencyKey: "550e8400-e29b-41d4-a716-446655440000", extra: 1 }))
      .rejects.toMatchObject({ code: "invalid_input" });
    // Person 10 already has alerts 1 and 2 (limit 3).
    await store.create(1, { query: "Site Reliability Engineer", location: null, workMode: null, companySlug: null, idempotencyKey: "550e8400-e29b-41d4-a716-446655440002" });
    await expect(store.create(1, { query: "Engineering Manager", location: null, workMode: null, companySlug: null, idempotencyKey: "550e8400-e29b-41d4-a716-446655440003" }))
      .rejects.toMatchObject({ code: "search_limit", status: 400, message: "You can save up to 3 job searches. Delete one to save another." });
    await store.remove(1, 1);
    await expect(store.create(1, { query: "Engineering Manager", location: null, workMode: null, companySlug: null, idempotencyKey: "550e8400-e29b-41d4-a716-446655440003" }))
      .resolves.toMatchObject({ replayed: false });
  });

  it("allows unlimited searches when the entitlement cap is null", async () => {
    const { store } = storeFixture(storeSeed, null);
    for (let index = 0; index < 4; index += 1) {
      await store.create(1, { query: `Role number ${index}`, location: null, workMode: null, companySlug: null, idempotencyKey: `550e8400-e29b-41d4-a716-44665544010${index}` });
    }
    expect((await store.list(1)).length).toBe(6);
  });

  it("pauses, resumes and deletes only the owner's alert with idempotent reads", async () => {
    const { store, rows } = storeFixture();
    const paused = await store.setPaused(1, 1, { paused: true });
    expect(paused.paused).toBe(true);
    expect(paused.id).toBe(1);
    expect(rows(seekerJobAlerts).find(row => row.id === 1)?.paused).toBe(true);
    expect(rows(seekerJobAlerts).find(row => row.id === 1)?.updatedAt).toEqual(new Date(NOW));
    expect((await store.setPaused(1, 1, { paused: true })).paused).toBe(true);
    expect((await store.setPaused(1, 1, { paused: false })).paused).toBe(false);
    await expect(store.setPaused(1, 1, { paused: "true" })).rejects.toMatchObject({ code: "invalid_input" });
    await expect(store.setPaused(1, 1, { paused: true, query: "x" })).rejects.toMatchObject({ code: "invalid_input" });
    await expect(store.setPaused(3, 1, { paused: true })).rejects.toMatchObject({ code: "not_found", status: 404 });
    await expect(store.setPaused(1, 0, { paused: true })).rejects.toMatchObject({ code: "invalid_input" });

    expect(await store.remove(1, 1)).toEqual({ deleted: true, id: 1 });
    expect(rows(seekerJobAlerts).some(row => row.id === 1)).toBe(false);
    await expect(store.remove(1, 1)).rejects.toMatchObject({ code: "not_found" });
    await expect(store.remove(3, 2)).rejects.toMatchObject({ code: "not_found" });
    expect(rows(seekerJobAlerts).some(row => row.id === 2)).toBe(true);
    await expect(store.remove(1, -1)).rejects.toMatchObject({ code: "invalid_input" });
  });

  it("applies each unsubscribe scope durably and idempotently without touching another person", async () => {
    const now = NOW;
    // job scope pauses only that job alert of the owning canonical person
    const jobFixture = storeFixture();
    expect(await jobFixture.store.applyUnsubscribe({ canonicalPersonId: 10, scope: { alertKind: "job", id: 1 }, issuedAt: "2026-12-17T09:00:00.000Z" }, now))
      .toEqual({ jobAlertsPaused: 1, companyWatchesPaused: 0 });
    expect(jobFixture.rows(seekerJobAlerts).find(row => row.id === 1)?.paused).toBe(true);
    expect(jobFixture.rows(seekerJobAlerts).find(row => row.id === 2)?.paused).toBe(false);
    expect(jobFixture.rows(seekerJobAlerts).find(row => row.id === 3)?.paused).toBe(false);
    // repeat click stays a successful no-op
    expect(await jobFixture.store.applyUnsubscribe({ canonicalPersonId: 10, scope: { alertKind: "job", id: 1 }, issuedAt: "2026-12-17T09:00:00.000Z" }, now))
      .toMatchObject({ companyWatchesPaused: 0 });
    expect(jobFixture.rows(seekerJobAlerts).find(row => row.id === 1)?.paused).toBe(true);
    // another person's token scope cannot pause this alert
    expect(await jobFixture.store.applyUnsubscribe({ canonicalPersonId: 20, scope: { alertKind: "job", id: 2 }, issuedAt: "2026-12-17T09:00:00.000Z" }, now))
      .toEqual({ jobAlertsPaused: 0, companyWatchesPaused: 0 });
    expect(jobFixture.rows(seekerJobAlerts).find(row => row.id === 2)?.paused).toBe(false);

    // company scope pauses only that watched company under the person's accounts
    const companyFixture = storeFixture();
    expect(await companyFixture.store.applyUnsubscribe({ canonicalPersonId: 10, scope: { alertKind: "company", id: 2 }, issuedAt: "2026-12-17T09:00:00.000Z" }, now))
      .toEqual({ jobAlertsPaused: 0, companyWatchesPaused: 1 });
    expect(companyFixture.rows(seekerAlerts).find(row => row.id === 2)?.paused).toBe(true);
    expect(companyFixture.rows(seekerAlerts).find(row => row.id === 1)?.paused).toBe(false);
    expect(companyFixture.rows(seekerAlerts).find(row => row.id === 3)?.paused).toBe(false);
    expect(await companyFixture.store.applyUnsubscribe({ canonicalPersonId: 20, scope: { alertKind: "company", id: 2 }, issuedAt: "2026-12-17T09:00:00.000Z" }, now))
      .toEqual({ jobAlertsPaused: 0, companyWatchesPaused: 0 });
    expect(companyFixture.rows(seekerAlerts).find(row => row.id === 2)?.paused).toBe(true);
    expect(await companyFixture.store.applyUnsubscribe({ canonicalPersonId: 10, scope: { alertKind: "company", id: 2 }, issuedAt: "2026-12-17T09:00:00.000Z" }, now))
      .toMatchObject({ jobAlertsPaused: 0 });
    expect(companyFixture.rows(seekerAlerts).find(row => row.id === 2)?.paused).toBe(true);

    // all scope pauses every job alert of the person and every watch on every account of the person
    const allFixture = storeFixture();
    expect(await allFixture.store.applyUnsubscribe({ canonicalPersonId: 10, scope: "all", issuedAt: "2026-12-17T09:00:00.000Z" }, now))
      .toEqual({ jobAlertsPaused: 2, companyWatchesPaused: 2 });
    expect(allFixture.rows(seekerJobAlerts).filter(row => row.canonicalPersonId === 10).every(row => row.paused === true)).toBe(true);
    expect(allFixture.rows(seekerJobAlerts).find(row => row.id === 3)?.paused).toBe(false);
    expect(allFixture.rows(seekerAlerts).filter(row => row.userId === 1 || row.userId === 2).every(row => row.paused === true)).toBe(true);
    expect(allFixture.rows(seekerAlerts).find(row => row.id === 3)?.paused).toBe(false);
    await expect(allFixture.store.applyUnsubscribe({ canonicalPersonId: 10, scope: "all", issuedAt: "2026-12-17T09:00:00.000Z" }, now)).resolves.toBeDefined();
    expect(allFixture.rows(seekerJobAlerts).filter(row => row.canonicalPersonId === 10).every(row => row.paused === true)).toBe(true);
  });
});

// ------------------------------------------------------------------------------------------------
// 3. Routes, switch gate and RFC 8058 one-click unsubscribe
// ------------------------------------------------------------------------------------------------

type Handler = (req: Request, res: FakeResponse, next?: () => void) => unknown;
type Middleware = (req: Request, res: FakeResponse, next: () => void) => unknown;
type FakeResponse = {
  statusCode: number; headers: Record<string, string>; body: unknown; contentType?: string; locals: Record<string, unknown>;
  set: (header: string | Record<string, string>, value?: string) => FakeResponse;
  status: (code: number) => FakeResponse; json: (payload: unknown) => FakeResponse;
  type: (kind: string) => FakeResponse; send: (payload: unknown) => FakeResponse;
};

function fakeResponse(): FakeResponse {
  const res: FakeResponse = {
    statusCode: 200, headers: {}, body: undefined, contentType: undefined, locals: {},
    set(header, value) {
      if (typeof header === "string") res.headers[header.toLowerCase()] = String(value);
      else for (const [key, entry] of Object.entries(header)) res.headers[key.toLowerCase()] = entry;
      return res;
    },
    status(code) { res.statusCode = code; return res; },
    json(payload) { res.body = payload; return res; },
    type(kind) { res.contentType = kind; return res; },
    send(payload) { res.body = payload; return res; },
  };
  return res;
}

function routeHarness(routes: Array<{ method: string; path: string; handlers: Handler[] }>) {
  const compiled = routes.map(route => ({
    ...route,
    pattern: new RegExp(`^${route.path.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/:([A-Za-z]+)/g, "([^/]+)")}$`),
  }));
  const call = async (method: string, url: string, options: { body?: unknown; query?: Record<string, unknown>; params?: Record<string, string> } = {}) => {
    const [path, queryString] = url.split("?");
    const route = compiled.find(item => item.method === method && item.pattern.test(path ?? ""));
    if (!route) throw new Error(`no route ${method} ${url}`);
    const match = route.pattern.exec(path ?? "") as RegExpExecArray;
    const req = {
      method, path: path ?? "", ip: "203.0.113.7", app: { get: () => undefined },
      params: { ...(match[1] ? { id: match[1] } : {}), ...options.params },
      query: options.query ?? Object.fromEntries(new URLSearchParams(queryString ?? "")), body: options.body, headers: {},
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

function routeFixture(limit: number | null = 3, seed: Seed = storeSeed, rateLimitMiddleware?: Middleware) {
  const f = storeFixture(seed, limit);
  let identity: { account: { id: number } } | undefined = { account: { id: 1 } };
  const routes: Array<{ method: string; path: string; handlers: Handler[] }> = [];
  const add = (method: string) => (path: string, ...handlers: Handler[]) => { routes.push({ method, path, handlers }); };
  const app = { get: add("GET"), post: add("POST"), patch: add("PATCH"), delete: add("DELETE") } as unknown as Express;
  const activities: Array<Record<string, unknown>> = [];
  registerSeekerJobAlertsRoutes(app, {
    resolveIdentity: async () => identity,
    store: () => f.store,
    enabled: () => true,
    secret: () => SECRET,
    now: () => NOW,
    recordActivity: async input => { activities.push(input as Record<string, unknown>); },
    ...(rateLimitMiddleware ? { rateLimitMiddleware: rateLimitMiddleware as never } : {}),
  });
  return { ...f, call: routeHarness(routes), setIdentity: (next: { account: { id: number } } | undefined) => { identity = next; }, activities, routes };
}

describe("seeker job alerts routes", () => {
  const validInput = { query: "Backend Engineer", location: "Pune", workMode: "remote" as const, companySlug: null, idempotencyKey: "550e8400-e29b-41d4-a716-446655440000" };

  it("gates every route on ALERTS_DIGEST_ENABLED before identity or body work, with token headers on unsubscribe", async () => {
    const gate = createSeekerJobAlertsFeatureGate(() => false);
    expect(ALERTS_DIGEST_ENABLED).toBe(true);
    expect(isSeekerJobAlertsPath("/api/seeker-job-alerts")).toBe(true);
    expect(isSeekerJobAlertsPath("/api/seeker-job-alerts/7")).toBe(true);
    expect(isSeekerJobAlertsPath(SEEKER_ALERT_UNSUBSCRIBE_PATH)).toBe(true);
    expect(isSeekerJobAlertsPath("/api/seeker-alerts")).toBe(false);
    for (const path of ["/api/seeker-job-alerts", "/api/seeker-job-alerts/7", SEEKER_ALERT_UNSUBSCRIBE_PATH]) {
      const res = fakeResponse();
      let nextCalled = false;
      await gate({ path } as Request, res as never, () => { nextCalled = true; });
      expect(nextCalled).toBe(false);
      expect(res.statusCode).toBe(404);
      expect(res.headers["cache-control"]).toBe("private, no-store");
      expect(res.body).toEqual({ error: "Saved job alerts are not available." });
      if (path === SEEKER_ALERT_UNSUBSCRIBE_PATH) {
        expect(res.headers["referrer-policy"]).toBe("no-referrer");
        expect(res.headers["x-robots-tag"]).toBe("noindex, nofollow, noarchive");
      }
    }
    const enabledGate = createSeekerJobAlertsFeatureGate(() => true);
    const res = fakeResponse();
    let nextCalled = false;
    await enabledGate({ path: SEEKER_ALERT_UNSUBSCRIBE_PATH } as Request, res as never, () => { nextCalled = true; });
    expect(nextCalled).toBe(true);
    expect(res.headers["referrer-policy"]).toBe("no-referrer");
    expect(res.headers["x-robots-tag"]).toBe("noindex, nofollow, noarchive");
    const shippedGate = createSeekerJobAlertsFeatureGate();
    const shipped = fakeResponse();
    let shippedNext = false;
    await shippedGate({ path: "/api/seeker-job-alerts" } as Request, shipped as never, () => { shippedNext = true; });
    expect(shippedNext).toBe(true);
  });

  it("lists, creates, replays, pauses and deletes with the pinned envelope and cache headers", async () => {
    const f = routeFixture();
    const list = await f.call("GET", "/api/seeker-job-alerts");
    expect(list.statusCode).toBe(200);
    expect(list.headers["cache-control"]).toBe("private, no-store");
    expect((list.body as { alerts: unknown[] }).alerts).toHaveLength(2);

    const created = await f.call("POST", "/api/seeker-job-alerts", { body: validInput });
    expect(created.statusCode).toBe(201);
    expect(created.headers["cache-control"]).toBe("private, no-store");
    const alert = (created.body as { alert: { id: number } }).alert;
    expect(alert).toMatchObject({ query: "Backend Engineer", location: "Pune", workMode: "remote", paused: false });
    expect(f.activities.at(-1)).toMatchObject({ action: "seeker_job_alert.created", outcome: "success", resourceId: alert.id });

    const replay = await f.call("POST", "/api/seeker-job-alerts", { body: validInput });
    expect(replay.statusCode).toBe(200);
    expect(replay.body).toEqual(created.body);

    const invalid = await f.call("POST", "/api/seeker-job-alerts", { body: { ...validInput, extra: true } });
    expect(invalid.statusCode).toBe(400);
    expect((invalid.body as { error: string }).error).toMatch(/check the job search/i);

    const duplicate = await f.call("POST", "/api/seeker-job-alerts", { body: { ...validInput, idempotencyKey: "550e8400-e29b-41d4-a716-446655440001" } });
    expect(duplicate.statusCode).toBe(400);
    expect(duplicate.body).toEqual({ error: "You already save this search." });

    const patched = await f.call("PATCH", `/api/seeker-job-alerts/${alert.id}`, { body: { paused: true } });
    expect(patched.statusCode).toBe(200);
    expect((patched.body as { alert: { paused: boolean } }).alert.paused).toBe(true);
    expect((await f.call("PATCH", `/api/seeker-job-alerts/${alert.id}`, { body: { paused: "true" } })).statusCode).toBe(400);
    expect((await f.call("PATCH", "/api/seeker-job-alerts/not-a-number", { body: { paused: true } })).statusCode).toBe(400);
    const notMine = await f.call("PATCH", "/api/seeker-job-alerts/3", { body: { paused: true } });
    expect(notMine.statusCode).toBe(404);
    expect((notMine.body as { error: string }).error).toBe("This saved search is not in your account.");

    const deleted = await f.call("DELETE", `/api/seeker-job-alerts/${alert.id}`);
    expect(deleted.statusCode).toBe(200);
    expect(deleted.body).toEqual({ deleted: true, id: alert.id });
    expect((await f.call("DELETE", `/api/seeker-job-alerts/${alert.id}`)).statusCode).toBe(404);
    expect((await f.call("DELETE", "/api/seeker-job-alerts/0")).statusCode).toBe(400);
  });

  it("answers 401 signed out on every CRUD route", async () => {
    const f = routeFixture();
    f.setIdentity(undefined);
    for (const [method, url] of [["GET", "/api/seeker-job-alerts"], ["POST", "/api/seeker-job-alerts"], ["PATCH", "/api/seeker-job-alerts/1"], ["DELETE", "/api/seeker-job-alerts/1"]] as const) {
      const res = await f.call(method, url, method === "POST" ? { body: validInput } : method === "PATCH" ? { body: { paused: true } } : {});
      expect(res.statusCode).toBe(401);
      expect(res.headers["cache-control"]).toBe("private, no-store");
      expect(typeof (res.body as { error: string }).error).toBe("string");
    }
  });

  it("applies a signed unsubscribe token on GET and POST without login and refuses forged or missing tokens", async () => {
    const f = routeFixture();
    const payload = { canonicalPersonId: 10, scope: "all" as const, issuedAt: "2026-12-17T09:00:00.000Z" };
    const token = await signSeekerAlertUnsubscribeToken(SECRET, payload);

    const post = await f.call("POST", SEEKER_ALERT_UNSUBSCRIBE_PATH, { query: { token }, body: "List-Unsubscribe=One-Click" });
    expect(post.statusCode).toBe(200);
    expect(post.body).toEqual({ unsubscribed: true });
    expect(post.headers["referrer-policy"]).toBe("no-referrer");
    expect(post.headers["x-robots-tag"]).toBe("noindex, nofollow, noarchive");
    expect(post.headers["cache-control"]).toBe("private, no-store");
    expect(f.rows(seekerJobAlerts).filter(row => row.canonicalPersonId === 10).every(row => row.paused === true)).toBe(true);
    expect(f.rows(seekerAlerts).filter(row => row.userId === 1 || row.userId === 2).every(row => row.paused === true)).toBe(true);
    expect(f.rows(seekerAlerts).find(row => row.id === 3)?.paused).toBe(false);

    // repeat click stays 200 and changes nothing
    expect((await f.call("POST", SEEKER_ALERT_UNSUBSCRIBE_PATH, { query: { token } })).statusCode).toBe(200);

    const get = await f.call("GET", SEEKER_ALERT_UNSUBSCRIBE_PATH, { query: { token } });
    expect(get.statusCode).toBe(200);
    expect(get.contentType).toBe("html");
    expect(String(get.body)).toContain("You&#39;re unsubscribed.");
    expect(String(get.body)).toContain("You will no longer receive SkipWait job and company alerts.");
    expect(String(get.body)).not.toContain(token);
    expect(get.headers["referrer-policy"]).toBe("no-referrer");

    const jobToken = await signSeekerAlertUnsubscribeToken(SECRET, { canonicalPersonId: 10, scope: { alertKind: "job", id: 2 }, issuedAt: "2026-12-17T09:00:00.000Z" });
    const jobGet = await f.call("GET", SEEKER_ALERT_UNSUBSCRIBE_PATH, { query: { token: jobToken } });
    expect(jobGet.statusCode).toBe(200);
    expect(String(jobGet.body)).toContain("saved job search");

    for (const bad of ["", "not-a-token", `${"a".repeat(43)}.${"0".repeat(64)}`, `${token.slice(0, -1)}${token.endsWith("0") ? "1" : "0"}`]) {
      const postBad = await f.call("POST", SEEKER_ALERT_UNSUBSCRIBE_PATH, { query: { token: bad } });
      expect(postBad.statusCode).toBe(400);
      expect(postBad.body).toEqual({ error: "This unsubscribe link is not valid." });
      const getBad = await f.call("GET", SEEKER_ALERT_UNSUBSCRIBE_PATH, { query: { token: bad } });
      expect(getBad.statusCode).toBe(400);
      expect(String(getBad.body)).toContain("This unsubscribe link is not valid.");
    }
    const missing = await f.call("GET", SEEKER_ALERT_UNSUBSCRIBE_PATH);
    expect(missing.statusCode).toBe(400);
    const wrongSecret = await signSeekerAlertUnsubscribeToken("different-secret", payload);
    expect((await f.call("POST", SEEKER_ALERT_UNSUBSCRIBE_PATH, { query: { token: wrongSecret } })).statusCode).toBe(400);
    const future = await signSeekerAlertUnsubscribeToken(SECRET, { ...payload, issuedAt: "2026-12-18T00:00:00.000Z" });
    expect((await f.call("POST", SEEKER_ALERT_UNSUBSCRIBE_PATH, { query: { token: future } })).statusCode).toBe(400);
  });

  it("rate-limits unauthenticated unsubscribe requests with express-rate-limit and a 429 Retry-After answer", async () => {
    let allowed = 0;
    const refusal: Middleware = (req, res, next) => {
      if (allowed++ < 1) return next();
      unsubscribeRateLimitedResponse(req, res as never);
    };
    const f = routeFixture(3, storeSeed, refusal);
    // Both unsubscribe routes carry the rate-limit middleware ahead of the handler.
    const unsubscribeRoutes = f.routes.filter(route => route.path === SEEKER_ALERT_UNSUBSCRIBE_PATH);
    expect(unsubscribeRoutes.map(route => [route.method, route.handlers.length])).toEqual([["GET", 2], ["POST", 2]]);
    const token = await signSeekerAlertUnsubscribeToken(SECRET, { canonicalPersonId: 10, scope: "all", issuedAt: "2026-12-17T09:00:00.000Z" });
    expect((await f.call("POST", SEEKER_ALERT_UNSUBSCRIBE_PATH, { query: { token } })).statusCode).toBe(200);
    const post = await f.call("POST", SEEKER_ALERT_UNSUBSCRIBE_PATH, { query: { token } });
    expect(post.statusCode).toBe(429);
    expect(post.headers["retry-after"]).toBe("60");
    expect(post.headers["referrer-policy"]).toBe("no-referrer");
    expect(post.headers["x-robots-tag"]).toBe("noindex, nofollow, noarchive");
    expect(post.body).toEqual({ error: "Too many requests. Try again in a moment." });
    const get = await f.call("GET", SEEKER_ALERT_UNSUBSCRIBE_PATH, { query: { token } });
    expect(get.statusCode).toBe(429);
    expect(get.headers["retry-after"]).toBe("60");
    expect(String(get.body)).toContain("Too many requests.");
  });
});

// ------------------------------------------------------------------------------------------------
// 4. Digest sweep: real items only, one digest per canonical person per UTC day, own-employer filter
// ------------------------------------------------------------------------------------------------

const VERIFIED_AT = new Date("2026-12-10T12:00:00.000Z");
const WATCHED_AT = new Date("2026-12-01T00:00:00.000Z");

const sweepSeed: Seed = [
  [canonicalPeople, [
    person(10, { normalizedVerifiedEmail: "seeker@example.test" }),
    person(11),
    person(20),
    person(21),
    person(30, { suspended: true }),
    person(31, { reviewReason: "identity_review" }),
  ]],
  [users, [
    account(1, 10, { email: "seeker@example.test" }),
    account(2, 11, { email: "own-employer@example.test" }),
    account(3, 20, { email: "referrer@example.test" }),
    account(4, 21, { email: "referrer-two@example.test" }),
    account(5, 30, { email: "suspended@example.test" }),
    account(6, 31, { email: "review@example.test" }),
  ]],
  [profiles, [
    referrerProfile(1, 3, "acme.example", VERIFIED_AT),
    // Person 11's own verified work email: beta.example is their own employer across their alias account 7.
    referrerProfile(2, 2, "beta.example", VERIFIED_AT),
    referrerProfile(3, 4, "beta.example", VERIFIED_AT),
  ]],
  [companies, [
    companyRow(71, "acme", "Acme Labs"),
    companyRow(72, "beta", "Beta Works"),
    companyRow(73, "gamma", "Gamma Hidden", { status: "hidden" }),
  ]],
  [companyDomains, [
    domainRow(1, 71, "acme.example", true),
    domainRow(2, 71, "acme-alt.example"),
    domainRow(3, 72, "beta.example", true),
  ]],
  [companyJobSources, [
    sourceRow(1, 71, "verified"),
    sourceRow(2, 72, "verified"),
    sourceRow(3, 71, "unverified"),
    sourceRow(4, 72, "unverified"),
  ]],
  [catalogJobs, [
    jobRow(10, 71, 1, "Senior Backend Engineer"),
    jobRow(11, 71, 1, "Frontend Developer"),
    jobRow(12, 71, 1, "Backend Engineer", { workMode: "remote", locations: JSON.stringify(["Berlin"]) }),
    jobRow(13, 72, 4, "Backend Engineer"),
    jobRow(14, 71, 3, "Backend Engineer"),
    jobRow(15, 71, 1, "Backend Engineer", { closedAt: new Date("2026-12-16T00:00:00.000Z") }),
  ]],
  [seekerJobAlerts, [
    alertRow(1, 10, 1, { query: "backend engineer", location: "Bengaluru", workMode: null, companySlug: null, lastMatchedJobId: 0 }),
    alertRow(2, 11, 2, { query: "Marine Biologist", location: null, workMode: null, companySlug: null, lastMatchedJobId: 0 }),
  ]],
  [seekerAlerts, [
    watchRow(1, 1, "acme.example", { notifiedAt: WATCHED_AT }),
    watchRow(2, 2, "beta.example", { notifiedAt: WATCHED_AT }),
  ]],
  [seekerAlertDigestReceipts, []],
  [operationalActivityLogs, []],
];

const placeMatcher = async (location: string) => (locations: readonly string[], workMode?: string) =>
  locations.some(value => value.toLowerCase().includes(location.toLowerCase()))
  || (location.toLowerCase() === "remote" && workMode === "remote");

function sweepFixture(seed: Seed = sweepSeed, overrides: Partial<Parameters<typeof createSeekerAlertsDigestSweep>[0]> = {}) {
  const f = createInMemoryDrizzle(seed);
  const sent: DigestEmailInput[] = [];
  let nowMs = NOW;
  let lease = 0;
  const sweep = createSeekerAlertsDigestSweep({
    enabled: () => true,
    now: () => nowMs,
    getDb: (async () => f.db) as never,
    newLeaseOwner: () => `00000000-0000-4000-8000-${String(++lease).padStart(12, "0")}`,
    sendEmail: async input => { sent.push(input); return { sent: true, reason: "sent" as const }; },
    secret: () => SECRET,
    origin: () => "https://skipwait.test",
    placeMatcher,
    ...overrides,
  });
  return {
    ...f, sweep, sent,
    setNow: (value: number) => { nowMs = value; },
    run: (at = nowMs) => sweep({ nowMs: at, windowKey: `${new Date(at).toISOString().slice(0, 16)}Z` }),
  };
}

describe("seeker alerts digest sweep", () => {
  it("is inert when the rollback disables it and never reads storage or email", async () => {
    const getDb = vi.fn(async () => { throw new Error("must not read"); });
    const sendEmail = vi.fn(async () => ({ sent: true, reason: "sent" as const }));
    const sweep = createSeekerAlertsDigestSweep({ enabled: () => false, getDb: getDb as never, sendEmail });
    expect(ALERTS_DIGEST_ENABLED).toBe(true);
    expect(await sweep({ nowMs: NOW, windowKey: "2026-12-17T10:00Z" })).toEqual({ processed: 0, failed: 0, skipped: "alerts digest disabled" });
    expect(getDb).not.toHaveBeenCalled();
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("uses the released switch by default when no enabled seam is injected", async () => {
    const getDb = vi.fn(async () => null);
    const sendEmail = vi.fn(async () => ({ sent: true, reason: "sent" as const }));
    const sweep = createSeekerAlertsDigestSweep({ secret: () => SECRET, getDb: getDb as never, sendEmail });
    expect(ALERTS_DIGEST_ENABLED).toBe(true);
    expect(await sweep({ nowMs: NOW, windowKey: "2026-12-17T10:00Z" })).toEqual({ processed: 0, failed: 0, skipped: "database unavailable" });
    expect(getDb).toHaveBeenCalledTimes(1);
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("refuses to send without a signing secret and skips database-less runs", async () => {
    const sendEmail = vi.fn(async () => ({ sent: true, reason: "sent" as const }));
    const noSecret = createSeekerAlertsDigestSweep({ enabled: () => true, secret: () => " ", sendEmail });
    expect(await noSecret({ nowMs: NOW, windowKey: "2026-12-17T10:00Z" })).toEqual({ processed: 0, failed: 0, skipped: "unsubscribe signing secret unavailable" });
    const noDb = createSeekerAlertsDigestSweep({ enabled: () => true, secret: () => SECRET, getDb: (async () => null) as never, sendEmail });
    expect(await noDb({ nowMs: NOW, windowKey: "2026-12-17T10:00Z" })).toEqual({ processed: 0, failed: 0, skipped: "database unavailable" });
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("sends one combined digest with signed one-click headers, advances markers and never sends twice in a UTC day", async () => {
    const f = sweepFixture();
    const result = await f.run();
    // Person 10 gets the digest (1 arrival + matching jobs); person 11 is skipped by the own-employer guard.
    expect(result).toEqual({ processed: 1, failed: 0 });
    expect(f.sent).toHaveLength(1);
    const message = f.sent[0]!;
    expect(message.to).toBe("seeker@example.test");
    expect(message.subject).toBe("1 new job match and 1 watched company with a verified insider");
    expect(message.text).toContain("Acme Labs");
    expect(message.text).toContain("Senior Backend Engineer");
    expect(message.text).not.toContain("Frontend Developer");
    expect(message.text).not.toContain("Beta Works");
    expect(message.text).toContain("https://skipwait.test/jobs?job=10");
    expect(message.text).toContain(`https://skipwait.test${SEEKER_ALERT_UNSUBSCRIBE_PATH}?token=`);
    // Work-mode and place filters: job 12 (Berlin/remote) does not match the Bengaluru alert; unverified/closed excluded.
    expect(message.text).not.toContain("https://skipwait.test/jobs?job=12");
    expect(message.text).not.toContain("https://skipwait.test/jobs?job=13");
    expect(message.text).not.toContain("https://skipwait.test/jobs?job=14");
    expect(message.text).not.toContain("https://skipwait.test/jobs?job=15");

    // RFC 8058 headers carry a token that verifies with the signing secret and authorizes only opt-out.
    const headerUrl = message.headers["List-Unsubscribe"] ?? "";
    expect(headerUrl).toMatch(/^<https:\/\/skipwait\.me\/api\/seeker-alerts\/unsubscribe\?token=[^>]+>$/);
    expect(message.headers["List-Unsubscribe-Post"]).toBe("List-Unsubscribe=One-Click");
    const token = new URL(headerUrl.slice(1, -1)).searchParams.get("token") ?? "";
    expect(await verifySeekerAlertUnsubscribeToken(SECRET, token, NOW)).toEqual({
      canonicalPersonId: 10, scope: "all", issuedAt: new Date(NOW).toISOString(),
    });
    expect(message.headers).toEqual(seekerAlertUnsubscribeHeaders(token));

    const receipts = f.rows(seekerAlertDigestReceipts);
    expect(receipts).toHaveLength(1);
    expect(receipts[0]).toMatchObject({
      canonicalPersonId: 10, utcDay: "2026-12-17", itemCount: 2, status: "sent", leaseOwner: null, leaseExpiresAt: null,
    });
    const alerts = f.rows(seekerJobAlerts);
    expect(alerts.find(row => row.id === 1)).toMatchObject({
      lastMatchedJobId: 10, lastDigestAt: new Date(NOW), updatedAt: new Date(NOW),
    });
    expect(alerts.find(row => row.id === 2)?.lastMatchedJobId).toBe(0);
    expect(f.rows(seekerAlerts).find(row => row.id === 1)?.notifiedAt).toEqual(new Date(NOW));
    expect(f.rows(seekerAlerts).find(row => row.id === 2)?.notifiedAt).toEqual(WATCHED_AT);

    // Same UTC day: second run is skipped by the unique daily receipt.
    expect(await f.run()).toEqual({ processed: 0, failed: 0 });
    expect(f.sent).toHaveLength(1);

    // Next UTC day: a newly indexed matching job produces a new digest.
    f.reset([...sweepSeed.map(([table, rows]) => {
      if (table === seekerJobAlerts) return [table, rows.map(row => row.id === 1 ? { ...row, lastMatchedJobId: 10, lastDigestAt: new Date(NOW) } : row)] as const;
      if (table === seekerAlerts) return [table, rows.map(row => row.id === 1 ? { ...row, notifiedAt: new Date(NOW) } : row)] as const;
      if (table === seekerAlertDigestReceipts) return [table, [receiptRow(10, "2026-12-17", { itemCount: 2 })]] as const;
      if (table === catalogJobs) return [table, [...rows, jobRow(20, 71, 1, "Backend Engineer")]] as const;
      return [table, rows] as const;
    })]);
    f.setNow(NOW + 24 * 60 * 60_000);
    expect(await f.run()).toEqual({ processed: 1, failed: 0 });
    expect(f.sent).toHaveLength(2);
    expect(f.rows(seekerAlertDigestReceipts).map(row => row.utcDay).sort()).toEqual(["2026-12-17", "2026-12-18"]);
    expect(f.rows(seekerJobAlerts).find(row => row.id === 1)?.lastMatchedJobId).toBe(20);
  });

  it("emits nothing when only paused, closed, unverified, unlisted or already-notified items exist", async () => {
    const seed: Seed = [
      [canonicalPeople, [person(10), person(20)]],
      [users, [account(1, 10, { email: "quiet@example.test" }), account(2, 20, { email: "referrer@example.test" })]],
      [profiles, [referrerProfile(1, 2, "acme.example", VERIFIED_AT)]],
      [companies, [companyRow(71, "acme", "Acme Labs")]],
      [companyDomains, [domainRow(1, 71, "acme.example", true)]],
      [companyJobSources, [sourceRow(1, 71, "verified")]],
      [catalogJobs, [jobRow(10, 71, 1, "Backend Engineer")]],
      [seekerJobAlerts, [
        alertRow(1, 10, 1, { query: "backend engineer", paused: true }),
        alertRow(2, 10, 1, { query: "Marketing Manager" }),
      ]],
      // notifiedAt is later than the only referrer's verification, so nothing became reachable since.
      [seekerAlerts, [watchRow(1, 1, "acme.example", { notifiedAt: new Date("2026-12-12T00:00:00.000Z") })]],
      [seekerAlertDigestReceipts, []],
      [operationalActivityLogs, []],
    ];
    const f = sweepFixture(seed);
    expect(await f.run()).toEqual({ processed: 0, failed: 0 });
    expect(f.sent).toHaveLength(0);
    expect(f.rows(seekerAlertDigestReceipts)).toHaveLength(0);
    expect(f.rows(seekerJobAlerts).find(row => row.id === 2)?.lastMatchedJobId).toBe(0);
    expect(f.rows(seekerJobAlerts).find(row => row.id === 2)?.lastDigestAt).toBeNull();
    expect(f.rows(seekerAlerts).find(row => row.id === 1)?.notifiedAt).toEqual(new Date("2026-12-12T00:00:00.000Z"));
  });

  it("skips suspended persons, frozen persons, suspended referrers and the seeker's own employer family", async () => {
    const seed: Seed = [
      [canonicalPeople, [
        person(10, { suspended: true }), person(11, { reviewReason: "identity_review" }), person(12), person(13), person(14),
        person(20), person(21), person(22),
      ]],
      [users, [
        account(1, 10, { email: "a@example.test" }), account(2, 11, { email: "b@example.test" }),
        account(3, 12, { email: "c@example.test" }), account(4, 13, { email: "d@example.test" }),
        account(5, 13, { email: "d-alias@example.test" }), account(6, 14, { email: "e@example.test" }),
        account(7, 20, { email: "suspended-referrer@example.test", suspended: true }),
        account(8, 21, { email: "referrer-two@example.test" }), account(9, 22, { email: "referrer-three@example.test" }),
      ]],
      [profiles, [
        // suspended referrer at acme cannot make acme reachable
        referrerProfile(1, 7, "acme.example", VERIFIED_AT),
        // person 13 has a verified work email at a subdomain of the listed company's domain family
        referrerProfile(2, 5, "jobs.beta.example", VERIFIED_AT),
        referrerProfile(3, 8, "beta-alt.example", VERIFIED_AT),
        referrerProfile(4, 9, "other.example", VERIFIED_AT),
      ]],
      [companies, [companyRow(71, "acme", "Acme Labs"), companyRow(72, "beta", "Beta Works")]],
      [companyDomains, [
        domainRow(1, 71, "acme.example", true),
        domainRow(2, 72, "beta.example", true), domainRow(3, 72, "beta-alt.example"),
      ]],
      [companyJobSources, []], [catalogJobs, []],
      [seekerJobAlerts, []],
      [seekerAlerts, [
        watchRow(1, 1, "acme.example"), watchRow(2, 2, "acme.example"), watchRow(3, 3, "acme.example"),
        watchRow(4, 4, "beta.example"), watchRow(5, 6, "other.example"),
      ]],
      [seekerAlertDigestReceipts, []], [operationalActivityLogs, []],
    ];
    const f = sweepFixture(seed);
    const result = await f.run();
    expect(f.sent.map(item => item.to)).toEqual(["e@example.test"]);
    expect(result).toEqual({ processed: 1, failed: 0 });
    expect(f.sent[0]!.text).toContain("other.example");
    expect(f.rows(seekerAlertDigestReceipts).map(row => row.canonicalPersonId)).toEqual([14]);
  });

  it("caps the digest at 10 jobs, advances lastMatchedJobId only through included jobs and drains the backlog next day", async () => {
    const jobs = Array.from({ length: 14 }, (_, index) => jobRow(100 + index, 71, 1, "Backend Engineer"));
    const seed: Seed = [
      [canonicalPeople, [person(10)]],
      [users, [account(1, 10, { email: "seeker@example.test" })]],
      [profiles, []],
      [companies, [companyRow(71, "acme", "Acme Labs")]],
      [companyDomains, [domainRow(1, 71, "acme.example", true)]],
      [companyJobSources, [sourceRow(1, 71, "verified")]],
      [catalogJobs, jobs],
      [seekerJobAlerts, [alertRow(1, 10, 1, { query: "backend engineer", lastMatchedJobId: 0 }), alertRow(2, 10, 1, { query: "engineer", companySlug: "acme", lastMatchedJobId: 0 })],],
      [seekerAlerts, []], [seekerAlertDigestReceipts, []], [operationalActivityLogs, []],
    ];
    const f = sweepFixture(seed);
    expect(await f.run()).toEqual({ processed: 1, failed: 0 });
    expect(f.sent).toHaveLength(1);
    expect(MAX_DIGEST_JOB_ITEMS).toBe(10);
    const first = f.sent[0]!;
    for (let id = 100; id <= 109; id += 1) expect(first.text).toContain(`https://skipwait.test/jobs?job=${id}`);
    for (let id = 110; id <= 113; id += 1) expect(first.text).not.toContain(`https://skipwait.test/jobs?job=${id}`);
    // The same job matched two alerts: it appears once, and both alerts advance to the last included job.
    expect(first.text.split("https://skipwait.test/jobs?job=100").length - 1).toBe(1);
    expect(f.rows(seekerJobAlerts).every(row => row.lastMatchedJobId === 109)).toBe(true);
    expect(f.rows(seekerAlertDigestReceipts)[0]).toMatchObject({ itemCount: 10, status: "sent" });

    f.setNow(NOW + 24 * 60 * 60_000);
    expect(await f.run()).toEqual({ processed: 1, failed: 0 });
    expect(f.sent).toHaveLength(2);
    expect(f.sent[1]!.text).toContain("https://skipwait.test/jobs?job=110");
    expect(f.sent[1]!.text).toContain("https://skipwait.test/jobs?job=113");
    expect(f.rows(seekerJobAlerts).every(row => row.lastMatchedJobId === 113)).toBe(true);
  });

  it("filters by saved work mode and company slug while keeping the title match", async () => {
    const seed: Seed = [
      [canonicalPeople, [person(10)]],
      [users, [account(1, 10, { email: "seeker@example.test" })]],
      [profiles, []],
      [companies, [companyRow(71, "acme", "Acme Labs"), companyRow(72, "beta", "Beta Works")]],
      [companyDomains, [domainRow(1, 71, "acme.example", true), domainRow(2, 72, "beta.example", true)]],
      [companyJobSources, [sourceRow(1, 71, "verified"), sourceRow(2, 72, "verified")]],
      [catalogJobs, [
        jobRow(10, 71, 1, "Backend Engineer", { workMode: "remote" }),
        jobRow(11, 71, 1, "Backend Engineer", { workMode: "hybrid" }),
        jobRow(12, 72, 2, "Backend Engineer", { workMode: "remote" }),
      ]],
      [seekerJobAlerts, [
        alertRow(1, 10, 1, { query: "backend engineer", workMode: "remote", companySlug: "acme" }),
      ]],
      [seekerAlerts, []], [seekerAlertDigestReceipts, []], [operationalActivityLogs, []],
    ];
    const f = sweepFixture(seed);
    expect(await f.run()).toEqual({ processed: 1, failed: 0 });
    const message = f.sent[0]!;
    expect(message.text).toContain("jobs?job=10");
    expect(message.text).not.toContain("jobs?job=11");
    expect(message.text).not.toContain("jobs?job=12");
  });

  it("retries a definite provider failure later the same day without advancing markers; a failed receipt is not a second item", async () => {
    let attempt = 0;
    const f = sweepFixture(sweepSeed, {
      sendEmail: async input => {
        attempt += 1;
        if (attempt === 1) return { sent: false, reason: "delivery_failed" as const, providerStatus: 503 };
        f.sent.push(input);
        return { sent: true, reason: "sent" as const };
      },
    });
    const first = await f.run();
    expect(first.processed).toBe(0);
    expect(first.failed).toBe(1);
    expect(f.rows(seekerAlertDigestReceipts)[0]).toMatchObject({ status: "failed", leaseOwner: null, leaseExpiresAt: null });
    expect(f.rows(seekerJobAlerts).find(row => row.id === 1)?.lastMatchedJobId).toBe(0);
    expect(f.rows(seekerAlerts).find(row => row.id === 1)?.notifiedAt).toEqual(WATCHED_AT);

    const second = await f.run();
    expect(second).toEqual({ processed: 1, failed: 0 });
    expect(f.sent).toHaveLength(1);
    expect(f.rows(seekerAlertDigestReceipts)[0]).toMatchObject({ status: "sent", leaseOwner: null, leaseExpiresAt: null });
    expect(f.rows(seekerJobAlerts).find(row => row.id === 1)?.lastMatchedJobId).toBe(10);
  });

  it("treats a network-ambiguous send as uncertain: no second email that UTC day; an expired lease closes as sent", async () => {
    const sent: DigestEmailInput[] = [];
    let calls = 0;
    const f = sweepFixture(sweepSeed, {
      sendEmail: async input => {
        calls += 1;
        sent.push(input);
        return { sent: false, reason: "delivery_failed" as const };
      },
    });
    const first = await f.run();
    expect(first.processed).toBe(0);
    expect(first.failed).toBe(1);
    expect(calls).toBe(1);
    const leased = f.rows(seekerAlertDigestReceipts)[0]!;
    expect(leased).toMatchObject({ status: "leased", leaseOwner: "00000000-0000-4000-8000-000000000001" });
    expect(leased.leaseExpiresAt).toEqual(new Date(NOW + DIGEST_LEASE_MS));
    expect(f.rows(seekerJobAlerts).find(row => row.id === 1)?.lastMatchedJobId).toBe(0);

    // A later run inside the lease skips without sending.
    f.setNow(NOW + 60_000);
    expect(await f.run()).toEqual({ processed: 0, failed: 0 });
    expect(calls).toBe(1);

    // After the lease expires the same UTC day, the uncertain send is closed without another email.
    f.setNow(NOW + DIGEST_LEASE_MS + 1);
    expect(await f.run()).toEqual({ processed: 0, failed: 0 });
    expect(calls).toBe(1);
    expect(f.rows(seekerAlertDigestReceipts)[0]).toMatchObject({ status: "sent", leaseOwner: null, leaseExpiresAt: null });
    expect(f.rows(seekerJobAlerts).find(row => row.id === 1)?.lastMatchedJobId).toBe(0);

    // The next UTC day may try again because markers never advanced.
    f.setNow(NOW + 24 * 60 * 60_000);
    expect((await f.run()).processed).toBe(0);
    expect(calls).toBe(2);
  });

  it("treats a thrown send as uncertain and a provider rejection with a status as definite", async () => {
    let calls = 0;
    const f = sweepFixture(sweepSeed, {
      sendEmail: async () => { calls += 1; throw new Error("socket timeout"); },
    });
    expect(await f.run()).toMatchObject({ processed: 0, failed: 1 });
    const receipt = f.rows(seekerAlertDigestReceipts)[0];
    expect(receipt?.status).toBe("leased");
    expect(calls).toBe(1);
    expect(classifyDelivery({ sent: true, reason: "sent" })).toBe("sent");
    expect(classifyDelivery({ sent: false, reason: "delivery_failed", providerStatus: 422 })).toBe("failed");
    expect(classifyDelivery({ sent: false, reason: "suppressed" })).toBe("failed");
    expect(classifyDelivery({ sent: false, reason: "not_configured" })).toBe("failed");
    expect(classifyDelivery({ sent: false, reason: "delivery_failed" })).toBe("uncertain");
  });

  it("continues to other people when one person's send fails", async () => {
    const seed: Seed = [
      ...sweepSeed.filter(([table]) => table !== users && table !== canonicalPeople && table !== seekerJobAlerts && table !== seekerAlerts && table !== seekerAlertDigestReceipts && table !== operationalActivityLogs),
      [canonicalPeople, [person(10), person(11), person(20)]],
      [users, [account(1, 10, { email: "one@example.test" }), account(2, 11, { email: "two@example.test" }), account(3, 20, { email: "referrer@example.test" })]],
      [seekerJobAlerts, [
        alertRow(1, 10, 1, { query: "backend engineer", location: null }),
        alertRow(2, 11, 2, { query: "backend engineer", location: null }),
      ]],
      [seekerAlerts, []],
      [seekerAlertDigestReceipts, []],
      [operationalActivityLogs, []],
    ];
    const attempted: string[] = [];
    const f = sweepFixture(seed, {
      sendEmail: async input => {
        attempted.push(input.to);
        if (input.to === "one@example.test") return { sent: false, reason: "delivery_failed" as const, providerStatus: 500 };
        return { sent: true, reason: "sent" as const };
      },
    });
    const result = await f.run();
    expect(result).toMatchObject({ processed: 1, failed: 1 });
    expect(attempted).toEqual(["one@example.test", "two@example.test"]);
    expect(f.rows(seekerAlertDigestReceipts).map(row => [row.canonicalPersonId, row.status])).toEqual([[10, "failed"], [11, "sent"]]);
  });

  it("builds truthful, escaped digest email copy for every subject shape", () => {
    const jobsOnly = buildDigestEmailMessage({
      companyItems: [], jobItems: [{ title: "Backend <Engineer>", companyName: "A & B", locationLine: "Bengaluru · Hybrid", url: "https://skipwait.test/jobs?job=1" }],
      unsubscribeUrl: "https://skipwait.test/api/seeker-alerts/unsubscribe?token=x",
    });
    expect(jobsOnly.subject).toBe("1 new job match on SkipWait");
    expect(jobsOnly.text).toContain("Backend <Engineer> — A & B · Bengaluru · Hybrid");
    expect(jobsOnly.html).toContain("Backend &lt;Engineer&gt;");
    expect(jobsOnly.html).toContain("A &amp; B");
    expect(jobsOnly.html).not.toContain("<Engineer>");
    expect(jobsOnly.text).toContain("Turn off these alerts: https://skipwait.test/api/seeker-alerts/unsubscribe?token=x");

    const companyOnly = buildDigestEmailMessage({
      companyItems: [{ companyName: "Acme Labs", companyUrl: "https://skipwait.test/explore/acme" }], jobItems: [], unsubscribeUrl: "https://x/u",
    });
    expect(companyOnly.subject).toBe("A verified insider joined a company you watch");
    expect(companyOnly.text).toContain("Acme Labs: a verified insider can now review referral requests.");
    expect(companyOnly.text).not.toMatch(/credit|ask\b/i);

    const manyCompanies = buildDigestEmailMessage({
      companyItems: [
        { companyName: "Acme", companyUrl: "https://x/a" }, { companyName: "Beta", companyUrl: "https://x/b" },
      ], jobItems: [], unsubscribeUrl: "https://x/u",
    });
    expect(manyCompanies.subject).toBe("2 companies you watch now have a verified insider");

    const both = buildDigestEmailMessage({
      companyItems: [{ companyName: "Acme", companyUrl: "https://x/a" }],
      jobItems: [{ title: "Role", companyName: "Acme", locationLine: "Location not stated", url: "https://x/j" }],
      unsubscribeUrl: "https://x/u",
    });
    expect(both.subject).toBe("1 new job match and 1 watched company with a verified insider");
  });

  it("treats domains equal or in a parent/subdomain relation as the same employer family", () => {
    expect(domainsOverlap(["acme.example"], ["acme.example"])).toBe(true);
    expect(domainsOverlap(["jobs.acme.example"], ["acme.example"])).toBe(true);
    expect(domainsOverlap(["acme.example"], ["sub.acme.example"])).toBe(true);
    expect(domainsOverlap(["notacme.example"], ["acme.example"])).toBe(false);
    expect(domainsOverlap(["acme.example"], [])).toBe(false);
  });
});

// ------------------------------------------------------------------------------------------------
// 4b. ALERTS-insider-freshness (D-90000000, D-494): arrival and demand notices obey the live
// work-email freshness rule while REVERIFY_ENFORCE=true
// ------------------------------------------------------------------------------------------------

describe("seeker alerts digest insider freshness", () => {
  const DAY = 24 * 60 * 60 * 1000;
  const STALE_VERIFIED_AT = new Date(NOW - 45 * DAY);
  const OLD_WATCHED_AT = new Date(NOW - 60 * DAY);
  afterEach(() => { vi.unstubAllEnvs(); });

  const arrivalSeed = (options: { verifiedAt?: Date; bouncedAt?: Date | null; notifiedAt?: Date } = {}): Seed => [
    [canonicalPeople, [person(10)]],
    [users, [account(1, 10, { email: "seeker@example.test" }), account(3, 20, { email: "referrer@example.test" })]],
    [profiles, [referrerProfile(1, 3, "acme.example", options.verifiedAt ?? VERIFIED_AT, { workEmailBouncedAt: options.bouncedAt ?? null })]],
    [companies, [companyRow(71, "acme", "Acme Labs")]],
    [companyDomains, [domainRow(1, 71, "acme.example", true)]],
    [seekerJobAlerts, []],
    [seekerAlerts, [watchRow(1, 1, "acme.example", { notifiedAt: options.notifiedAt ?? OLD_WATCHED_AT })]],
    [seekerAlertDigestReceipts, []],
    [operationalActivityLogs, []],
  ];

  it("sends no watched-company arrival notice for a stale or bounced referrer while REVERIFY_ENFORCE=true", async () => {
    vi.stubEnv("REVERIFY_ENFORCE", "true");
    const stale = sweepFixture(arrivalSeed({ verifiedAt: STALE_VERIFIED_AT }));
    expect(await stale.run()).toEqual({ processed: 0, failed: 0 });
    expect(stale.sent).toHaveLength(0);
    const bounced = sweepFixture(arrivalSeed({ bouncedAt: new Date(NOW - DAY) }));
    expect(await bounced.run()).toEqual({ processed: 0, failed: 0 });
    expect(bounced.sent).toHaveLength(0);
  });

  it("still sends the watched-company arrival notice for a fresh referrer while REVERIFY_ENFORCE=true", async () => {
    vi.stubEnv("REVERIFY_ENFORCE", "true");
    const f = sweepFixture(arrivalSeed());
    expect(await f.run()).toEqual({ processed: 1, failed: 0 });
    expect(f.sent).toHaveLength(1);
    expect(f.sent[0]!.subject).toBe("A verified insider joined a company you watch");
    expect(f.sent[0]!.text).toContain("Acme Labs: a verified insider can now review referral requests.");
  });

  it("keeps counting a stale referrer while REVERIFY_ENFORCE is off (dry-run unchanged)", async () => {
    vi.stubEnv("REVERIFY_ENFORCE", "");
    const f = sweepFixture(arrivalSeed({ verifiedAt: STALE_VERIFIED_AT }));
    expect(await f.run()).toEqual({ processed: 1, failed: 0 });
    expect(f.sent).toHaveLength(1);
  });
});


// ------------------------------------------------------------------------------------------------
// 5. ALERTS-channels (D-571): best-effort channel delivery runs after the authoritative email
// ------------------------------------------------------------------------------------------------

describe("seeker alerts digest sweep channel delivery", () => {
  const SLACK_WEBHOOK = "https://hooks.slack.com/services/T000/B000/XXXXXXXXXXXXXXXX";
  const channelSeed = (): Seed => [
    ...sweepSeed,
    [alertChannelDestinations, [{
      id: 1, canonicalPersonId: 10, userId: 1, channel: "slack",
      destinationCiphertext: encryptAlertChannelDestination(SLACK_WEBHOOK, SECRET),
      destinationLookup: alertChannelDestinationLookup("slack", SLACK_WEBHOOK, SECRET),
      destinationHint: "https://hooks.slack.com/…", isActive: true, verifiedAt: new Date(NOW),
      verificationCodeHash: null, verificationExpiresAt: null, verificationAttempts: 0, verificationSentAt: null,
      createdAt: new Date(NOW), updatedAt: new Date(NOW),
    }]],
    [alertChannelDeliveries, []],
  ];

  it("sends one Slack digest after the email, once per UTC day, with no private facts or unsubscribe token", async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(url), init });
      return { ok: true, status: 200 };
    }) as unknown as typeof fetch;
    const f = sweepFixture(channelSeed(), {
      channelDeliveryDeps: { enabled: () => true, secret: () => SECRET, fetchImpl },
    });
    expect(await f.run()).toEqual({ processed: 1, failed: 0 });
    expect(f.sent).toHaveLength(1);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe(SLACK_WEBHOOK);
    expect(calls[0]!.init?.redirect).toBe("error");
    const payload = JSON.parse(String(calls[0]!.init?.body)) as { text: string; blocks: unknown[] };
    expect(payload.text).toContain("Acme Labs");
    expect(payload.text).toContain("Senior Backend Engineer");
    expect(payload.text).not.toContain("seeker@example.test");
    expect(payload.text).not.toContain("unsubscribe?token");
    expect(JSON.stringify(payload)).not.toContain(SLACK_WEBHOOK);
    const deliveries = f.rows(alertChannelDeliveries);
    expect(deliveries).toHaveLength(1);
    expect(deliveries[0]).toMatchObject({
      canonicalPersonId: 10, destinationId: 1, channel: "slack", utcDay: "2026-12-17",
      status: "sent", attemptCount: 1, sentAt: new Date(NOW),
    });
    // Same UTC day rerun: the email receipt and channel daily row both block a second message.
    expect(await f.run()).toEqual({ processed: 0, failed: 0 });
    expect(calls).toHaveLength(1);
  });

  it("isolates a failing channel: the email still sends and the uncertain day is never retried", async () => {
    let attempts = 0;
    const fetchImpl = (async () => {
      attempts += 1;
      throw new Error("webhook unreachable");
    }) as unknown as typeof fetch;
    const activities: Array<Record<string, unknown>> = [];
    const f = sweepFixture(channelSeed(), {
      channelDeliveryDeps: {
        enabled: () => true, secret: () => SECRET, fetchImpl,
        recordActivity: async entry => { activities.push(entry as unknown as Record<string, unknown>); },
      },
    });
    expect(await f.run()).toEqual({ processed: 1, failed: 0 });
    expect(f.sent).toHaveLength(1);
    expect(attempts).toBe(1);
    expect(f.rows(alertChannelDeliveries)[0]).toMatchObject({ status: "unknown", leaseOwner: null, leaseExpiresAt: null });
    expect(activities.at(-1)).toMatchObject({
      action: ALERT_CHANNEL_ACTIVITIES.deliveryFailed, outcome: "failure", metadata: { channel: "slack", status: "unknown" },
    });
    expect(JSON.stringify(activities)).not.toContain(SLACK_WEBHOOK);
    expect(await f.run()).toEqual({ processed: 0, failed: 0 });
    expect(attempts).toBe(1);
  });
});

// ------------------------------------------------------------------------------------------------
// 6. KEYWORD-demand-join-email (D-1700000): the promised join email rides the existing daily digest
// ------------------------------------------------------------------------------------------------

describe("seeker alerts digest sweep demand join", () => {
  afterEach(() => { vi.unstubAllEnvs(); });
  const demandActivity = (id: number, actorUserId: number, companySlug: string, extra: Row = {}): Row => ({
    id, actorUserId, action: COMPANY_REFERRAL_DEMAND_ACTION, outcome: "success",
    resourceType: COMPANY_REFERRAL_DEMAND_RESOURCE, resourceId: companySlug,
    metadata: JSON.stringify({ source: "company_page", roleUrl: null, companyName: "NewCo" }),
    createdAt: new Date("2026-12-01T00:00:00.000Z"), ...extra,
  });

  const demandSeed = (options: { withReferrer?: boolean; withJobAlert?: boolean; withoutWisher?: boolean; verifiedAt?: Date; bouncedAt?: Date | null } = {}): Seed => [
    [canonicalPeople, [
      person(40, { normalizedVerifiedEmail: "wisher@example.test" }),
      person(41, { suspended: true, normalizedVerifiedEmail: "suspended-wish@example.test" }),
      person(42, { normalizedVerifiedEmail: "paused-wish@example.test" }),
      person(43, { normalizedVerifiedEmail: "seeker@reviewer.skipwait.me" }),
      person(50),
    ]],
    [users, [
      account(40, 40, { email: "wisher@example.test" }),
      account(41, 41, { email: "suspended-wish@example.test" }),
      account(42, 42, { email: "paused-wish@example.test" }),
      account(43, 43, { email: "seeker@reviewer.skipwait.me" }),
      account(50, 50, { email: "referrer@example.test" }),
    ]],
    [profiles, options.withReferrer === false ? [] : [referrerProfile(1, 50, "newco.example", options.verifiedAt ?? VERIFIED_AT, { workEmailBouncedAt: options.bouncedAt ?? null })]],
    [companies, [companyRow(80, "newco", "NewCo")]],
    [companyDomains, [domainRow(10, 80, "newco.example", true)]],
    [companyJobSources, options.withJobAlert ? [sourceRow(1, 80, "verified")] : []],
    [catalogJobs, options.withJobAlert ? [jobRow(20, 80, 1, "Backend Engineer")] : []],
    [seekerJobAlerts, [
      ...(options.withJobAlert ? [alertRow(1, 40, 40, { query: "Backend Engineer", location: null, workMode: null, companySlug: null, lastMatchedJobId: 0 })] : []),
      alertRow(2, 42, 42, { query: "Backend Engineer", paused: true }),
    ]],
    [seekerAlerts, []],
    [seekerAlertDigestReceipts, []],
    [operationalActivityLogs, [
      ...(options.withoutWisher ? [] : [demandActivity(1, 40, "newco")]),
      demandActivity(2, 41, "newco"),
      demandActivity(3, 42, "newco"),
      demandActivity(4, 43, "newco"),
    ]],
  ];

  it("emails a demand-only person once after a verified employee joins and stops after the first send", async () => {
    const f = sweepFixture(demandSeed());
    expect(await f.run()).toEqual({ processed: 1, failed: 0 });
    expect(f.sent).toHaveLength(1);
    const message = f.sent[0]!;
    expect(message.to).toBe("wisher@example.test");
    expect(message.subject).toBe("A verified insider joined a company you asked about");
    const joinedLine = companyReferralDemandJoinedLine("NewCo");
    expect(message.text.split(joinedLine).length - 1).toBe(1);
    expect(message.text).toContain("https://skipwait.test/explore/newco");
    expect(message.text).toContain(`https://skipwait.test${SEEKER_ALERT_UNSUBSCRIBE_PATH}?token=`);
    expect(message.text).not.toContain("wisher@example.test");
    expect(f.rows(seekerAlertDigestReceipts)).toHaveLength(1);
    expect(f.rows(seekerAlertDigestReceipts)[0]).toMatchObject({
      canonicalPersonId: 40, utcDay: "2026-12-17", itemCount: 1, status: "sent", leaseOwner: null, leaseExpiresAt: null,
    });
    const notified = f.rows(operationalActivityLogs).filter(row => row.action === COMPANY_REFERRAL_DEMAND_NOTIFIED_ACTION);
    expect(notified).toHaveLength(1);
    expect(notified[0]).toMatchObject({
      actorUserId: 40, resourceType: COMPANY_REFERRAL_DEMAND_RESOURCE, resourceId: "newco", outcome: "success",
    });

    // Same UTC day: the existing receipt blocks a second email.
    expect(await f.run()).toEqual({ processed: 0, failed: 0 });
    expect(f.sent).toHaveLength(1);

    // Next UTC day: the notified marker stops a daily nag.
    f.setNow(NOW + 24 * 60 * 60_000);
    expect(await f.run()).toEqual({ processed: 0, failed: 0 });
    expect(f.sent).toHaveLength(1);
  });

  it("sends nothing while no verified employee exists at the company", async () => {
    const f = sweepFixture(demandSeed({ withReferrer: false }));
    expect(await f.run()).toEqual({ processed: 0, failed: 0 });
    expect(f.sent).toHaveLength(0);
    expect(f.rows(seekerAlertDigestReceipts)).toHaveLength(0);
    expect(f.rows(operationalActivityLogs).filter(row => row.action === COMPANY_REFERRAL_DEMAND_NOTIFIED_ACTION)).toHaveLength(0);
  });

  it("sends no demand notice for a stale or bounced referrer while REVERIFY_ENFORCE=true", async () => {
    const DAY = 24 * 60 * 60 * 1000;
    vi.stubEnv("REVERIFY_ENFORCE", "true");
    const stale = sweepFixture(demandSeed({ verifiedAt: new Date(NOW - 45 * DAY) }));
    expect(await stale.run()).toEqual({ processed: 0, failed: 0 });
    expect(stale.sent).toHaveLength(0);
    expect(stale.rows(operationalActivityLogs).filter(row => row.action === COMPANY_REFERRAL_DEMAND_NOTIFIED_ACTION)).toHaveLength(0);
    const bounced = sweepFixture(demandSeed({ bouncedAt: new Date(NOW - DAY) }));
    expect(await bounced.run()).toEqual({ processed: 0, failed: 0 });
    expect(bounced.sent).toHaveLength(0);
    expect(bounced.rows(operationalActivityLogs).filter(row => row.action === COMPANY_REFERRAL_DEMAND_NOTIFIED_ACTION)).toHaveLength(0);
    // Control: a fresh referrer still sends the demand notice under the enforced rule.
    const fresh = sweepFixture(demandSeed());
    expect(await fresh.run()).toEqual({ processed: 1, failed: 0 });
    expect(fresh.sent).toHaveLength(1);
    expect(fresh.sent[0]!.subject).toBe("A verified insider joined a company you asked about");
  });

  it("keeps suspended, opted-out and sandbox demand rows out of the digest", async () => {
    const f = sweepFixture(demandSeed({ withoutWisher: true }));
    expect(await f.run()).toEqual({ processed: 0, failed: 0 });
    expect(f.sent).toHaveLength(0);
    expect(f.rows(operationalActivityLogs).filter(row => row.action === COMPANY_REFERRAL_DEMAND_NOTIFIED_ACTION)).toHaveLength(0);
  });

  it("combines a demand notice with the person's existing digest items in one email", async () => {
    const f = sweepFixture(demandSeed({ withJobAlert: true }));
    expect(await f.run()).toEqual({ processed: 1, failed: 0 });
    expect(f.sent).toHaveLength(1);
    const message = f.sent[0]!;
    expect(message.subject).toBe("1 new job match and a company you asked about with a verified insider");
    expect(message.text).toContain(companyReferralDemandJoinedLine("NewCo"));
    expect(message.text).toContain("Backend Engineer");
    expect(f.rows(seekerAlertDigestReceipts)[0]).toMatchObject({ canonicalPersonId: 40, itemCount: 2, status: "sent" });
    expect(f.rows(seekerJobAlerts).find(row => row.id === 1)?.lastMatchedJobId).toBe(20);
  });

  it("leaves the rest of the digest working when the demand read fails", async () => {
    const f = sweepFixture(sweepSeed, { readDemandJoins: async () => { throw new Error("demand store down"); } });
    expect(await f.run()).toEqual({ processed: 1, failed: 0 });
    expect(f.sent).toHaveLength(1);
    expect(f.sent[0]!.text).toContain("Acme Labs");
  });

  it("sends the same demand item to a connected alert channel through the existing facts", async () => {
    const SLACK_WEBHOOK = "https://hooks.slack.com/services/T000/B000/YYYYYYYYYYYYYYYY";
    const seed: Seed = [
      ...demandSeed(),
      [alertChannelDestinations, [{
        id: 1, canonicalPersonId: 40, userId: 40, channel: "slack",
        destinationCiphertext: encryptAlertChannelDestination(SLACK_WEBHOOK, SECRET),
        destinationLookup: alertChannelDestinationLookup("slack", SLACK_WEBHOOK, SECRET),
        destinationHint: "https://hooks.slack.com/…", isActive: true, verifiedAt: new Date(NOW),
        verificationCodeHash: null, verificationExpiresAt: null, verificationAttempts: 0, verificationSentAt: null,
        createdAt: new Date(NOW), updatedAt: new Date(NOW),
      }]],
      [alertChannelDeliveries, []],
    ];
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(url), init });
      return { ok: true, status: 200 };
    }) as unknown as typeof fetch;
    const f = sweepFixture(seed, { channelDeliveryDeps: { enabled: () => true, secret: () => SECRET, fetchImpl } });
    expect(await f.run()).toEqual({ processed: 1, failed: 0 });
    expect(f.sent).toHaveLength(1);
    expect(calls).toHaveLength(1);
    const payload = JSON.parse(String(calls[0]!.init?.body)) as { text: string; blocks: unknown[] };
    expect(payload.text).toContain("NewCo");
    expect(payload.text).toContain("a verified insider can now review referral requests");
    expect(payload.text).not.toContain("wisher@example.test");
    expect(payload.text).not.toContain("unsubscribe?token");
    expect(f.rows(alertChannelDeliveries)).toHaveLength(1);
    expect(f.rows(alertChannelDeliveries)[0]).toMatchObject({
      canonicalPersonId: 40, channel: "slack", utcDay: "2026-12-17", status: "sent",
    });
  });
});
