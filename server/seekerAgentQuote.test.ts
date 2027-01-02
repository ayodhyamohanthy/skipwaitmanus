// AGENT-ACT-quote (D-443 (2)): an agent acting for a seeker reads the same pre-send quote the
// person's ask form shows (GET /api/company-referrals/quote) through the grant surface: the
// banded allocation when banded sales is on, the legacy level/cost otherwise, always on the
// grant owner's own wallet. Read-only; sending and spending stay on the draft/send routes.
import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AGENT_ERROR, AGENT_HOURLY_CALL_CAP, agentAskQuoteResponseSchema, agentLegacyAskQuoteSchema } from "../shared/seekerAgents";
import { bandedAskQuoteSchema } from "../shared/acceptedAskCost";
import {
  AgentAskQuotePreviewError,
  registerSeekerAgentRoutes, resetAgentCallWindowsForTest,
  type GrantRow, type SeekerAgentRouteDeps,
} from "./seekerAgentRoutes";

const NOW = new Date("2026-12-22T09:00:00.000Z");
const HOUR = 60 * 60 * 1000;
const KEY = "swa_" + "a".repeat(64);
const TARGET_URL = "https://careers.acme.com/jobs/design";

const BANDED_QUOTE = {
  level: 3,
  cost: 1,
  totalAvailable: 2,
  shortfall: 0,
  coverageStatus: "covered" as const,
  acceptedCost: { units: 1, band: "mid" as const, source: [{ bucket: "included" as const, units: 1 as const, cycleKey: "2026-12" }] },
};
const LEGACY_QUOTE = { level: 3, cost: 1, totalAvailable: 2, shortfall: 0 };

const grantFor = (overrides: Partial<GrantRow> = {}): GrantRow => ({
  id: 1, userId: 7, name: "hunt-bot", keyPrefix: "swa_qqqq", canLookup: true, canDraft: true, canSend: false, autoSend: false,
  maxCreditsPerAsk: 10, maxCreditsPerDay: 20, maxCreditsPerWeek: 50, maxAsksPerDay: 3,
  expiresAt: new Date(NOW.getTime() + HOUR), revokedAt: null, lastUsedAt: null, createdAt: NOW,
  ...overrides,
});

type Harness = {
  app: express.Express;
  events: Array<{ action: string; outcome: string; detail?: string | null; userId?: number; grantId?: number | null }>;
  askQuote: ReturnType<typeof vi.fn>;
  findGrantByKeyHash: ReturnType<typeof vi.fn>;
};

function makeApp(options: {
  enabled?: boolean;
  grant?: GrantRow | undefined;
  paused?: boolean;
  askQuoteDep?: false;
  grantForCall?: () => GrantRow | undefined;
  quoteResult?: unknown;
  quoteError?: unknown;
} = {}): Harness {
  const events: Harness["events"] = [];
  const askQuote = vi.fn(async (_userId: number, _input: unknown) => {
    if (options.quoteError) throw options.quoteError;
    return options.quoteResult ?? BANDED_QUOTE;
  });
  const findGrantByKeyHash = vi.fn(async () => {
    if (options.grantForCall) return options.grantForCall();
    return "grant" in options ? options.grant : grantFor();
  });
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
    ...(options.askQuoteDep === false ? {} : {
      askQuote: askQuote as unknown as NonNullable<SeekerAgentRouteDeps["askQuote"]>,
    }),
  });
  return { app, events, askQuote, findGrantByKeyHash };
}

afterEach(() => resetAgentCallWindowsForTest());

const quoteRequest = (app: express.Express, query = `?url=${encodeURIComponent(TARGET_URL)}`, key = KEY) =>
  request(app).get(`/api/agent/v1/quote${query}`).set("Authorization", `Bearer ${key}`);

describe("shared agent quote schemas (D-443 (2), AGENT-ACT-quote)", () => {
  it("accepts the legacy quote shape, nullable balance and shortfall, and rejects extra fields", () => {
    expect(agentLegacyAskQuoteSchema.parse(LEGACY_QUOTE)).toEqual(LEGACY_QUOTE);
    expect(agentLegacyAskQuoteSchema.parse({ level: 1, cost: 1, totalAvailable: null, shortfall: null })).toEqual({ level: 1, cost: 1, totalAvailable: null, shortfall: null });
    expect(agentLegacyAskQuoteSchema.safeParse({ ...LEGACY_QUOTE, userId: 7 }).success).toBe(false);
    expect(agentLegacyAskQuoteSchema.safeParse({ ...LEGACY_QUOTE, cost: 0 }).success).toBe(false);
    expect(agentLegacyAskQuoteSchema.safeParse({ ...LEGACY_QUOTE, level: 0 }).success).toBe(false);
    expect(agentLegacyAskQuoteSchema.safeParse({ ...LEGACY_QUOTE, level: 11 }).success).toBe(false);
    expect(agentLegacyAskQuoteSchema.safeParse({ ...LEGACY_QUOTE, shortfall: -1 }).success).toBe(false);
  });

  it("accepts the strict banded quote and the legacy quote, and rejects anything else", () => {
    expect(agentAskQuoteResponseSchema.parse(BANDED_QUOTE)).toEqual(BANDED_QUOTE);
    expect(agentAskQuoteResponseSchema.parse(LEGACY_QUOTE)).toEqual(LEGACY_QUOTE);
    expect(bandedAskQuoteSchema.parse(BANDED_QUOTE)).toEqual(BANDED_QUOTE);
    expect(agentAskQuoteResponseSchema.safeParse({ ...BANDED_QUOTE, extra: true }).success).toBe(false);
    expect(agentAskQuoteResponseSchema.safeParse({ ...LEGACY_QUOTE, extra: true }).success).toBe(false);
    expect(agentAskQuoteResponseSchema.safeParse({ level: 3, cost: 0, totalAvailable: 2, shortfall: 0 }).success).toBe(false);
  });

  it("names the typed target and unavailable sentences", () => {
    expect(AGENT_ERROR.quoteTarget).toBe("Give a job link, a catalog job or an opportunity to quote");
    expect(AGENT_ERROR.quoteUnavailable).toBe("We could not price this referral request just now. Try again in a moment.");
  });
});

describe("GET /api/agent/v1/quote switches and auth (D-443 (2), AGENT-ACT-quote)", () => {
  it("answers 404 while the agent switch is off, before identity or store work", async () => {
    const off = makeApp({ enabled: false });
    const res = await quoteRequest(off.app);
    expect(res.status).toBe(404);
    expect(off.findGrantByKeyHash).not.toHaveBeenCalled();
    expect(off.askQuote).not.toHaveBeenCalled();
  });

  it("refuses missing, invalid, revoked and expired keys with 401 and a paused grant with 403", async () => {
    const h = makeApp();
    expect((await request(h.app).get(`/api/agent/v1/quote?url=${encodeURIComponent(TARGET_URL)}`)).status).toBe(401);
    expect(h.askQuote).not.toHaveBeenCalled();

    const unknown = makeApp({ grant: undefined });
    expect((await quoteRequest(unknown.app)).status).toBe(401);
    expect(unknown.askQuote).not.toHaveBeenCalled();

    const revoked = makeApp({ grant: grantFor({ revokedAt: NOW }) });
    expect((await quoteRequest(revoked.app)).status).toBe(401);
    expect(revoked.askQuote).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const expired = makeApp({ grant: grantFor({ expiresAt: new Date(NOW.getTime() - 1) }) });
    expect((await quoteRequest(expired.app)).status).toBe(401);
    expect(expired.askQuote).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const paused = makeApp({ paused: true });
    expect((await quoteRequest(paused.app)).status).toBe(403);
    expect(paused.askQuote).not.toHaveBeenCalled();
  });

  it("lets a lookup-only grant read the quote and refuses draft-only and send-only grants with 403", async () => {
    const lookupOnly = makeApp({ grant: grantFor({ canLookup: true, canDraft: false, canSend: false }) });
    const ok = await quoteRequest(lookupOnly.app);
    expect(ok.status).toBe(200);
    expect(lookupOnly.askQuote).toHaveBeenCalledTimes(1);

    resetAgentCallWindowsForTest();
    const draftOnly = makeApp({ grant: grantFor({ canLookup: false, canDraft: true, canSend: false }) });
    const draftRes = await quoteRequest(draftOnly.app);
    expect(draftRes.status).toBe(403);
    expect(draftRes.body).toEqual({ error: AGENT_ERROR.scope, code: "scope"});
    expect(draftOnly.askQuote).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const sendOnly = makeApp({ grant: grantFor({ canLookup: false, canDraft: false, canSend: true }) });
    const sendRes = await quoteRequest(sendOnly.app);
    expect(sendRes.status).toBe(403);
    expect(sendRes.body).toEqual({ error: AGENT_ERROR.scope, code: "scope"});
    expect(sendOnly.askQuote).not.toHaveBeenCalled();
  });
});

describe("GET /api/agent/v1/quote target validation (D-443 (2), AGENT-ACT-quote)", () => {
  it("answers 400 AGENT_ERROR.quoteTarget for a missing or invalid target and never calls the quote", async () => {
    const h = makeApp();
    for (const query of [
      "",
      "?url=",
      "?url=not-a-link",
      "?url=javascript:alert(1)",
      "?catalogJobId=0",
      "?catalogJobId=-3",
      "?catalogJobId=abc",
      "?catalogJobId=1.5",
      "?opportunityId=0",
      "?opportunityId=abc",
    ]) {
      const res = await quoteRequest(h.app, query);
      expect(res.status, query).toBe(400);
      expect(res.body, query).toEqual({ error: AGENT_ERROR.quoteTarget, code: "quote_target"});
    }
    expect(h.askQuote).not.toHaveBeenCalled();
    expect(h.events).toContainEqual(expect.objectContaining({ action: "agent.quote", outcome: "denied" }));
  });
});

describe("GET /api/agent/v1/quote answers (D-443 (2), AGENT-ACT-quote)", () => {
  it("returns the strict banded quote for the grant owner's own wallet with no-store and a clean audit event", async () => {
    const h = makeApp({ grant: grantFor({ userId: 7 }) });
    const res = await quoteRequest(h.app);
    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual(BANDED_QUOTE);
    expect(agentAskQuoteResponseSchema.parse(res.body)).toEqual(BANDED_QUOTE);
    expect(h.askQuote).toHaveBeenCalledTimes(1);
    expect(h.askQuote).toHaveBeenCalledWith(7, { url: TARGET_URL });
    expect(h.events).toContainEqual(expect.objectContaining({ action: "agent.quote", outcome: "success", userId: 7, grantId: 1 }));
    expect(JSON.stringify(h.events)).not.toMatch(/totalAvailable|shortfall|acceptedCost|cycleKey|purchased|included|"cost"|"band"/);
  });

  it("returns the legacy quote shape when banded sales is off", async () => {
    const h = makeApp({ quoteResult: LEGACY_QUOTE });
    const res = await quoteRequest(h.app);
    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual(LEGACY_QUOTE);
    expect(agentAskQuoteResponseSchema.parse(res.body)).toEqual(LEGACY_QUOTE);
  });

  it("passes catalogJobId and opportunityId through to the same quote the person's route computes", async () => {
    const h = makeApp();
    expect((await quoteRequest(h.app, "?catalogJobId=42")).status).toBe(200);
    expect(h.askQuote).toHaveBeenLastCalledWith(7, { catalogJobId: 42 });
    expect((await quoteRequest(h.app, "?opportunityId=9")).status).toBe(200);
    expect(h.askQuote).toHaveBeenLastCalledWith(7, { opportunityId: 9 });
    expect((await quoteRequest(h.app, `?url=${encodeURIComponent(TARGET_URL)}&catalogJobId=42`)).status).toBe(200);
    expect(h.askQuote).toHaveBeenLastCalledWith(7, { url: TARGET_URL, catalogJobId: 42 });
  });

  it("answers 503 with Retry-After: 30 when the banded preview fails", async () => {
    const h = makeApp({ quoteError: new AgentAskQuotePreviewError() });
    const res = await quoteRequest(h.app);
    expect(res.status).toBe(503);
    expect(res.headers["retry-after"]).toBe("30");
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual({ error: AGENT_ERROR.quoteUnavailable, code: "quote_unavailable"});
    expect(h.events).toContainEqual(expect.objectContaining({ action: "agent.quote", outcome: "failure", userId: 7, grantId: 1 }));
  });

  it("answers 503 with the same typed sentence when the dep is missing or the quote fails", async () => {
    const unwired = makeApp({ askQuoteDep: false });
    const missing = await quoteRequest(unwired.app);
    expect(missing.status).toBe(503);
    expect(missing.body).toEqual({ error: AGENT_ERROR.quoteUnavailable, code: "quote_unavailable"});
    expect(unwired.events).toContainEqual(expect.objectContaining({ action: "agent.quote", outcome: "failure" }));

    const failing = makeApp({ quoteError: new Error("Database unavailable") });
    const res = await quoteRequest(failing.app);
    expect(res.status).toBe(503);
    expect(res.headers["retry-after"]).toBeUndefined();
    expect(res.body).toEqual({ error: AGENT_ERROR.quoteUnavailable, code: "quote_unavailable"});
    expect(failing.events).toContainEqual(expect.objectContaining({ action: "agent.quote", outcome: "failure" }));
  });

  it("never returns a quote that fails the strict schema", async () => {
    const h = makeApp({ quoteResult: { ...BANDED_QUOTE, extra: true } });
    const res = await quoteRequest(h.app);
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ error: AGENT_ERROR.quoteUnavailable, code: "quote_unavailable"});
  });
});

describe("GET /api/agent/v1/quote limits (D-443 (2), AGENT-ACT-quote)", () => {
  it("caps calls per grant at the hourly call cap and answers 429 with the agent rate-limit sentence", async () => {
    resetAgentCallWindowsForTest();
    const h = makeApp();
    for (let i = 0; i < AGENT_HOURLY_CALL_CAP; i += 1) expect((await quoteRequest(h.app)).status).toBe(200);
    const over = await quoteRequest(h.app);
    expect(over.status).toBe(429);
    expect(over.body.error).toBe(AGENT_ERROR.rateLimited);
    expect(h.askQuote).toHaveBeenCalledTimes(AGENT_HOURLY_CALL_CAP);
  });

  it("has a route-level 60/min limiter that answers 429 with the agent rate-limit sentence", async () => {
    resetAgentCallWindowsForTest();
    let nextGrantId = 1;
    const h = makeApp({ grantForCall: () => grantFor({ id: nextGrantId++ }) });
    for (let i = 0; i < 60; i += 1) {
      const res = await quoteRequest(h.app);
      expect(res.status, `request ${i + 1}`).toBe(200);
    }
    const over = await quoteRequest(h.app);
    expect(over.status).toBe(429);
    expect(over.body).toEqual({ error: AGENT_ERROR.rateLimited, code: "rate_limited"});
    expect(h.askQuote).toHaveBeenCalledTimes(60);
  });
});
