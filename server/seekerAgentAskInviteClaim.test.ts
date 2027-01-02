// AGENT-ACT-ask-invite-claim (D-443 (2), D-5200000): an agent acting for a verified referrer claims
// a one-time direct referral invite link (/r/:token) through the same `claimAskInvite` store and
// BYOR_LINK_ENABLED gate the person's `POST /api/ask-invites/:token/claim` route uses, needing the
// existing `send` scope. The token travels only in the strict `{ token }` JSON body; it never enters
// a URL, audit event, log or error text.
import { createHash } from "node:crypto";
import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ASK_INVITE_CLAIM_OUTCOMES, ASK_INVITE_TOKEN_PATTERN } from "../shared/askInvites";
import {
  AGENT_ERROR,
  AGENT_HOURLY_CALL_CAP,
  agentAskInviteClaimBodySchema,
  agentAskInviteClaimResponseSchema,
} from "../shared/seekerAgents";
import { AskInviteClaimError, type AskInviteClaimErrorCode, type AskInviteClaimOutcome } from "./askInvites";
import { registerAskInviteRoutes } from "./askInviteRoutes";
import {
  registerSeekerAgentRoutes, resetAgentCallWindowsForTest,
  type GrantRow, type SeekerAgentRouteDeps,
} from "./seekerAgentRoutes";

const NOW = new Date("2026-12-31T09:00:00.000Z");
const HOUR = 60 * 60 * 1000;
const KEY = "swa_" + "c".repeat(64);
const KEY_B = "swa_" + "d".repeat(64);
const TOKEN = "t".repeat(43);
const keyHash = (key: string) => createHash("sha256").update(key).digest("hex");

type ClaimResult = { outcome: AskInviteClaimOutcome };

const grantFor = (overrides: Partial<GrantRow> = {}): GrantRow => ({
  id: 1, userId: 7, name: "referrer-bot", keyPrefix: "swa_cccc", canLookup: true, canDraft: true, canSend: true, autoSend: false,
  maxCreditsPerAsk: 10, maxCreditsPerDay: 20, maxCreditsPerWeek: 50, maxAsksPerDay: 3,
  expiresAt: new Date(NOW.getTime() + HOUR), revokedAt: null, lastUsedAt: null, createdAt: NOW,
  ...overrides,
});

type Harness = {
  app: express.Express;
  events: Array<{ action: string; outcome: string; detail?: string | null; userId?: number; grantId?: number | null }>;
  claim: ReturnType<typeof vi.fn>;
  findGrantByKeyHash: ReturnType<typeof vi.fn>;
};

function makeApp(options: {
  enabled?: boolean;
  grant?: GrantRow | undefined;
  paused?: boolean;
  askInviteClaimDep?: false;
  claimResult?: ClaimResult;
  claimImpl?: (userId: number, token: string) => Promise<ClaimResult>;
  claimError?: unknown;
  findGrantByKeyHashImpl?: (hash: string) => GrantRow | undefined;
} = {}): Harness {
  vi.stubEnv("BYOR_LINK_ENABLED", "true");
  const events: Harness["events"] = [];
  const claim = vi.fn(async (userId: number, token: string): Promise<ClaimResult> => {
    if (options.claimError) throw options.claimError;
    if (options.claimImpl) return options.claimImpl(userId, token);
    return options.claimResult ?? { outcome: "delivered" };
  });
  const findGrantByKeyHash = vi.fn(async (hash: string) => {
    if (options.findGrantByKeyHashImpl) return options.findGrantByKeyHashImpl(hash);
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
    allowedUser: userId => userId === 7 || userId === 42,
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
    ...(options.askInviteClaimDep === false ? {} : {
      askInviteClaim: {
        claim: claim as unknown as NonNullable<SeekerAgentRouteDeps["askInviteClaim"]>["claim"],
      },
    }),
  });
  return { app, events, claim, findGrantByKeyHash };
}

afterEach(() => { vi.unstubAllEnvs(); resetAgentCallWindowsForTest(); });

const auth = (req: request.Test, key = KEY) => req.set("Authorization", `Bearer ${key}`);
const claimRequest = (app: express.Express, body: unknown = { token: TOKEN }, key = KEY) =>
  auth(request(app).post("/api/agent/v1/ask-invites/claim"), key).send(body as object);

describe("shared ask-invite claim schemas and errors (D-443 (2), D-5200000)", () => {
  it("validates the strict { token } body and the { outcome } response and exposes the three sentences", () => {
    expect(agentAskInviteClaimBodySchema.parse({ token: TOKEN })).toEqual({ token: TOKEN });
    for (const token of [TOKEN.slice(1), `${TOKEN}a`, "a".repeat(42), "a".repeat(44), `${"a".repeat(42)}+`, `${"a".repeat(42)}.`, ""]) {
      expect(agentAskInviteClaimBodySchema.safeParse({ token }).success).toBe(false);
    }
    expect(agentAskInviteClaimBodySchema.safeParse({}).success).toBe(false);
    expect(agentAskInviteClaimBodySchema.safeParse({ token: TOKEN, extra: true }).success).toBe(false);
    expect(agentAskInviteClaimBodySchema.safeParse({ token: TOKEN, userId: 99 }).success).toBe(false);
    expect(ASK_INVITE_TOKEN_PATTERN.test(TOKEN)).toBe(true);
    expect(agentAskInviteClaimResponseSchema.parse({ outcome: "delivered" })).toEqual({ outcome: "delivered" });
    for (const outcome of ASK_INVITE_CLAIM_OUTCOMES) {
      expect(agentAskInviteClaimResponseSchema.parse({ outcome })).toEqual({ outcome });
    }
    expect(agentAskInviteClaimResponseSchema.safeParse({ outcome: "claimed" }).success).toBe(false);
    expect(agentAskInviteClaimResponseSchema.safeParse({ outcome: "delivered", extra: true }).success).toBe(false);
    expect(AGENT_ERROR.askInviteClaimScope).toBe("This agent cannot claim referral invites");
    expect(AGENT_ERROR.askInviteClaimInvalid).toBe("A referral invite token is required");
    expect(AGENT_ERROR.askInviteClaimUnavailable).toBe("We could not claim that referral request right now. Try again in a moment.");
  });
});

describe("POST /api/agent/v1/ask-invites/claim switch, gate, scope and validation (D-443 (2), D-5200000)", () => {
  it("answers 404 while the agent switch is off, before identity or store work", async () => {
    const off = makeApp({ enabled: false });
    const res = await claimRequest(off.app);
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: "Not found", code: "not_found"});
    expect(off.findGrantByKeyHash).not.toHaveBeenCalled();
    expect(off.claim).not.toHaveBeenCalled();
  });

  it("answers 404 This link is not available while BYOR_LINK_ENABLED is off, before identity or store work", async () => {
    const app = makeApp();
    vi.stubEnv("BYOR_LINK_ENABLED", "false");
    const res = await claimRequest(app.app);
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: "This link is not available", code: "link_not_available"});
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(app.findGrantByKeyHash).not.toHaveBeenCalled();
    expect(app.claim).not.toHaveBeenCalled();
    expect(res.text).not.toContain(TOKEN);
  });

  it("refuses a lookup-only or draft-only grant with 403 and never claims", async () => {
    for (const grant of [grantFor({ canLookup: true, canDraft: false, canSend: false }), grantFor({ canLookup: false, canDraft: true, canSend: false })]) {
      resetAgentCallWindowsForTest();
      const app = makeApp({ grant });
      const res = await claimRequest(app.app);
      expect(res.status).toBe(403);
      expect(res.body).toEqual({ error: AGENT_ERROR.askInviteClaimScope, code: "ask_invite_claim_scope"});
      expect(res.headers["cache-control"]).toBe("private, no-store");
      expect(app.claim).not.toHaveBeenCalled();
      expect(app.events).toContainEqual(expect.objectContaining({
        action: "agent.ask_invite_claimed", outcome: "denied", detail: AGENT_ERROR.askInviteClaimScope,
      }));
    }
  });

  it("answers 400 with the typed sentence for a missing, blank, malformed or unknown-field body without calling the store", async () => {
    const bodies = [{}, { token: "" }, { token: "   " }, { token: TOKEN.slice(1) }, { token: `${TOKEN}a` }, { token: `${"a".repeat(42)}+` }, { token: TOKEN, extra: true }, { token: TOKEN, userId: 99 }];
    for (const body of bodies) {
      resetAgentCallWindowsForTest();
      const app = makeApp();
      const res = await claimRequest(app.app, body);
      expect(res.status).toBe(400);
      expect(res.body).toEqual({ error: AGENT_ERROR.askInviteClaimInvalid, code: "ask_invite_claim_invalid"});
      expect(res.headers["cache-control"]).toBe("private, no-store");
      expect(app.claim).not.toHaveBeenCalled();
      expect(app.events).toContainEqual(expect.objectContaining({
        action: "agent.ask_invite_claimed", outcome: "denied", detail: "invalid input",
      }));
    }
  });

  it("answers 503 with the typed unavailable sentence when the dep is not wired", async () => {
    const app = makeApp({ askInviteClaimDep: false });
    const res = await claimRequest(app.app);
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ error: AGENT_ERROR.askInviteClaimUnavailable, code: "ask_invite_claim_unavailable"});
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(app.events).toContainEqual(expect.objectContaining({
      action: "agent.ask_invite_claimed", outcome: "failure", userId: 7, grantId: 1,
    }));
  });
});

describe("POST /api/agent/v1/ask-invites/claim (D-443 (2), D-5200000)", () => {
  it("claims the invite for the grant owner through the store and answers the strict { outcome } for each outcome", async () => {
    for (const outcome of ASK_INVITE_CLAIM_OUTCOMES) {
      resetAgentCallWindowsForTest();
      const app = makeApp({ claimResult: { outcome } });
      const res = await claimRequest(app.app);
      expect(res.status).toBe(200);
      expect(res.headers["cache-control"]).toBe("private, no-store");
      expect(agentAskInviteClaimResponseSchema.parse(res.body)).toEqual({ outcome });
      expect(app.claim).toHaveBeenCalledTimes(1);
      expect(app.claim).toHaveBeenCalledWith(7, TOKEN);
      expect(app.events).toContainEqual(expect.objectContaining({
        action: "agent.ask_invite_claimed", outcome: "success", userId: 7, grantId: 1, detail: outcome,
      }));
      const serialized = JSON.stringify(app.events);
      expect(serialized).not.toContain(TOKEN);
      expect(serialized).not.toContain(keyHash(TOKEN));
      expect(serialized).not.toMatch(/request|link|company|seeker/i);
    }
  });

  it("always uses the grant owner's user id and the body token, never a body user id and never a session", async () => {
    const app = makeApp({ grant: grantFor({ userId: 42 }) });
    const res = await claimRequest(app.app, { token: TOKEN });
    expect(res.status).toBe(200);
    expect(app.claim).toHaveBeenCalledWith(42, TOKEN);
    const withUserId = makeApp();
    const rejected = await claimRequest(withUserId.app, { token: TOKEN, userId: 99 });
    expect(rejected.status).toBe(400);
    expect(withUserId.claim).not.toHaveBeenCalled();
  });

  it("replays the store's own outcome on a repeat claim without charging or delivering twice", async () => {
    let calls = 0;
    const app = makeApp({
      claimImpl: async () => {
        calls += 1;
        return { outcome: "delivered" };
      },
    });
    const first = await claimRequest(app.app);
    const second = await claimRequest(app.app);
    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(first.body).toEqual({ outcome: "delivered" });
    expect(second.body).toEqual({ outcome: "delivered" });
    expect(calls).toBe(2);
    expect(app.claim).toHaveBeenNthCalledWith(1, 7, TOKEN);
    expect(app.claim).toHaveBeenNthCalledWith(2, 7, TOKEN);
    expect(app.events.filter(e => e.outcome === "success")).toHaveLength(2);
  });

  it("maps every AskInviteClaimError code exactly as the person route does and never echoes the token", async () => {
    const cases: Array<[AskInviteClaimErrorCode, number, string]> = [
      ["not_available", 404, "This link is not available"],
      ["company_email_required", 403, "company_email_required"],
      ["referrer_unavailable", 403, "referrer_unavailable"],
      ["link_used", 409, "link_used"],
      ["link_expired", 409, "link_expired"],
      ["link_revoked", 409, "link_revoked"],
      ["ask_unavailable", 409, "ask_unavailable"],
    ];
    for (const [code, status, error] of cases) {
      resetAgentCallWindowsForTest();
      const app = makeApp({ claimError: new AskInviteClaimError(code) });
      const res = await claimRequest(app.app);
      expect(res.status).toBe(status);
      expect(res.body).toEqual({ error, code: code === "not_available" ? "link_not_available" : code });
      expect(res.headers["cache-control"]).toBe("private, no-store");
      expect(res.text).not.toContain(TOKEN);
      expect(app.events).toContainEqual(expect.objectContaining({
        action: "agent.ask_invite_claimed", outcome: "denied", userId: 7, grantId: 1,
      }));
      expect(JSON.stringify(app.events)).not.toContain(TOKEN);
    }
  });

  it("answers 503 with the typed sentence on an unexpected store throw and records a failure without the error text or token", async () => {
    const app = makeApp({ claimError: new Error(`Database unavailable for ${TOKEN}`) });
    const res = await claimRequest(app.app);
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ error: AGENT_ERROR.askInviteClaimUnavailable, code: "ask_invite_claim_unavailable"});
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.text).not.toContain(TOKEN);
    expect(res.text).not.toContain("Database unavailable");
    expect(app.events).toContainEqual(expect.objectContaining({
      action: "agent.ask_invite_claimed", outcome: "failure", userId: 7, grantId: 1,
    }));
    expect(JSON.stringify(app.events)).not.toContain(TOKEN);
    expect(JSON.stringify(app.events)).not.toContain("Database unavailable");
  });

  it("keeps the person route session-only and unchanged beside the new agent route", async () => {
    vi.stubEnv("BYOR_LINK_ENABLED", "true");
    const app = express();
    app.use(express.json());
    registerAskInviteRoutes(app, { resolveIdentity: async () => undefined } as never);
    expect(registerSeekerAgentRoutes).toBeTypeOf("function");
    const res = await request(app).post(`/api/ask-invites/${TOKEN}/claim`).send({});
    expect(res.status).toBe(401);
    expect(res.body).toEqual({ error: "Sign in to claim this referral request" });
  });
});

describe("agent ask-invite claim auth refusals and limiter (D-443 (2), D-5200000)", () => {
  it("refuses a missing, invalid, revoked, expired, paused or over-cap grant without claiming", async () => {
    const missing = makeApp();
    expect((await request(missing.app).post("/api/agent/v1/ask-invites/claim").send({ token: TOKEN })).status).toBe(401);
    expect(missing.claim).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const invalid = makeApp();
    expect((await auth(request(invalid.app).post("/api/agent/v1/ask-invites/claim")).set("Authorization", "Bearer not-a-key").send({ token: TOKEN })).status).toBe(401);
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

  it("answers 429 at the route's 30/min limiter with the typed rateLimited body", async () => {
    const app = makeApp({
      findGrantByKeyHashImpl: hash => (hash === keyHash(KEY) ? grantFor({ id: 1, userId: 7 }) : grantFor({ id: 2, userId: 7, keyPrefix: "swa_dddd" })),
    });
    for (let i = 0; i < 20; i += 1) {
      expect((await claimRequest(app.app, { token: TOKEN }, KEY)).status).toBe(200);
    }
    for (let i = 0; i < 10; i += 1) {
      expect((await claimRequest(app.app, { token: TOKEN }, KEY_B)).status).toBe(200);
    }
    const over = await claimRequest(app.app, { token: TOKEN }, KEY_B);
    expect(over.status).toBe(429);
    expect(over.body).toEqual({ error: AGENT_ERROR.rateLimited, code: "rate_limited"});
    expect(over.headers["cache-control"]).toBe("private, no-store");
  });
});
