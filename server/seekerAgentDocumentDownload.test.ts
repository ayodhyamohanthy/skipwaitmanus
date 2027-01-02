// AGENT-ACT-document-download (D-443 (2), D-13000000000000000000): an agent acting for a signed-in
// person downloads a document the person can already open - the owner's own attached resume, or an
// accepted referrer's request resume while document access is active - through the same
// `getAccessibleReferralAttachment` access check, block rule, document validation and storage
// readers the person's GET /api/documents/:attachmentId route uses, always on the grant owner's own
// id. Any live grant may read; audit detail carries only the attachment id - never a file name, file
// key, MIME type, company, request id or storage URL.
import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AGENT_ERROR, AGENT_HOURLY_CALL_CAP } from "../shared/seekerAgents";
import { registerSeekerAgentRoutes, resetAgentCallWindowsForTest, type AgentAccessibleDocument, type GrantRow, type SeekerAgentRouteDeps } from "./seekerAgentRoutes";

const NOW = new Date("2026-12-31T09:00:00.000Z");
const HOUR = 60 * 60 * 1000;
const KEY = "swa_" + "a".repeat(64);
const READ = "/api/agent/v1/documents/";
const PDF_BYTES = Buffer.from("%PDF-1.4\n% fictional resume\n%%EOF\n");
const NOT_A_PDF = Buffer.from("not a pdf at all");

const grantFor = (overrides: Partial<GrantRow> = {}): GrantRow => ({
  id: 1, userId: 7, name: "doc-bot", keyPrefix: "swa_aaaa", canLookup: true, canDraft: true, canSend: false, autoSend: false,
  maxCreditsPerAsk: 10, maxCreditsPerDay: 20, maxCreditsPerWeek: 50, maxAsksPerDay: 3,
  expiresAt: new Date(NOW.getTime() + HOUR), revokedAt: null, lastUsedAt: null, createdAt: NOW,
  ...overrides,
});

const ownedDocument = (overrides: Partial<AgentAccessibleDocument> = {}): AgentAccessibleDocument => ({
  id: 9, ownerId: 7, fileName: "resume.pdf", mimeType: "application/pdf", fileKey: "skipwait/private-referrals/owner/resume.pdf",
  referralRequestId: null, ...overrides,
});
const referrerDocument = (overrides: Partial<AgentAccessibleDocument> = {}): AgentAccessibleDocument => ({
  id: 12, ownerId: 21, fileName: "candidate.pdf", mimeType: "application/pdf", fileKey: "skipwait/private-referrals/seeker/candidate.pdf",
  referralRequestId: 51, ...overrides,
});

type Harness = {
  app: express.Express;
  events: Array<{ action: string; outcome: string; detail?: string | null; userId?: number; grantId?: number | null }>;
  getAccessible: ReturnType<typeof vi.fn>;
  blockedRequestIds: ReturnType<typeof vi.fn>;
  storageGetBytes: ReturnType<typeof vi.fn>;
  storageGetSignedUrl: ReturnType<typeof vi.fn>;
  findGrantByKeyHash: ReturnType<typeof vi.fn>;
};

function makeApp(options: {
  enabled?: boolean;
  grant?: GrantRow | undefined;
  paused?: boolean;
  noDep?: boolean;
  document?: AgentAccessibleDocument | undefined;
  accessError?: unknown;
  blocked?: number[];
  blockedError?: unknown;
  bytes?: Buffer | undefined;
  noBytes?: boolean;
  bytesError?: unknown;
  signedUrlError?: unknown;
} = {}): Harness {
  const events: Harness["events"] = [];
  const getAccessible = vi.fn(async (_userId: number, _attachmentId: number) => {
    if (options.accessError) throw options.accessError;
    return "document" in options ? options.document : ownedDocument();
  });
  const blockedRequestIds = vi.fn(async (_userId: number, _requestIds: number[]) => {
    if (options.blockedError) throw options.blockedError;
    return new Set<number>(options.blocked ?? []);
  });
  const storageGetBytes = vi.fn(async (_key: string) => {
    if (options.bytesError) throw options.bytesError;
    return "bytes" in options ? options.bytes : PDF_BYTES;
  });
  const storageGetSignedUrl = vi.fn(async (key: string) => {
    if (options.signedUrlError) throw options.signedUrlError;
    return `https://storage.example/signed/${encodeURIComponent(key)}?sig=abc`;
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
    allowedUser: user => user === 7 || user === 21 || user === 33,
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
      documents: {
        getAccessible: getAccessible as unknown as NonNullable<SeekerAgentRouteDeps["documents"]>["getAccessible"],
        blockedRequestIds: blockedRequestIds as unknown as NonNullable<SeekerAgentRouteDeps["documents"]>["blockedRequestIds"],
        ...(options.noBytes ? {} : { storageGetBytes: storageGetBytes as unknown as NonNullable<SeekerAgentRouteDeps["documents"]>["storageGetBytes"] }),
        storageGetSignedUrl: storageGetSignedUrl as unknown as NonNullable<SeekerAgentRouteDeps["documents"]>["storageGetSignedUrl"],
      },
    }),
  });
  return { app, events, getAccessible, blockedRequestIds, storageGetBytes, storageGetSignedUrl, findGrantByKeyHash };
}

afterEach(() => resetAgentCallWindowsForTest());

const auth = (req: request.Test) => req.set("Authorization", `Bearer ${KEY}`);
const readRequest = (app: express.Express, id: string | number = 9) => auth(request(app).get(`${READ}${id}`));

describe("shared agent document contract (D-443 (2), D-13000000000000000000)", () => {
  it("exposes the neutral 404 sentence and the typed unavailable sentence", () => {
    expect(AGENT_ERROR.documentNotAvailable).toBe("Document not found");
    expect(AGENT_ERROR.documentUnavailable).toBe("We could not retrieve that document. Please try again.");
  });
});

describe("agent document route switch and missing dependency (D-443 (2), D-13000000000000000000)", () => {
  it("answers 404 while the agent switch is off, before identity or store work", async () => {
    const off = makeApp({ enabled: false });
    const res = await readRequest(off.app);
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: "Not found", code: "not_found"});
    expect(off.findGrantByKeyHash).not.toHaveBeenCalled();
    expect(off.getAccessible).not.toHaveBeenCalled();
    expect(off.events).toEqual([]);
  });

  it("answers 503 with the typed sentence when the dep is not wired and records a failure", async () => {
    const app = makeApp({ noDep: true });
    const res = await readRequest(app.app);
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ error: AGENT_ERROR.documentUnavailable, code: "document_unavailable"});
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.document_read", outcome: "failure", detail: "attachment 9", userId: 7, grantId: 1 }));
  });

  it("answers 503 with the typed sentence when the store fails and records a failure", async () => {
    const app = makeApp({ accessError: new Error("Database unavailable") });
    const res = await readRequest(app.app);
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ error: AGENT_ERROR.documentUnavailable, code: "document_unavailable"});
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.document_read", outcome: "failure", detail: "attachment 9", userId: 7, grantId: 1 }));
  });

  it("answers 400 for a malformed or non-positive document reference", async () => {
    const app = makeApp();
    for (const bad of ["abc", "0", "-1", "1.5", "01", "99999999999"]) {
      const res = await readRequest(app.app, bad);
      expect(res.status).toBe(400);
      expect(res.body).toEqual({ error: "Invalid document reference", code: "invalid_document_reference"});
    }
    expect(app.getAccessible).not.toHaveBeenCalled();
  });
});

describe("GET /api/agent/v1/documents/:attachmentId (D-443 (2), D-13000000000000000000)", () => {
  it("lets the owner's grant download their own attached document with the same bytes and headers", async () => {
    const app = makeApp();
    const res = await readRequest(app.app);
    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.headers["x-content-type-options"]).toBe("nosniff");
    expect(res.headers["content-type"]).toContain("application/pdf");
    expect(res.headers["content-disposition"]).toBe(`attachment; filename="resume.pdf"; filename*=UTF-8''resume.pdf`);
    expect(Buffer.from(res.body)).toEqual(PDF_BYTES);
    expect(app.getAccessible).toHaveBeenCalledExactlyOnceWith(7, 9);
    expect(app.blockedRequestIds).not.toHaveBeenCalled();
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.document_read", outcome: "success", detail: "attachment 9", userId: 7, grantId: 1 }));
    expect(JSON.stringify(app.events)).not.toMatch(/resume\.pdf|candidate\.pdf|private-referrals|application\/pdf|storage\.example|request 51/);
  });

  it("lets an accepted referrer's grant download the request resume while document access is active, after the block check", async () => {
    const app = makeApp({ grant: grantFor({ userId: 33 }), document: referrerDocument() });
    const res = await readRequest(app.app, 12);
    expect(res.status).toBe(200);
    expect(Buffer.from(res.body)).toEqual(PDF_BYTES);
    expect(app.getAccessible).toHaveBeenCalledExactlyOnceWith(33, 12);
    expect(app.blockedRequestIds).toHaveBeenCalledExactlyOnceWith(33, [51]);
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.document_read", outcome: "success", detail: "attachment 12", userId: 33, grantId: 1 }));
  });

  it("answers the same neutral 404 for an unknown, foreign, passed or stale-employment document, with no bytes", async () => {
    const missing = makeApp({ document: undefined });
    const res = await readRequest(missing.app, 77);
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: "Document not found", code: "document_not_available"});
    expect(missing.storageGetBytes).not.toHaveBeenCalled();
    expect(missing.events).toContainEqual(expect.objectContaining({ action: "agent.document_read", outcome: "denied", detail: "attachment 77" }));
  });

  it("answers the same neutral 404 when the referrer and seeker are blocked, with no bytes", async () => {
    const app = makeApp({ grant: grantFor({ userId: 33 }), document: referrerDocument(), blocked: [51] });
    const res = await readRequest(app.app, 12);
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: "Document not found", code: "document_not_available"});
    expect(app.storageGetBytes).not.toHaveBeenCalled();
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.document_read", outcome: "denied", detail: "attachment 12" }));
  });

  it("answers 503 typed when the block check is unavailable", async () => {
    const app = makeApp({ grant: grantFor({ userId: 33 }), document: referrerDocument(), blockedError: new Error("blocks unavailable") });
    const res = await readRequest(app.app, 12);
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ error: AGENT_ERROR.documentUnavailable, code: "document_unavailable"});
    expect(app.storageGetBytes).not.toHaveBeenCalled();
  });

  it("answers 404 when the stored bytes are missing", async () => {
    const app = makeApp({ bytes: undefined });
    const res = await readRequest(app.app);
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: "Document not found", code: "document_not_available"});
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.document_read", outcome: "denied", detail: "attachment 9" }));
  });

  it("opens a validated PDF inline only", async () => {
    const app = makeApp();
    const res = await auth(request(app.app).get(`${READ}9?view=inline`));
    expect(res.status).toBe(200);
    expect(res.headers["content-disposition"]).toBe(`inline; filename="resume.pdf"; filename*=UTF-8''resume.pdf`);
    expect(res.headers["content-type"]).toContain("application/pdf");
    expect(Buffer.from(res.body)).toEqual(PDF_BYTES);
  });

  it("answers 415 for a non-PDF inline request and for a PDF that fails validation", async () => {
    const image = makeApp({ document: ownedDocument({ fileName: "photo.png", mimeType: "image/png" }) });
    const notPdf = await auth(request(image.app).get(`${READ}9?view=inline`));
    expect(notPdf.status).toBe(415);
    expect(notPdf.body).toEqual({ error: "Only PDFs can be opened here. Use Download for this file.", code: "pdf_only"});
    expect(image.storageGetBytes).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const corrupt = makeApp({ bytes: NOT_A_PDF });
    const failed = await auth(request(corrupt.app).get(`${READ}9?view=inline`));
    expect(failed.status).toBe(415);
    expect(failed.body).toEqual({ error: "We could not open this PDF. Use Download for this file.", code: "pdf_open_failed"});
  });

  it("falls back to a 307 signed URL when no byte reader is wired, and answers 503 typed for inline without one", async () => {
    const app = makeApp({ noBytes: true });
    const res = await readRequest(app.app);
    expect(res.status).toBe(307);
    expect(res.headers.location).toContain("https://storage.example/signed/");
    expect(res.headers["content-disposition"]).toBe(`attachment; filename="resume.pdf"; filename*=UTF-8''resume.pdf`);
    expect(app.storageGetSignedUrl).toHaveBeenCalledExactlyOnceWith("skipwait/private-referrals/owner/resume.pdf");

    resetAgentCallWindowsForTest();
    const inline = await auth(request(app.app).get(`${READ}9?view=inline`));
    expect(inline.status).toBe(503);
    expect(inline.body).toEqual({ error: AGENT_ERROR.documentUnavailable, code: "document_unavailable"});
  });
});

describe("agent document auth refusals and limiter (D-443 (2), D-13000000000000000000)", () => {
  it("refuses a missing or invalid key, a revoked or expired grant and a paused seeker as the other routes do", async () => {
    const missing = makeApp({ grant: undefined });
    expect((await readRequest(missing.app)).status).toBe(401);
    expect(missing.getAccessible).not.toHaveBeenCalled();

    const bad = makeApp();
    expect((await request(bad.app).get(`${READ}9`).set("Authorization", "Bearer nope")).status).toBe(401);
    expect(bad.getAccessible).not.toHaveBeenCalled();

    const revoked = makeApp({ grant: grantFor({ revokedAt: NOW }) });
    expect((await readRequest(revoked.app)).status).toBe(401);
    expect(revoked.getAccessible).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const expired = makeApp({ grant: grantFor({ expiresAt: new Date(NOW.getTime() - 1) }) });
    expect((await readRequest(expired.app)).status).toBe(401);
    expect(expired.getAccessible).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const paused = makeApp({ paused: true });
    expect((await readRequest(paused.app)).status).toBe(403);
    expect(paused.getAccessible).not.toHaveBeenCalled();
  });

  it("answers 429 with the plain rate sentence once the limiter is spent", async () => {
    const app = makeApp();
    for (let i = 0; i < AGENT_HOURLY_CALL_CAP; i += 1) {
      const res = await readRequest(app.app);
      if (res.status === 429) { expect(res.body).toEqual({ error: AGENT_ERROR.rateLimited, code: "rate_limited"}); return; }
      expect(res.status).toBe(200);
    }
    const over = await readRequest(app.app);
    expect(over.status).toBe(429);
    expect(over.body).toEqual({ error: AGENT_ERROR.rateLimited, code: "rate_limited"});
  });

  it("a GET mutates nothing: one access read, one block read for a referrer, and one audit event", async () => {
    const app = makeApp({ grant: grantFor({ userId: 33 }), document: referrerDocument() });
    const res = await readRequest(app.app, 12);
    expect(res.status).toBe(200);
    expect(app.getAccessible).toHaveBeenCalledTimes(1);
    expect(app.blockedRequestIds).toHaveBeenCalledTimes(1);
    expect(app.storageGetBytes).toHaveBeenCalledTimes(1);
    expect(app.events.filter(item => item.action === "agent.document_read")).toHaveLength(1);
  });
});
