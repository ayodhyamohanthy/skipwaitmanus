// AGENT-PAY-backend (D-443, D-475): schema/readiness contract for migration 0158,
// bounded paid-spend admission under a locked grant row, the seeker payment-grant
// endpoint, hosted checkout-intent preparation through the existing banded
// checkout, and the approval-path enforcement.
import express from "express";
import request from "supertest";
import { getTableColumns, getTableName } from "drizzle-orm";
import { getTableConfig, type MySqlTable } from "drizzle-orm/mysql-core";
import { beforeEach, describe, expect, it } from "vitest";
import {
  agentCheckoutProposals,
  agentReferralSpends,
  assistantApprovals,
  seekerAgentControls,
  seekerAgentGrants,
  users,
} from "../drizzle/schema";
import {
  AGENT_PAYMENT_GRANTS_ENABLED,
  agentCheckoutIntentResultSchema,
  agentPaymentGrantSettingsSchema,
  type AgentCheckoutIntentResult,
  type AgentPaymentGrantSettings,
} from "../shared/agentPaymentGrants";
import { bandedPlanCatalogPrice, bandedReferralCatalogPrice } from "../shared/bandedCatalog";
import { PLAN_FAMILY_IDS, REFERRAL_LEVELS } from "../shared/planFamily";
import { bandedReferralQuote } from "../shared/subscriptionManagement";
import { AskPriceChangedError } from "./planGates";
import {
  AgentPaymentError,
  admitAgentPaidSpendTx,
  agentPaymentGrantState,
  agentSpendBodyHash,
  agentSpendIdempotencyKeyForApproval,
  attachAgentPaidSpendRequest,
  authorizeDeferredAgentPaidSpendTx,
  completeAgentPaidSpend,
  completeDeferredAgentPaidSpendTx,
  createAgentPaymentRouteDeps,
  failAgentPaidSpend,
  paymentSettingsFromGrant,
  type AgentCheckoutRuntime,
  type AgentPaymentRouteDeps,
} from "./agentPaymentGrants";
import { createInMemoryDrizzle, type Row } from "./inMemoryDrizzle.testkit";
import { decideAssistantApprovalWithAgentSend, type AgentSendApprovalDeps } from "./agentSendApproval";
import { registerSeekerAgentRoutes, resetAgentCallWindowsForTest, type DraftRow, type EventRow, type GrantRow, type SeekerAgentStore } from "./seekerAgentRoutes";
import { DESIRED_COLUMNS, DESIRED_FOREIGN_KEYS, DESIRED_INDEXES, DESIRED_TABLES } from "./schemaReconcile";
import type { BandedCheckoutDeps, BandedMembership } from "./bandedCheckout";
import type { ProviderItemPrice } from "./chargebeeSubscriptionApi";

const dbStore = createInMemoryDrizzle();
const full = (table: MySqlTable, values: Row): Row => ({
  ...Object.fromEntries(Object.keys(getTableColumns(table)).map(key => [key, null])),
  ...values,
});

const NOW = new Date("2026-12-16T10:00:00.000Z");
const HOUR = 60 * 60 * 1000;
const USER = 7;
const GRANT = 11;
const KEY = `swa_${"a".repeat(64)}`;
const UUID_A = "11111111-1111-4111-8111-111111111111";
const UUID_B = "22222222-2222-4222-8222-222222222222";
const PURCHASED_MID = { units: 1 as const, band: "mid" as const, source: [{ bucket: "purchased" as const, units: 1 as const, cycleKey: null }] };

const grantRow = (over: Row = {}): Row => full(seekerAgentGrants, {
  id: GRANT, userId: USER, name: "agent-bot", keyPrefix: "swa_aaaaaaaa", keyHash: "hash",
  canLookup: true, canDraft: true, canSend: true, autoSend: false,
  maxCreditsPerAsk: 10, maxCreditsPerDay: 20, maxCreditsPerWeek: 50, maxAsksPerDay: 3,
  expiresAt: new Date(NOW.getTime() + 7 * HOUR), revokedAt: null, lastUsedAt: null,
  createdAt: NOW, updatedAt: NOW,
  paymentScopes: null, allowPaidBalanceSpend: false, maxReferralsPerGrant: 0, paidReferralsSpent: 0,
  allowedBands: null, allowedPlanIds: null,
  ...over,
});

const spendGrant = (over: Row = {}): Row => grantRow({
  paymentScopes: ["spend:referrals"], allowPaidBalanceSpend: true, maxReferralsPerGrant: 3,
  paidReferralsSpent: 0, allowedBands: ["mid"], allowedPlanIds: null, ...over,
});

const checkoutGrant = (over: Row = {}): Row => grantRow({
  paymentScopes: ["checkout:prepare"], allowPaidBalanceSpend: false, maxReferralsPerGrant: 0,
  paidReferralsSpent: 0, allowedBands: ["mid"], allowedPlanIds: ["early_to_mid"], ...over,
});

const approvalRow = (over: Row = {}): Row => full(assistantApprovals, {
  id: 21, userId: USER, connectionId: null, grantId: GRANT, kind: "ask_send", status: "pending",
  provider: "agent", companyDomain: "wipro.com", role: null, note: "Please refer me.", creditCount: 1,
  slotCount: null, targetRoleUrl: "https://jobs.wipro.com/role/123", attachmentIds: null,
  idempotencyKey: "agent-draft-31", executedRequestId: null, decidedBy: null,
  expiresAt: new Date(NOW.getTime() + 24 * HOUR), decidedAt: null, createdAt: NOW, ...over,
});

function resetDb(seed: { grants?: Row[]; controls?: Row[]; approvals?: Row[]; user?: Row[] } = {}) {
  dbStore.reset([
    [users, seed.user ?? [full(users, { id: USER, name: "Asha Rao", email: "asha@example.test" })]],
    [seekerAgentGrants, seed.grants ?? [grantRow()]],
    [seekerAgentControls, seed.controls ?? []],
    [assistantApprovals, seed.approvals ?? []],
    [agentCheckoutProposals, []],
    [agentReferralSpends, []],
  ]);
}

beforeEach(() => {
  resetDb();
  resetAgentCallWindowsForTest();
});

// ---------------------------------------------------------------------------
// Schema models and boot readiness match migration 0158
// ---------------------------------------------------------------------------

describe("0158 models and readiness", () => {
  const tables: ReadonlyArray<[typeof agentCheckoutProposals | typeof agentReferralSpends, readonly string[]]> = [
    [agentCheckoutProposals, ["id", "userId", "grantId", "idempotencyKey", "bodyHash", "approvalId", "site", "kind", "planId", "billingRoute", "currency", "expectedTotal", "checkoutIntentId", "hostedPageId", "checkoutUrl", "status", "failureReason", "createdAt", "updatedAt"]],
    [agentReferralSpends, ["id", "userId", "grantId", "draftId", "idempotencyKey", "bodyHash", "acceptedCost", "band", "units", "status", "approvalId", "requestId", "failureReason", "createdAt", "updatedAt"]],
  ];

  it("declares the migrated columns in order", () => {
    for (const [table, names] of tables) {
      expect(getTableConfig(table).columns.map(column => column.name)).toEqual(names);
    }
  });

  it("registers every new table, column, index and foreign key in boot readiness", () => {
    for (const [table, names] of tables) {
      const config = getTableConfig(table);
      expect(DESIRED_TABLES.find(item => item.table === config.name)).toBeDefined();
      expect(DESIRED_COLUMNS.filter(item => item.table === config.name).map(item => item.column)).toEqual(names);
      expect(DESIRED_INDEXES.filter(item => item.table === config.name).map(item => item.name).sort()).toEqual(
        ["PRIMARY", ...config.indexes.map(index => index.config.name as string)].sort(),
      );
      for (const fk of config.foreignKeys) {
        const reference = fk.reference();
        const source = reference.columns[0];
        const target = reference.foreignColumns[0];
        if (!source || !target) throw new Error("scalar FK expected");
        expect(DESIRED_FOREIGN_KEYS).toContainEqual({
          table: config.name,
          column: source.name,
          referencedTable: getTableName(reference.foreignTable),
          referencedColumn: target.name,
        });
      }
    }
    expect(DESIRED_COLUMNS.filter(item => item.table === "seekerAgentGrants").map(item => item.column)).toEqual(expect.arrayContaining([
      "paymentScopes", "allowPaidBalanceSpend", "maxReferralsPerGrant", "paidReferralsSpent", "allowedBands", "allowedPlanIds",
    ]));
  });

  it("widens the approval kind and defaults every existing grant closed", () => {
    const kind = getTableConfig(assistantApprovals).columns.find(column => column.name === "kind");
    expect(kind?.getSQLType()).toContain("checkout_prepare");
    expect(paymentSettingsFromGrant(grantRow() as never)).toEqual({
      scopes: [], allowPaidBalanceSpend: false, maxReferralsPerGrant: 0, allowedBands: [], allowedPlanIds: [],
    });
    expect(agentPaymentGrantState(grantRow() as never)).toEqual({
      settings: { scopes: [], allowPaidBalanceSpend: false, maxReferralsPerGrant: 0, allowedBands: [], allowedPlanIds: [] },
      spentReferrals: 0,
    });
    expect(AGENT_PAYMENT_GRANTS_ENABLED).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Seeker payment-grant endpoint
// ---------------------------------------------------------------------------

function fakeAgentStore(getGrant: () => GrantRow): { store: SeekerAgentStore; events: EventRow[] } {
  const events: EventRow[] = [];
  const store: SeekerAgentStore = {
    createGrant: async () => { throw new Error("not used"); },
    listGrants: async () => [getGrant()],
    getGrantForUser: async (userId, id) => (userId === USER && id === GRANT ? getGrant() : undefined),
    findGrantByKeyHash: async () => getGrant(),
    revokeGrant: async () => true,
    setAutoSend: async () => true,
    touchLastUsed: async () => undefined,
    isPaused: async userId => dbStore.rows(seekerAgentControls).some(row => row.userId === userId && row.pausedAt !== null),
    setPaused: async () => undefined,
    createDraft: async input => ({ id: 1, status: "draft", createdAt: NOW, ...input } as DraftRow),
    listDraftsByGrant: async () => [],
    getDraftForGrant: async () => undefined,
    createSendRequest: async input => ({ id: 1, expiresAt: input.expiresAt }),
    sumDraftCreditsSince: async () => 0,
    countDraftsSince: async () => 0,
    listEvents: async () => events,
    recordEvent: async input => { events.push({ id: events.length + 1, createdAt: NOW, detail: null, ...input }); },
  };
  return { store, events };
}

function makeApp(options: {
  payments: AgentPaymentRouteDeps;
  enabled?: boolean;
  userId?: number;
  grant?: () => GrantRow;
}) {
  const { store, events } = fakeAgentStore(options.grant ?? (() => grantRow() as never));
  const app = express();
  app.use(express.json());
  registerSeekerAgentRoutes(app, {
    enabled: () => options.enabled ?? true,
    autoSendEnabled: () => false,
    allowedUser: userId => userId === (options.userId ?? USER),
    resolveIdentity: async () => ({ account: { id: options.userId ?? USER } }),
    store,
    listCompanies: async () => [],
    prices: async (_req, region) => ({ region, currency: "USD", free: { openRequests: 3, creditsPerMonth: 3 }, plans: [], packs: [], sessions: [] } as never),
    quoteCost: () => ({ level: 1, cost: 1 }),
    getCompanyDirectoryEntry: async () => undefined,
    listResumes: async () => [],
    listRequests: async () => [],
    notifySendRequest: async () => undefined,
    agentPayments: options.payments,
    now: () => NOW.getTime(),
  });
  return { app, events };
}

describe("seeker payment-grant endpoint", () => {
  it("reads the off state and saves explicit limits without resetting the lifetime counter", async () => {
    resetDb({ grants: [grantRow({ paidReferralsSpent: 2 })] });
    const payments = createAgentPaymentRouteDeps(async () => dbStore.db as never, { enabled: () => true });
    const { app } = makeApp({ payments });

    const before = await request(app).get(`/api/seeker/agents/${GRANT}/payment-grant`);
    expect(before.status).toBe(200);
    expect(before.body).toEqual({
      settings: { scopes: [], allowPaidBalanceSpend: false, maxReferralsPerGrant: 0, allowedBands: [], allowedPlanIds: [] },
      spentReferrals: 2,
    });

    const enabled: AgentPaymentGrantSettings = {
      scopes: ["spend:referrals", "checkout:prepare"], allowPaidBalanceSpend: true,
      maxReferralsPerGrant: 4, allowedBands: ["mid"], allowedPlanIds: ["early_to_mid"],
    };
    expect(agentPaymentGrantSettingsSchema.safeParse(enabled).success).toBe(true);
    const saved = await request(app).post(`/api/seeker/agents/${GRANT}/payment-grant`).send({ settings: enabled });
    expect(saved.status).toBe(200);
    expect(saved.body).toEqual({ settings: enabled, spentReferrals: 2 });
    expect(dbStore.rows(seekerAgentGrants)[0]).toMatchObject({
      paymentScopes: ["spend:referrals", "checkout:prepare"], allowPaidBalanceSpend: true,
      maxReferralsPerGrant: 4, paidReferralsSpent: 2, allowedBands: ["mid"], allowedPlanIds: ["early_to_mid"],
    });

    const off: AgentPaymentGrantSettings = { scopes: [], allowPaidBalanceSpend: false, maxReferralsPerGrant: 0, allowedBands: [], allowedPlanIds: [] };
    const stopped = await request(app).post(`/api/seeker/agents/${GRANT}/payment-grant`).send({ settings: off });
    expect(stopped.status).toBe(200);
    expect(stopped.body).toEqual({ settings: off, spentReferrals: 2 });
    expect(dbStore.rows(seekerAgentGrants)[0]).toMatchObject({ paidReferralsSpent: 2, allowPaidBalanceSpend: false, maxReferralsPerGrant: 0 });
  });

  it("refuses a cap below the referrals already spent, and accepts one equal to it", async () => {
    resetDb({ grants: [grantRow({ paidReferralsSpent: 2 })] });
    const payments = createAgentPaymentRouteDeps(async () => dbStore.db as never, { enabled: () => true });
    const { app } = makeApp({ payments });

    const belowCap: AgentPaymentGrantSettings = {
      scopes: ["spend:referrals"], allowPaidBalanceSpend: true,
      maxReferralsPerGrant: 1, allowedBands: ["mid"], allowedPlanIds: [],
    };
    const refused = await request(app).post(`/api/seeker/agents/${GRANT}/payment-grant`).send({ settings: belowCap });
    expect(refused.status).toBe(400);
    expect(refused.body).toEqual({
      code: "invalid_settings",
      error: "You have already used 2 referrals from this cap. Choose 2 or more, or turn paid spending off.",
    });
    expect(dbStore.rows(seekerAgentGrants)[0]).toMatchObject({ allowPaidBalanceSpend: false, maxReferralsPerGrant: 0, paidReferralsSpent: 2 });

    const equalCap: AgentPaymentGrantSettings = { ...belowCap, maxReferralsPerGrant: 2 };
    const saved = await request(app).post(`/api/seeker/agents/${GRANT}/payment-grant`).send({ settings: equalCap });
    expect(saved.status).toBe(200);
    expect(saved.body).toEqual({ settings: equalCap, spentReferrals: 2 });
    expect(dbStore.rows(seekerAgentGrants)[0]).toMatchObject({ allowPaidBalanceSpend: true, maxReferralsPerGrant: 2, paidReferralsSpent: 2 });
  });

  it("refuses invalid or authority-widening settings before any write", async () => {
    const payments = createAgentPaymentRouteDeps(async () => dbStore.db as never, { enabled: () => true });
    const { app } = makeApp({ payments });
    const invalid = await request(app).post(`/api/seeker/agents/${GRANT}/payment-grant`).send({
      settings: { scopes: ["spend:referrals"], allowPaidBalanceSpend: true, maxReferralsPerGrant: 4, allowedBands: ["mid"], allowedPlanIds: [], userId: USER },
    });
    expect(invalid.status).toBe(400);
    const missing = await request(app).post(`/api/seeker/agents/${GRANT}/payment-grant`).send({ settings: { scopes: [] } });
    expect(missing.status).toBe(400);
    expect(dbStore.rows(seekerAgentGrants)[0]).toMatchObject({ paymentScopes: null, allowPaidBalanceSpend: false, maxReferralsPerGrant: 0 });
  });

  it("keeps another account's grant invisible and answers 404 while the feature switch is off", async () => {
    const payments = createAgentPaymentRouteDeps(async () => dbStore.db as never, { enabled: () => true });
    const other = makeApp({ payments, userId: 99 });
    expect((await request(other.app).get(`/api/seeker/agents/${GRANT}/payment-grant`)).status).toBe(404);
    expect((await request(other.app).post(`/api/seeker/agents/${GRANT}/payment-grant`).send({
      settings: { scopes: [], allowPaidBalanceSpend: false, maxReferralsPerGrant: 0, allowedBands: [], allowedPlanIds: [] },
    })).status).toBe(404);

    const off = createAgentPaymentRouteDeps(async () => dbStore.db as never, { enabled: () => false });
    const { app } = makeApp({ payments: off });
    expect((await request(app).get(`/api/seeker/agents/${GRANT}/payment-grant`)).status).toBe(404);
    expect((await request(app).post(`/api/seeker/agents/${GRANT}/payment-grant`).send({ settings: {} })).status).toBe(404);
  });
});

// ---------------------------------------------------------------------------
// FOR UPDATE grant-budget spend enforcement
// ---------------------------------------------------------------------------

const admit = (over: Partial<Parameters<typeof admitAgentPaidSpendTx>[1]> = {}) => admitAgentPaidSpendTx(dbStore.db as never, {
  userId: USER, grantId: GRANT, draftId: 31, idempotencyKey: UUID_A, acceptedCost: PURCHASED_MID,
  approvalId: 21, actor: "seeker", parentConsent: "send", nowMs: NOW.getTime(), ...over,
});

describe("FOR UPDATE grant-budget spend enforcement", () => {
  it("admits once, counts the unit and replays the same idempotency key without spending twice", async () => {
    resetDb({ grants: [spendGrant({ maxReferralsPerGrant: 2 })] });
    const first = await admit();
    expect(first).toMatchObject({ status: "admitted", units: 1, band: "mid", replay: false, approvalId: 21, draftId: 31 });
    expect(dbStore.rows(seekerAgentGrants)[0]?.paidReferralsSpent).toBe(1);
    expect(dbStore.rows(agentReferralSpends)).toHaveLength(1);
    expect(dbStore.rows(agentReferralSpends)[0]).toMatchObject({
      userId: USER, grantId: GRANT, draftId: 31, idempotencyKey: UUID_A, band: "mid", units: 1, status: "admitted",
      bodyHash: agentSpendBodyHash({ draftId: 31, acceptedCost: PURCHASED_MID }),
    });

    const replay = await admit();
    expect(replay).toMatchObject({ id: first.id, replay: true, status: "admitted" });
    expect(dbStore.rows(seekerAgentGrants)[0]?.paidReferralsSpent).toBe(1);
    expect(dbStore.rows(agentReferralSpends)).toHaveLength(1);
  });

  it("refuses the same key with a different body and never treats it as a replay", async () => {
    resetDb({ grants: [spendGrant()] });
    await admit();
    const changed = { units: 1, band: "mid", source: [{ bucket: "free" as const, units: 1 as const, cycleKey: "cycle:2026-12" }] };
    await expect(admit({ acceptedCost: changed })).rejects.toMatchObject({ code: "idempotency_conflict", status: 409 });
    expect(dbStore.rows(seekerAgentGrants)[0]?.paidReferralsSpent).toBe(1);
    expect(dbStore.rows(agentReferralSpends)).toHaveLength(1);
  });

  it("enforces the lifetime cap across keys and releases a failed reservation once", async () => {
    resetDb({ grants: [spendGrant({ maxReferralsPerGrant: 1 })] });
    const first = await admit({ idempotencyKey: UUID_A });
    expect(dbStore.rows(seekerAgentGrants)[0]?.paidReferralsSpent).toBe(1);
    await expect(admit({ idempotencyKey: UUID_B })).rejects.toMatchObject({ code: "budget_exhausted", status: 409 });
    expect(dbStore.rows(agentReferralSpends)).toHaveLength(1);

    await failAgentPaidSpend(dbStore.db as never, first.id, "provider failed");
    expect(dbStore.rows(seekerAgentGrants)[0]?.paidReferralsSpent).toBe(0);
    expect(dbStore.rows(agentReferralSpends)[0]).toMatchObject({ status: "failed", failureReason: "provider failed" });
    await failAgentPaidSpend(dbStore.db as never, first.id, "again");
    expect(dbStore.rows(seekerAgentGrants)[0]?.paidReferralsSpent).toBe(0);

    const retried = await admit({ idempotencyKey: UUID_A });
    expect(retried).toMatchObject({ id: first.id, replay: false, status: "admitted" });
    expect(dbStore.rows(seekerAgentGrants)[0]?.paidReferralsSpent).toBe(1);
    expect(dbStore.rows(agentReferralSpends)).toHaveLength(1);
  });

  it("marks an executed spend with its request id and keeps the counter", async () => {
    resetDb({ grants: [spendGrant()] });
    const admitted = await admit();
    await completeAgentPaidSpend(dbStore.db as never, admitted.id, 501);
    expect(dbStore.rows(agentReferralSpends)[0]).toMatchObject({ status: "executed", requestId: 501 });
    expect(dbStore.rows(seekerAgentGrants)[0]?.paidReferralsSpent).toBe(1);
    expect((await admit()).replay).toBe(true);
    expect(dbStore.rows(agentReferralSpends)[0]).toMatchObject({ status: "executed", requestId: 501 });
  });

  it("admits a zero-cost waiting quote without inventing a debit", async () => {
    resetDb({ grants: [spendGrant()] });
    const waiting = await admit({ acceptedCost: { units: 0, band: "mid", source: [] } });
    expect(waiting).toMatchObject({ units: 0, status: "admitted" });
    expect(dbStore.rows(seekerAgentGrants)[0]?.paidReferralsSpent).toBe(0);
  });

  it.each([
    ["paid consent missing", spendGrant({ allowPaidBalanceSpend: false, maxReferralsPerGrant: 0 }), "payment_scope"],
    ["spend scope missing", spendGrant({ paymentScopes: ["checkout:prepare"] }), "payment_scope"],
    ["band not allowed", spendGrant({ allowedBands: ["early"] }), "band_not_allowed"],
    ["grant revoked", spendGrant({ revokedAt: NOW }), "grant_unavailable"],
    ["grant expired", spendGrant({ expiresAt: NOW }), "grant_unavailable"],
    ["send scope missing", spendGrant({ canSend: false }), "grant_unavailable"],
  ])("refuses %s before any spend row or counter", async (_label, grant, code) => {
    resetDb({ grants: [grant] });
    await expect(admit()).rejects.toMatchObject({ code, status: 403 });
    expect(dbStore.rows(seekerAgentGrants)[0]?.paidReferralsSpent).toBe(0);
    expect(dbStore.rows(agentReferralSpends)).toHaveLength(0);
  });

  it("rechecks pause-all and auto-send consent on every execution", async () => {
    resetDb({ grants: [spendGrant({ autoSend: true })], controls: [full(seekerAgentControls, { id: 1, userId: USER, pausedAt: NOW })] });
    await expect(admit()).rejects.toMatchObject({ code: "grant_unavailable", status: 403 });
    resetDb({ grants: [spendGrant({ autoSend: false })] });
    await expect(admit({ actor: "agent_auto" })).rejects.toMatchObject({ code: "grant_unavailable", status: 403 });
    expect(dbStore.rows(seekerAgentGrants)[0]?.paidReferralsSpent).toBe(0);
  });

  it("derives UUID-shaped approval idempotency keys and draft ids safely", () => {
    const key = agentSpendIdempotencyKeyForApproval(21);
    expect(key).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-8[0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(agentSpendIdempotencyKeyForApproval(21)).toBe(key);
    expect(agentSpendIdempotencyKeyForApproval(22)).not.toBe(key);
  });
});

describe("deferred first-visibility recheck", () => {
  const waitingSpend = (over: Row = {}): Row => full(agentReferralSpends, {
    id: 1, userId: USER, grantId: GRANT, draftId: 31, idempotencyKey: UUID_A, bodyHash: "b".repeat(64),
    acceptedCost: { units: 0, band: "mid", source: [] }, band: "mid", units: 0, status: "admitted",
    approvalId: 21, requestId: 777, failureReason: null, createdAt: NOW, updatedAt: NOW, ...over,
  });
  const resetWaiting = (grant: Row, approval: Row = approvalRow({ status: "approved", decidedAt: NOW })) => {
    resetDb({ grants: [grant], approvals: [approval] });
    dbStore.reset([
      [users, [full(users, { id: USER, name: "Asha Rao", email: "asha@example.test" })]],
      [seekerAgentGrants, [grant]],
      [seekerAgentControls, []],
      [assistantApprovals, [approval]],
      [agentCheckoutProposals, []],
      [agentReferralSpends, [waitingSpend()]],
    ]);
  };

  it("rechecks consent and counts the unit only when the waiting request becomes visible", async () => {
    resetWaiting(spendGrant({ maxReferralsPerGrant: 1 }));
    const gate = await authorizeDeferredAgentPaidSpendTx(dbStore.db as never, { requestId: 777, nowMs: NOW.getTime() });
    expect(gate).toMatchObject({ tracked: true, allowed: true, spendId: 1 });
    expect(dbStore.rows(seekerAgentGrants)[0]?.paidReferralsSpent).toBe(0);
    await completeDeferredAgentPaidSpendTx(dbStore.db as never, { spendId: 1, acceptedCost: PURCHASED_MID });
    expect(dbStore.rows(seekerAgentGrants)[0]?.paidReferralsSpent).toBe(1);
    expect(dbStore.rows(agentReferralSpends)[0]).toMatchObject({ status: "executed", units: 1, band: "mid", acceptedCost: PURCHASED_MID });
  });

  it("leaves ordinary waiting requests untracked", async () => {
    resetDb();
    expect(await authorizeDeferredAgentPaidSpendTx(dbStore.db as never, { requestId: 777, nowMs: NOW.getTime() })).toEqual({ tracked: false });
  });

  it.each([
    ["paused", spendGrant(), undefined, "paused", [full(seekerAgentControls, { id: 1, userId: USER, pausedAt: NOW })]],
    ["revoked", spendGrant({ revokedAt: NOW }), undefined, "grant_revoked", []],
    ["expired", spendGrant({ expiresAt: NOW }), undefined, "grant_expired", []],
    ["consent removed", spendGrant({ allowPaidBalanceSpend: false, maxReferralsPerGrant: 0 }), undefined, "payment_consent_off", []],
    ["band changed", spendGrant({ allowedBands: ["early"] }), undefined, "band_not_allowed", []],
    ["cap reached", spendGrant({ maxReferralsPerGrant: 1, paidReferralsSpent: 1 }), undefined, "budget_exhausted", []],
    ["auto-send off", spendGrant({ autoSend: false }), approvalRow({ status: "approved", decidedBy: "agent_auto" }), "auto_send_off", []],
  ])("refuses delivery without charging when %s", async (_label, grant, approval, reason, controls) => {
    resetWaiting(grant, approval);
    if (controls.length) {
      dbStore.reset([
        [users, [full(users, { id: USER, name: "Asha Rao", email: "asha@example.test" })]],
        [seekerAgentGrants, [grant]],
        [seekerAgentControls, controls],
        [assistantApprovals, [approvalRow({ status: "approved", decidedAt: NOW })]],
        [agentCheckoutProposals, []],
        [agentReferralSpends, [waitingSpend()]],
      ]);
    }
    const gate = await authorizeDeferredAgentPaidSpendTx(dbStore.db as never, { requestId: 777, nowMs: NOW.getTime() });
    expect(gate).toMatchObject({ tracked: true, allowed: false, reason });
    expect(dbStore.rows(seekerAgentGrants)[0]?.paidReferralsSpent).toBe((grant as { paidReferralsSpent?: number }).paidReferralsSpent ?? 0);
    expect(dbStore.rows(agentReferralSpends)[0]?.status).toBe("admitted");
  });

  it("attaches the waiting request without charging it", async () => {
    resetWaiting(spendGrant());
    dbStore.reset([
      [users, [full(users, { id: USER, name: "Asha Rao", email: "asha@example.test" })]],
      [seekerAgentGrants, [spendGrant()]],
      [seekerAgentControls, []],
      [assistantApprovals, []],
      [agentCheckoutProposals, []],
      [agentReferralSpends, [waitingSpend({ requestId: null })]],
    ]);
    await attachAgentPaidSpendRequest(dbStore.db as never, 1, 888);
    expect(dbStore.rows(agentReferralSpends)[0]).toMatchObject({ status: "admitted", units: 0, requestId: 888 });
    expect(dbStore.rows(seekerAgentGrants)[0]?.paidReferralsSpent).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// Hosted checkout-intent preparation
// ---------------------------------------------------------------------------

const PRICES = new Map<string, ProviderItemPrice>();
for (const planId of PLAN_FAMILY_IDS) {
  for (const currency of ["INR", "USD"] as const) {
    const price = bandedPlanCatalogPrice(planId, currency);
    PRICES.set(price.itemPriceId, { id: price.itemPriceId, status: "active", currency_code: price.currency, price: price.amount, item_type: "plan", period_unit: "month", period: 1 });
  }
}
for (const level of REFERRAL_LEVELS) {
  for (const currency of ["INR", "USD"] as const) {
    const price = bandedReferralCatalogPrice(level, currency);
    PRICES.set(price.itemPriceId, { id: price.itemPriceId, status: "active", currency_code: price.currency, price: price.amount, item_type: "charge" });
  }
}

function fakeCheckout(options: { membership?: BandedMembership; salesEnabled?: boolean } = {}) {
  const calls = {
    planPages: [] as Array<{ checkoutIntentId?: string; idempotencyKey?: string; itemPriceId?: string; billingCountry?: string }>,
    referralPages: [] as Array<{ checkoutIntentId?: string; idempotencyKey?: string; lines?: Array<{ itemPriceId: string; quantity: number }> }>,
    subscriptionIntents: [] as Array<Record<string, unknown>>,
  };
  const deps: BandedCheckoutDeps = {
    salesEnabled: () => options.salesEnabled ?? true,
    lookupItemPrice: async (_credentials, itemPriceId) => PRICES.get(itemPriceId) ?? null,
    membership: async () => options.membership ?? { bandedPlan: null, activeSubscription: false },
    reserveFoundingPlace: async () => ({ status: "reserved" }),
    releaseFoundingPlace: async () => ({ released: true }),
    foundingPlacesLeft: async () => ({ early_to_mid: 10, mid_to_senior: 10, senior_to_executive: 10 }),
    persistCheckoutIntent: async () => ({ isReplay: false }),
    bindHostedPage: async () => undefined,
    createPlanPage: async (_credentials, input) => {
      calls.planPages.push(input);
      return { hostedPageId: "page-plan-1", checkoutUrl: "https://example-test.chargebee.com/pages/v3/page-plan-1/checkout" };
    },
    createReferralPage: async (_credentials, input) => {
      calls.referralPages.push(input);
      return { hostedPageId: "page-ref-1", checkoutUrl: "https://example-test.chargebee.com/pages/v3/page-ref-1/checkout" };
    },
  };
  const runtime: AgentCheckoutRuntime = {
    checkout: deps,
    runtime: () => ({ environment: "test", site: "test-chargebee", apiKey: "test-key" }),
    createSubscriptionIntent: async input => { calls.subscriptionIntents.push(input as unknown as Record<string, unknown>); },
  };
  return { runtime, calls, deps };
}

function checkoutApp(options: { enabled?: boolean; checkout?: ReturnType<typeof fakeCheckout>; grant?: Row } = {}) {
  const checkout = options.checkout ?? fakeCheckout();
  const payments = createAgentPaymentRouteDeps(async () => dbStore.db as never, {
    enabled: () => options.enabled ?? true,
    checkout: () => checkout.runtime,
  });
  const { app } = makeApp({ payments, grant: () => (options.grant ?? dbStore.rows(seekerAgentGrants)[0] ?? grantRow()) as never });
  return { app, checkout };
}

const planIntent = { kind: "plan", planId: "early_to_mid", billingCountry: "INTL", idempotencyKey: UUID_A };

describe("POST /api/agent/v1/checkout-intent", () => {
  it("prepares a plan hosted checkout through the existing banded path and replays it exactly", async () => {
    resetDb({ grants: [checkoutGrant()] });
    const { app, checkout } = checkoutApp();
    const response = await request(app).post("/api/agent/v1/checkout-intent").set("Authorization", `Bearer ${KEY}`).send(planIntent);
    expect(response.status).toBe(200);
    const result = response.body as AgentCheckoutIntentResult;
    expect(result).toEqual({
      status: "awaiting_human_checkout",
      approvalId: expect.any(Number),
      hostedPageId: "page-plan-1",
      checkoutUrl: "https://example-test.chargebee.com/pages/v3/page-plan-1/checkout",
    });
    expect(checkout.calls.planPages).toHaveLength(1);
    expect(checkout.calls.planPages[0]).toMatchObject({ itemPriceId: "skipwait_early_to_mid_monthly-USD", billingCountry: "INTL" });
    expect(checkout.calls.subscriptionIntents).toHaveLength(1);
    expect(checkout.calls.subscriptionIntents[0]).toMatchObject({ plan: "early_to_mid", currency: "USD", userId: USER, role: "job_seeker" });

    const proposal = dbStore.rows(agentCheckoutProposals)[0];
    expect(proposal).toMatchObject({
      userId: USER, grantId: GRANT, idempotencyKey: UUID_A, approvalId: result.approvalId,
      site: "test", kind: "plan", planId: "early_to_mid", billingRoute: "INTL", currency: "USD",
      expectedTotal: bandedPlanCatalogPrice("early_to_mid", "USD").amount,
      hostedPageId: "page-plan-1", checkoutUrl: "https://example-test.chargebee.com/pages/v3/page-plan-1/checkout",
      status: "awaiting_human_checkout", failureReason: null,
    });
    expect(dbStore.rows(assistantApprovals)[0]).toMatchObject({
      id: result.approvalId, userId: USER, grantId: GRANT, kind: "checkout_prepare", status: "pending",
      provider: "agent", creditCount: null, targetRoleUrl: null, idempotencyKey: `agent-checkout-${UUID_A}`,
    });

    const replay = await request(app).post("/api/agent/v1/checkout-intent").set("Authorization", `Bearer ${KEY}`).send(planIntent);
    expect(replay.status).toBe(200);
    expect(replay.body).toEqual(result);
    expect(checkout.calls.planPages).toHaveLength(1);
    expect(dbStore.rows(agentCheckoutProposals)).toHaveLength(1);
    expect(dbStore.rows(assistantApprovals)).toHaveLength(1);
  });

  it("refuses a reused key with a different cart, a disallowed plan, band, missing scope or paused grant", async () => {
    resetDb({ grants: [checkoutGrant()] });
    const { app, checkout } = checkoutApp();
    const first = await request(app).post("/api/agent/v1/checkout-intent").set("Authorization", `Bearer ${KEY}`).send(planIntent);
    expect(first.status).toBe(200);
    const conflict = await request(app).post("/api/agent/v1/checkout-intent").set("Authorization", `Bearer ${KEY}`).send({ ...planIntent, billingCountry: "IN" });
    expect(conflict.status).toBe(409);
    expect(conflict.body.code).toBe("idempotency_conflict");
    expect(checkout.calls.planPages).toHaveLength(1);

    resetDb({ grants: [checkoutGrant({ allowedPlanIds: ["mid_to_senior"] })] });
    const planDenied = await request(app).post("/api/agent/v1/checkout-intent").set("Authorization", `Bearer ${KEY}`).send({ ...planIntent, idempotencyKey: UUID_B });
    expect(planDenied.status).toBe(403);
    expect(planDenied.body.code).toBe("plan_not_allowed");

    resetDb({ grants: [checkoutGrant({ paymentScopes: [], allowPaidBalanceSpend: false, allowedBands: [], allowedPlanIds: [] })] });
    const scopeDenied = await request(app).post("/api/agent/v1/checkout-intent").set("Authorization", `Bearer ${KEY}`).send({ ...planIntent, idempotencyKey: UUID_B });
    expect(scopeDenied.status).toBe(403);
    expect(scopeDenied.body.code).toBe("payment_scope");

    resetDb({ grants: [checkoutGrant()], controls: [full(seekerAgentControls, { id: 1, userId: USER, pausedAt: NOW })] });
    const paused = await request(app).post("/api/agent/v1/checkout-intent").set("Authorization", `Bearer ${KEY}`).send({ ...planIntent, idempotencyKey: UUID_B });
    expect(paused.status).toBe(403);
  });

  it("prepares in-band extra referrals with the existing cart quote and limits", async () => {
    resetDb({ grants: [checkoutGrant({ allowedBands: ["mid"] })] });
    const checkout = fakeCheckout({ membership: { bandedPlan: "mid_to_senior", activeSubscription: true } });
    const { app } = checkoutApp({ checkout });
    const items = [{ level: "mid", quantity: 2 }];
    const response = await request(app).post("/api/agent/v1/checkout-intent").set("Authorization", `Bearer ${KEY}`)
      .send({ kind: "referrals", items, billingCountry: "IN", idempotencyKey: UUID_A });
    expect(response.status).toBe(200);
    expect(response.body.status).toBe("awaiting_human_checkout");
    expect(checkout.calls.referralPages).toHaveLength(1);
    expect(checkout.calls.referralPages[0]?.lines).toEqual([{ itemPriceId: "skipwait_referral_mid-INR", quantity: 2 }]);
    expect(dbStore.rows(agentCheckoutProposals)[0]).toMatchObject({
      kind: "referral", planId: null, billingRoute: "IN", currency: "INR",
      expectedTotal: bandedReferralQuote(items, "INR").total, status: "awaiting_human_checkout",
    });

    const denied = await request(app).post("/api/agent/v1/checkout-intent").set("Authorization", `Bearer ${KEY}`)
      .send({ kind: "referrals", items: [{ level: "senior", quantity: 1 }], billingCountry: "IN", idempotencyKey: UUID_B });
    expect(denied.status).toBe(403);
    expect(denied.body.code).toBe("band_not_allowed");
  });

  it("surfaces a checkout refusal as failed and recovers on the same key once checkout is available", async () => {
    resetDb({ grants: [checkoutGrant()] });
    const offCheckout = fakeCheckout({ salesEnabled: false });
    const { app } = checkoutApp({ checkout: offCheckout });
    const refused = await request(app).post("/api/agent/v1/checkout-intent").set("Authorization", `Bearer ${KEY}`).send(planIntent);
    expect(refused.status).toBe(409);
    expect(refused.body).toMatchObject({ code: "not_on_sale" });
    expect(dbStore.rows(agentCheckoutProposals)[0]).toMatchObject({ status: "failed", failureReason: "not_on_sale" });
    expect(dbStore.rows(assistantApprovals)[0]?.status).toBe("declined");

    const onCheckout = fakeCheckout();
    const recovered = checkoutApp({ checkout: onCheckout });
    const result = await request(recovered.app).post("/api/agent/v1/checkout-intent").set("Authorization", `Bearer ${KEY}`).send(planIntent);
    expect(result.status).toBe(200);
    expect(result.body.status).toBe("awaiting_human_checkout");
    expect(dbStore.rows(agentCheckoutProposals)).toHaveLength(1);
    expect(dbStore.rows(agentCheckoutProposals)[0]).toMatchObject({ status: "awaiting_human_checkout", failureReason: null });
    expect(dbStore.rows(assistantApprovals)[0]?.status).toBe("pending");
  });

  it("answers 404 while the agent or payment switch is off, and 400 for unknown fields", async () => {
    resetDb({ grants: [checkoutGrant()] });
    const off = checkoutApp({ enabled: false });
    expect((await request(off.app).post("/api/agent/v1/checkout-intent").set("Authorization", `Bearer ${KEY}`).send(planIntent)).status).toBe(404);

    const checkout = fakeCheckout();
    const payments = createAgentPaymentRouteDeps(async () => dbStore.db as never, { enabled: () => true, checkout: () => checkout.runtime });
    const { app } = makeApp({ payments, enabled: false });
    expect((await request(app).post("/api/agent/v1/checkout-intent").set("Authorization", `Bearer ${KEY}`).send(planIntent)).status).toBe(404);

    const on = checkoutApp();
    const extra = await request(on.app).post("/api/agent/v1/checkout-intent").set("Authorization", `Bearer ${KEY}`).send({ ...planIntent, amount: 1 });
    expect(extra.status).toBe(400);
    const badUrlResult = { status: "awaiting_human_checkout", approvalId: 1, hostedPageId: "p", checkoutUrl: "https://evil.test/checkout" };
    expect(agentCheckoutIntentResultSchema.safeParse(badUrlResult).success).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Approval-path enforcement (SKIPPY-6 / SKIPPY-7)
// ---------------------------------------------------------------------------

function approvalDeps(over: Partial<AgentSendApprovalDeps> & { created: Array<{ userId: number; input: Record<string, unknown> }> }): AgentSendApprovalDeps {
  return {
    getDb: async () => dbStore.db as never,
    quoteCost: () => ({ level: 5, cost: 1 }),
    createRequest: async (userId, input) => { over.created.push({ userId, input: input as unknown as Record<string, unknown> }); return { requestId: 501 } as never; },
    listCompanies: async () => ({ companies: [{ slug: "wipro", name: "Wipro", domains: ["wipro.com"] }] }) as never,
    listResumes: async () => [{ id: 41, fileName: "cv.pdf", createdAt: NOW }] as never,
    decidePlain: async (_userId, approvalId, decision) => ({ id: approvalId, status: decision === "approved" ? "approved" as const : "declined" as const }),
    now: () => NOW.getTime(),
    agentPaymentsEnabled: () => true,
    quotePaidSpend: async () => PURCHASED_MID,
    ...over,
  };
}

describe("approval-path paid spend enforcement", () => {
  it("reserves and completes the grant budget with the fresh accepted cost passed to the spend", async () => {
    resetDb({ grants: [spendGrant({ maxReferralsPerGrant: 2 })], approvals: [approvalRow()] });
    const created: Array<{ userId: number; input: Record<string, unknown> }> = [];
    const result = await decideAssistantApprovalWithAgentSend(USER, 21, "approved", { attachmentIds: [41] }, approvalDeps({ created }));
    expect(result).toMatchObject({ id: 21, status: "approved", requestId: 501 });
    expect(created[0]?.input.expectedCost).toEqual(PURCHASED_MID);
    expect(dbStore.rows(seekerAgentGrants)[0]?.paidReferralsSpent).toBe(1);
    expect(dbStore.rows(agentReferralSpends)[0]).toMatchObject({
      grantId: GRANT, approvalId: 21, draftId: 31, status: "executed", requestId: 501,
      idempotencyKey: agentSpendIdempotencyKeyForApproval(21),
    });
  });

  it("keeps a zero-cost waiting spend admitted for first-visibility recheck", async () => {
    resetDb({ grants: [spendGrant({ maxReferralsPerGrant: 1 })], approvals: [approvalRow()] });
    const created: Array<{ userId: number; input: Record<string, unknown> }> = [];
    const waitingCost = { units: 0 as const, band: "mid" as const, source: [] };
    const deps = approvalDeps({ created, quotePaidSpend: async () => waitingCost });
    const result = await decideAssistantApprovalWithAgentSend(USER, 21, "approved", { attachmentIds: [41] }, deps);
    expect(result).toMatchObject({ id: 21, status: "approved", requestId: 501 });
    expect(created[0]?.input.expectedCost).toEqual(waitingCost);
    expect(dbStore.rows(seekerAgentGrants)[0]?.paidReferralsSpent).toBe(0);
    expect(dbStore.rows(agentReferralSpends)[0]).toMatchObject({ status: "admitted", units: 0, requestId: 501 });
  });

  it("refuses when the cap is spent, leaving the approval pending and sending nothing", async () => {
    resetDb({ grants: [spendGrant({ maxReferralsPerGrant: 1, paidReferralsSpent: 1 })], approvals: [approvalRow()] });
    const created: Array<{ userId: number; input: Record<string, unknown> }> = [];
    await expect(decideAssistantApprovalWithAgentSend(USER, 21, "approved", { attachmentIds: [41] }, approvalDeps({ created }))).rejects.toMatchObject({ code: "payment" });
    expect(created).toHaveLength(0);
    expect(dbStore.rows(assistantApprovals)[0]?.status).toBe("pending");
    expect(dbStore.rows(agentReferralSpends)).toHaveLength(0);
  });

  it("releases the reserved unit and returns 409 cost_changed on a changed allocation", async () => {
    resetDb({ grants: [spendGrant({ maxReferralsPerGrant: 1 })], approvals: [approvalRow()] });
    const created: Array<{ userId: number; input: Record<string, unknown> }> = [];
    const deps = approvalDeps({
      created,
      createRequest: async () => { throw new AskPriceChangedError({ units: 1, band: "mid", source: [{ bucket: "free", units: 1, cycleKey: "cycle:2026-12" }] }); },
    });
    await expect(decideAssistantApprovalWithAgentSend(USER, 21, "approved", { attachmentIds: [41] }, deps)).rejects.toMatchObject({ code: "cost_changed" });
    expect(dbStore.rows(seekerAgentGrants)[0]?.paidReferralsSpent).toBe(0);
    expect(dbStore.rows(agentReferralSpends)[0]).toMatchObject({ status: "failed" });
    expect(dbStore.rows(assistantApprovals)[0]?.status).toBe("pending");
  });

  it("routes checkout_prepare approvals through the plain decide path without sending", async () => {
    resetDb({ grants: [checkoutGrant()], approvals: [approvalRow({ id: 22, kind: "checkout_prepare", targetRoleUrl: null, creditCount: null })] });
    const created: Array<{ userId: number; input: Record<string, unknown> }> = [];
    let plainCalled = false;
    const deps = approvalDeps({ created, decidePlain: async (_userId, approvalId, decision) => { plainCalled = true; return { id: approvalId, status: decision === "approved" ? "approved" as const : "declined" as const }; } });
    const result = await decideAssistantApprovalWithAgentSend(USER, 22, "approved", {}, deps);
    expect(result).toMatchObject({ id: 22, status: "approved" });
    expect(plainCalled).toBe(true);
    expect(created).toHaveLength(0);
  });
});
