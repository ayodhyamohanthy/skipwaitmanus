// AGENT-ACT-resume-autofill (D-443 (2)): an agent acting for a seeker generates the same resume-based
// profile and reason suggestions the person's own POST /api/profile/resume-autofill answers, through the
// grant owner's own uploaded PDF resume, `draft` scope and shared 20/hour per-person budget. The audit
// detail carries only the attachment id, never a file name, file key, resume text or suggestion text.
import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AGENT_ERROR, AGENT_HOURLY_CALL_CAP } from "../shared/seekerAgents";
import { resumeAutofillResponseSchema } from "../shared/resumeAutofill";
import { createMemoryDurableLimitStore } from "./_core/memoryDurableLimitStore";
import { registerResumeAutofillRoutes, runResumeAutofill, type ResumeAutofillRouteDeps, type ResumeAutofillRunResult } from "./resumeAutofillRoutes";
import { registerSeekerAgentRoutes, resetAgentCallWindowsForTest, type GrantRow, type SeekerAgentRouteDeps } from "./seekerAgentRoutes";

const NOW = new Date("2026-12-25T09:00:00.000Z");
const HOUR = 60 * 60 * 1000;
const KEY = "swa_" + "a".repeat(64);
const RESUME_ATTACHMENT = { id: 31, fileKey: "private/owner/Avery_CV.pdf", mimeType: "application/pdf", fileSize: 512 };
const RESUME_BYTES = Buffer.from("%PDF-1.7\nowned document");
const RESUME_TEXT = "Senior Software Engineer\n8 years of professional experience\nSkills: TypeScript, React\nExperience\n• Reduced build time by 40%.";
const PERSON_ROUTE = "/api/profile/resume-autofill";
const AGENT_ROUTE = "/api/agent/v1/resume-autofill";

const SUGGESTIONS = {
  jobFunction: "Engineering",
  levelBand: "senior",
  yearsExperience: 8,
  topSkills: ["TypeScript", "React"],
  suggestedHighlights: ["Reduced build time by 40%"],
};

const grantFor = (overrides: Partial<GrantRow> = {}): GrantRow => ({
  id: 1, userId: 7, name: "hunt-bot", keyPrefix: "swa_aaaa", canLookup: true, canDraft: true, canSend: false, autoSend: false,
  maxCreditsPerAsk: 10, maxCreditsPerDay: 20, maxCreditsPerWeek: 50, maxAsksPerDay: 3,
  expiresAt: new Date(NOW.getTime() + HOUR), revokedAt: null, lastUsedAt: null, createdAt: NOW,
  ...overrides,
});

type RecordedEvent = { action: string; outcome: string; detail?: string | null; userId?: number; grantId?: number | null };

type Harness = {
  app: express.Express;
  events: RecordedEvent[];
  autofill: ReturnType<typeof vi.fn>;
  findGrantByKeyHash: ReturnType<typeof vi.fn>;
};

function makeApp(options: {
  enabled?: boolean;
  autofillEnabled?: (() => boolean) | null;
  grant?: GrantRow;
  noGrant?: boolean;
  paused?: boolean;
  result?: ResumeAutofillRunResult;
  error?: unknown;
  resumeAutofillDep?: false;
} = {}): Harness {
  const events: RecordedEvent[] = [];
  const autofill = vi.fn(async (_userId: number, _attachmentId: number): Promise<ResumeAutofillRunResult> => {
    if (options.error) throw options.error;
    return options.result ?? { ok: true, suggestions: SUGGESTIONS };
  });
  const findGrantByKeyHash = vi.fn(async () => (options.noGrant ? undefined : options.grant ?? grantFor()));
  const store = {
    findGrantByKeyHash,
    touchLastUsed: async () => undefined,
    isPaused: async () => options.paused ?? false,
    recordEvent: async (input: RecordedEvent) => { events.push(input); },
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
    ...(options.autofillEnabled === null || options.autofillEnabled === undefined ? {} : { resumeAutofillEnabled: options.autofillEnabled }),
    ...(options.resumeAutofillDep === false ? {} : { resumeAutofill: autofill as unknown as NonNullable<SeekerAgentRouteDeps["resumeAutofill"]> }),
  });
  return { app, events, autofill, findGrantByKeyHash };
}

const auth = (req: request.Test) => req.set("Authorization", `Bearer ${KEY}`);
const postAutofill = (app: express.Express, body: unknown = { attachmentId: 31 }) => auth(request(app).post(AGENT_ROUTE)).send(body);

afterEach(() => resetAgentCallWindowsForTest());

describe("agent resume-autofill switches (D-443 (2), AGENT-ACT-resume-autofill)", () => {
  it("answers 404 while the agent API switch is off, before key or store work", async () => {
    const h = makeApp({ enabled: false });
    const res = await postAutofill(h.app);
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: "Not found", code: "not_found"});
    expect(h.findGrantByKeyHash).not.toHaveBeenCalled();
    expect(h.autofill).not.toHaveBeenCalled();
    expect(h.events).toEqual([]);
  });

  it("answers 404 while the resume autofill switch is off, before key or store work", async () => {
    const h = makeApp({ autofillEnabled: () => false });
    const res = await postAutofill(h.app);
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: "Not found", code: "not_found"});
    expect(h.findGrantByKeyHash).not.toHaveBeenCalled();
    expect(h.autofill).not.toHaveBeenCalled();
    expect(h.events).toEqual([]);
  });

  it("uses the shipped-on default autofill switch when no switch dep is wired", async () => {
    const h = makeApp();
    const res = await postAutofill(h.app);
    expect(res.status).toBe(200);
    expect(h.autofill).toHaveBeenCalledWith(7, 31);
  });
});

describe("POST /api/agent/v1/resume-autofill auth and scope (D-443 (2), AGENT-ACT-resume-autofill)", () => {
  it("refuses missing, revoked, expired and paused grants as the existing routes do", async () => {
    const missing = makeApp();
    const noKey = await request(missing.app).post(AGENT_ROUTE).send({ attachmentId: 31 });
    expect(noKey.status).toBe(401);
    expect(noKey.body).toEqual({ error: AGENT_ERROR.badKey, code: "bad_key"});
    expect(missing.autofill).not.toHaveBeenCalled();

    const revoked = makeApp({ grant: grantFor({ revokedAt: NOW }) });
    const revokedRes = await postAutofill(revoked.app);
    expect(revokedRes.status).toBe(401);
    expect(revokedRes.body).toEqual({ error: AGENT_ERROR.revoked, code: "revoked"});
    expect(revoked.autofill).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const expired = makeApp({ grant: grantFor({ expiresAt: new Date(NOW.getTime() - 1) }) });
    const expiredRes = await postAutofill(expired.app);
    expect(expiredRes.status).toBe(401);
    expect(expiredRes.body).toEqual({ error: AGENT_ERROR.expired, code: "expired"});
    expect(expired.autofill).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const paused = makeApp({ paused: true });
    const pausedRes = await postAutofill(paused.app);
    expect(pausedRes.status).toBe(403);
    expect(pausedRes.body).toEqual({ error: AGENT_ERROR.paused, code: "paused"});
    expect(paused.autofill).not.toHaveBeenCalled();
  });

  it("requires the draft scope and never calls the resume dep for a lookup-only grant", async () => {
    const h = makeApp({ grant: grantFor({ canDraft: false, canLookup: true, canSend: false }) });
    const res = await postAutofill(h.app);
    expect(res.status).toBe(403);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual({ error: AGENT_ERROR.resumeAutofillScope, code: "resume_autofill_scope"});
    expect(h.autofill).not.toHaveBeenCalled();
    expect(h.events).toEqual([expect.objectContaining({ action: "agent.resume_autofill", outcome: "denied", userId: 7, grantId: 1 })]);
  });

  it.each([
    { label: "missing body", body: undefined },
    { label: "missing attachment", body: {} },
    { label: "zero", body: { attachmentId: 0 } },
    { label: "float", body: { attachmentId: 31.5 } },
    { label: "string", body: { attachmentId: "31" } },
    { label: "unknown field", body: { attachmentId: 31, extra: true } },
  ])("answers 400 on an invalid body ($label) and never calls the dep", async ({ body }) => {
    const h = makeApp();
    const res = body === undefined
      ? await auth(request(h.app).post(AGENT_ROUTE)).set("Content-Type", "application/json")
      : await postAutofill(h.app, body);
    expect(res.status).toBe(400);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual({ error: AGENT_ERROR.resumeAutofillInvalidInput, code: "resume_autofill_invalid_input"});
    expect(h.autofill).not.toHaveBeenCalled();
    expect(h.events).toEqual([expect.objectContaining({ action: "agent.resume_autofill", outcome: "denied", userId: 7, grantId: 1 })]);
  });
});

describe("POST /api/agent/v1/resume-autofill results (D-443 (2), AGENT-ACT-resume-autofill)", () => {
  it("returns the exact five-field suggestions for the grant owner's own attachment, no-store, with an attachment-only audit event", async () => {
    const h = makeApp();
    const res = await postAutofill(h.app, { attachmentId: 31 });
    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual(SUGGESTIONS);
    expect(resumeAutofillResponseSchema.parse(res.body)).toEqual(SUGGESTIONS);
    expect(h.autofill).toHaveBeenCalledWith(7, 31);
    expect(h.events).toEqual([{ userId: 7, grantId: 1, agentName: "hunt-bot", action: "agent.resume_autofill", outcome: "success", detail: "attachment 31" }]);
    const eventsText = JSON.stringify(h.events);
    expect(eventsText).not.toMatch(/Avery_CV|private\/|Senior Software Engineer|TypeScript|Reduced build time/);
  });

  it.each([
    { code: "attachment_not_found", status: 404, error: AGENT_ERROR.resumeAutofillNotFound, outcome: "denied" },
    { code: "pdf_required", status: 415, error: AGENT_ERROR.resumeAutofillPdfRequired, outcome: "denied" },
    { code: "pdf_limit", status: 413, error: AGENT_ERROR.resumeAutofillPdfLimit, outcome: "denied" },
    { code: "invalid_pdf", status: 422, error: AGENT_ERROR.resumeAutofillInvalidPdf, outcome: "denied" },
    { code: "unavailable", status: 503, error: AGENT_ERROR.resumeAutofillUnavailable, outcome: "failure" },
  ] as const)("maps $code to $status without leaking the helper message", async ({ code, status, error, outcome }) => {
    const h = makeApp({ result: { ok: false, status, code, error: "private/secret-resume.pdf secret text" } });
    const res = await postAutofill(h.app, { attachmentId: 31 });
    expect(res.status).toBe(status);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual({
      error,
      code: code === "attachment_not_found" ? "resume_autofill_not_found"
        : code === "pdf_required" ? "resume_autofill_pdf_required"
        : code === "pdf_limit" ? "resume_autofill_pdf_limit"
        : code === "invalid_pdf" ? "resume_autofill_invalid_pdf"
        : "resume_autofill_unavailable",
    });
    expect(JSON.stringify(res.body)).not.toContain("private/secret-resume.pdf");
    expect(h.events).toEqual([expect.objectContaining({ action: "agent.resume_autofill", outcome, detail: "attachment 31" })]);
    expect(JSON.stringify(h.events)).not.toContain("private/secret-resume.pdf");
  });

  it("maps rate_limited to 429 with the helper's Retry-After and the person's message", async () => {
    const h = makeApp({ result: { ok: false, status: 429, code: "rate_limited", error: "You've used 20 resume checks this hour.", retryAfterSeconds: 120 } });
    const res = await postAutofill(h.app, { attachmentId: 31 });
    expect(res.status).toBe(429);
    expect(res.headers["retry-after"]).toBe("120");
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual({ error: AGENT_ERROR.resumeAutofillRateLimited, code: "resume_autofill_rate_limited"});
    expect(h.events).toEqual([expect.objectContaining({ action: "agent.resume_autofill", outcome: "denied", detail: "attachment 31" })]);
  });

  it("answers 503 when the dep is not wired and records a failure with only the attachment id", async () => {
    const h = makeApp({ resumeAutofillDep: false });
    const res = await postAutofill(h.app, { attachmentId: 31 });
    expect(res.status).toBe(503);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual({ error: AGENT_ERROR.resumeAutofillUnavailable, code: "resume_autofill_unavailable"});
    expect(h.events).toEqual([expect.objectContaining({ action: "agent.resume_autofill", outcome: "failure", detail: "attachment 31" })]);
  });

  it("answers 503 when the dep throws, never leaking the error text", async () => {
    const h = makeApp({ error: new Error("private/secret-resume.pdf private text") });
    const res = await postAutofill(h.app, { attachmentId: 31 });
    expect(res.status).toBe(503);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual({ error: AGENT_ERROR.resumeAutofillUnavailable, code: "resume_autofill_unavailable"});
    expect(JSON.stringify(res.body)).not.toContain("private/secret-resume.pdf");
    expect(h.events).toEqual([expect.objectContaining({ action: "agent.resume_autofill", outcome: "failure", detail: "attachment 31" })]);
    expect(JSON.stringify(h.events)).not.toContain("private/secret-resume.pdf");
  });

  it("applies the per-grant hourly call cap", async () => {
    const h = makeApp();
    for (let i = 0; i < AGENT_HOURLY_CALL_CAP; i += 1) expect((await postAutofill(h.app)).status).toBe(200);
    const over = await postAutofill(h.app);
    expect(over.status).toBe(429);
    expect(over.body).toEqual({ error: AGENT_ERROR.rateLimited, code: "rate_limited"});
  });

  it("applies the 30-per-minute route limiter with Retry-After beside the per-grant cap", async () => {
    const h = makeApp();
    let nextId = 100;
    h.findGrantByKeyHash.mockImplementation(async () => grantFor({ id: nextId++ }));
    for (let i = 0; i < 30; i += 1) expect((await postAutofill(h.app)).status).toBe(200);
    const over = await postAutofill(h.app);
    expect(over.status).toBe(429);
    expect(over.body).toEqual({ error: AGENT_ERROR.rateLimited, code: "rate_limited"});
    expect(over.headers["retry-after"]).toBeDefined();
  });
});

describe("shared per-person resume-check budget (D-443 (2), AGENT-ACT-resume-autofill)", () => {
  it("counts the person route and the agent dep against the same 20/hour resume-autofill-user key", async () => {
    const limitStore = createMemoryDurableLimitStore();
    const fakes = {
      getOwnedResume: async (userId: number, attachmentId: number) => userId === 7 && attachmentId === 31 ? RESUME_ATTACHMENT : undefined,
      storageGetBytes: async () => RESUME_BYTES,
      parsePdf: async () => RESUME_TEXT,
      limitStore,
      now: () => NOW.getTime(),
    };
    const personApp = express();
    registerResumeAutofillRoutes(personApp, {
      resolveIdentity: async () => ({ account: { id: 7 } }),
      storageGetBytes: fakes.storageGetBytes,
      getOwnedResume: fakes.getOwnedResume,
      parsePdf: fakes.parsePdf,
      enabled: () => true,
      limitStore,
      now: fakes.now,
    } satisfies ResumeAutofillRouteDeps);
    const personPost = () => request(personApp).post(PERSON_ROUTE).set("Sec-Fetch-Site", "same-origin").send({ attachmentId: 31 });

    const agent = makeApp();
    agent.autofill.mockImplementation((userId: number, attachmentId: number) => runResumeAutofill(userId, attachmentId, fakes));

    for (let i = 0; i < 10; i += 1) {
      const personRes = await personPost();
      expect(personRes.status).toBe(200);
      const agentRes = await postAutofill(agent.app);
      expect(agentRes.status).toBe(200);
    }
    const personOver = await personPost();
    expect(personOver.status).toBe(429);
    expect(personOver.body).toEqual({ code: "rate_limited", error: "You've used 20 resume checks this hour. Try again next hour, or enter your details yourself." });
    expect(personOver.headers["retry-after"]).toBeDefined();
    const agentOver = await postAutofill(agent.app);
    expect(agentOver.status).toBe(429);
    expect(agentOver.headers["retry-after"]).toBeDefined();
    expect(agentOver.body).toEqual({ error: AGENT_ERROR.resumeAutofillRateLimited, code: "resume_autofill_rate_limited"});
  });
});
