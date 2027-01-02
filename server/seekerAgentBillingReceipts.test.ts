// AGENT-ACT-billing-receipts (D-443 (2), D-1200): an agent acting for a seeker reads the grant
// owner's own settled payment receipts through the same owner-scoped store the person's
// GET /api/billing/receipts?role=job_seeker route calls. Read-only, any live grant, fixed to the
// grant owner and job_seeker: never another account's receipt, never a referrer receipt, never a
// pending/requires_review/rejected row. Buying, checkout and refunds stay person-only (D-141).
import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  AGENT_ERROR,
  AGENT_HOURLY_CALL_CAP,
  agentBillingReceiptSchema,
  agentBillingReceiptsResponseSchema,
  type AgentBillingReceipt,
} from "../shared/seekerAgents";
import * as db from "./db";
import { createSeekerAgentSourceDeps } from "./seekerAgentDeps";
import {
  registerSeekerAgentRoutes, resetAgentCallWindowsForTest,
  type GrantRow, type SeekerAgentRouteDeps, type SeekerAgentStore,
} from "./seekerAgentRoutes";

const NOW = new Date("2026-12-20T09:00:00.000Z");
const HOUR = 60 * 60 * 1000;
const KEY = "swa_" + "d".repeat(64);
const AUDIT = { action: "agent.billing_receipts_read", userId: 7, grantId: 1, agentName: "receipts-bot" };

const grantFor = (overrides: Partial<GrantRow> = {}): GrantRow => ({
  id: 1, userId: 7, name: "receipts-bot", keyPrefix: "swa_rrrr", canLookup: true, canDraft: true, canSend: false, autoSend: false,
  maxCreditsPerAsk: 10, maxCreditsPerDay: 20, maxCreditsPerWeek: 50, maxAsksPerDay: 3,
  expiresAt: new Date(NOW.getTime() + HOUR), revokedAt: null, lastUsedAt: null, createdAt: NOW,
  ...overrides,
});

const RAW_RECEIPTS: Awaited<ReturnType<typeof db.listMyPaymentReceipts>> = [
  { id: 42, provider: "razorpay", amount: 89900, currency: "INR", tokenCount: 10, status: "credited", providerInvoiceId: "in_1abc", createdAt: new Date("2026-12-19T10:00:00.000Z") },
  { id: 38, provider: "chargebee", amount: 449, currency: "USD", tokenCount: 3, status: "refunded", providerInvoiceId: null, createdAt: new Date("2026-12-01T10:00:00.000Z") },
];
const EXPECTED_RECEIPTS: AgentBillingReceipt[] = [
  { id: 42, provider: "razorpay", amount: 89900, currency: "INR", tokenCount: 10, status: "credited", providerInvoiceId: "in_1abc", createdAt: "2026-12-19T10:00:00.000Z" },
  { id: 38, provider: "chargebee", amount: 449, currency: "USD", tokenCount: 3, status: "refunded", providerInvoiceId: null, createdAt: "2026-12-01T10:00:00.000Z" },
];

const unused = async (): Promise<never> => {
  throw new Error("Unexpected dependency call in billing receipt read");
};

function makeApp(options: {
  enabled?: boolean;
  grant?: GrantRow | undefined;
  paused?: boolean;
  billingReceipts?: SeekerAgentRouteDeps["billingReceipts"];
} = {}) {
  const enabled = vi.fn(() => options.enabled ?? true);
  const events: Parameters<SeekerAgentStore["recordEvent"]>[0][] = [];
  const list = vi.fn<NonNullable<SeekerAgentRouteDeps["billingReceipts"]>["list"]>().mockResolvedValue(RAW_RECEIPTS);
  const findGrantByKeyHash = vi.fn<SeekerAgentStore["findGrantByKeyHash"]>()
    .mockResolvedValue("grant" in options ? options.grant : grantFor());
  const isPaused = vi.fn(async () => options.paused ?? false);
  const touchLastUsed = vi.fn(async () => undefined);
  const store: SeekerAgentStore = {
    findGrantByKeyHash,
    isPaused,
    touchLastUsed,
    recordEvent: async input => { events.push(input); },
    createGrant: unused,
    listGrants: unused,
    getGrantForUser: unused,
    revokeGrant: unused,
    setAutoSend: unused,
    setPaused: unused,
    createDraft: unused,
    listDraftsByGrant: unused,
    getDraftForGrant: unused,
    createSendRequest: unused,
    sumDraftCreditsSince: unused,
    countDraftsSince: unused,
    listEvents: unused,
  };
  const resolveIdentity = vi.fn(async () => ({ account: { id: 42 } }));
  const app = express();
  app.use(express.json());
  registerSeekerAgentRoutes(app, {
    enabled,
    allowedUser: userId => userId === 7,
    resolveIdentity,
    store,
    listCompanies: unused,
    prices: unused,
    quoteCost: () => ({ level: 1, cost: 1 }),
    getCompanyDirectoryEntry: unused,
    listResumes: unused,
    listRequests: unused,
    notifySendRequest: unused,
    now: () => NOW.getTime(),
    billingReceipts: "billingReceipts" in options ? options.billingReceipts : { list },
  });
  return { app, enabled, events, list, findGrantByKeyHash, isPaused, touchLastUsed, resolveIdentity };
}

afterEach(() => {
  resetAgentCallWindowsForTest();
  vi.restoreAllMocks();
});

const auth = (req: request.Test) => req.set("Authorization", `Bearer ${KEY}`);
const receiptsRequest = (app: express.Express, query = "") => auth(request(app).get(`/api/agent/v1/billing/receipts${query}`));

async function expectUnavailable(h: ReturnType<typeof makeApp>) {
  const res = await receiptsRequest(h.app);
  expect(res.status).toBe(503);
  expect(res.headers["cache-control"]).toBe("private, no-store");
  expect(res.body).toEqual({ error: AGENT_ERROR.billingReceiptsUnavailable, code: "billing_receipts_unavailable"});
  expect(h.events).toStrictEqual([{ ...AUDIT, outcome: "failure" }]);
  expect(h.resolveIdentity).not.toHaveBeenCalled();
}

describe("shared agent billing-receipt schemas (D-443 (2), D-1200)", () => {
  it("accepts the whitelisted receipt view and rejects extra fields or malformed rows", () => {
    expect(agentBillingReceiptSchema.parse(EXPECTED_RECEIPTS[0])).toEqual(EXPECTED_RECEIPTS[0]);
    expect(agentBillingReceiptsResponseSchema.parse({ receipts: EXPECTED_RECEIPTS })).toEqual({ receipts: EXPECTED_RECEIPTS });
    expect(agentBillingReceiptSchema.safeParse({ ...EXPECTED_RECEIPTS[0], userId: 7 }).success).toBe(false);
    expect(agentBillingReceiptSchema.safeParse({ ...EXPECTED_RECEIPTS[0], id: 0 }).success).toBe(false);
    expect(agentBillingReceiptSchema.safeParse({ ...EXPECTED_RECEIPTS[0], provider: "" }).success).toBe(false);
    expect(agentBillingReceiptSchema.safeParse({ ...EXPECTED_RECEIPTS[0], amount: -1 }).success).toBe(false);
    expect(agentBillingReceiptSchema.safeParse({ ...EXPECTED_RECEIPTS[0], currency: "US" }).success).toBe(false);
    expect(agentBillingReceiptSchema.safeParse({ ...EXPECTED_RECEIPTS[0], tokenCount: -1 }).success).toBe(false);
    expect(agentBillingReceiptSchema.safeParse({ ...EXPECTED_RECEIPTS[0], status: "pending" }).success).toBe(false);
    expect(agentBillingReceiptSchema.safeParse({ ...EXPECTED_RECEIPTS[0], providerInvoiceId: "x".repeat(256) }).success).toBe(false);
    expect(agentBillingReceiptSchema.safeParse({ ...EXPECTED_RECEIPTS[0], createdAt: "2026-12-19" }).success).toBe(false);
    expect(agentBillingReceiptsResponseSchema.safeParse({ receipts: EXPECTED_RECEIPTS, extra: true }).success).toBe(false);
  });
});

describe("agent billing-receipts switch and dependency (D-443 (2), D-1200)", () => {
  it("answers 404 while the agent switch is off, before identity or store work", async () => {
    const off = makeApp({ enabled: false });
    const res = await receiptsRequest(off.app);
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: "Not found", code: "not_found"});
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(off.resolveIdentity).not.toHaveBeenCalled();
    expect(off.findGrantByKeyHash).not.toHaveBeenCalled();
    expect(off.isPaused).not.toHaveBeenCalled();
    expect(off.touchLastUsed).not.toHaveBeenCalled();
    expect(off.list).not.toHaveBeenCalled();
    expect(off.events).toEqual([]);
  });

  it("answers 503 with the plain fallback when the dep is not wired", async () => {
    await expectUnavailable(makeApp({ billingReceipts: undefined }));
  });

  it("does not mistake the shared store's no-database fallback for an empty list", async () => {
    const getDb = vi.spyOn(db, "getDb").mockResolvedValue(null);
    const sharedList = vi.spyOn(db, "listMyPaymentReceipts").mockResolvedValue([]);
    const { billingReceipts } = createSeekerAgentSourceDeps();
    await expectUnavailable(makeApp({ billingReceipts }));
    expect(getDb).toHaveBeenCalledTimes(1);
    expect(sharedList).not.toHaveBeenCalled();
  });

  it("answers 503 without exposing a store error or recording its details", async () => {
    const h = makeApp();
    h.list.mockRejectedValueOnce(new Error("Private receipt 42 for card 4111"));
    await expectUnavailable(h);
    expect(h.list).toHaveBeenCalledWith(7);
  });

  it("answers 503 without a partial list or audit details when a row has an invalid date", async () => {
    const h = makeApp();
    h.list.mockResolvedValueOnce([RAW_RECEIPTS[0], { ...RAW_RECEIPTS[1], createdAt: new Date(NaN) }]);
    await expectUnavailable(h);
  });
});

describe("GET /api/agent/v1/billing/receipts (D-443 (2), D-1200)", () => {
  it("lets any live grant read only its own job-seeker receipts with ISO dates and no-store", async () => {
    for (const grant of [
      grantFor({ canLookup: true, canDraft: false, canSend: false }),
      grantFor({ canLookup: false, canDraft: true, canSend: false }),
      grantFor({ canLookup: false, canDraft: false, canSend: true }),
    ]) {
      resetAgentCallWindowsForTest();
      const app = makeApp({ grant });
      const res = await receiptsRequest(app.app);
      expect(res.status).toBe(200);
      expect(res.headers["cache-control"]).toBe("private, no-store");
      expect(agentBillingReceiptsResponseSchema.parse(res.body)).toEqual({ receipts: EXPECTED_RECEIPTS });
      expect(app.list).toHaveBeenCalledTimes(1);
      expect(app.list).toHaveBeenCalledWith(7);
      expect(app.resolveIdentity).not.toHaveBeenCalled();
      expect(app.events).toStrictEqual([{ ...AUDIT, outcome: "success" }]);
      expect(JSON.stringify(app.events)).not.toMatch(/razorpay|chargebee|INR|USD|in_1abc|89900|449|42|38|credit|refunded|count/i);
    }
  });

  it("ignores a role query and never reads referrer receipts (job_seeker only)", async () => {
    const app = makeApp();
    for (const query of ["?role=referrer", "?role=job_seeker", "?role=referrer&limit=100"]) {
      const res = await receiptsRequest(app.app, query);
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ receipts: EXPECTED_RECEIPTS });
      expect(app.list).toHaveBeenLastCalledWith(7);
    }
    expect(app.list).toHaveBeenCalledTimes(3);
    expect(app.resolveIdentity).not.toHaveBeenCalled();
  });

  it("returns an empty list without falling back to the browser session when the grant owner has no receipts", async () => {
    const app = makeApp();
    app.list.mockResolvedValueOnce([]);
    const res = await receiptsRequest(app.app);
    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual({ receipts: [] });
    expect(app.list).toHaveBeenCalledTimes(1);
    expect(app.list).toHaveBeenCalledWith(7);
    expect(app.resolveIdentity).not.toHaveBeenCalled();
    expect(app.events).toStrictEqual([{ ...AUDIT, outcome: "success" }]);
  });

  it("has no write route: buying, checkout and refunds stay person-only (D-141)", async () => {
    const app = makeApp();
    for (const method of ["post", "put", "delete"] as const) {
      const res = await auth((request(app.app) as unknown as Record<typeof method, (url: string) => request.Test>)[method]("/api/agent/v1/billing/receipts"));
      expect(res.status).toBe(404);
    }
    expect(app.list).not.toHaveBeenCalled();
    expect(app.events).toEqual([]);
  });
});

describe("agent billing-receipts auth refusals (D-443 (2), D-1200)", () => {
  it("refuses missing, invalid, revoked, expired and paused grants as the existing routes do", async () => {
    const app = makeApp();
    expect((await request(app.app).get("/api/agent/v1/billing/receipts")).status).toBe(401);
    expect((await auth(request(app.app).get("/api/agent/v1/billing/receipts")).set("Authorization", "Bearer swa_" + "z".repeat(64))).status).toBe(401);
    expect(app.list).not.toHaveBeenCalled();
    expect(app.resolveIdentity).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const revoked = makeApp({ grant: grantFor({ revokedAt: NOW }) });
    expect((await receiptsRequest(revoked.app)).status).toBe(401);
    expect(revoked.list).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const expired = makeApp({ grant: grantFor({ expiresAt: new Date(NOW.getTime() - 1) }) });
    expect((await receiptsRequest(expired.app)).status).toBe(401);
    expect(expired.list).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const paused = makeApp({ paused: true });
    expect((await receiptsRequest(paused.app)).status).toBe(403);
    expect(paused.list).not.toHaveBeenCalled();
  });

  it("enforces the hourly cap on one grant", async () => {
    const capped = makeApp();
    for (let i = 0; i < AGENT_HOURLY_CALL_CAP; i += 1) {
      expect((await receiptsRequest(capped.app)).status).toBe(200);
    }
    const over = await receiptsRequest(capped.app);
    expect(over.status).toBe(429);
    expect(over.body).toEqual({ error: AGENT_ERROR.rateLimited, code: "rate_limited"});
    expect(capped.list).toHaveBeenCalledTimes(AGENT_HOURLY_CALL_CAP);
  });

  it("limits the route to 60 reads per minute across grants but always returns 404 when disabled", async () => {
    const h = makeApp();
    let nextId = 100;
    h.findGrantByKeyHash.mockImplementation(async () => grantFor({ id: nextId++ }));
    for (let i = 0; i < 60; i += 1) {
      expect((await receiptsRequest(h.app)).status).toBe(200);
    }
    const over = await receiptsRequest(h.app);
    expect(over.status).toBe(429);
    expect(over.body).toEqual({ error: AGENT_ERROR.rateLimited, code: "rate_limited"});
    expect(over.headers["retry-after"]).toBeDefined();
    expect(over.headers["cache-control"]).toBe("private, no-store");

    h.enabled.mockReturnValue(false);
    const off = await receiptsRequest(h.app);
    expect(off.status).toBe(404);
    expect(off.headers["cache-control"]).toBe("private, no-store");
    expect(h.findGrantByKeyHash).toHaveBeenCalledTimes(60);
    expect(h.list).toHaveBeenCalledTimes(60);
    expect(h.events).toHaveLength(60);
  });
});
