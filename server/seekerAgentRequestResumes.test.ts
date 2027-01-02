// AGENT-ACT-resume-remove (D-443 (2), D-1321): an agent acting for a seeker lists the resumes
// attached to the grant owner's own referral request and removes one through the grant surface,
// matching the person's DELETE /api/documents/:attachmentId route (ASK-resume-remove, D-1263).
// Listing needs any live grant; removing needs the `send` scope; another person's or unknown
// request answers 404 not_available. Audit details name only the request and attachment ids,
// never a file name, file key, MIME type or size.
import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as db from "./db";
import { createSeekerAgentSourceDeps } from "./seekerAgentDeps";
import { AGENT_ERROR, AGENT_HOURLY_CALL_CAP, agentRequestResumesResponseSchema, agentResumeRemoveResponseSchema } from "../shared/seekerAgents";
import { registerSeekerAgentRoutes, resetAgentCallWindowsForTest, type GrantRow, type SeekerAgentRouteDeps } from "./seekerAgentRoutes";

const NOW = new Date("2026-12-27T09:00:00.000Z");
const HOUR = 60 * 60 * 1000;
const KEY = "swa_" + "d".repeat(64);
const GRANT_USER = 7;
const REQUEST_ID = 51;
const ATTACHMENT_ID = 31;
const ATTACHED_RESUME = { id: ATTACHMENT_ID, fileName: "Avery_CV.pdf", createdAt: "2026-12-27T08:00:00.000Z" };
const FILE_KEY = "skipwait/private-referrals/owner/Avery_CV.pdf";

const grantFor = (overrides: Partial<GrantRow> = {}): GrantRow => ({
  id: 1, userId: GRANT_USER, name: "hunt-bot", keyPrefix: "swa_dddd", canLookup: true, canDraft: true, canSend: false, autoSend: false,
  maxCreditsPerAsk: 10, maxCreditsPerDay: 20, maxCreditsPerWeek: 50, maxAsksPerDay: 3,
  expiresAt: new Date(NOW.getTime() + HOUR), revokedAt: null, lastUsedAt: null, createdAt: NOW,
  ...overrides,
});

type Harness = {
  app: express.Express;
  events: Array<{ action: string; outcome: string; detail?: string | null; userId?: number; grantId?: number | null }>;
  list: ReturnType<typeof vi.fn>;
  remove: ReturnType<typeof vi.fn>;
  findGrantByKeyHash: ReturnType<typeof vi.fn>;
};

function makeApp(options: {
  enabled?: boolean;
  grant?: GrantRow | undefined;
  paused?: boolean;
  requestResumesDep?: false;
  listResult?: unknown;
  listError?: unknown;
  removeResult?: unknown;
  removeError?: unknown;
} = {}): Harness {
  const events: Harness["events"] = [];
  const list = vi.fn(async (_userId: number, _requestId: number) => {
    if (options.listError) throw options.listError;
    return "listResult" in options ? options.listResult : [ATTACHED_RESUME];
  });
  const remove = vi.fn(async (_userId: number, _requestId: number, _attachmentId: number) => {
    if (options.removeError) throw options.removeError;
    return "removeResult" in options ? options.removeResult : { removed: true };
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
    allowedUser: userId => userId === GRANT_USER,
    resolveIdentity: async () => ({ account: { id: GRANT_USER } }),
    store,
    listCompanies: async () => [],
    prices: async () => ({}) as never,
    quoteCost: () => ({ level: 1, cost: 1 }),
    getCompanyDirectoryEntry: async () => undefined,
    listResumes: async () => [],
    listRequests: async () => [],
    notifySendRequest: async () => undefined,
    now: () => NOW.getTime(),
    ...(options.requestResumesDep === false ? {} : {
      requestResumes: { list, remove } as unknown as NonNullable<SeekerAgentRouteDeps["requestResumes"]>,
    }),
  });
  return { app, events, list, remove, findGrantByKeyHash };
}

afterEach(() => resetAgentCallWindowsForTest());

const auth = (req: request.Test) => req.set("Authorization", `Bearer ${KEY}`);
const listRequest = (app: express.Express, requestId: string = String(REQUEST_ID)) =>
  auth(request(app).get(`/api/agent/v1/requests/${requestId}/resumes`));
const removeRequest = (app: express.Express, requestId: string = String(REQUEST_ID), attachmentId: string = String(ATTACHMENT_ID)) =>
  auth(request(app).delete(`/api/agent/v1/requests/${requestId}/resumes/${attachmentId}`));

describe("shared request-resume contracts (D-443 (2), D-1321)", () => {
  it("validates the strict list and remove responses and exposes the scope sentence", () => {
    expect(agentRequestResumesResponseSchema.parse({ resumes: [ATTACHED_RESUME] })).toEqual({ resumes: [ATTACHED_RESUME] });
    expect(agentRequestResumesResponseSchema.parse({ resumes: [] })).toEqual({ resumes: [] });
    expect(agentRequestResumesResponseSchema.safeParse({ resumes: [{ ...ATTACHED_RESUME, fileKey: FILE_KEY }] }).success).toBe(false);
    expect(agentRequestResumesResponseSchema.safeParse({ resumes: [ATTACHED_RESUME], requestId: REQUEST_ID }).success).toBe(false);
    expect(agentRequestResumesResponseSchema.safeParse({ resumes: [{ id: 0, fileName: "x", createdAt: ATTACHED_RESUME.createdAt }] }).success).toBe(false);
    expect(agentResumeRemoveResponseSchema.parse({ removed: true })).toEqual({ removed: true });
    expect(agentResumeRemoveResponseSchema.safeParse({ removed: false }).success).toBe(false);
    expect(agentResumeRemoveResponseSchema.safeParse({ removed: true, fileKey: FILE_KEY }).success).toBe(false);
    expect(AGENT_ERROR.resumeRemoveScope).toBe("This agent cannot remove a resume from a request");
  });
});

describe("request resume routes switch and missing dependency (D-443 (2), D-1321)", () => {
  it("answers 404 while the agent switch is off, before identity or store work", async () => {
    const off = makeApp({ enabled: false, grant: grantFor({ canSend: true }) });
    expect((await listRequest(off.app)).status).toBe(404);
    expect((await removeRequest(off.app)).status).toBe(404);
    expect(off.findGrantByKeyHash).not.toHaveBeenCalled();
    expect(off.list).not.toHaveBeenCalled();
    expect(off.remove).not.toHaveBeenCalled();
  });

  it("answers 503 temporarily_unavailable when the request-resumes dep is not wired and records failures", async () => {
    const app = makeApp({ grant: grantFor({ canSend: true }), requestResumesDep: false });
    const listed = await listRequest(app.app);
    expect(listed.status).toBe(503);
    expect(listed.body).toEqual({ error: "temporarily_unavailable", code: "temporarily_unavailable"});
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.request_resumes_list", outcome: "failure", detail: `request ${REQUEST_ID}` }));

    const removed = await removeRequest(app.app);
    expect(removed.status).toBe(503);
    expect(removed.body).toEqual({ error: "temporarily_unavailable", code: "temporarily_unavailable"});
    expect(app.events).toContainEqual(expect.objectContaining({
      action: "agent.request_resume_remove", outcome: "failure", detail: `request ${REQUEST_ID} attachment ${ATTACHMENT_ID}`,
    }));
  });
});

describe("GET /api/agent/v1/requests/:requestId/resumes (D-443 (2), D-1321)", () => {
  it("lets any live grant list only the grant owner's request-attached resumes with no-store", async () => {
    const app = makeApp({ grant: grantFor({ canLookup: false, canDraft: false, canSend: false }) });
    const res = await listRequest(app.app);
    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(agentRequestResumesResponseSchema.parse(res.body)).toEqual({ resumes: [ATTACHED_RESUME] });
    expect(app.list).toHaveBeenCalledTimes(1);
    expect(app.list).toHaveBeenCalledWith(GRANT_USER, REQUEST_ID);
    expect(app.events).toContainEqual(expect.objectContaining({
      action: "agent.request_resumes_list", outcome: "success", userId: GRANT_USER, grantId: 1, detail: `request ${REQUEST_ID}`,
    }));
    expect(JSON.stringify(res.body)).not.toMatch(/fileKey|signed|private-referrals/i);
  });

  it("answers { resumes: [] } for an owned request with no attached resume", async () => {
    const app = makeApp({ listResult: [] });
    const res = await listRequest(app.app);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ resumes: [] });
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.request_resumes_list", outcome: "success", detail: `request ${REQUEST_ID}` }));
  });

  it("never returns file bytes, file keys or extra fields even if the store row carries them", async () => {
    const app = makeApp({ listResult: [{ ...ATTACHED_RESUME, fileKey: FILE_KEY, mimeType: "application/pdf", fileSize: 1234, buffer: "secret-bytes" }] });
    const res = await listRequest(app.app);
    expect(res.status).toBe(200);
    expect(JSON.stringify(res.body)).not.toMatch(/secret|fileKey|buffer|skipwait\/private/);
    expect(agentRequestResumesResponseSchema.parse(res.body)).toEqual({ resumes: [ATTACHED_RESUME] });
    expect(JSON.stringify(app.events)).not.toMatch(/Avery_CV|fileKey|skipwait\/private/);
  });

  it("answers 404 not_available for another person's or an unknown request", async () => {
    const app = makeApp({ listResult: null });
    const res = await listRequest(app.app);
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: "not_available", code: "not_available"});
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.request_resumes_list", outcome: "denied", detail: `request ${REQUEST_ID}` }));
  });

  it("answers 400 for a malformed request id and never calls the store", async () => {
    for (const bad of ["0", "abc", "-1", "1.5"]) {
      resetAgentCallWindowsForTest();
      const app = makeApp();
      const res = await listRequest(app.app, bad);
      expect(res.status).toBe(400);
      expect(res.body).toEqual({ error: "Invalid referral reference", code: "invalid_referral_reference"});
      expect(app.list).not.toHaveBeenCalled();
      expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.request_resumes_list", outcome: "denied", detail: "invalid request id" }));
    }
  });

  it("answers 503 temporarily_unavailable when the store fails and never records the error text", async () => {
    const app = makeApp({ listError: new Error("Database unavailable") });
    const res = await listRequest(app.app);
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ error: "temporarily_unavailable", code: "temporarily_unavailable"});
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.request_resumes_list", outcome: "failure", detail: `request ${REQUEST_ID}` }));
    expect(JSON.stringify(app.events)).not.toMatch(/Database unavailable/);
  });

  it("refuses missing, revoked, expired, paused and over-cap grants as the existing routes do", async () => {
    const missing = makeApp();
    expect((await request(missing.app).get(`/api/agent/v1/requests/${REQUEST_ID}/resumes`)).status).toBe(401);
    expect(missing.list).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const revoked = makeApp({ grant: grantFor({ revokedAt: NOW }) });
    expect((await listRequest(revoked.app)).status).toBe(401);
    expect(revoked.list).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const expired = makeApp({ grant: grantFor({ expiresAt: new Date(NOW.getTime() - 1) }) });
    expect((await listRequest(expired.app)).status).toBe(401);
    expect(expired.list).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const paused = makeApp({ paused: true });
    expect((await listRequest(paused.app)).status).toBe(403);
    expect(paused.list).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const capped = makeApp();
    for (let i = 0; i < AGENT_HOURLY_CALL_CAP; i += 1) {
      expect((await listRequest(capped.app)).status).toBe(200);
    }
    const over = await listRequest(capped.app);
    expect(over.status).toBe(429);
    expect(over.body).toEqual({ error: AGENT_ERROR.rateLimited, code: "rate_limited"});
    expect(capped.list).toHaveBeenCalledTimes(AGENT_HOURLY_CALL_CAP);
  });
});

describe("DELETE /api/agent/v1/requests/:requestId/resumes/:attachmentId (D-443 (2), D-1321)", () => {
  it("needs the send scope: a lookup-only or draft-only grant answers 403 and never calls the store", async () => {
    for (const grant of [grantFor({ canLookup: true, canDraft: false, canSend: false }), grantFor({ canLookup: false, canDraft: true, canSend: false })]) {
      resetAgentCallWindowsForTest();
      const app = makeApp({ grant });
      const res = await removeRequest(app.app);
      expect(res.status).toBe(403);
      expect(res.body).toEqual({ error: AGENT_ERROR.resumeRemoveScope, code: "resume_remove_scope"});
      expect(app.remove).not.toHaveBeenCalled();
      expect(app.events).toContainEqual(expect.objectContaining({
        action: "agent.request_resume_remove", outcome: "denied", detail: AGENT_ERROR.resumeRemoveScope,
      }));
    }
  });

  it("removes exactly the grant owner's request-scoped attachment and answers { removed: true } with no-store", async () => {
    const app = makeApp({ grant: grantFor({ canSend: true }) });
    const res = await removeRequest(app.app);
    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(agentResumeRemoveResponseSchema.parse(res.body)).toEqual({ removed: true });
    expect(app.remove).toHaveBeenCalledTimes(1);
    expect(app.remove).toHaveBeenCalledWith(GRANT_USER, REQUEST_ID, ATTACHMENT_ID);
    expect(app.events).toContainEqual(expect.objectContaining({
      action: "agent.request_resume_remove", outcome: "success", userId: GRANT_USER, grantId: 1,
      detail: `request ${REQUEST_ID} attachment ${ATTACHMENT_ID}`,
    }));
    expect(JSON.stringify(res.body)).not.toMatch(/Avery_CV|fileKey|mimeType|fileSize|private-referrals/);
    expect(JSON.stringify(app.events)).not.toMatch(/Avery_CV|fileKey|mimeType|fileSize|private-referrals/);
  });

  it("answers 404 not_available for an attachment on another request or owned by another person", async () => {
    const app = makeApp({ grant: grantFor({ canSend: true }), removeResult: undefined });
    const res = await removeRequest(app.app);
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: "not_available", code: "not_available"});
    expect(app.events).toContainEqual(expect.objectContaining({
      action: "agent.request_resume_remove", outcome: "denied", detail: `request ${REQUEST_ID} attachment ${ATTACHMENT_ID}`,
    }));
  });

  it("answers 404 not_available on a replay and deletes nothing twice", async () => {
    const app = makeApp({ grant: grantFor({ canSend: true }) });
    const first = await removeRequest(app.app);
    expect(first.status).toBe(200);
    expect(first.body).toEqual({ removed: true });
    expect(app.remove).toHaveBeenCalledTimes(1);

    app.remove.mockResolvedValueOnce(undefined);
    const replay = await removeRequest(app.app);
    expect(replay.status).toBe(404);
    expect(replay.body).toEqual({ error: "not_available", code: "not_available"});
    expect(app.remove).toHaveBeenCalledTimes(2);
    expect(app.remove).toHaveBeenLastCalledWith(GRANT_USER, REQUEST_ID, ATTACHMENT_ID);
    expect(app.events.filter(event => event.action === "agent.request_resume_remove" && event.outcome === "success")).toHaveLength(1);
  });

  it("answers 400 for a malformed request or attachment id and never calls the store", async () => {
    const badRequest = makeApp({ grant: grantFor({ canSend: true }) });
    const badRequestRes = await removeRequest(badRequest.app, "0", String(ATTACHMENT_ID));
    expect(badRequestRes.status).toBe(400);
    expect(badRequestRes.body).toEqual({ error: "Invalid referral reference", code: "invalid_referral_reference"});
    expect(badRequest.remove).not.toHaveBeenCalled();
    expect(badRequest.events).toContainEqual(expect.objectContaining({ action: "agent.request_resume_remove", outcome: "denied", detail: "invalid request id" }));

    for (const bad of ["0", "abc", "-1"]) {
      resetAgentCallWindowsForTest();
      const badAttachment = makeApp({ grant: grantFor({ canSend: true }) });
      const res = await removeRequest(badAttachment.app, String(REQUEST_ID), bad);
      expect(res.status).toBe(400);
      expect(res.body).toEqual({ error: "Invalid document reference", code: "invalid_document_reference"});
      expect(badAttachment.remove).not.toHaveBeenCalled();
      expect(badAttachment.events).toContainEqual(expect.objectContaining({
        action: "agent.request_resume_remove", outcome: "denied", detail: `request ${REQUEST_ID} invalid attachment id`,
      }));
    }
  });

  it("answers 503 temporarily_unavailable when the store fails and records no error text", async () => {
    const app = makeApp({ grant: grantFor({ canSend: true }), removeError: new Error("Database unavailable") });
    const res = await removeRequest(app.app);
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ error: "temporarily_unavailable", code: "temporarily_unavailable"});
    expect(app.events).toContainEqual(expect.objectContaining({
      action: "agent.request_resume_remove", outcome: "failure", detail: `request ${REQUEST_ID} attachment ${ATTACHMENT_ID}`,
    }));
    expect(JSON.stringify(app.events)).not.toMatch(/Database unavailable/);
  });

  it("refuses a missing, revoked, expired, paused or over-cap grant as the existing routes do", async () => {
    const missing = makeApp({ grant: grantFor({ canSend: true }) });
    expect((await request(missing.app).delete(`/api/agent/v1/requests/${REQUEST_ID}/resumes/${ATTACHMENT_ID}`)).status).toBe(401);
    expect(missing.remove).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const revoked = makeApp({ grant: grantFor({ revokedAt: NOW, canSend: true }) });
    expect((await removeRequest(revoked.app)).status).toBe(401);
    expect(revoked.remove).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const expired = makeApp({ grant: grantFor({ expiresAt: new Date(NOW.getTime() - 1), canSend: true }) });
    expect((await removeRequest(expired.app)).status).toBe(401);
    expect(expired.remove).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const paused = makeApp({ paused: true, grant: grantFor({ canSend: true }) });
    expect((await removeRequest(paused.app)).status).toBe(403);
    expect(paused.remove).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const capped = makeApp({ grant: grantFor({ canSend: true }) });
    for (let i = 0; i < AGENT_HOURLY_CALL_CAP; i += 1) {
      expect((await removeRequest(capped.app)).status).toBe(200);
    }
    const over = await removeRequest(capped.app);
    expect(over.status).toBe(429);
    expect(over.body).toEqual({ error: AGENT_ERROR.rateLimited, code: "rate_limited"});
  });
});

describe("createSeekerAgentSourceDeps requestResumes removal (D-443 (2), D-1321)", () => {
  afterEach(() => vi.restoreAllMocks());

  it("removes the owner-and-request scoped row, deletes the stored object, records document.removed and returns only { removed: true }", async () => {
    const removeRow = vi.spyOn(db, "removeOwnedReferralRequestAttachment").mockResolvedValue({ fileKey: FILE_KEY, referralRequestId: REQUEST_ID });
    const storageDelete = vi.fn(async (_key: string) => undefined);
    const activity = vi.spyOn(db, "recordOperationalActivity").mockResolvedValue(undefined as never);
    const { requestResumes } = createSeekerAgentSourceDeps({ storageDelete });
    const result = await requestResumes?.remove(GRANT_USER, REQUEST_ID, ATTACHMENT_ID);
    expect(removeRow).toHaveBeenCalledWith(GRANT_USER, REQUEST_ID, ATTACHMENT_ID);
    expect(storageDelete).toHaveBeenCalledWith(FILE_KEY);
    expect(activity).toHaveBeenCalledWith(expect.objectContaining({
      actorUserId: GRANT_USER, action: "document.removed", outcome: "success",
      resourceType: "referral_request", resourceId: REQUEST_ID,
      metadata: { attachmentId: ATTACHMENT_ID, objectDeleted: true },
    }));
    expect(result).toEqual({ removed: true });
    expect(JSON.stringify(result)).not.toMatch(/skipwait|Avery/);
  });

  it("returns undefined without deleting any object when the row is not the owner's or not on that request", async () => {
    vi.spyOn(db, "removeOwnedReferralRequestAttachment").mockResolvedValue(undefined);
    const storageDelete = vi.fn(async (_key: string) => undefined);
    const activity = vi.spyOn(db, "recordOperationalActivity").mockResolvedValue(undefined as never);
    const { requestResumes } = createSeekerAgentSourceDeps({ storageDelete });
    const result = await requestResumes?.remove(GRANT_USER, REQUEST_ID, 999);
    expect(result).toBeUndefined();
    expect(storageDelete).not.toHaveBeenCalled();
    expect(activity).not.toHaveBeenCalled();
  });

  it("still answers removed when the stored-object delete fails, as the person route does", async () => {
    vi.spyOn(db, "removeOwnedReferralRequestAttachment").mockResolvedValue({ fileKey: FILE_KEY, referralRequestId: REQUEST_ID });
    const storageDelete = vi.fn(async (_key: string) => { throw new Error("storage down"); });
    const activity = vi.spyOn(db, "recordOperationalActivity").mockResolvedValue(undefined as never);
    const { requestResumes } = createSeekerAgentSourceDeps({ storageDelete });
    const result = await requestResumes?.remove(GRANT_USER, REQUEST_ID, ATTACHMENT_ID);
    expect(result).toEqual({ removed: true });
    expect(activity).toHaveBeenCalledWith(expect.objectContaining({
      action: "document.removed", metadata: { attachmentId: ATTACHMENT_ID, objectDeleted: false },
    }));
  });

  it("lists through the owner-and-request scoped db helper, returning null for a foreign or unknown request", async () => {
    const list = vi.spyOn(db, "listOwnedReferralRequestResumes")
      .mockResolvedValueOnce([{ id: ATTACHMENT_ID, fileName: "Avery_CV.pdf", createdAt: NOW }])
      .mockResolvedValueOnce(null);
    const { requestResumes } = createSeekerAgentSourceDeps();
    const rows = await requestResumes?.list(GRANT_USER, REQUEST_ID);
    expect(list).toHaveBeenCalledWith(GRANT_USER, REQUEST_ID);
    expect(rows).toEqual([{ id: ATTACHMENT_ID, fileName: "Avery_CV.pdf", createdAt: NOW }]);
    expect(await requestResumes?.list(GRANT_USER, 999)).toBeNull();
  });
});
