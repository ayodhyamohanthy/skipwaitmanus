// AGENT-ACT-personal-invite (D-443 (2), D-983): an agent acting for a seeker gets the grant owner's
// own personal invite link through the same idempotent get-or-create store the person's /share page
// uses. Any live grant may read it; the code never enters the audit event, logs or error text.
import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  AGENT_ERROR,
  AGENT_HOURLY_CALL_CAP,
  agentPersonalInviteResponseSchema,
} from "../shared/seekerAgents";
import {
  registerSeekerAgentRoutes, resetAgentCallWindowsForTest,
  type GrantRow, type SeekerAgentRouteDeps,
} from "./seekerAgentRoutes";

const NOW = new Date("2026-12-21T09:00:00.000Z");
const HOUR = 60 * 60 * 1000;
const KEY = "swa_" + "c".repeat(64);
const CODE = "r7-1a2b3c4d";
const UNAVAILABLE = "Personal invite links are unavailable right now. Try again in a moment.";

const grantFor = (overrides: Partial<GrantRow> = {}): GrantRow => ({
  id: 1, userId: 7, name: "share-bot", keyPrefix: "swa_cccc", canLookup: true, canDraft: true, canSend: false, autoSend: false,
  maxCreditsPerAsk: 10, maxCreditsPerDay: 20, maxCreditsPerWeek: 50, maxAsksPerDay: 3,
  expiresAt: new Date(NOW.getTime() + HOUR), revokedAt: null, lastUsedAt: null, createdAt: NOW,
  ...overrides,
});

type Harness = {
  app: express.Express;
  events: Array<{ action: string; outcome: string; detail?: string | null; userId?: number; grantId?: number | null }>;
  getOrCreate: ReturnType<typeof vi.fn>;
  findGrantByKeyHash: ReturnType<typeof vi.fn>;
};

function makeApp(options: {
  enabled?: boolean;
  grant?: GrantRow | undefined;
  paused?: boolean;
  personalInviteDep?: false;
  getOrCreateResult?: { inviteCode: string };
  getOrCreateError?: unknown;
  getOrCreateImpl?: (userId: number) => Promise<{ inviteCode: string }>;
} = {}): Harness {
  const events: Harness["events"] = [];
  const getOrCreate = vi.fn(async (userId: number) => {
    if (options.getOrCreateImpl) return options.getOrCreateImpl(userId);
    if (options.getOrCreateError) throw options.getOrCreateError;
    return options.getOrCreateResult ?? { inviteCode: CODE };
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
    ...(options.personalInviteDep === false ? {} : {
      personalInvite: {
        getOrCreate: getOrCreate as unknown as NonNullable<SeekerAgentRouteDeps["personalInvite"]>["getOrCreate"],
      },
    }),
  });
  return { app, events, getOrCreate, findGrantByKeyHash };
}

afterEach(() => resetAgentCallWindowsForTest());

const auth = (req: request.Test) => req.set("Authorization", `Bearer ${KEY}`);
const inviteRequest = (app: express.Express) => auth(request(app).get("/api/agent/v1/personal-invite"));

describe("shared personal invite response schema (D-443 (2), D-983)", () => {
  it("accepts the strict invite shape, trims the code and rejects unknown fields", () => {
    expect(agentPersonalInviteResponseSchema.parse({ invite: { inviteCode: "  r7-1a2b3c4d  " } })).toEqual({
      invite: { inviteCode: "r7-1a2b3c4d" },
    });
    expect(agentPersonalInviteResponseSchema.safeParse({ invite: { inviteCode: CODE }, locked: false }).success).toBe(false);
    expect(agentPersonalInviteResponseSchema.safeParse({ invite: { inviteCode: CODE, extra: true } }).success).toBe(false);
    expect(agentPersonalInviteResponseSchema.safeParse({ invite: { inviteCode: "" } }).success).toBe(false);
    expect(agentPersonalInviteResponseSchema.safeParse({ invite: { inviteCode: "x".repeat(65) } }).success).toBe(false);
    expect(agentPersonalInviteResponseSchema.safeParse({ invite: { inviteCode: 12 } }).success).toBe(false);
    expect(agentPersonalInviteResponseSchema.safeParse({ inviteCode: CODE }).success).toBe(false);
  });
});

describe("agent personal invite switch and unavailable store (D-443 (2), D-983)", () => {
  it("answers 404 while the agent switch is off, before identity or store work", async () => {
    const off = makeApp({ enabled: false });
    expect((await inviteRequest(off.app)).status).toBe(404);
    expect(off.findGrantByKeyHash).not.toHaveBeenCalled();
    expect(off.getOrCreate).not.toHaveBeenCalled();
  });

  it("answers 503 with the typed unavailable sentence when the dep is not wired", async () => {
    const app = makeApp({ personalInviteDep: false });
    const res = await inviteRequest(app.app);
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ error: AGENT_ERROR.personalInviteUnavailable, code: "personal_invite_unavailable"});
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(app.events).toContainEqual(expect.objectContaining({
      action: "agent.personal_invite_read", outcome: "failure", userId: 7, grantId: 1,
    }));
  });
});

describe("GET /api/agent/v1/personal-invite (D-443 (2), D-983)", () => {
  it("lets a lookup-only grant read the grant owner's own code and records no code in the audit event", async () => {
    const app = makeApp({ grant: grantFor({ canLookup: false, canDraft: false, canSend: false }) });
    const res = await inviteRequest(app.app);
    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(agentPersonalInviteResponseSchema.parse(res.body)).toEqual({ invite: { inviteCode: CODE } });
    expect(app.getOrCreate).toHaveBeenCalledWith(7);
    expect(app.events).toContainEqual(expect.objectContaining({
      action: "agent.personal_invite_read", outcome: "success", userId: 7, grantId: 1,
    }));
    expect(JSON.stringify(app.events)).not.toContain(CODE);
  });

  it("lets a send-scope grant read the same own code through the same call", async () => {
    const app = makeApp({ grant: grantFor({ canSend: true }) });
    const res = await inviteRequest(app.app);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ invite: { inviteCode: CODE } });
    expect(app.getOrCreate).toHaveBeenCalledWith(7);
  });

  it("returns the same code on replay and never creates a second row", async () => {
    const rows = new Map<number, string>();
    const app = makeApp({
      getOrCreateImpl: async (userId: number) => {
        const existing = rows.get(userId);
        if (existing) return { inviteCode: existing };
        const inviteCode = `r${userId}-${"a".repeat(8)}`;
        rows.set(userId, inviteCode);
        return { inviteCode };
      },
    });
    const first = await inviteRequest(app.app);
    const second = await inviteRequest(app.app);
    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(first.body).toEqual({ invite: { inviteCode: "r7-aaaaaaaa" } });
    expect(second.body).toEqual(first.body);
    expect(rows.size).toBe(1);
    expect(app.getOrCreate).toHaveBeenCalledTimes(2);
    expect(app.getOrCreate).toHaveBeenNthCalledWith(1, 7);
    expect(app.getOrCreate).toHaveBeenNthCalledWith(2, 7);
  });

  it("never returns another person's code", async () => {
    const codes = new Map<number, string>([[7, "r7-aaaaaaaa"], [8, "r8-bbbbbbbb"]]);
    const app = makeApp({ getOrCreateImpl: async (userId: number) => ({ inviteCode: codes.get(userId) ?? "r0-unknown" }) });
    const res = await inviteRequest(app.app);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ invite: { inviteCode: "r7-aaaaaaaa" } });
    expect(app.getOrCreate).toHaveBeenCalledWith(7);
    expect(JSON.stringify(res.body)).not.toContain("r8-bbbbbbbb");
  });

  it("answers 503 with the typed unavailable sentence on a store failure and records a failure", async () => {
    const app = makeApp({ getOrCreateError: new Error("Database unavailable") });
    const res = await inviteRequest(app.app);
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ error: AGENT_ERROR.personalInviteUnavailable, code: "personal_invite_unavailable"});
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(app.events).toContainEqual(expect.objectContaining({
      action: "agent.personal_invite_read", outcome: "failure", userId: 7, grantId: 1,
    }));
    expect(JSON.stringify(app.events)).not.toContain("Database unavailable");
  });

  it("refuses revoked, expired, paused and over-cap grants as the existing routes do", async () => {
    const revoked = makeApp({ grant: grantFor({ revokedAt: NOW }) });
    expect((await inviteRequest(revoked.app)).status).toBe(401);
    expect(revoked.getOrCreate).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const expired = makeApp({ grant: grantFor({ expiresAt: new Date(NOW.getTime() - 1) }) });
    expect((await inviteRequest(expired.app)).status).toBe(401);
    expect(expired.getOrCreate).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const paused = makeApp({ paused: true });
    expect((await inviteRequest(paused.app)).status).toBe(403);
    expect(paused.getOrCreate).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const capped = makeApp();
    for (let i = 0; i < AGENT_HOURLY_CALL_CAP; i += 1) {
      expect((await inviteRequest(capped.app)).status).toBe(200);
    }
    const over = await inviteRequest(capped.app);
    expect(over.status).toBe(429);
    expect(over.body).toEqual({ error: AGENT_ERROR.rateLimited, code: "rate_limited"});
  });

  it("refuses a missing, malformed or unknown key with 401 and never calls the store", async () => {
    const app = makeApp();
    expect((await request(app.app).get("/api/agent/v1/personal-invite")).status).toBe(401);
    expect((await request(app.app).get("/api/agent/v1/personal-invite").set("Authorization", "Bearer nope")).status).toBe(401);
    const unknown = makeApp({ grant: undefined });
    const res = await inviteRequest(unknown.app);
    expect(res.status).toBe(401);
    expect(res.body).toEqual({ error: AGENT_ERROR.badKey, code: "unknown_key"});
    expect(unknown.getOrCreate).not.toHaveBeenCalled();
  });
});
