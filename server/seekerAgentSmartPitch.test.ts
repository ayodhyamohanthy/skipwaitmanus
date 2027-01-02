// AGENT-ACT-smart-pitch (D-443 (2)): an agent acting for a seeker generates the same
// resume-grounded starting draft the ask composer's "Generate a starting draft" button
// produces, on the grant owner's own resume and job link. Needs the existing `draft`
// scope; every call records one audit event whose detail carries only the attachment id
// and pdfUsed, never the draft text, resume content, file name or company domain.
import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AGENT_ERROR, AGENT_HOURLY_CALL_CAP, agentSmartPitchResultSchema } from "../shared/seekerAgents";
import { AI_CAP_NOTICE } from "./_core/modelRouter";
import { registerSeekerAgentRoutes, resetAgentCallWindowsForTest, type GrantRow, type SeekerAgentRouteDeps } from "./seekerAgentRoutes";

const NOW = new Date("2026-12-20T09:00:00.000Z");
const HOUR = 60 * 60 * 1000;
const KEY = "swa_" + "a".repeat(64);
const URL = "https://example.com/jobs/1";
const DRAFT = "Hi, I am interested in the role at example.com and would welcome your view on whether an introduction makes sense.";

const grantFor = (overrides: Partial<GrantRow> = {}): GrantRow => ({
  id: 1, userId: 7, name: "hunt-bot", keyPrefix: "swa_aaaa", canLookup: true, canDraft: true, canSend: false, autoSend: false,
  maxCreditsPerAsk: 10, maxCreditsPerDay: 20, maxCreditsPerWeek: 50, maxAsksPerDay: 3,
  expiresAt: new Date(NOW.getTime() + HOUR), revokedAt: null, lastUsedAt: null, createdAt: NOW,
  ...overrides,
});

type Harness = {
  app: express.Express;
  events: Array<{ action: string; outcome: string; detail?: string | null; userId?: number; grantId?: number | null }>;
  smartPitch: ReturnType<typeof vi.fn>;
  findGrantByKeyHash: ReturnType<typeof vi.fn>;
};

function makeApp(options: {
  enabled?: boolean;
  grant?: GrantRow | undefined;
  paused?: boolean;
  smartPitchDep?: false;
  smartPitchResult?: { draft: string; pdfUsed: boolean };
  smartPitchError?: unknown;
} = {}): Harness {
  const events: Harness["events"] = [];
  const smartPitch = vi.fn(async (_userId: number, _input: { attachmentId: number; targetRoleUrl: string; companyDomain?: string }) => {
    if (options.smartPitchError) throw options.smartPitchError;
    return options.smartPitchResult ?? { draft: DRAFT, pdfUsed: true };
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
    ...(options.smartPitchDep === false ? {} : {
      smartPitch: smartPitch as unknown as NonNullable<SeekerAgentRouteDeps["smartPitch"]>,
    }),
  });
  return { app, events, smartPitch, findGrantByKeyHash };
}

afterEach(() => resetAgentCallWindowsForTest());

const auth = (req: request.Test) => req.set("Authorization", `Bearer ${KEY}`);
const pitch = (app: express.Express, body: unknown = { attachmentId: 31, targetRoleUrl: URL }) =>
  auth(request(app).post("/api/agent/v1/smart-pitch")).send(body as object);

describe("agent smart-pitch switch (D-443 (2), AGENT-ACT-smart-pitch)", () => {
  it("answers 404 while the agent switch is off, before identity or store work", async () => {
    const off = makeApp({ enabled: false });
    const res = await pitch(off.app);
    expect(res.status).toBe(404);
    expect(off.findGrantByKeyHash).not.toHaveBeenCalled();
    expect(off.smartPitch).not.toHaveBeenCalled();
    expect(off.events).toEqual([]);
  });
});

describe("POST /api/agent/v1/smart-pitch (D-443 (2), AGENT-ACT-smart-pitch)", () => {
  it("calls the dep with the grant owner's id and returns the draft no-store", async () => {
    const h = makeApp();
    const res = await pitch(h.app);
    expect(res.status).toBe(200);
    expect(agentSmartPitchResultSchema.parse(res.body)).toEqual({ draft: DRAFT });
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(h.smartPitch).toHaveBeenCalledWith(7, { attachmentId: 31, targetRoleUrl: URL });
    expect(h.events).toContainEqual(expect.objectContaining({ action: "agent.smart_pitch", outcome: "success", userId: 7, grantId: 1, detail: "attachment 31, pdfUsed true" }));
  });

  it("passes an optional companyDomain through to the dep", async () => {
    const h = makeApp();
    const res = await pitch(h.app, { attachmentId: 31, targetRoleUrl: URL, companyDomain: "example.com" });
    expect(res.status).toBe(200);
    expect(h.smartPitch).toHaveBeenCalledWith(7, { attachmentId: 31, targetRoleUrl: URL, companyDomain: "example.com" });
  });

  it("returns the deterministic fallback draft for a non-PDF resume and records pdfUsed false", async () => {
    const fallback = "Hi, I’m interested in the opportunity at example.com. I’ve attached my resume and would appreciate your perspective.";
    const h = makeApp({ smartPitchResult: { draft: fallback, pdfUsed: false } });
    const res = await pitch(h.app);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ draft: fallback });
    expect(h.events).toContainEqual(expect.objectContaining({ action: "agent.smart_pitch", outcome: "success", detail: "attachment 31, pdfUsed false" }));
  });

  it("passes the deterministic AI-cap fallback through unchanged", async () => {
    const capped = `${DRAFT}\n\n${AI_CAP_NOTICE}`;
    const h = makeApp({ smartPitchResult: { draft: capped, pdfUsed: true } });
    const res = await pitch(h.app);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ draft: capped });
  });

  it("answers 403 when the grant lacks the draft scope and never calls the dep", async () => {
    const h = makeApp({ grant: grantFor({ canDraft: false }) });
    const res = await pitch(h.app);
    expect(res.status).toBe(403);
    expect(res.body).toEqual({ error: AGENT_ERROR.smartPitchScope, code: "smart_pitch_scope"});
    expect(h.smartPitch).not.toHaveBeenCalled();
    expect(h.events).toContainEqual(expect.objectContaining({ action: "agent.smart_pitch", outcome: "denied", detail: AGENT_ERROR.smartPitchScope }));
  });

  it("answers 400 for invalid bodies and an invalid target role URL without calling the dep", async () => {
    const h = makeApp();
    for (const body of [
      {},
      { attachmentId: 0, targetRoleUrl: URL },
      { attachmentId: 1.5, targetRoleUrl: URL },
      { attachmentId: "31", targetRoleUrl: URL },
      { attachmentId: 31 },
      { attachmentId: 31, targetRoleUrl: URL, extra: true },
    ]) {
      const res = await pitch(h.app, body);
      expect(res.status).toBe(400);
      expect(typeof res.body.error).toBe("string");
    }
    const badUrl = await pitch(h.app, { attachmentId: 31, targetRoleUrl: "not-a-url" });
    expect(badUrl.status).toBe(400);
    expect(badUrl.body).toEqual({ error: "Add a valid Target Role URL and uploaded resume first", code: "draft_target_and_resume_required"});
    expect(h.smartPitch).not.toHaveBeenCalled();
  });

  it("answers 403 when the attachment is missing or belongs to another person", async () => {
    const h = makeApp({ smartPitchError: new Error("Your private resume is unavailable") });
    const res = await pitch(h.app);
    expect(res.status).toBe(403);
    expect(res.body).toEqual({ error: "Your private resume is unavailable", code: "private_resume_unavailable"});
    expect(h.events).toContainEqual(expect.objectContaining({ action: "agent.smart_pitch", outcome: "denied", detail: "resume unavailable" }));
  });

  it("answers 503 with a plain fallback when the dep is not wired", async () => {
    const h = makeApp({ smartPitchDep: false });
    const res = await pitch(h.app);
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ error: AGENT_ERROR.smartPitchUnavailable, code: "smart_pitch_unavailable"});
    expect(h.events).toContainEqual(expect.objectContaining({ action: "agent.smart_pitch", outcome: "failure", detail: "smart pitch unavailable" }));
  });

  it("answers 503 with a plain fallback when the dep fails and never leaks the raw error", async () => {
    const h = makeApp({ smartPitchError: new Error("Database unavailable") });
    const res = await pitch(h.app);
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ error: AGENT_ERROR.smartPitchUnavailable, code: "smart_pitch_unavailable"});
    expect(h.events).toContainEqual(expect.objectContaining({ action: "agent.smart_pitch", outcome: "failure", detail: "smart pitch failed" }));
  });

  it("records only the attachment id and pdfUsed in the audit log, never the draft, resume, file name or company domain", async () => {
    const h = makeApp({ smartPitchResult: { draft: "SECRET_DRAFT_TEXT", pdfUsed: true } });
    const res = await pitch(h.app, { attachmentId: 31, targetRoleUrl: URL, companyDomain: "secret-company.example" });
    expect(res.status).toBe(200);
    const logged = JSON.stringify(h.events);
    expect(logged).toContain("attachment 31, pdfUsed true");
    expect(logged).not.toContain("SECRET_DRAFT_TEXT");
    expect(logged).not.toContain("secret-company.example");
    expect(logged).not.toContain("Avery");
    expect(logged).not.toContain("resume.pdf");
  });
});

describe("agent smart-pitch auth refusals (D-443 (2), AGENT-ACT-smart-pitch)", () => {
  it("refuses missing, revoked, expired, paused and over-cap grants as the existing routes do", async () => {
    const missing = makeApp({ grant: undefined });
    expect((await pitch(missing.app)).status).toBe(401);
    expect(missing.smartPitch).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const revoked = makeApp({ grant: grantFor({ revokedAt: NOW }) });
    expect((await pitch(revoked.app)).status).toBe(401);
    expect(revoked.smartPitch).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const expired = makeApp({ grant: grantFor({ expiresAt: new Date(NOW.getTime() - 1) }) });
    expect((await pitch(expired.app)).status).toBe(401);
    expect(expired.smartPitch).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const paused = makeApp({ paused: true });
    expect((await pitch(paused.app)).status).toBe(403);
    expect(paused.smartPitch).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const capped = makeApp();
    for (let i = 0; i < AGENT_HOURLY_CALL_CAP; i += 1) expect((await pitch(capped.app)).status).toBe(200);
    const over = await pitch(capped.app);
    expect(over.status).toBe(429);
    expect(over.body).toEqual({ error: AGENT_ERROR.rateLimited, code: "rate_limited"});
  });

  it("applies the 30-per-minute route limiter with Retry-After beside the per-grant cap", async () => {
    const h = makeApp();
    let nextId = 100;
    h.findGrantByKeyHash.mockImplementation(async () => grantFor({ id: nextId++ }));
    for (let i = 0; i < 30; i += 1) expect((await pitch(h.app)).status).toBe(200);
    const over = await pitch(h.app);
    expect(over.status).toBe(429);
    expect(over.body).toEqual({ error: AGENT_ERROR.rateLimited, code: "rate_limited"});
    expect(over.headers["retry-after"]).toBeDefined();
  });
});
