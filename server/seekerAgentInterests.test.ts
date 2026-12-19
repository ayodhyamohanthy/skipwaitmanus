// AGENT-ACT-interests (D-443 (2), D-629): an agent acting for a seeker reads the same
// "Interested in you" inbox the seeker sees, gets the person's exact quote, and (with the
// grant's `send` scope and auto-send opt-in) accepts or declines through the same store
// `decide` the person's own route calls. No referrer identity, no foreign interests, no
// second creator and one audit event per outcome with no personal detail.
import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AGENT_ERROR, AGENT_HOURLY_CALL_CAP } from "../shared/seekerAgents";
import { OpenReferralInterestError } from "./openToReferralsInterest";
import { registerSeekerAgentRoutes, resetAgentCallWindowsForTest, type GrantRow, type SeekerAgentRouteDeps } from "./seekerAgentRoutes";

const NOW = new Date("2026-12-19T09:00:00.000Z");
const HOUR = 60 * 60 * 1000;
const KEY = "swa_" + "a".repeat(64);
const REF = "11111111-1111-4111-8111-111111111111";
const OTHER_REF = "33333333-3333-4333-8333-333333333333";
const IDEMPOTENCY = "22222222-2222-4222-8222-222222222222";

const grantFor = (overrides: Partial<GrantRow> = {}): GrantRow => ({
  id: 1, userId: 7, name: "hunt-bot", keyPrefix: "swa_aaaa", canLookup: true, canDraft: true, canSend: true, autoSend: true,
  maxCreditsPerAsk: 10, maxCreditsPerDay: 20, maxCreditsPerWeek: 50, maxAsksPerDay: 3,
  expiresAt: new Date(NOW.getTime() + HOUR), revokedAt: null, lastUsedAt: null, createdAt: NOW,
  ...overrides,
});

const QUOTE = {
  level: 3, cost: 1 as const, totalAvailable: 2, shortfall: 0 as const, coverageStatus: "covered" as const,
  acceptedCost: { units: 1 as const, band: "mid" as const, source: [{ bucket: "free" as const, units: 1 as const, cycleKey: "2026-12" }] },
};

const INBOX = {
  interests: [{
    interestRef: REF, companySlug: "acme", companyName: "Acme Corp",
    targetRole: { catalogJobId: 42, title: "Senior Engineer" },
    state: "open" as const, createdAt: "2026-12-10T09:00:00.000Z", expiresAt: "2026-12-24T09:00:00.000Z",
    referralRequestId: null,
  }],
  resumes: [{ id: 11, fileName: "resume.pdf" }],
};

const ACCEPT_BODY = {
  decision: "accept" as const,
  idempotencyKey: IDEMPOTENCY,
  acceptedCost: QUOTE.acceptedCost,
  attachmentIds: [11],
  personalPitch: "I have shipped payments infrastructure for four years.",
};

type Harness = {
  app: express.Express;
  events: Array<{ action: string; outcome: string; detail?: string | null; userId?: number; grantId?: number | null }>;
  inbox: ReturnType<typeof vi.fn>;
  quote: ReturnType<typeof vi.fn>;
  decide: ReturnType<typeof vi.fn>;
  countDraftsSince: ReturnType<typeof vi.fn>;
  sumDraftCreditsSince: ReturnType<typeof vi.fn>;
  findGrantByKeyHash: ReturnType<typeof vi.fn>;
};

function makeApp(options: {
  enabled?: boolean;
  openReferralsEnabled?: boolean;
  grant?: GrantRow | undefined;
  paused?: boolean;
  autoSendEnabled?: boolean;
  inboxRow?: unknown;
  quoteRow?: unknown;
  decideResult?: unknown;
  draftsToday?: number;
  creditsDay?: number;
  creditsWeek?: number;
  interestsDep?: false;
  decideError?: unknown;
} = {}): Harness {
  const events: Harness["events"] = [];
  const inbox = vi.fn(async () => options.inboxRow ?? INBOX);
  const quote = vi.fn(async () => options.quoteRow ?? QUOTE);
  const decide = vi.fn(async () => {
    if (options.decideError) throw options.decideError;
    if (options.decideResult) return options.decideResult;
    return { state: "accepted" as const, requestId: 501, replayed: false };
  });
  const countDraftsSince = vi.fn(async () => options.draftsToday ?? 0);
  const sumDraftCreditsSince = vi.fn(async (_grantId: number, since: Date) => (
    since.getTime() === NOW.getTime() - 7 * 24 * HOUR ? (options.creditsWeek ?? 0) : (options.creditsDay ?? 0)
  ));
  const findGrantByKeyHash = vi.fn(async () => ("grant" in options ? options.grant : grantFor()));
  const store = {
    findGrantByKeyHash,
    touchLastUsed: async () => undefined,
    isPaused: async () => options.paused ?? false,
    recordEvent: async (input: Harness["events"][number]) => { events.push(input); },
    countDraftsSince,
    sumDraftCreditsSince,
  } as unknown as SeekerAgentRouteDeps["store"];
  const app = express();
  app.use(express.json());
  registerSeekerAgentRoutes(app, {
    enabled: () => options.enabled ?? true,
    autoSendEnabled: () => options.autoSendEnabled ?? true,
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
    ...(options.interestsDep === false ? {} : {
      openReferralInterests: {
        enabled: () => options.openReferralsEnabled ?? true,
        inbox: inbox as unknown as NonNullable<SeekerAgentRouteDeps["openReferralInterests"]>["inbox"],
        quote: quote as unknown as NonNullable<SeekerAgentRouteDeps["openReferralInterests"]>["quote"],
        decide: decide as unknown as NonNullable<SeekerAgentRouteDeps["openReferralInterests"]>["decide"],
      },
    }),
  });
  return { app, events, inbox, quote, decide, countDraftsSince, sumDraftCreditsSince, findGrantByKeyHash };
}

afterEach(() => resetAgentCallWindowsForTest());

const auth = (req: request.Test) => req.set("Authorization", `Bearer ${KEY}`);

describe("GET /api/agent/v1/interests (D-443 (2), D-629)", () => {
  it("answers 404 while the agent switch or the open-referral switch is off, before identity or store reads", async () => {
    const off = makeApp({ enabled: false });
    expect((await auth(request(off.app).get("/api/agent/v1/interests"))).status).toBe(404);
    expect(off.findGrantByKeyHash).not.toHaveBeenCalled();
    expect(off.inbox).not.toHaveBeenCalled();
    resetAgentCallWindowsForTest();

    const closed = makeApp({ openReferralsEnabled: false });
    expect((await auth(request(closed.app).get("/api/agent/v1/interests"))).status).toBe(404);
    expect(closed.findGrantByKeyHash).not.toHaveBeenCalled();
    expect(closed.inbox).not.toHaveBeenCalled();
  });

  it("refuses a bad key, a revoked, an expired or a paused grant without reading the inbox", async () => {
    expect((await request(makeApp().app).get("/api/agent/v1/interests")).status).toBe(401);
    for (const [options, status] of [
      [{ grant: undefined }, 401],
      [{ grant: grantFor({ revokedAt: NOW }) }, 401],
      [{ grant: grantFor({ expiresAt: new Date(NOW.getTime() - 1) }) }, 401],
      [{ paused: true }, 403],
    ] as const) {
      const h = makeApp(options as Parameters<typeof makeApp>[0]);
      expect((await auth(request(h.app).get("/api/agent/v1/interests"))).status).toBe(status);
      expect(h.inbox).not.toHaveBeenCalled();
    }
  });

  it("lists only the grant owner's own inbox and records one agent.interests audit event", async () => {
    const h = makeApp();
    const res = await auth(request(h.app).get("/api/agent/v1/interests"));
    expect(res.status).toBe(200);
    expect(h.inbox).toHaveBeenCalledWith(7);
    expect(res.body).toEqual(INBOX);
    // No referrer identity or storage keys in the response.
    expect(JSON.stringify(res.body)).not.toMatch(/referrer|storageKey|storage_key|objectKey|userId/i);
    expect(h.events).toContainEqual(expect.objectContaining({ action: "agent.interests", outcome: "success", userId: 7, grantId: 1 }));
  });

  it("answers 503 when the interest store is unavailable and 503 on a store failure", async () => {
    const unwired = makeApp({ interestsDep: false });
    expect((await auth(request(unwired.app).get("/api/agent/v1/interests"))).status).toBe(503);

    const failing = makeApp();
    failing.inbox.mockRejectedValueOnce(new OpenReferralInterestError("storage_unavailable", "Open to referrals is unavailable right now. Try again."));
    const res = await auth(request(failing.app).get("/api/agent/v1/interests"));
    expect(res.status).toBe(503);
    expect(failing.events).toContainEqual(expect.objectContaining({ action: "agent.interests", outcome: "failure" }));
  });

  it("refuses a call over the per-grant call cap without touching the inbox", async () => {
    const h = makeApp();
    for (let i = 0; i < AGENT_HOURLY_CALL_CAP; i += 1) {
      expect((await auth(request(h.app).get("/api/agent/v1/interests"))).status).toBe(200);
    }
    const capped = await auth(request(h.app).get("/api/agent/v1/interests"));
    expect(capped.status).toBe(429);
    expect(h.inbox).toHaveBeenCalledTimes(AGENT_HOURLY_CALL_CAP);
  });
});

describe("GET /api/agent/v1/interests/:interestRef/quote (D-443 (2), D-629)", () => {
  it("returns the person's banded quote for an open interest in the grant's own inbox", async () => {
    const h = makeApp();
    const res = await auth(request(h.app).get(`/api/agent/v1/interests/${REF}/quote`));
    expect(res.status).toBe(200);
    expect(h.inbox).toHaveBeenCalledWith(7);
    expect(h.quote).toHaveBeenCalledWith(7, 42);
    expect(res.body).toEqual(QUOTE);
    expect(h.events).toContainEqual(expect.objectContaining({ action: "agent.interest_quote", outcome: "success" }));
  });

  it("answers 404 for an unknown or foreign reference and 409 for a closed interest, never quoting", async () => {
    const foreign = makeApp({ inboxRow: { ...INBOX, interests: [{ ...INBOX.interests[0], interestRef: OTHER_REF }] } });
    expect((await auth(request(foreign.app).get(`/api/agent/v1/interests/${REF}/quote`))).status).toBe(404);
    expect(foreign.quote).not.toHaveBeenCalled();

    const malformed = makeApp();
    expect((await auth(request(malformed.app).get("/api/agent/v1/interests/not-a-ref/quote"))).status).toBe(404);
    expect(malformed.inbox).not.toHaveBeenCalled();

    const closed = makeApp({ inboxRow: { ...INBOX, interests: [{ ...INBOX.interests[0], state: "closed" as const }] } });
    const res = await auth(request(closed.app).get(`/api/agent/v1/interests/${REF}/quote`));
    expect(res.status).toBe(409);
    expect(closed.quote).not.toHaveBeenCalled();
  });

  it("answers 503 when the quote or store is unavailable", async () => {
    const h = makeApp();
    h.quote.mockRejectedValueOnce(new Error("db down"));
    expect((await auth(request(h.app).get(`/api/agent/v1/interests/${REF}/quote`))).status).toBe(503);
  });
});

describe("POST /api/agent/v1/interests/:interestRef/decision (D-443 (2), D-629)", () => {
  it("requires the send scope, refusing before any store read", async () => {
    const h = makeApp({ grant: grantFor({ canSend: false }) });
    const res = await auth(request(h.app).post(`/api/agent/v1/interests/${REF}/decision`).send(ACCEPT_BODY));
    expect(res.status).toBe(403);
    expect(h.inbox).not.toHaveBeenCalled();
    expect(h.decide).not.toHaveBeenCalled();
    expect(h.events).toContainEqual(expect.objectContaining({ action: "agent.interest_accepted", outcome: "denied" }));
  });

  it("accept needs the grant's auto-send opt-in and the server auto-send switch", async () => {
    const noOptIn = makeApp({ grant: grantFor({ autoSend: false }) });
    expect((await auth(request(noOptIn.app).post(`/api/agent/v1/interests/${REF}/decision`).send(ACCEPT_BODY))).status).toBe(403);
    expect(noOptIn.decide).not.toHaveBeenCalled();
    expect(noOptIn.events).toContainEqual(expect.objectContaining({ action: "agent.interest_accepted", outcome: "denied" }));

    const switchOff = makeApp({ autoSendEnabled: false });
    expect((await auth(request(switchOff.app).post(`/api/agent/v1/interests/${REF}/decision`).send(ACCEPT_BODY))).status).toBe(403);
    expect(switchOff.decide).not.toHaveBeenCalled();
  });

  it("accepts through the same decide dep once with the grant's userId and the exact body", async () => {
    const h = makeApp();
    const res = await auth(request(h.app).post(`/api/agent/v1/interests/${REF}/decision`).send(ACCEPT_BODY));
    expect(res.status).toBe(200);
    expect(h.decide).toHaveBeenCalledTimes(1);
    expect(h.decide).toHaveBeenCalledWith(7, REF, ACCEPT_BODY);
    expect(res.body).toEqual({ state: "accepted", requestId: 501, replayed: false });
    expect(h.events).toContainEqual(expect.objectContaining({
      action: "agent.interest_accepted", outcome: "success", detail: `interest ${REF} request 501`,
    }));
    // The audit detail never carries the pitch or a file name.
    const detail = h.events.find(e => e.action === "agent.interest_accepted" && e.outcome === "success")?.detail ?? "";
    expect(detail).toContain(REF);
    expect(detail).not.toMatch(/shipped payments|resume\.pdf/i);
  });

  it("passes a replay answer through without a second request", async () => {
    const h = makeApp({ decideResult: { state: "accepted", requestId: 501, replayed: true } });
    const res = await auth(request(h.app).post(`/api/agent/v1/interests/${REF}/decision`).send(ACCEPT_BODY));
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ state: "accepted", requestId: 501, replayed: true });
    expect(h.decide).toHaveBeenCalledTimes(1);
  });

  it("declines without auto-send and answers the closed result", async () => {
    const h = makeApp({
      grant: grantFor({ autoSend: false }),
      decideResult: { state: "closed", requestId: null },
    });
    const res = await auth(request(h.app).post(`/api/agent/v1/interests/${REF}/decision`).send({ decision: "decline", idempotencyKey: IDEMPOTENCY }));
    expect(res.status).toBe(200);
    expect(h.decide).toHaveBeenCalledWith(7, REF, { decision: "decline", idempotencyKey: IDEMPOTENCY });
    expect(res.body).toEqual({ state: "closed", requestId: null });
    expect(h.events).toContainEqual(expect.objectContaining({ action: "agent.interest_declined", outcome: "success", detail: `interest ${REF}` }));
  });

  it("refuses an invalid body with 400 and never calls decide", async () => {
    const h = makeApp();
    const res = await auth(request(h.app).post(`/api/agent/v1/interests/${REF}/decision`).send({ decision: "accept" }));
    expect(res.status).toBe(400);
    expect(h.decide).not.toHaveBeenCalled();
  });

  it("enforces the grant's cost and day/week/ask limits before deciding", async () => {
    const costly = makeApp({ grant: grantFor({ maxCreditsPerAsk: 2 }), quoteRow: { ...QUOTE, cost: 5 as unknown as 1 } });
    const costlyRes = await auth(request(costly.app).post(`/api/agent/v1/interests/${REF}/decision`).send(ACCEPT_BODY));
    expect([400, 429]).toContain(costlyRes.status);
    expect(costly.decide).not.toHaveBeenCalled();
    expect(costly.events).toContainEqual(expect.objectContaining({ action: "agent.interest_accepted", outcome: "denied" }));

    const asks = makeApp({ draftsToday: 3 });
    expect((await auth(request(asks.app).post(`/api/agent/v1/interests/${REF}/decision`).send(ACCEPT_BODY))).status).toBe(429);
    expect(asks.decide).not.toHaveBeenCalled();

    const credits = makeApp({ creditsDay: 20 });
    expect((await auth(request(credits.app).post(`/api/agent/v1/interests/${REF}/decision`).send(ACCEPT_BODY))).status).toBe(429);
    expect(credits.decide).not.toHaveBeenCalled();
  });

  it("keeps the store's error codes and currentCost, records a denied event and never invents success", async () => {
    const price = makeApp({
      decideError: new OpenReferralInterestError("price_changed", "The referral cost changed. Nothing was sent or charged.", QUOTE.acceptedCost),
    });
    const priceRes = await auth(request(price.app).post(`/api/agent/v1/interests/${REF}/decision`).send(ACCEPT_BODY));
    expect(priceRes.status).toBe(409);
    expect(priceRes.body).toMatchObject({ code: "price_changed", currentCost: QUOTE.acceptedCost });
    expect(price.events).toContainEqual(expect.objectContaining({ action: "agent.interest_accepted", outcome: "denied" }));

    const broke = makeApp({ decideError: new OpenReferralInterestError("insufficient_credits", "This request costs 1 referral and you don't have one available right now. Nothing was sent or charged.") });
    expect((await auth(request(broke.app).post(`/api/agent/v1/interests/${REF}/decision`).send(ACCEPT_BODY))).status).toBe(402);

    const gone = makeApp({ decideError: new OpenReferralInterestError("not_found", "We couldn't find that interest.") });
    expect((await auth(request(gone.app).post(`/api/agent/v1/interests/${REF}/decision`).send(ACCEPT_BODY))).status).toBe(404);

    const down = makeApp({ decideError: new OpenReferralInterestError("storage_unavailable", "Open to referrals is unavailable right now. Try again.") });
    expect((await auth(request(down.app).post(`/api/agent/v1/interests/${REF}/decision`).send(ACCEPT_BODY))).status).toBe(503);
    expect(down.events).toContainEqual(expect.objectContaining({ action: "agent.interest_accepted", outcome: "failure" }));
  });

  it("answers 404 before identity when open referrals are off and 503 when the dep is unwired", async () => {
    const off = makeApp({ openReferralsEnabled: false });
    expect((await auth(request(off.app).post(`/api/agent/v1/interests/${REF}/decision`).send(ACCEPT_BODY))).status).toBe(404);
    expect(off.findGrantByKeyHash).not.toHaveBeenCalled();
    expect(off.decide).not.toHaveBeenCalled();
    resetAgentCallWindowsForTest();

    const unwired = makeApp({ interestsDep: false });
    expect((await auth(request(unwired.app).post(`/api/agent/v1/interests/${REF}/decision`).send(ACCEPT_BODY))).status).toBe(503);
  });
});

describe("agent interest messages (shared/seekerAgents)", () => {
  it("has plain typed error lines", () => {
    expect(AGENT_ERROR.interestScope).toMatch(/interest/i);
    expect(AGENT_ERROR.interestAutoSend).toMatch(/signed-in session/i);
    expect(AGENT_ERROR.interestNotFound).toMatch(/not found/i);
    expect(AGENT_ERROR.interestClosed).toMatch(/no longer open/i);
  });
});
