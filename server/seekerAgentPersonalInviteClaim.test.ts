// AGENT-ACT-personal-invite-claim (D-443 (2), D-1580): an agent acting for a seeker claims a personal
// invite code shared with the grant owner through the same `claimPersonalReferralInvite` store and
// verified-email rule the person's `POST /api/personal-invites/claim` route uses. Claiming needs the
// existing `send` scope. The response mirrors the store's own result; the invite code and the email
// never enter the audit event or any error text.
import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  AGENT_ERROR,
  AGENT_HOURLY_CALL_CAP,
  agentPersonalInviteClaimInputSchema,
  agentPersonalInviteClaimResponseSchema,
} from "../shared/seekerAgents";
import {
  registerSeekerAgentRoutes, resetAgentCallWindowsForTest,
  type GrantRow, type SeekerAgentRouteDeps,
} from "./seekerAgentRoutes";

const NOW = new Date("2026-12-21T09:00:00.000Z");
const HOUR = 60 * 60 * 1000;
const KEY = "swa_" + "c".repeat(64);
const CODE = "r7-1a2b3c4d";
const EMAIL = "owner@acme.example";

type Reward = { rewarded: boolean; tokenCount?: number; reason?: "missing" | "unavailable" | "self_invite" | "ineligible" | "duplicate_account" };

const grantFor = (overrides: Partial<GrantRow> = {}): GrantRow => ({
  id: 1, userId: 7, name: "invite-bot", keyPrefix: "swa_cccc", canLookup: true, canDraft: true, canSend: true, autoSend: false,
  maxCreditsPerAsk: 10, maxCreditsPerDay: 20, maxCreditsPerWeek: 50, maxAsksPerDay: 3,
  expiresAt: new Date(NOW.getTime() + HOUR), revokedAt: null, lastUsedAt: null, createdAt: NOW,
  ...overrides,
});

type Harness = {
  app: express.Express;
  events: Array<{ action: string; outcome: string; detail?: string | null; userId?: number; grantId?: number | null }>;
  claim: ReturnType<typeof vi.fn>;
  verifiedEmail: ReturnType<typeof vi.fn>;
  findGrantByKeyHash: ReturnType<typeof vi.fn>;
};

function makeApp(options: {
  enabled?: boolean;
  grant?: GrantRow | undefined;
  paused?: boolean;
  personalInviteDep?: false;
  claimResult?: Reward;
  claimImpl?: (userId: number, input: { inviteCode: string; verifiedEmail: string }) => Promise<Reward>;
  claimError?: unknown;
  verifiedEmailResult?: string | null;
  verifiedEmailError?: unknown;
} = {}): Harness {
  const events: Harness["events"] = [];
  const claim = vi.fn(async (userId: number, input: { inviteCode: string; verifiedEmail: string }) => {
    if (options.claimError) throw options.claimError;
    if (options.claimImpl) return options.claimImpl(userId, input);
    return options.claimResult ?? { rewarded: true, tokenCount: 1 };
  });
  const verifiedEmail = vi.fn(async (_userId: number) => {
    if (options.verifiedEmailError) throw options.verifiedEmailError;
    return "verifiedEmailResult" in options ? options.verifiedEmailResult : EMAIL;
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
    resolveIdentity: async () => ({ account: { id: 9 } }),
    store,
    listCompanies: async () => [],
    prices: async () => ({}) as never,
    quoteCost: () => ({ level: 1, cost: 1 }),
    getCompanyDirectoryEntry: async () => undefined,
    listResumes: async () => [],
    listRequests: async () => [],
    notifySendRequest: async () => undefined,
    now: () => NOW.getTime(),
    ...(options.personalInviteDep === false ? {} : {
      personalInvite: {
        getOrCreate: async () => ({ inviteCode: CODE }),
        claim: claim as unknown as NonNullable<SeekerAgentRouteDeps["personalInvite"]>["claim"],
        verifiedEmail: verifiedEmail as unknown as NonNullable<SeekerAgentRouteDeps["personalInvite"]>["verifiedEmail"],
      },
    }),
  });
  return { app, events, claim, verifiedEmail, findGrantByKeyHash };
}

afterEach(() => resetAgentCallWindowsForTest());

const auth = (req: request.Test) => req.set("Authorization", `Bearer ${KEY}`);
const claimRequest = (app: express.Express, body: unknown = { inviteCode: CODE }) =>
  auth(request(app).post("/api/agent/v1/personal-invite/claim")).send(body as object);

describe("shared personal invite claim schemas and errors (D-443 (2), D-1580)", () => {
  it("validates the strict claim input and reward response and exposes the three sentences", () => {
    expect(agentPersonalInviteClaimInputSchema.parse({ inviteCode: `  ${CODE}  ` })).toEqual({ inviteCode: CODE });
    expect(agentPersonalInviteClaimInputSchema.safeParse({ inviteCode: "" }).success).toBe(false);
    expect(agentPersonalInviteClaimInputSchema.safeParse({ inviteCode: "   " }).success).toBe(false);
    expect(agentPersonalInviteClaimInputSchema.safeParse({ inviteCode: "x".repeat(65) }).success).toBe(false);
    expect(agentPersonalInviteClaimInputSchema.safeParse({ inviteCode: CODE, extra: true }).success).toBe(false);
    expect(agentPersonalInviteClaimInputSchema.safeParse({}).success).toBe(false);
    expect(agentPersonalInviteClaimResponseSchema.parse({ reward: { rewarded: true, tokenCount: 1 } })).toEqual({ reward: { rewarded: true, tokenCount: 1 } });
    for (const reason of ["missing", "unavailable", "self_invite", "ineligible", "duplicate_account"] as const) {
      expect(agentPersonalInviteClaimResponseSchema.parse({ reward: { rewarded: false, reason } })).toEqual({ reward: { rewarded: false, reason } });
    }
    expect(agentPersonalInviteClaimResponseSchema.safeParse({ reward: { rewarded: true, tokenCount: 0 } }).success).toBe(false);
    expect(agentPersonalInviteClaimResponseSchema.safeParse({ reward: { rewarded: false, reason: "other" } }).success).toBe(false);
    expect(agentPersonalInviteClaimResponseSchema.safeParse({ reward: { rewarded: true, tokenCount: 1, inviteCode: CODE } }).success).toBe(false);
    expect(agentPersonalInviteClaimResponseSchema.safeParse({ reward: { rewarded: true, tokenCount: 1 }, extra: true }).success).toBe(false);
    expect(AGENT_ERROR.personalInviteClaimCode).toBe("An invite code is required");
    expect(AGENT_ERROR.personalInviteClaimVerify).toBe("Verify your email before claiming an invite");
    expect(AGENT_ERROR.personalInviteClaimScope).toBe("This agent cannot claim personal invites for you");
  });
});

describe("POST /api/agent/v1/personal-invite/claim switch, scope and validation (D-443 (2), D-1580)", () => {
  it("answers 404 while the agent switch is off, before identity or store work", async () => {
    const off = makeApp({ enabled: false });
    const res = await claimRequest(off.app);
    expect(res.status).toBe(404);
    expect(off.findGrantByKeyHash).not.toHaveBeenCalled();
    expect(off.claim).not.toHaveBeenCalled();
    expect(off.verifiedEmail).not.toHaveBeenCalled();
  });

  it("refuses a lookup-only or draft-only grant with 403 and never claims or reads the email", async () => {
    for (const grant of [grantFor({ canLookup: true, canDraft: false, canSend: false }), grantFor({ canLookup: false, canDraft: true, canSend: false })]) {
      resetAgentCallWindowsForTest();
      const app = makeApp({ grant });
      const res = await claimRequest(app.app);
      expect(res.status).toBe(403);
      expect(res.body).toEqual({ error: AGENT_ERROR.personalInviteClaimScope, code: "personal_invite_claim_scope"});
      expect(app.claim).not.toHaveBeenCalled();
      expect(app.verifiedEmail).not.toHaveBeenCalled();
      expect(app.events).toContainEqual(expect.objectContaining({
        action: "agent.personal_invite_claimed", outcome: "denied", detail: AGENT_ERROR.personalInviteClaimScope,
      }));
    }
  });

  it("answers 400 with the typed code sentence for a missing, blank, over-long or unknown-field body", async () => {
    for (const body of [{}, { inviteCode: "" }, { inviteCode: "   " }, { inviteCode: "x".repeat(65) }, { inviteCode: CODE, extra: true }]) {
      resetAgentCallWindowsForTest();
      const app = makeApp();
      const res = await claimRequest(app.app, body);
      expect(res.status).toBe(400);
      expect(res.body).toEqual({ error: AGENT_ERROR.personalInviteClaimCode, code: "personal_invite_claim_code"});
      expect(res.headers["cache-control"]).toBe("private, no-store");
      expect(app.claim).not.toHaveBeenCalled();
      expect(app.events).toContainEqual(expect.objectContaining({
        action: "agent.personal_invite_claimed", outcome: "denied", detail: "invalid input",
      }));
    }
  });

  it("answers 403 with the person's verify sentence when the grant owner has no verified email", async () => {
    for (const verifiedEmailResult of [null, "", "   "]) {
      resetAgentCallWindowsForTest();
      const app = makeApp({ verifiedEmailResult });
      const res = await claimRequest(app.app);
      expect(res.status).toBe(403);
      expect(res.body).toEqual({ error: AGENT_ERROR.personalInviteClaimVerify, code: "personal_invite_claim_verify"});
      expect(res.headers["cache-control"]).toBe("private, no-store");
      expect(app.claim).not.toHaveBeenCalled();
      expect(app.events).toContainEqual(expect.objectContaining({
        action: "agent.personal_invite_claimed", outcome: "denied", detail: AGENT_ERROR.personalInviteClaimVerify,
      }));
    }
  });

  it("answers 503 with the typed unavailable sentence when the dep is not wired", async () => {
    const app = makeApp({ personalInviteDep: false });
    const res = await claimRequest(app.app);
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ error: AGENT_ERROR.personalInviteUnavailable, code: "personal_invite_unavailable"});
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(app.events).toContainEqual(expect.objectContaining({
      action: "agent.personal_invite_claimed", outcome: "failure", userId: 7, grantId: 1,
    }));
  });
});

describe("POST /api/agent/v1/personal-invite/claim (D-443 (2), D-1580)", () => {
  it("claims a shared code for the grant owner through the store and answers { reward } with no-store", async () => {
    const app = makeApp();
    const res = await claimRequest(app.app);
    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(agentPersonalInviteClaimResponseSchema.parse(res.body)).toEqual({ reward: { rewarded: true, tokenCount: 1 } });
    expect(app.verifiedEmail).toHaveBeenCalledWith(7);
    expect(app.claim).toHaveBeenCalledTimes(1);
    expect(app.claim).toHaveBeenCalledWith(7, { inviteCode: CODE, verifiedEmail: EMAIL });
    expect(app.events).toContainEqual(expect.objectContaining({
      action: "agent.personal_invite_claimed", outcome: "success", userId: 7, grantId: 1,
    }));
    expect(JSON.stringify(app.events)).not.toContain(CODE);
    expect(JSON.stringify(app.events)).not.toContain(EMAIL);
  });

  it("trims the code and lowercases the verified email before calling the store", async () => {
    const app = makeApp({ verifiedEmailResult: "  Owner@Acme.Example  " });
    const res = await claimRequest(app.app, { inviteCode: `  ${CODE}  ` });
    expect(res.status).toBe(200);
    expect(app.claim).toHaveBeenCalledWith(7, { inviteCode: CODE, verifiedEmail: EMAIL });
  });

  it("returns the store's own refusal reasons as rewarded false without throwing or rewarding", async () => {
    for (const reason of ["missing", "unavailable", "self_invite", "ineligible", "duplicate_account"] as const) {
      resetAgentCallWindowsForTest();
      const app = makeApp({ claimResult: { rewarded: false, reason } });
      const res = await claimRequest(app.app);
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ reward: { rewarded: false, reason } });
      expect(app.claim).toHaveBeenCalledWith(7, { inviteCode: CODE, verifiedEmail: EMAIL });
      expect(app.events).toContainEqual(expect.objectContaining({
        action: "agent.personal_invite_claimed", outcome: "denied", detail: `rewarded false ${reason}`,
      }));
      expect(JSON.stringify(app.events)).not.toContain(CODE);
      expect(JSON.stringify(app.events)).not.toContain(EMAIL);
    }
  });

  it("never rewards twice when the same code is claimed repeatedly", async () => {
    const claimed = new Set<number>();
    const app = makeApp({
      claimImpl: async (userId) => {
        if (claimed.has(userId)) return { rewarded: false, reason: "duplicate_account" };
        claimed.add(userId);
        return { rewarded: true, tokenCount: 1 };
      },
    });
    const first = await claimRequest(app.app);
    const second = await claimRequest(app.app);
    expect(first.status).toBe(200);
    expect(first.body).toEqual({ reward: { rewarded: true, tokenCount: 1 } });
    expect(second.status).toBe(200);
    expect(second.body).toEqual({ reward: { rewarded: false, reason: "duplicate_account" } });
    expect(claimed.size).toBe(1);
    expect(app.claim).toHaveBeenCalledTimes(2);
    expect(app.claim).toHaveBeenNthCalledWith(1, 7, { inviteCode: CODE, verifiedEmail: EMAIL });
    expect(app.claim).toHaveBeenNthCalledWith(2, 7, { inviteCode: CODE, verifiedEmail: EMAIL });
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.personal_invite_claimed", outcome: "success", userId: 7 }));
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.personal_invite_claimed", outcome: "denied", detail: "rewarded false duplicate_account" }));
  });

  it("answers 503 with the typed sentence on a store failure and records a failure", async () => {
    const app = makeApp({ claimError: new Error("Database unavailable") });
    const res = await claimRequest(app.app);
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ error: AGENT_ERROR.personalInviteUnavailable, code: "personal_invite_unavailable"});
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(app.events).toContainEqual(expect.objectContaining({
      action: "agent.personal_invite_claimed", outcome: "failure", userId: 7, grantId: 1,
    }));
    expect(JSON.stringify(app.events)).not.toContain("Database unavailable");
  });

  it("answers 503 when the verified-email read fails and records a failure", async () => {
    const app = makeApp({ verifiedEmailError: new Error("Database unavailable") });
    const res = await claimRequest(app.app);
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ error: AGENT_ERROR.personalInviteUnavailable, code: "personal_invite_unavailable"});
    expect(app.claim).not.toHaveBeenCalled();
    expect(app.events).toContainEqual(expect.objectContaining({
      action: "agent.personal_invite_claimed", outcome: "failure", userId: 7, grantId: 1,
    }));
  });
});

describe("agent personal invite claim auth refusals (D-443 (2), D-1580)", () => {
  it("refuses a missing, invalid, revoked, expired, paused or over-cap grant without claiming", async () => {
    const missing = makeApp();
    expect((await request(missing.app).post("/api/agent/v1/personal-invite/claim").send({ inviteCode: CODE })).status).toBe(401);
    expect(missing.claim).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const invalid = makeApp();
    expect((await auth(request(invalid.app).post("/api/agent/v1/personal-invite/claim")).set("Authorization", "Bearer not-a-key").send({ inviteCode: CODE })).status).toBe(401);
    expect(invalid.claim).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const revoked = makeApp({ grant: grantFor({ revokedAt: NOW }) });
    expect((await claimRequest(revoked.app)).status).toBe(401);
    expect(revoked.claim).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const expired = makeApp({ grant: grantFor({ expiresAt: new Date(NOW.getTime() - 1) }) });
    expect((await claimRequest(expired.app)).status).toBe(401);
    expect(expired.claim).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const paused = makeApp({ paused: true });
    expect((await claimRequest(paused.app)).status).toBe(403);
    expect(paused.claim).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const capped = makeApp();
    for (let i = 0; i < AGENT_HOURLY_CALL_CAP; i += 1) {
      expect((await claimRequest(capped.app)).status).toBe(200);
    }
    const over = await claimRequest(capped.app);
    expect(over.status).toBe(429);
    expect(over.body).toEqual({ error: AGENT_ERROR.rateLimited, code: "rate_limited"});
  });
});
