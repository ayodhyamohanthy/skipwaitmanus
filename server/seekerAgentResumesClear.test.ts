// AGENT-ACT-resume-clear (D-443 (2), D-995): an agent acting for a seeker clears the grant owner's
// own saved draft resumes through the same clearUnattachedResumeUploads call the person's
// DELETE /api/documents/draft route uses. Clearing needs the existing `send` scope; any live grant
// may not clear without it. Every call records one audit event whose detail carries only the
// outcome and the cleared count, never a file name, file key or storage path.
import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AGENT_ERROR, AGENT_HOURLY_CALL_CAP, agentResumeClearResponseSchema } from "../shared/seekerAgents";
import { registerSeekerAgentRoutes, resetAgentCallWindowsForTest, type GrantRow, type SeekerAgentRouteDeps } from "./seekerAgentRoutes";

const NOW = new Date("2026-12-21T09:00:00.000Z");
const HOUR = 60 * 60 * 1000;
const KEY = "swa_" + "c".repeat(64);

const grantFor = (overrides: Partial<GrantRow> = {}): GrantRow => ({
  id: 1, userId: 7, name: "hunt-bot", keyPrefix: "swa_cccc", canLookup: true, canDraft: true, canSend: false, autoSend: false,
  maxCreditsPerAsk: 10, maxCreditsPerDay: 20, maxCreditsPerWeek: 50, maxAsksPerDay: 3,
  expiresAt: new Date(NOW.getTime() + HOUR), revokedAt: null, lastUsedAt: null, createdAt: NOW,
  ...overrides,
});

type Harness = {
  app: express.Express;
  events: Array<{ action: string; outcome: string; detail?: string | null; userId?: number; grantId?: number | null }>;
  clear: ReturnType<typeof vi.fn>;
  findGrantByKeyHash: ReturnType<typeof vi.fn>;
};

function makeApp(options: {
  enabled?: boolean;
  grant?: GrantRow | undefined;
  paused?: boolean;
  clearResumesDep?: false;
  clearResult?: { cleared: number };
  clearError?: unknown;
} = {}): Harness {
  const events: Harness["events"] = [];
  const clear = vi.fn(async (_userId: number) => {
    if (options.clearError) throw options.clearError;
    return options.clearResult ?? { cleared: 2 };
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
    ...(options.clearResumesDep === false ? {} : {
      clearResumes: clear as unknown as NonNullable<SeekerAgentRouteDeps["clearResumes"]>,
    }),
  });
  return { app, events, clear, findGrantByKeyHash };
}

afterEach(() => resetAgentCallWindowsForTest());

const auth = (req: request.Test) => req.set("Authorization", `Bearer ${KEY}`);
const clearRequest = (app: express.Express) => auth(request(app).delete("/api/agent/v1/resumes"));

describe("shared resume clear schema and errors (D-443 (2), D-995)", () => {
  it("validates the strict clear response and exposes the scope and unavailable sentences", () => {
    expect(agentResumeClearResponseSchema.parse({ cleared: 0 })).toEqual({ cleared: 0 });
    expect(agentResumeClearResponseSchema.parse({ cleared: 3 })).toEqual({ cleared: 3 });
    expect(agentResumeClearResponseSchema.safeParse({ cleared: -1 }).success).toBe(false);
    expect(agentResumeClearResponseSchema.safeParse({ cleared: 1.5 }).success).toBe(false);
    expect(agentResumeClearResponseSchema.safeParse({ cleared: 10_001 }).success).toBe(false);
    expect(agentResumeClearResponseSchema.safeParse({ cleared: 1, fileKeys: ["secret"] }).success).toBe(false);
    expect(AGENT_ERROR.resumeClearScope).toBe("This agent cannot clear saved resumes");
    expect(AGENT_ERROR.resumeClearUnavailable).toBe("Saved resumes could not be cleared right now. Try again in a moment.");
  });
});

describe("DELETE /api/agent/v1/resumes switch and unavailable store (D-443 (2), D-995)", () => {
  it("answers 404 while the agent switch is off, before identity or store work", async () => {
    const off = makeApp({ enabled: false });
    const res = await clearRequest(off.app);
    expect(res.status).toBe(404);
    expect(off.findGrantByKeyHash).not.toHaveBeenCalled();
    expect(off.clear).not.toHaveBeenCalled();
  });

  it("answers 503 with the typed sentence when the clear dep is not wired and records a failure", async () => {
    const app = makeApp({ grant: grantFor({ canSend: true }), clearResumesDep: false });
    const res = await clearRequest(app.app);
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ error: AGENT_ERROR.resumeClearUnavailable, code: "resume_clear_unavailable"});
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.resumes_clear", outcome: "failure" }));
  });
});

describe("DELETE /api/agent/v1/resumes (D-443 (2), D-995)", () => {
  it("clears only the grant owner's own unattached uploads and answers { cleared } with no-store", async () => {
    const app = makeApp({ grant: grantFor({ canSend: true }), clearResult: { cleared: 2 } });
    const res = await clearRequest(app.app);
    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(agentResumeClearResponseSchema.parse(res.body)).toEqual({ cleared: 2 });
    expect(app.clear).toHaveBeenCalledTimes(1);
    expect(app.clear).toHaveBeenCalledWith(7);
    expect(app.events).toContainEqual(expect.objectContaining({
      action: "agent.resumes_clear", outcome: "success", userId: 7, grantId: 1, detail: "cleared 2",
    }));
  });

  it("answers { cleared: 0 } on a replay and never records a file name or file key", async () => {
    const app = makeApp({
      grant: grantFor({ canSend: true }),
      clearResult: { cleared: 2, fileKeys: ["skipwait/private-referrals/x/Avery_CV.pdf"], fileName: "Avery_CV.pdf" } as never,
    });
    const first = await clearRequest(app.app);
    expect(first.status).toBe(200);
    expect(first.body).toEqual({ cleared: 2 });
    expect(JSON.stringify(first.body)).not.toMatch(/Avery_CV|fileKeys|private-referrals/);
    expect(JSON.stringify(app.events)).not.toMatch(/Avery_CV|fileKeys|private-referrals/);

    app.clear.mockResolvedValueOnce({ cleared: 0 });
    const replay = await clearRequest(app.app);
    expect(replay.status).toBe(200);
    expect(replay.body).toEqual({ cleared: 0 });
    expect(app.clear).toHaveBeenCalledTimes(2);
    expect(app.clear).toHaveBeenLastCalledWith(7);
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.resumes_clear", outcome: "success", detail: "cleared 0" }));
  });

  it("refuses a lookup-only or draft-only grant with 403 and never calls the clear store", async () => {
    for (const grant of [grantFor({ canLookup: true, canDraft: false, canSend: false }), grantFor({ canLookup: false, canDraft: true, canSend: false })]) {
      resetAgentCallWindowsForTest();
      const app = makeApp({ grant });
      const res = await clearRequest(app.app);
      expect(res.status).toBe(403);
      expect(res.body).toEqual({ error: AGENT_ERROR.resumeClearScope, code: "resume_clear_scope"});
      expect(app.clear).not.toHaveBeenCalled();
      expect(app.events).toContainEqual(expect.objectContaining({
        action: "agent.resumes_clear", outcome: "denied", detail: AGENT_ERROR.resumeClearScope,
      }));
    }
  });

  it("answers 503 with the typed sentence when the store fails and records a failure", async () => {
    const app = makeApp({ grant: grantFor({ canSend: true }), clearError: new Error("Database unavailable") });
    const res = await clearRequest(app.app);
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ error: AGENT_ERROR.resumeClearUnavailable, code: "resume_clear_unavailable"});
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.resumes_clear", outcome: "failure", userId: 7, grantId: 1 }));
    expect(JSON.stringify(app.events)).not.toMatch(/Database unavailable/);
  });
});

describe("agent resume clear auth refusals (D-443 (2), D-995)", () => {
  it("refuses a missing, invalid, revoked, expired, paused or over-cap grant as the existing routes do", async () => {
    const missing = makeApp({ grant: grantFor({ canSend: true }) });
    expect((await request(missing.app).delete("/api/agent/v1/resumes")).status).toBe(401);
    expect(missing.clear).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const invalid = makeApp({ grant: grantFor({ canSend: true }) });
    expect((await auth(request(invalid.app).delete("/api/agent/v1/resumes")).set("Authorization", "Bearer not-a-key")).status).toBe(401);
    expect(invalid.clear).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const revoked = makeApp({ grant: grantFor({ revokedAt: NOW, canSend: true }) });
    expect((await clearRequest(revoked.app)).status).toBe(401);
    expect(revoked.clear).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const expired = makeApp({ grant: grantFor({ expiresAt: new Date(NOW.getTime() - 1), canSend: true }) });
    expect((await clearRequest(expired.app)).status).toBe(401);
    expect(expired.clear).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const paused = makeApp({ paused: true, grant: grantFor({ canSend: true }) });
    expect((await clearRequest(paused.app)).status).toBe(403);
    expect(paused.clear).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const capped = makeApp({ grant: grantFor({ canSend: true }) });
    for (let i = 0; i < AGENT_HOURLY_CALL_CAP; i += 1) {
      expect((await clearRequest(capped.app)).status).toBe(200);
    }
    const over = await clearRequest(capped.app);
    expect(over.status).toBe(429);
    expect(over.body).toEqual({ error: AGENT_ERROR.rateLimited, code: "rate_limited"});
  });
});
