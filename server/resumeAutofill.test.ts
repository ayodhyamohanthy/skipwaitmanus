import express from "express";
import { request as httpRequest } from "node:http";
import request from "supertest";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { RESUME_AUTOFILL_LIMITS } from "../shared/resumeAutofill";
import { createMemoryDurableLimitStore } from "./_core/memoryDurableLimitStore";
import { ResumeAutofillPdfError } from "./resumeAutofillPdf";
import { registerResumeAutofillRoutes, runResumeAutofill, type ResumeAutofillRouteDeps } from "./resumeAutofillRoutes";
import { captureServerError } from "./sentry";

vi.mock("./sentry", () => ({ captureServerError: vi.fn() }));
const ROUTE = "/api/profile/resume-autofill";
const bytes = Buffer.from("%PDF-1.7\nowned document");
const attachment = { id: 1, fileKey: "private/owner/resume.pdf", mimeType: "application/pdf", fileSize: bytes.length };
const resumeText = "Senior Software Engineer\n8 years of professional experience\nSkills: TypeScript, React\nExperience\n• Reduced build time by 40%.";

function fixture(overrides: Partial<ResumeAutofillRouteDeps> = {}) {
  const store = createMemoryDurableLimitStore();
  const deps = {
    resolveIdentity: vi.fn(async () => ({ account: { id: 1 } })),
    enabled: () => true,
    getOwnedResume: vi.fn(async (ownerId: number, attachmentId: number) => ownerId === 1 && attachmentId === 1 ? attachment : undefined),
    storageGetBytes: vi.fn(async () => bytes),
    parsePdf: vi.fn(async () => resumeText),
    limitStore: store, now: () => Date.UTC(2026, 11, 6, 12, 5),
    ...overrides,
  };
  const app = express();
  registerResumeAutofillRoutes(app, deps);
  return { app, deps, store };
}

const post = (app: express.Express) => request(app).post(ROUTE).set("Sec-Fetch-Site", "same-origin");
afterEach(() => vi.clearAllMocks());

describe("resume autofill HTTP boundary", () => {
  it("returns editable factual suggestions from the owned stored PDF, not raw text or a saved profile", async () => {
    const { app, deps } = fixture();
    const response = await post(app).send({ attachmentId: 1 }).expect(200);
    expect(response.headers["cache-control"]).toBe("private, no-store");
    expect(response.body).toMatchObject({ jobFunction: "Engineering", levelBand: "senior", yearsExperience: 8 });
    expect(response.body.topSkills).toContain("TypeScript");
    expect(response.body.suggestedHighlights).toContain("• Reduced build time by 40%.");
    expect(Object.keys(response.body).sort()).toEqual(["jobFunction", "levelBand", "suggestedHighlights", "topSkills", "yearsExperience"]);
    expect(deps.getOwnedResume).toHaveBeenCalledWith(1, 1);
    expect(deps.storageGetBytes).toHaveBeenCalledWith(attachment.fileKey);
    expect(captureServerError).not.toHaveBeenCalled();
  });

  it("uses the shipped-on default switch: the real route answers an owned PDF with suggestions only", async () => {
    const { app, deps } = fixture({ enabled: undefined });
    const response = await post(app).send({ attachmentId: 1 }).expect(200);
    expect(response.headers["cache-control"]).toBe("private, no-store");
    expect(response.body).toMatchObject({ jobFunction: "Engineering", levelBand: "senior", yearsExperience: 8 });
    expect(deps.getOwnedResume).toHaveBeenCalledWith(1, 1);
    expect(deps.storageGetBytes).toHaveBeenCalledWith(attachment.fileKey);
  });

  it("rollback: stays dark when switched off, before JSON parsing, identity, quota or file work", async () => {
    const { app, deps, store } = fixture({ enabled: () => false });
    const response = await post(app).set("Content-Type", "application/json").send("{malformed").expect(404);
    expect(response.body.code).toBe("not_found");
    expect(response.headers["cache-control"]).toBe("private, no-store");
    expect(deps.resolveIdentity).not.toHaveBeenCalled();
    expect(store.rows.size).toBe(0);
    expect(deps.getOwnedResume).not.toHaveBeenCalled();
    expect(deps.parsePdf).not.toHaveBeenCalled();
  });

  it("requires same-origin JSON and authentication before any owned lookup", async () => {
    const signedOut = fixture({ resolveIdentity: async () => undefined });
    const unauthenticated = await post(signedOut.app).send({ attachmentId: 1 }).expect(401);
    expect(unauthenticated.body.code).toBe("sign_in_required");
    expect(signedOut.deps.getOwnedResume).not.toHaveBeenCalled();
    const { app, deps } = fixture();
    await post(app).set("Origin", "https://attacker.example").send({ attachmentId: 1 }).expect(403);
    await request(app).post(ROUTE).type("form").send({ attachmentId: 1 }).expect(403);
    expect(deps.resolveIdentity).not.toHaveBeenCalled();
    expect(deps.getOwnedResume).not.toHaveBeenCalled();
  });

  it.each([{ attachmentId: 0 }, { attachmentId: "1" }, { attachmentId: 1, ownerId: 2 },
    { attachmentId: 1, url: "https://attacker.example/resume.pdf" }, { attachmentId: 1, text: "arbitrary text" }])(
    "refuses invalid and source-overriding bodies %j before storage", async body => {
      const { app, deps } = fixture();
      const response = await post(app).send(body).expect(400);
      expect(response.headers["cache-control"]).toBe("private, no-store");
      expect(deps.getOwnedResume).not.toHaveBeenCalled();
      expect(deps.storageGetBytes).not.toHaveBeenCalled();
    },
  );

  it("refuses malformed and oversized JSON, including an upstream-parsed oversized body", async () => {
    const { app, deps } = fixture();
    await post(app).set("Content-Type", "application/json").send("{bad").expect(400);
    await post(app).send({ attachmentId: 1, extra: "x".repeat(1100) }).expect(413);
    const upstream = express();
    upstream.use(express.json({ limit: "10kb" }));
    registerResumeAutofillRoutes(upstream, deps);
    await post(upstream).send({ attachmentId: 1, extra: "x".repeat(1100) }).expect(413);
    expect(deps.storageGetBytes).not.toHaveBeenCalled();
  });

  it("does not read missing or another person's attachment", async () => {
    const { app, deps } = fixture();
    const missing = await post(app).send({ attachmentId: 2 }).expect(404);
    expect(missing.body.code).toBe("attachment_not_found");
    const otherAccount = fixture({ resolveIdentity: async () => ({ account: { id: 2 } }) });
    const denied = await post(otherAccount.app).send({ attachmentId: 1 }).expect(404);
    expect(denied.body).toEqual(missing.body);
    expect(otherAccount.deps.getOwnedResume).toHaveBeenCalledWith(2, 1);
    expect(deps.storageGetBytes).not.toHaveBeenCalled();
    expect(otherAccount.deps.storageGetBytes).not.toHaveBeenCalled();
  });

  it.each([
    { mimeType: "text/plain", fileSize: 10, expected: 415, code: "pdf_required" },
    { mimeType: "application/pdf", fileSize: 0, expected: 413, code: "pdf_limit" },
    { mimeType: "application/pdf", fileSize: RESUME_AUTOFILL_LIMITS.bytes + 1, expected: 413, code: "pdf_limit" },
  ])("refuses unsupported or oversized attachment metadata before a byte read: %j", async input => {
    const { app, deps } = fixture({ getOwnedResume: async () => ({ ...attachment, mimeType: input.mimeType, fileSize: input.fileSize }) });
    const response = await post(app).send({ attachmentId: 1 }).expect(input.expected);
    expect(response.body.code).toBe(input.code);
    expect(deps.storageGetBytes).not.toHaveBeenCalled();
  });

  it("enforces the durable 20/hour allowance across route instances and concurrent calls, with separate users and next-hour recovery", async () => {
    const store = createMemoryDurableLimitStore();
    const first = fixture({ limitStore: store });
    const responses = await Promise.all(Array.from({ length: 21 }, () => post(first.app).send({ attachmentId: 1 })));
    expect(responses.filter(response => response.status === 200)).toHaveLength(20);
    expect(responses.filter(response => response.status === 429)).toHaveLength(1);
    const restarted = fixture({ limitStore: store });
    const limited = await post(restarted.app).send({ attachmentId: 1 }).expect(429);
    expect(limited.headers["retry-after"]).toBe("3300");
    expect(restarted.deps.getOwnedResume).not.toHaveBeenCalled();
    const second = fixture({ limitStore: store, resolveIdentity: async () => ({ account: { id: 2 } }), getOwnedResume: async () => attachment });
    await post(second.app).send({ attachmentId: 1 }).expect(200);
    const later = fixture({ limitStore: store, now: () => Date.UTC(2026, 11, 6, 13) });
    await post(later.app).send({ attachmentId: 1 }).expect(200);
    expect(first.deps.parsePdf).toHaveBeenCalledTimes(20);
  });

  it("fails closed when durable admission is unavailable and emits only a closed failure", async () => {
    const { app, deps } = fixture({ limitStore: null });
    const response = await post(app).send({ attachmentId: 1 }).expect(503);
    expect(response.body.code).toBe("unavailable");
    expect(deps.storageGetBytes).not.toHaveBeenCalled();
    expect(captureServerError).toHaveBeenCalledWith(
      expect.objectContaining({ message: "Resume autofill failed: admission_limiter_unavailable@admission" }), { route: ROUTE },
    );
  });

  it.each(["invalid_pdf", "pdf_limit"] as const)("returns a private recoverable %s error without raw parser data", async code => {
    const { app } = fixture({ parsePdf: async () => { throw new ResumeAutofillPdfError(code); } });
    const response = await post(app).send({ attachmentId: 1 }).expect(code === "pdf_limit" ? 413 : 422);
    expect(response.body.code).toBe(code);
    expect(response.headers["cache-control"]).toBe("private, no-store");
    expect(captureServerError).not.toHaveBeenCalled();
  });

  it.each(["parse_timeout", "parser_unavailable"] as const)("contains %s failures and preserves manual entry", async code => {
    const { app } = fixture({ parsePdf: async () => { throw new ResumeAutofillPdfError(code); } });
    const response = await post(app).send({ attachmentId: 1 }).expect(503);
    expect(response.body.code).toBe("unavailable");
    expect(response.body.error).toContain("enter your details yourself");
    expect(captureServerError).toHaveBeenCalledTimes(1);
  });

  it("does not send storage errors, document keys or PDF text to the client or error reporter", async () => {
    const privateMessage = "private/secret-resume.pdf private@example.com";
    const { app } = fixture({ storageGetBytes: async () => { throw new Error(privateMessage); } });
    const response = await post(app).send({ attachmentId: 1 }).expect(503);
    expect(JSON.stringify(response.body)).not.toContain(privateMessage);
    expect(captureServerError).toHaveBeenCalledWith(
      expect.objectContaining({ message: "Resume autofill failed: unexpected_error@storage" }), { route: ROUTE },
    );
  });

  it("cancels parser work when the HTTP client disconnects", async () => {
    const parsing = Promise.withResolvers<void>();
    const cancellation = Promise.withResolvers<void>();
    const { app } = fixture({ parsePdf: async (_bytes, options) => {
      const result = Promise.withResolvers<string>();
      options?.signal?.addEventListener("abort", () => {
        cancellation.resolve();
        result.reject(new ResumeAutofillPdfError("cancelled"));
      }, { once: true });
      parsing.resolve();
      return result.promise;
    } });
    const listening = Promise.withResolvers<void>();
    const server = app.listen(0, "127.0.0.1", listening.resolve);
    try {
      await listening.promise;
      const address = server.address();
      if (!address || typeof address === "string") throw new Error("Expected test TCP address");
      const client = httpRequest({ hostname: "127.0.0.1", port: address.port, path: ROUTE, method: "POST",
        headers: { "Content-Type": "application/json", "Sec-Fetch-Site": "same-origin" } });
      client.on("error", () => undefined);
      client.end(JSON.stringify({ attachmentId: 1 }));
      await parsing.promise;
      client.destroy();
      await cancellation.promise;
      expect(captureServerError).not.toHaveBeenCalled();
    } finally {
      const closing = Promise.withResolvers<void>();
      server.close(error => error ? closing.reject(error) : closing.resolve());
      await closing.promise;
    }
  });
});

describe("resume autofill 503 identification", () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
  afterAll(() => warn.mockRestore());
  const lines = () => warn.mock.calls
    .filter(call => call[0] === "[resume-autofill] unavailable")
    .map(call => call[1] as Record<string, unknown>);

  it("names the admission limiter as the path that fired", async () => {
    const { app } = fixture({ limitStore: null });
    await post(app).send({ attachmentId: 1 }).expect(503);
    expect(lines()).toHaveLength(1);
    expect(lines()[0]).toMatchObject({
      path: "admission_limiter_unavailable", userId: 1, attachmentId: 1, stage: "admission", errorName: "ResumeAutofillUnavailable",
    });
  });

  it("carries the same path into the reported error message, which is the only collected surface", async () => {
    // The console line above runs in the container and is collected nowhere (skipwait-api observability is off),
    // so the message is where the path has to land for the next occurrence to identify itself in Sentry.
    const { app } = fixture({ storageGetBytes: async () => undefined });
    await post(app).send({ attachmentId: 1 }).expect(503);
    expect(captureServerError).toHaveBeenCalledWith(
      expect.objectContaining({ message: "Resume autofill failed: document_missing@storage" }), { route: ROUTE },
    );
    // The client still sees the closed failure, never the path.
    expect(JSON.stringify(lines())).not.toContain("document_missing@storage");
  });

  it("names a missing document rather than a generic failure", async () => {
    const { app } = fixture({ storageGetBytes: async () => undefined });
    await post(app).send({ attachmentId: 1 }).expect(503);
    expect(lines()[0]).toMatchObject({ path: "document_missing", stage: "storage" });
  });

  it("names the stage when the parser throws a contained error", async () => {
    const { app } = fixture({ parsePdf: async () => { throw new ResumeAutofillPdfError("parse_timeout"); } });
    await post(app).send({ attachmentId: 1 }).expect(503);
    expect(lines()[0]).toMatchObject({ path: "unexpected_error", stage: "parse", errorName: "ResumeAutofillPdfError" });
  });

  it("names the abort checkpoint that fired instead of a generic failure", async () => {
    const controller = new AbortController();
    controller.abort();
    const result = await runResumeAutofill(1, 1, {
      storageGetBytes: async () => bytes,
      getOwnedResume: async () => attachment,
      parsePdf: async () => resumeText,
      limitStore: createMemoryDurableLimitStore(),
      now: () => Date.UTC(2026, 11, 6, 12, 5),
    }, controller.signal);
    expect(result).toMatchObject({ ok: false, status: 503 });
    expect(lines()[0]).toMatchObject({ path: "client_aborted_after_owned_lookup", stage: "owned_lookup" });
  });

  it("never logs a dependency message, a storage key or resume text", async () => {
    const secret = "private/secret-resume.pdf private@example.com";
    const { app } = fixture({ parsePdf: async () => { throw new Error(secret); } });
    await post(app).send({ attachmentId: 1 }).expect(503);
    expect(lines()[0]).toMatchObject({ path: "unexpected_error", stage: "parse", errorName: "Error" });
    expect(JSON.stringify(warn.mock.calls)).not.toContain(secret);
  });
});
