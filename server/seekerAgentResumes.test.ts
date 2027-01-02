// AGENT-ACT-resume-upload (D-443 (2), D-846): an agent acting for a seeker lists and uploads the
// person's own resumes through the same private document pipeline the person's own upload routes
// use. Any live grant reads; uploading needs the existing `send` scope; every call records one
// audit event whose detail carries only the MIME type and byte size, never the file name or bytes.
import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AGENT_ERROR, AGENT_HOURLY_CALL_CAP, agentResumesResponseSchema, agentResumeUploadResponseSchema } from "../shared/seekerAgents";
import { DocumentValidationError } from "./documentValidation";
import { pdfFixture } from "./fixtures/documents/pdf";
import { registerSeekerAgentRoutes, resetAgentCallWindowsForTest, type GrantRow, type SeekerAgentRouteDeps } from "./seekerAgentRoutes";

const NOW = new Date("2026-12-20T09:00:00.000Z");
const HOUR = 60 * 60 * 1000;
const KEY = "swa_" + "a".repeat(64);

const grantFor = (overrides: Partial<GrantRow> = {}): GrantRow => ({
  id: 1, userId: 7, name: "hunt-bot", keyPrefix: "swa_aaaa", canLookup: true, canDraft: true, canSend: false, autoSend: false,
  maxCreditsPerAsk: 10, maxCreditsPerDay: 20, maxCreditsPerWeek: 50, maxAsksPerDay: 3,
  expiresAt: new Date(NOW.getTime() + HOUR), revokedAt: null, lastUsedAt: null, createdAt: NOW,
  ...overrides,
});

const RESUME = { id: 31, fileName: "Avery_CV.pdf", createdAt: "2026-12-20T08:00:00.000Z" };
const UPLOADED = { id: 44, fileName: "Avery_CV.pdf", mimeType: "application/pdf", fileSize: 1234 };

type Harness = {
  app: express.Express;
  events: Array<{ action: string; outcome: string; detail?: string | null; userId?: number; grantId?: number | null }>;
  list: ReturnType<typeof vi.fn>;
  upload: ReturnType<typeof vi.fn>;
  findGrantByKeyHash: ReturnType<typeof vi.fn>;
};

function makeApp(options: {
  enabled?: boolean;
  grant?: GrantRow | undefined;
  paused?: boolean;
  uploadResumeDep?: false;
  listResult?: unknown[];
  listError?: unknown;
  uploadResult?: { id: number; fileName: string; mimeType: string; fileSize: number };
  uploadError?: unknown;
} = {}): Harness {
  const events: Harness["events"] = [];
  const list = vi.fn(async () => {
    if (options.listError) throw options.listError;
    return options.listResult ?? [RESUME];
  });
  const upload = vi.fn(async (_userId: number, _input: { fileName: string; mimeType: string; buffer: Buffer }) => {
    if (options.uploadError) throw options.uploadError;
    return options.uploadResult ?? UPLOADED;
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
    listResumes: list as unknown as SeekerAgentRouteDeps["listResumes"],
    listRequests: async () => [],
    notifySendRequest: async () => undefined,
    now: () => NOW.getTime(),
    ...(options.uploadResumeDep === false ? {} : {
      uploadResume: upload as unknown as NonNullable<SeekerAgentRouteDeps["uploadResume"]>,
    }),
  });
  return { app, events, list, upload, findGrantByKeyHash };
}

afterEach(() => resetAgentCallWindowsForTest());

const auth = (req: request.Test) => req.set("Authorization", `Bearer ${KEY}`);
const uploadRequest = (app: express.Express, pdf: Buffer = pdfFixture(), fileName = "Avery CV.pdf") =>
  auth(request(app).post("/api/agent/v1/resumes"))
    .set("Content-Type", "application/pdf")
    .set("X-Resume-Filename", encodeURIComponent(fileName))
    .send(pdf);

describe("agent resumes switch (D-443 (2), D-846)", () => {
  it("answers 404 while the agent switch is off, before identity or store work", async () => {
    const off = makeApp({ enabled: false });
    expect((await auth(request(off.app).get("/api/agent/v1/resumes"))).status).toBe(404);
    expect((await uploadRequest(off.app)).status).toBe(404);
    expect(off.findGrantByKeyHash).not.toHaveBeenCalled();
    expect(off.list).not.toHaveBeenCalled();
    expect(off.upload).not.toHaveBeenCalled();
  });

  it("answers 503 with a plain fallback when the upload dep is not wired", async () => {
    const app = makeApp({ grant: grantFor({ canSend: true }), uploadResumeDep: false });
    const res = await uploadRequest(app.app);
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ error: "Resume upload is unavailable right now", code: "resume_upload_unavailable"});
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.resume_upload", outcome: "failure" }));
  });
});

describe("GET /api/agent/v1/resumes (D-443 (2), D-846)", () => {
  it("lets any live grant list only the grant owner's own resumes", async () => {
    const app = makeApp({ grant: grantFor({ canDraft: false, canSend: false, canLookup: false }) });
    const res = await auth(request(app.app).get("/api/agent/v1/resumes"));
    expect(res.status).toBe(200);
    expect(agentResumesResponseSchema.parse(res.body)).toEqual({ resumes: [RESUME] });
    expect(app.list).toHaveBeenCalledWith(7);
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.resumes_list", outcome: "success", userId: 7, grantId: 1 }));
    expect(JSON.stringify(app.events)).not.toMatch(/Avery_CV/);
  });

  it("never returns file bytes or extra fields even if the store row carries them", async () => {
    const app = makeApp({ listResult: [{ ...RESUME, fileKey: "skipwait/private-referrals/x/secret.pdf", buffer: "secret-bytes" }] });
    const res = await auth(request(app.app).get("/api/agent/v1/resumes"));
    expect(res.status).toBe(200);
    expect(JSON.stringify(res.body)).not.toMatch(/secret|fileKey|buffer/);
    expect(agentResumesResponseSchema.parse(res.body)).toEqual({ resumes: [RESUME] });
  });

  it("answers 503 with a plain fallback when the store fails and records a failure", async () => {
    const app = makeApp({ listError: new Error("Database unavailable") });
    const res = await auth(request(app.app).get("/api/agent/v1/resumes"));
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ error: "Your resumes are unavailable right now. Try again in a moment.", code: "resumes_unavailable"});
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.resumes_list", outcome: "failure" }));
  });
});

describe("POST /api/agent/v1/resumes (D-443 (2), D-846)", () => {
  it("uploads a valid PDF with the exact grant.userId, file name, MIME type and bytes", async () => {
    const pdf = pdfFixture();
    const app = makeApp({ grant: grantFor({ canSend: true }) });
    const res = await uploadRequest(app.app, pdf);
    expect(res.status).toBe(201);
    expect(agentResumeUploadResponseSchema.parse(res.body)).toEqual({ resume: UPLOADED });
    expect(app.upload).toHaveBeenCalledWith(7, { fileName: "Avery CV.pdf", mimeType: "application/pdf", buffer: expect.any(Buffer) });
    expect((app.upload.mock.calls[0]?.[1] as { buffer: Buffer }).buffer.equals(pdf)).toBe(true);
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.resume_upload", outcome: "success", detail: "application/pdf 1234 bytes" }));
    expect(JSON.stringify(app.events)).not.toMatch(/Avery_CV|Avery CV/);
  });

  it("refuses a grant without the send scope with 403 and never calls the upload pipeline", async () => {
    const app = makeApp({ grant: grantFor({ canSend: false }) });
    const res = await uploadRequest(app.app);
    expect(res.status).toBe(403);
    expect(res.body).toEqual({ error: AGENT_ERROR.resumeScope, code: "resume_scope"});
    expect(app.upload).not.toHaveBeenCalled();
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.resume_upload", outcome: "denied", detail: AGENT_ERROR.resumeScope }));
  });

  it("refuses a disallowed MIME type or a missing file name with 400 and never calls the upload pipeline", async () => {
    const app = makeApp({ grant: grantFor({ canSend: true }) });
    const wrongType = await auth(request(app.app).post("/api/agent/v1/resumes"))
      .set("Content-Type", "text/plain")
      .set("X-Resume-Filename", "resume.txt")
      .send("hello");
    expect(wrongType.status).toBe(400);
    expect(wrongType.body).toEqual({ error: "Use a PDF, Word document, PNG, or JPEG resume", code: "resume_type_invalid"});
    const noName = await auth(request(app.app).post("/api/agent/v1/resumes"))
      .set("Content-Type", "application/pdf")
      .send(pdfFixture());
    expect(noName.status).toBe(400);
    expect(noName.body).toEqual({ error: "Use a PDF, Word document, PNG, or JPEG resume", code: "resume_type_invalid"});
    const empty = await auth(request(app.app).post("/api/agent/v1/resumes"))
      .set("Content-Type", "application/pdf")
      .set("X-Resume-Filename", encodeURIComponent("resume.pdf"))
      .send(Buffer.alloc(0));
    expect(empty.status).toBe(400);
    expect(app.upload).not.toHaveBeenCalled();
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.resume_upload", outcome: "denied", detail: "invalid resume upload" }));
  });

  it("maps a DocumentValidationError to its own status and plain message and records a denial", async () => {
    const invalid = makeApp({ grant: grantFor({ canSend: true }), uploadError: new DocumentValidationError("invalid") });
    const invalidRes = await uploadRequest(invalid.app);
    expect(invalidRes.status).toBe(400);
    expect(invalidRes.body).toEqual({ error: "Use a PDF, Word document, PNG, or JPEG resume", code: "invalid_resume_upload"});
    expect(invalid.events).toContainEqual(expect.objectContaining({ action: "agent.resume_upload", outcome: "denied" }));

    resetAgentCallWindowsForTest();
    const tooBig = makeApp({ grant: grantFor({ canSend: true }), uploadError: new DocumentValidationError("size") });
    const tooBigRes = await uploadRequest(tooBig.app);
    expect(tooBigRes.status).toBe(413);
    expect(tooBigRes.body).toEqual({ error: "Documents must be smaller than 10 MB", code: "invalid_resume_upload" });
    expect(tooBig.events).toContainEqual(expect.objectContaining({ action: "agent.resume_upload", outcome: "denied" }));
  });

  it("answers 413 for a body over 10 MB and never calls the upload pipeline", async () => {
    const app = makeApp({ grant: grantFor({ canSend: true }) });
    const big = Buffer.alloc(10 * 1024 * 1024 + 1, 0x25);
    const res = await uploadRequest(app.app, big);
    expect(res.status).toBe(413);
    expect(res.body).toEqual({ error: "Documents must be 10 MB or smaller", code: "document_too_large"});
    expect(app.upload).not.toHaveBeenCalled();
  });

  it("answers 503 with a plain fallback when the upload pipeline fails and records a failure", async () => {
    const app = makeApp({ grant: grantFor({ canSend: true }), uploadError: new Error("storage down") });
    const res = await uploadRequest(app.app);
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ error: "We could not upload that document. Please try again.", code: "document_upload_failed"});
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.resume_upload", outcome: "failure", detail: "resume upload failed" }));
  });
});

describe("agent resumes auth refusals (D-443 (2), D-846)", () => {
  it("refuses revoked, expired, paused and over-cap grants as the existing routes do", async () => {
    const revoked = makeApp({ grant: grantFor({ revokedAt: NOW, canSend: true }) });
    expect((await auth(request(revoked.app).get("/api/agent/v1/resumes"))).status).toBe(401);
    expect((await uploadRequest(revoked.app)).status).toBe(401);
    expect(revoked.list).not.toHaveBeenCalled();
    expect(revoked.upload).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const expired = makeApp({ grant: grantFor({ expiresAt: new Date(NOW.getTime() - 1), canSend: true }) });
    expect((await auth(request(expired.app).get("/api/agent/v1/resumes"))).status).toBe(401);
    expect((await uploadRequest(expired.app)).status).toBe(401);
    expect(expired.list).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const paused = makeApp({ paused: true, grant: grantFor({ canSend: true }) });
    expect((await auth(request(paused.app).get("/api/agent/v1/resumes"))).status).toBe(403);
    expect((await uploadRequest(paused.app)).status).toBe(403);
    expect(paused.list).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const capped = makeApp({ grant: grantFor({ canSend: true }) });
    for (let i = 0; i < AGENT_HOURLY_CALL_CAP; i += 1) {
      expect((await auth(request(capped.app).get("/api/agent/v1/resumes"))).status).toBe(200);
    }
    const over = await auth(request(capped.app).get("/api/agent/v1/resumes"));
    expect(over.status).toBe(429);
    expect(over.body).toEqual({ error: AGENT_ERROR.rateLimited, code: "rate_limited"});
  });
});
