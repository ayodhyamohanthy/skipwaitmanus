// AGENT-ACT-subscription-cancel (D-443 (2), D-1097): an agent acting for a seeker can cancel the
// grant owner's own paid plan renewal through the same wallet store and Chargebee call the
// person's POST /api/chargebee/subscription-cancel route uses. Cancelling needs the `send` scope,
// acts only on the grant owner's own job_seeker wallet, answers the resulting state no-store and
// changes nothing on a retry or when the provider is unavailable.
import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AGENT_ERROR, AGENT_HOURLY_CALL_CAP, agentSubscriptionCancelResponseSchema } from "../shared/seekerAgents";
import {
  registerSeekerAgentRoutes, resetAgentCallWindowsForTest,
  type GrantRow, type SeekerAgentRouteDeps,
} from "./seekerAgentRoutes";

const NOW = new Date("2026-12-20T09:00:00.000Z");
const HOUR = 60 * 60 * 1000;
const KEY = "swa_" + "d".repeat(64);
const TERM_END = new Date("2027-01-31T00:00:00.000Z");
const NO_SUBSCRIPTION = "No active subscription was found for this account";
const UNAVAILABLE = AGENT_ERROR.subscriptionCancelUnavailable;

const ACTIVE_SUBSCRIPTION = { subscriptionId: "sub_123", status: "active", currentTermEnd: TERM_END };
const NON_RENEWING_SUBSCRIPTION = { subscriptionId: "sub_123", status: "non_renewing", currentTermEnd: TERM_END };
const CANCEL_RESULT = { status: "non_renewing", currentTermEnd: TERM_END };

const grantFor = (overrides: Partial<GrantRow> = {}): GrantRow => ({
  id: 1, userId: 7, name: "hunt-bot", keyPrefix: "swa_dddd", canLookup: true, canDraft: true, canSend: false, autoSend: false,
  maxCreditsPerAsk: 10, maxCreditsPerDay: 20, maxCreditsPerWeek: 50, maxAsksPerDay: 3,
  expiresAt: new Date(NOW.getTime() + HOUR), revokedAt: null, lastUsedAt: null, createdAt: NOW,
  ...overrides,
});

type Harness = {
  app: express.Express;
  events: Array<{ action: string; outcome: string; detail?: string | null; userId?: number; grantId?: number | null }>;
  get: ReturnType<typeof vi.fn>;
  cancel: ReturnType<typeof vi.fn>;
  markNonRenewing: ReturnType<typeof vi.fn>;
  findGrantByKeyHash: ReturnType<typeof vi.fn>;
};

function makeApp(options: {
  enabled?: boolean;
  grant?: GrantRow | undefined;
  paused?: boolean;
  subscriptionDep?: false;
  subscription?: typeof ACTIVE_SUBSCRIPTION | undefined;
  getError?: unknown;
  cancelResult?: { status: string; currentTermEnd?: Date };
  cancelError?: unknown;
  markError?: unknown;
} = {}): Harness {
  const events: Harness["events"] = [];
  const get = vi.fn(async (_userId: number) => {
    if (options.getError) throw options.getError;
    return "subscription" in options ? options.subscription : ACTIVE_SUBSCRIPTION;
  });
  const cancel = vi.fn(async (_subscriptionId: string) => {
    if (options.cancelError) throw options.cancelError;
    return options.cancelResult ?? CANCEL_RESULT;
  });
  const markNonRenewing = vi.fn(async (_userId: number, subscriptionId: string, currentTermEnd?: Date) => {
    if (options.markError) throw options.markError;
    return { subscriptionId, status: "non_renewing" as const, currentTermEnd };
  });
  const findGrantByKeyHash = vi.fn(async () => ("grant" in options ? options.grant : grantFor()));
  const store = {
    findGrantByKeyHash,
    touchLastUsed: async () => undefined,
    isPaused: async () => options.paused ?? false,
    recordEvent: async (input: Harness["events"][number]) => { events.push(input); },
  } as unknown as SeekerAgentRouteDeps["store"];
  const app = express();
  app.use(express.json());
  registerSeekerAgentRoutes(app, {
    enabled: () => options.enabled ?? true,
    allowedUser: userId => userId === 7,
    resolveIdentity: async () => ({ account: { id: 7 } }),
    store,
    listCompanies: async () => [],
    prices: async () => ({}) as never,
    quoteCost: () => ({ level: 1, cost: 1 }),
    getCompanyDirectoryEntry: async () => undefined,
    listResumes: async () => [],
    listRequests: async () => [],
    notifySendRequest: async () => undefined,
    now: () => NOW.getTime(),
    ...(options.subscriptionDep === false ? {} : {
      subscription: {
        get: get as unknown as NonNullable<SeekerAgentRouteDeps["subscription"]>["get"],
        cancel: cancel as unknown as NonNullable<SeekerAgentRouteDeps["subscription"]>["cancel"],
        markNonRenewing: markNonRenewing as unknown as NonNullable<SeekerAgentRouteDeps["subscription"]>["markNonRenewing"],
      },
    }),
  });
  return { app, events, get, cancel, markNonRenewing, findGrantByKeyHash };
}

afterEach(() => resetAgentCallWindowsForTest());

const auth = (req: request.Test) => req.set("Authorization", `Bearer ${KEY}`);
const cancelRequest = (app: express.Express) => auth(request(app).post("/api/agent/v1/subscription-cancel"));

describe("shared agent subscription-cancel schema (D-443 (2), D-1097)", () => {
  it("accepts the non-renewing state with an ISO term end or null and rejects extra fields", () => {
    expect(agentSubscriptionCancelResponseSchema.parse({ status: "non_renewing", currentTermEnd: "2027-01-31T00:00:00.000Z" }))
      .toEqual({ status: "non_renewing", currentTermEnd: "2027-01-31T00:00:00.000Z" });
    expect(agentSubscriptionCancelResponseSchema.parse({ status: "non_renewing", currentTermEnd: null }))
      .toEqual({ status: "non_renewing", currentTermEnd: null });
    expect(agentSubscriptionCancelResponseSchema.safeParse({ status: "non_renewing", currentTermEnd: null, subscriptionId: "sub_123" }).success).toBe(false);
    expect(agentSubscriptionCancelResponseSchema.safeParse({ status: "active", currentTermEnd: null }).success).toBe(false);
    expect(agentSubscriptionCancelResponseSchema.safeParse({ status: "non_renewing" }).success).toBe(false);
  });
});

describe("agent subscription cancel switches and unavailable store (D-443 (2), D-1097)", () => {
  it("answers 404 while the agent switch is off, before identity or store work", async () => {
    const off = makeApp({ enabled: false, grant: grantFor({ canSend: true }) });
    const res = await cancelRequest(off.app);
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: "Not found", code: "not_found"});
    expect(off.findGrantByKeyHash).not.toHaveBeenCalled();
    expect(off.get).not.toHaveBeenCalled();
    expect(off.cancel).not.toHaveBeenCalled();
  });

  it("answers 503 with the typed sentence when the dep is not wired and records a failure", async () => {
    const app = makeApp({ grant: grantFor({ canSend: true }), subscriptionDep: false });
    const res = await cancelRequest(app.app);
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ error: UNAVAILABLE, code: "subscription_cancel_unavailable"});
    expect(app.get).not.toHaveBeenCalled();
    expect(app.cancel).not.toHaveBeenCalled();
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.subscription_cancel", outcome: "failure" }));
  });
});

describe("POST /api/agent/v1/subscription-cancel (D-443 (2), D-1097)", () => {
  it("cancels the grant owner's own plan renewal with the send scope and answers the resulting state no-store", async () => {
    const app = makeApp({ grant: grantFor({ canSend: true }) });
    const res = await cancelRequest(app.app);
    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(agentSubscriptionCancelResponseSchema.parse(res.body)).toEqual({ status: "non_renewing", currentTermEnd: "2027-01-31T00:00:00.000Z" });
    expect(app.get).toHaveBeenCalledWith(7);
    expect(app.cancel).toHaveBeenCalledWith("sub_123");
    expect(app.markNonRenewing).toHaveBeenCalledWith(7, "sub_123", TERM_END);
    expect(app.events).toContainEqual(expect.objectContaining({
      action: "agent.subscription_cancel", outcome: "success", userId: 7, grantId: 1, detail: "non_renewing",
    }));
    expect(JSON.stringify(app.events)).not.toMatch(/sub_123|card|price|amount|chargebee/i);
  });

  it("answers null currentTermEnd when the provider returns no term end", async () => {
    const app = makeApp({ grant: grantFor({ canSend: true }), cancelResult: { status: "non_renewing", currentTermEnd: undefined } });
    const res = await cancelRequest(app.app);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: "non_renewing", currentTermEnd: null });
    expect(app.markNonRenewing).toHaveBeenCalledWith(7, "sub_123", undefined);
  });

  it("answers 200 with the current state and no provider call when the plan is already non-renewing", async () => {
    const app = makeApp({ grant: grantFor({ canSend: true }), subscription: NON_RENEWING_SUBSCRIPTION });
    const res = await cancelRequest(app.app);
    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual({ status: "non_renewing", currentTermEnd: "2027-01-31T00:00:00.000Z" });
    expect(app.cancel).not.toHaveBeenCalled();
    expect(app.markNonRenewing).not.toHaveBeenCalled();
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.subscription_cancel", outcome: "success", detail: "non_renewing" }));
  });

  it("answers 404 with the store's own sentence when there is no active subscription and never cancels", async () => {
    const app = makeApp({ grant: grantFor({ canSend: true }), subscription: undefined });
    const res = await cancelRequest(app.app);
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: NO_SUBSCRIPTION, code: "subscription_not_found"});
    expect(app.cancel).not.toHaveBeenCalled();
    expect(app.markNonRenewing).not.toHaveBeenCalled();
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.subscription_cancel", outcome: "denied" }));
  });

  it("answers 503 and changes nothing when the provider or the store fails", async () => {
    for (const options of [
      { cancelError: new Error("Chargebee cancellation failed (500)") },
      { getError: new Error("Database unavailable") },
      { markError: new Error("Subscription ownership could not be confirmed") },
    ]) {
      resetAgentCallWindowsForTest();
      const app = makeApp({ grant: grantFor({ canSend: true }), ...options });
      const res = await cancelRequest(app.app);
      expect(res.status).toBe(503);
      expect(res.body).toEqual({ error: UNAVAILABLE, code: "subscription_cancel_unavailable"});
      expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.subscription_cancel", outcome: "failure" }));
    }
  });
});

describe("agent subscription cancel scope refusals (D-443 (2), D-1097)", () => {
  it("refuses lookup-only and draft-only grants with 403 and never reads or cancels the plan", async () => {
    for (const grant of [
      grantFor({ canLookup: true, canDraft: false, canSend: false }),
      grantFor({ canLookup: false, canDraft: true, canSend: false }),
    ]) {
      resetAgentCallWindowsForTest();
      const app = makeApp({ grant });
      const res = await cancelRequest(app.app);
      expect(res.status).toBe(403);
      expect(res.body).toEqual({ error: AGENT_ERROR.subscriptionCancelScope, code: "subscription_cancel_scope"});
      expect(app.get).not.toHaveBeenCalled();
      expect(app.cancel).not.toHaveBeenCalled();
      expect(app.events).toContainEqual(expect.objectContaining({
        action: "agent.subscription_cancel", outcome: "denied", detail: AGENT_ERROR.subscriptionCancelScope,
      }));
    }
  });
});

describe("agent subscription cancel auth refusals (D-443 (2), D-1097)", () => {
  it("refuses a missing or invalid key with 401 and never touches the plan", async () => {
    const app = makeApp({ grant: grantFor({ canSend: true }) });
    const missing = await request(app.app).post("/api/agent/v1/subscription-cancel");
    expect(missing.status).toBe(401);
    expect(missing.body).toEqual({ error: AGENT_ERROR.badKey, code: "bad_key"});
    const unknown = makeApp({ grant: undefined });
    const invalid = await cancelRequest(unknown.app);
    expect(invalid.status).toBe(401);
    expect(invalid.body).toEqual({ error: AGENT_ERROR.badKey, code: "unknown_key"});
    expect(app.get).not.toHaveBeenCalled();
    expect(app.cancel).not.toHaveBeenCalled();
    expect(unknown.get).not.toHaveBeenCalled();
  });

  it("refuses revoked, expired, paused and over-cap grants as the existing routes do", async () => {
    const revoked = makeApp({ grant: grantFor({ revokedAt: NOW, canSend: true }) });
    expect((await cancelRequest(revoked.app)).status).toBe(401);
    expect(revoked.get).not.toHaveBeenCalled();
    expect(revoked.cancel).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const expired = makeApp({ grant: grantFor({ expiresAt: new Date(NOW.getTime() - 1), canSend: true }) });
    expect((await cancelRequest(expired.app)).status).toBe(401);
    expect(expired.get).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const paused = makeApp({ paused: true, grant: grantFor({ canSend: true }) });
    expect((await cancelRequest(paused.app)).status).toBe(403);
    expect(paused.get).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const capped = makeApp({ grant: grantFor({ canSend: true }), subscription: NON_RENEWING_SUBSCRIPTION });
    for (let i = 0; i < AGENT_HOURLY_CALL_CAP; i += 1) {
      expect((await cancelRequest(capped.app)).status).toBe(200);
    }
    const over = await cancelRequest(capped.app);
    expect(over.status).toBe(429);
    expect(over.body).toEqual({ error: AGENT_ERROR.rateLimited, code: "rate_limited"});
  });
});
