// AGENT-ACT-referrer-claim (D-443 (2), D-940000): an agent acting for a verified
// referrer claims a pending company referral request through the grant surface —
// the same `claimCompanyReferralRequest` transaction, block check, refusal mapping
// and strict claim response the person's POST /api/company-referrals/:requestId/claim
// route uses, always on the grant owner's own id. Requires the `send` scope and a
// verified work email; the audit event records the outcome only.
import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AGENT_ERROR, AGENT_HOURLY_CALL_CAP, agentReferrerClaimResponseSchema } from "../shared/seekerAgents";
import { ReferralTransitionConflict } from "./db";
import { registerPrivateReferralRoutes, type PrivateReferralRouteDeps } from "./privateReferralRoutes";
import { registerSeekerAgentRoutes, resetAgentCallWindowsForTest, type GrantRow, type SeekerAgentRouteDeps } from "./seekerAgentRoutes";

const NOW = new Date("2026-12-30T09:00:00.000Z");
const HOUR = 60 * 60 * 1000;
const KEY = "swa_" + "d".repeat(64);
const UNAVAILABLE = AGENT_ERROR.referrerClaimUnavailable;

type ClaimResult = { requestId: number; claimed: true; replayed: boolean; revision: number; jobSeekerId: number; companyDomain: string };
type EventRow = { action: string; outcome: string; detail?: string | null; userId?: number; grantId?: number | null };

const DEFAULT_RESULT: ClaimResult = { requestId: 31, claimed: true, replayed: false, revision: 5, jobSeekerId: 1, companyDomain: "acme.com" };

const grantFor = (overrides: Partial<GrantRow> = {}): GrantRow => ({
  id: 1, userId: 7, name: "claim-assistant", keyPrefix: "swa_dddd", canLookup: true, canDraft: true, canSend: true,
  autoSend: false, maxCreditsPerAsk: 10, maxCreditsPerDay: 20, maxCreditsPerWeek: 50, maxAsksPerDay: 3,
  expiresAt: new Date(NOW.getTime() + HOUR), revokedAt: null, lastUsedAt: null, createdAt: NOW,
  ...overrides,
});

function makeApp(options: {
  enabled?: boolean;
  grant?: GrantRow | undefined;
  paused?: boolean;
  allowed?: boolean;
  noDep?: boolean;
  unverified?: boolean;
  reverifyRequired?: boolean;
  accessError?: unknown;
  blockedIds?: number[];
  blockedError?: unknown;
  claimError?: unknown;
  claimResult?: ClaimResult;
  distinctGrants?: boolean;
} = {}) {
  const events: EventRow[] = [];
  const access = vi.fn(async (_userId: number) => {
    if (options.accessError) throw options.accessError;
    return options.unverified ? undefined : { workEmailDomain: "acme.com", reverifyRequired: options.reverifyRequired ?? false };
  });
  const isBlocked = vi.fn(async (_userId: number, requestId: number) => {
    if (options.blockedError) throw options.blockedError;
    return (options.blockedIds ?? []).includes(requestId);
  });
  const claim = vi.fn(async (_userId: number, _requestId: number) => {
    if (options.claimError) throw options.claimError;
    return options.claimResult ?? DEFAULT_RESULT;
  });
  let seq = 0;
  const findGrantByKeyHash = vi.fn(async () => {
    if ("grant" in options) return options.grant;
    if (options.distinctGrants) { seq += 1; return grantFor({ id: seq }); }
    return grantFor();
  });
  const store = {
    findGrantByKeyHash,
    touchLastUsed: async () => undefined,
    isPaused: async () => options.paused ?? false,
    recordEvent: async (input: EventRow) => { events.push(input); },
  } as unknown as SeekerAgentRouteDeps["store"];
  const app = express();
  app.use(express.json());
  registerSeekerAgentRoutes(app, {
    enabled: () => options.enabled ?? true,
    allowedUser: userId => (options.allowed ?? true) && (userId === 7 || userId === options.grant?.userId),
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
    ...(options.noDep ? {} : {
      referrerClaim: {
        access: access as unknown as NonNullable<SeekerAgentRouteDeps["referrerClaim"]>["access"],
        isBlocked: isBlocked as unknown as NonNullable<SeekerAgentRouteDeps["referrerClaim"]>["isBlocked"],
        claim: claim as unknown as NonNullable<SeekerAgentRouteDeps["referrerClaim"]>["claim"],
      },
    }),
  });
  return { app, events, access, isBlocked, claim, findGrantByKeyHash };
}

afterEach(() => resetAgentCallWindowsForTest());

const postClaim = (app: express.Express, requestId = "31", key = KEY) =>
  request(app).post(`/api/agent/v1/requests/${requestId}/claim`).set("Authorization", `Bearer ${key}`).send({});

describe("shared agent referrer claim contract (D-443 (2), D-940000)", () => {
  it("reuses the strict claim response contract and the typed sentences", () => {
    const view = { requestId: 31, claimed: true as const, companyDomain: "acme.com", revision: 5, replayed: false };
    expect(agentReferrerClaimResponseSchema.parse(view)).toEqual(view);
    expect(agentReferrerClaimResponseSchema.safeParse({ ...view, jobSeekerId: 1 }).success).toBe(false);
    expect(agentReferrerClaimResponseSchema.safeParse({ ...view, claimed: false }).success).toBe(false);
    expect(agentReferrerClaimResponseSchema.safeParse({ ...view, requestId: 0 }).success).toBe(false);
    expect(agentReferrerClaimResponseSchema.safeParse({ ...view, revision: 1.5 }).success).toBe(false);
    expect(agentReferrerClaimResponseSchema.safeParse({ ...view, replayed: "no" }).success).toBe(false);
    expect(AGENT_ERROR.referrerClaimScope).toBe("This agent cannot claim referral requests");
    expect(AGENT_ERROR.referrerClaimUnverified).toBe("Verify your work email to claim referral requests");
    expect(AGENT_ERROR.referrerClaimNotAvailable).toBe("This private request is not available");
    expect(UNAVAILABLE).toBe("Claiming this referral request is unavailable right now. Try again in a moment.");
  });
});

describe("agent referrer claim switches and unavailable dep (D-443 (2), D-940000)", () => {
  it("answers 404 while the agent switch is off before identity or store work", async () => {
    const off = makeApp({ enabled: false });
    const res = await postClaim(off.app);
    expect(res.status).toBe(404);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual({ error: "Not found", code: "not_found"});
    expect(off.findGrantByKeyHash).not.toHaveBeenCalled();
    expect(off.access).not.toHaveBeenCalled();
    expect(off.isBlocked).not.toHaveBeenCalled();
    expect(off.claim).not.toHaveBeenCalled();
    expect(off.events).toEqual([]);
  });

  it("answers 503 with the typed sentence when the dep is not wired and records a failure", async () => {
    const app = makeApp({ noDep: true });
    const res = await postClaim(app.app);
    expect(res.status).toBe(503);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual({ error: UNAVAILABLE, code: "referrer_claim_unavailable"});
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.referrer_request_claimed", outcome: "failure", userId: 7, grantId: 1 }));
  });

  it("answers 503 with the typed sentence when the access check, block check or claim throws", async () => {
    const accessFail = makeApp({ accessError: new Error("Database unavailable") });
    const accessRes = await postClaim(accessFail.app);
    expect(accessRes.status).toBe(503);
    expect(accessRes.headers["cache-control"]).toBe("private, no-store");
    expect(accessRes.body).toEqual({ error: UNAVAILABLE, code: "referrer_claim_unavailable"});
    expect(accessFail.isBlocked).not.toHaveBeenCalled();
    expect(accessFail.claim).not.toHaveBeenCalled();
    expect(accessFail.events).toContainEqual(expect.objectContaining({ action: "agent.referrer_request_claimed", outcome: "failure", userId: 7, grantId: 1 }));

    const blockFail = makeApp({ blockedError: new Error("userBlocks missing") });
    const blockRes = await postClaim(blockFail.app);
    expect(blockRes.status).toBe(503);
    expect(blockRes.body).toEqual({ error: UNAVAILABLE, code: "referrer_claim_unavailable"});
    expect(blockFail.claim).not.toHaveBeenCalled();

    const claimFail = makeApp({ claimError: new Error("Database unavailable") });
    const claimRes = await postClaim(claimFail.app);
    expect(claimRes.status).toBe(503);
    expect(claimRes.headers["cache-control"]).toBe("private, no-store");
    expect(claimRes.body).toEqual({ error: UNAVAILABLE, code: "referrer_claim_unavailable"});
    expect(claimFail.events).toContainEqual(expect.objectContaining({ action: "agent.referrer_request_claimed", outcome: "failure", userId: 7, grantId: 1 }));
  });
});

describe("agent referrer claim auth refusals (D-443 (2), D-940000)", () => {
  it("refuses a missing or invalid key, a revoked or expired grant, a paused user and a disallowed account as sibling routes do", async () => {
    const missing = makeApp({ grant: undefined });
    expect((await postClaim(missing.app)).status).toBe(401);
    expect(missing.access).not.toHaveBeenCalled();

    const bad = makeApp();
    expect((await postClaim(bad.app, "31", "nope")).status).toBe(401);
    expect(bad.access).not.toHaveBeenCalled();

    const revoked = makeApp({ grant: grantFor({ revokedAt: NOW }) });
    expect((await postClaim(revoked.app)).status).toBe(401);
    expect(revoked.access).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const expired = makeApp({ grant: grantFor({ expiresAt: new Date(NOW.getTime() - 1) }) });
    expect((await postClaim(expired.app)).status).toBe(401);
    expect(expired.access).not.toHaveBeenCalled();

    const paused = makeApp({ paused: true });
    expect((await postClaim(paused.app)).status).toBe(403);
    expect(paused.access).not.toHaveBeenCalled();

    const disallowed = makeApp({ allowed: false });
    expect((await postClaim(disallowed.app)).status).toBe(404);
    expect(disallowed.access).not.toHaveBeenCalled();
  });

  it("answers 429 with the plain rate sentence once the grant's hourly call cap is spent", async () => {
    const app = makeApp();
    for (let call = 0; call < AGENT_HOURLY_CALL_CAP; call += 1) expect((await postClaim(app.app)).status).toBe(200);
    const over = await postClaim(app.app);
    expect(over.status).toBe(429);
    expect(over.body).toEqual({ error: AGENT_ERROR.rateLimited, code: "rate_limited"});
  });

  it("answers 429 with the plain rate sentence once the route's 30-a-minute limit is spent", async () => {
    const app = makeApp({ distinctGrants: true });
    for (let call = 0; call < 30; call += 1) expect((await postClaim(app.app)).status).toBe(200);
    const over = await postClaim(app.app);
    expect(over.status).toBe(429);
    expect(over.body).toEqual({ error: AGENT_ERROR.rateLimited, code: "rate_limited"});
  });
});

describe("POST /api/agent/v1/requests/:requestId/claim (D-443 (2), D-940000)", () => {
  it("requires the send scope, refusing a read-only grant with the scope sentence and no dep call", async () => {
    for (const grant of [
      grantFor({ canLookup: true, canDraft: true, canSend: false }),
      grantFor({ canLookup: true, canDraft: false, canSend: false }),
    ]) {
      resetAgentCallWindowsForTest();
      const app = makeApp({ grant });
      const res = await postClaim(app.app);
      expect(res.status).toBe(403);
      expect(res.headers["cache-control"]).toBe("private, no-store");
      expect(res.body).toEqual({ error: AGENT_ERROR.referrerClaimScope, code: "referrer_claim_scope"});
      expect(app.access).not.toHaveBeenCalled();
      expect(app.isBlocked).not.toHaveBeenCalled();
      expect(app.claim).not.toHaveBeenCalled();
      expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.referrer_request_claimed", outcome: "denied", userId: 7, grantId: 1 }));
    }
  });

  it("answers the neutral 404 for a malformed or zero request id and never touches the dep", async () => {
    for (const id of ["0", "-2", "abc", "12.5", "1e3", "31abc"]) {
      resetAgentCallWindowsForTest();
      const app = makeApp();
      const res = await postClaim(app.app, id);
      expect(res.status, id).toBe(404);
      expect(res.headers["cache-control"]).toBe("private, no-store");
      expect(res.body).toEqual({ error: AGENT_ERROR.referrerClaimNotAvailable, code: "referrer_claim_not_available"});
      expect(app.access).not.toHaveBeenCalled();
      expect(app.isBlocked).not.toHaveBeenCalled();
      expect(app.claim).not.toHaveBeenCalled();
      expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.referrer_request_claimed", outcome: "denied", userId: 7, grantId: 1 }));
    }
  });

  it("refuses an unverified work email with the typed 403 before the block check or the claim", async () => {
    const app = makeApp({ unverified: true });
    const res = await postClaim(app.app);
    expect(res.status).toBe(403);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual({ error: AGENT_ERROR.referrerClaimUnverified, code: "referrer_claim_unverified"});
    expect(app.access).toHaveBeenCalledExactlyOnceWith(7);
    expect(app.isBlocked).not.toHaveBeenCalled();
    expect(app.claim).not.toHaveBeenCalled();
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.referrer_request_claimed", outcome: "denied", userId: 7, grantId: 1 }));
  });

  it("refuses a work email that needs re-verifying with the typed 403 before the block check or the claim", async () => {
    const app = makeApp({ reverifyRequired: true });
    const res = await postClaim(app.app);
    expect(res.status).toBe(403);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual({ error: AGENT_ERROR.referrerClaimUnverified, code: "referrer_claim_unverified"});
    expect(app.access).toHaveBeenCalledExactlyOnceWith(7);
    expect(app.isBlocked).not.toHaveBeenCalled();
    expect(app.claim).not.toHaveBeenCalled();
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.referrer_request_claimed", outcome: "denied", userId: 7, grantId: 1 }));
  });

  it("answers a blocked pair with the neutral 404 before calling the service", async () => {
    const app = makeApp({ blockedIds: [31] });
    const res = await postClaim(app.app);
    expect(res.status).toBe(404);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual({ error: AGENT_ERROR.referrerClaimNotAvailable, code: "referrer_claim_not_available"});
    expect(app.isBlocked).toHaveBeenCalledExactlyOnceWith(7, 31);
    expect(app.claim).not.toHaveBeenCalled();
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.referrer_request_claimed", outcome: "denied", userId: 7, grantId: 1 }));
  });

  it("claims with the send scope for the grant owner only, answers the strict view and audits the outcome only", async () => {
    const app = makeApp({ grant: grantFor({ userId: 7, canLookup: false, canDraft: false, canSend: true }) });
    const res = await postClaim(app.app);
    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual({ requestId: 31, claimed: true, companyDomain: "acme.com", revision: 5, replayed: false });
    expect(Object.keys(res.body).sort()).toEqual(["claimed", "companyDomain", "replayed", "requestId", "revision"]);
    expect(res.body).not.toHaveProperty("jobSeekerId");
    expect(app.isBlocked).toHaveBeenCalledExactlyOnceWith(7, 31);
    expect(app.claim).toHaveBeenCalledExactlyOnceWith(7, 31);
    expect(app.events).toHaveLength(1);
    expect(app.events[0]).toMatchObject({ action: "agent.referrer_request_claimed", outcome: "success", userId: 7, grantId: 1 });
    expect(JSON.stringify(app.events)).not.toMatch(/acme\.com|seeker|role|note|companyDomain|jobSeekerId/i);
  });

  it("always claims for the grant owner's own id, never a body user id or body request id", async () => {
    const app = makeApp({ grant: grantFor({ userId: 9, canSend: true }) });
    const res = await request(app.app).post("/api/agent/v1/requests/31/claim").set("Authorization", `Bearer ${KEY}`).send({ userId: 7, requestId: 99 });
    expect(res.status).toBe(200);
    expect(app.access).toHaveBeenCalledExactlyOnceWith(9);
    expect(app.isBlocked).toHaveBeenCalledExactlyOnceWith(9, 31);
    expect(app.claim).toHaveBeenCalledExactlyOnceWith(9, 31);
  });

  it("answers an identical repeat with replayed: true from the service's own operation key", async () => {
    const app = makeApp({ claimResult: { ...DEFAULT_RESULT, replayed: true } });
    const res = await postClaim(app.app);
    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual({ requestId: 31, claimed: true, companyDomain: "acme.com", revision: 5, replayed: true });
    expect(app.claim).toHaveBeenCalledExactlyOnceWith(7, 31);
  });

  it("maps the 5-claim cap, an already-claimed, expired and first-look conflict to 409 with the service's message and currentState", async () => {
    const conflicts = [
      new ReferralTransitionConflict("You can hold 5 asks at once. Accept or pass one of them first.", { status: "pending", revision: -1 }),
      new ReferralTransitionConflict("This referral request is no longer available", { status: "missing", revision: -1 }),
      new ReferralTransitionConflict("Another verified employee already claimed this request", { status: "pending", revision: 4 }),
      new ReferralTransitionConflict("This referral request expired before it could be claimed", { status: "expired", revision: 4 }),
      new ReferralTransitionConflict("This referral request is still in its poster's first look", { status: "pending", revision: 4 }),
    ];
    for (const error of conflicts) {
      resetAgentCallWindowsForTest();
      const app = makeApp({ claimError: error });
      const res = await postClaim(app.app);
      expect(res.status, error.message).toBe(409);
      expect(res.headers["cache-control"]).toBe("private, no-store");
      expect(res.body).toEqual({ error: error.message, code: "referrer_claim_conflict", currentState: error.currentState });
      expect(app.claim).toHaveBeenCalledExactlyOnceWith(7, 31);
      expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.referrer_request_claimed", outcome: "denied", userId: 7, grantId: 1 }));
      expect(JSON.stringify(app.events)).not.toMatch(/acme\.com|seeker|role|note/i);
    }
  });

  it("maps a prior pass to 409 and the service's verify-email and unknown-request sentences as the person route does", async () => {
    const passed = makeApp({ claimError: new Error("You already passed on this referral request") });
    const passedRes = await postClaim(passed.app);
    expect(passedRes.status).toBe(409);
    expect(passedRes.body).toEqual({ error: "You already passed on this referral request", code: "referrer_claim_conflict"});

    resetAgentCallWindowsForTest();
    const unverified = makeApp({ claimError: new Error("Verify your work email before claiming referrals") });
    const unverifiedRes = await postClaim(unverified.app);
    expect(unverifiedRes.status).toBe(403);
    expect(unverifiedRes.headers["cache-control"]).toBe("private, no-store");
    expect(unverifiedRes.body).toEqual({ error: "Verify your work email before claiming referrals", code: "referrer_claim_unverified" });

    resetAgentCallWindowsForTest();
    const unknown = makeApp({ claimError: new Error("Referral Request not found") });
    const unknownRes = await postClaim(unknown.app);
    expect(unknownRes.status).toBe(404);
    expect(unknownRes.headers["cache-control"]).toBe("private, no-store");
    expect(unknownRes.body).toEqual({ error: "Referral Request not found", code: "referral_request_not_found" });
    expect(unknown.events).toContainEqual(expect.objectContaining({ action: "agent.referrer_request_claimed", outcome: "denied", userId: 7, grantId: 1 }));
  });
});

describe("person claim route unchanged (D-443 (2), D-940000)", () => {
  function personApp(claim: (userId: number, requestId: number) => Promise<unknown>) {
    const app = express();
    app.use(express.json());
    const claimCompanyReferralRequest = vi.fn(claim);
    registerPrivateReferralRoutes(app, {
      resolveIdentity: async req => req.header("x-test-user") === "employee" ? { account: { id: 7, openId: "workos-employee" } } : undefined,
      getBlockedReferralRequestIds: async () => new Set<number>(),
      claimCompanyReferralRequest,
    } as unknown as PrivateReferralRouteDeps);
    return { app, claimCompanyReferralRequest };
  }

  it("still answers 401 without a session, 400 for an invalid id and the same claim view for a signed-in employee", async () => {
    const { app, claimCompanyReferralRequest } = personApp(async (_userId, requestId) => ({ ...DEFAULT_RESULT, requestId }));
    expect((await request(app).post("/api/company-referrals/31/claim")).status).toBe(401);
    const invalid = await request(app).post("/api/company-referrals/0/claim").set("x-test-user", "employee");
    expect(invalid.status).toBe(400);
    expect(invalid.body).toEqual({ error: "Invalid referral request" });
    const ok = await request(app).post("/api/company-referrals/31/claim").set("x-test-user", "employee");
    expect(ok.status).toBe(200);
    expect(ok.body).toEqual({ requestId: 31, claimed: true, companyDomain: "acme.com", revision: 5, replayed: false });
    expect(ok.body).not.toHaveProperty("jobSeekerId");
    expect(claimCompanyReferralRequest).toHaveBeenCalledWith(7, 31);
  });

  it("still maps a state conflict to 409 with the service's message and currentState", async () => {
    const { app } = personApp(async () => { throw new ReferralTransitionConflict("This referral request is no longer available", { status: "missing", revision: -1 }); });
    const res = await request(app).post("/api/company-referrals/31/claim").set("x-test-user", "employee");
    expect(res.status).toBe(409);
    expect(res.body).toEqual({ error: "This referral request is no longer available", currentState: { status: "missing", revision: -1 } });
  });
});
