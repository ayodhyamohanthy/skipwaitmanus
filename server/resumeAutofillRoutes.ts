import express, { type Express, type Request } from "express";
import { and, eq } from "drizzle-orm";
import { referralAttachments } from "../drizzle/schema";
import {
  RESUME_AUTOFILL_ENABLED, RESUME_AUTOFILL_LIMITS,
  resumeAutofillInputSchema,
} from "../shared/resumeAutofill";
import { isTrustedAuthPost } from "./_core/authPostGuard";
import { consumeDurableLimits, durableLimiterKey, type DurableLimitStore } from "./_core/durableRateLimit";
import { jsonBodyError } from "./bodyErrors";
import { getDb } from "./db";
import { deriveResumeAutofill } from "./resumeAutofill";
import { parseResumeAutofillPdf, ResumeAutofillPdfError } from "./resumeAutofillPdf";
import { captureServerError } from "./sentry";

interface OwnedResume {
  readonly id: number;
  readonly fileKey: string;
  readonly mimeType: string;
  readonly fileSize: number;
}
export interface ResumeAutofillRouteDeps {
  readonly resolveIdentity: (req: Request) => Promise<{ account: { id: number } } | undefined>;
  readonly storageGetBytes: (key: string) => Promise<Buffer | undefined>;
  readonly enabled?: () => boolean;
  readonly getOwnedResume?: (userId: number, attachmentId: number) => Promise<OwnedResume | undefined>;
  readonly parsePdf?: typeof parseResumeAutofillPdf;
  readonly limitStore?: DurableLimitStore | null;
  readonly now?: () => number;
}

async function getOwnedResume(userId: number, attachmentId: number): Promise<OwnedResume | undefined> {
  const database = await getDb();
  if (!database) throw new Error("Resume autofill storage unavailable");
  const [attachment] = await database.select({
    id: referralAttachments.id, fileKey: referralAttachments.fileKey,
    mimeType: referralAttachments.mimeType, fileSize: referralAttachments.fileSize,
  }).from(referralAttachments).where(and(
    eq(referralAttachments.ownerId, userId), eq(referralAttachments.id, attachmentId),
  )).limit(1);
  return attachment;
}

const ROUTE = "/api/profile/resume-autofill";
const HOUR_MS = 3_600_000;
const BODY_LIMIT = 1024;
const UNAVAILABLE = "Resume suggestions are unavailable right now. You can still enter your details yourself.";

export function registerResumeAutofillRoutes(app: Express, deps: ResumeAutofillRouteDeps): void {
  const enabled = deps.enabled ?? (() => RESUME_AUTOFILL_ENABLED);
  const ownedResume = deps.getOwnedResume ?? getOwnedResume;
  const parsePdf = deps.parsePdf ?? parseResumeAutofillPdf;
  const now = deps.now ?? Date.now;

  app.post(ROUTE, (req, res, next) => {
    res.set("Cache-Control", "private, no-store");
    if (!enabled()) { res.status(404).json({ code: "not_found", error: "Not found" }); return; }
    if (!isTrustedAuthPost(req)) {
      res.status(403).json({ code: "forbidden_origin", error: "Use SkipWait to request resume suggestions." }); return;
    }
    next();
  }, (req, res, next) => {
    express.json({ limit: BODY_LIMIT })(req, res, error => {
      if (error) {
        const failure = jsonBodyError(error);
        res.status(failure.status).json({ code: "invalid_input", ...failure.body }); return;
      }
      next();
    });
  }, (req, res) => {
    const controller = new AbortController();
    const abort = () => controller.abort();
    req.once("aborted", abort);
    res.once("close", abort);
    void (async () => {
      const identity = await deps.resolveIdentity(req);
      if (!identity) { res.status(401).json({ code: "sign_in_required", error: "Sign in to use your resume." }); return; }
      if (Buffer.byteLength(JSON.stringify(req.body ?? {})) > BODY_LIMIT) {
        res.status(413).json({ code: "invalid_input", error: "Request body is too large" }); return;
      }
      const input = resumeAutofillInputSchema.safeParse(req.body);
      if (!input.success) {
        res.status(400).json({ code: "invalid_input", error: "Choose one of your uploaded PDF resumes." }); return;
      }
      const admission = await consumeDurableLimits([{
        key: durableLimiterKey("resume-autofill-user", String(identity.account.id)),
        windowMs: HOUR_MS, limit: RESUME_AUTOFILL_LIMITS.requestsPerHour,
      }], { store: deps.limitStore, now: now() });
      if (!admission.allowed) {
        if (admission.reason === "rate_limited") {
          res.set("Retry-After", String(admission.retryAfterSeconds));
          res.status(429).json({ code: "rate_limited", error: "You've used 20 resume checks this hour. Try again next hour, or enter your details yourself." });
        } else {
          throw new Error("Resume autofill admission unavailable");
        }
        return;
      }
      const attachment = await ownedResume(identity.account.id, input.data.attachmentId);
      if (controller.signal.aborted) return;
      if (!attachment) {
        res.status(404).json({ code: "attachment_not_found", error: "That resume is not available in your account." }); return;
      }
      if (attachment.mimeType !== "application/pdf") {
        res.status(415).json({ code: "pdf_required", error: "Choose a PDF resume, or enter your details yourself." }); return;
      }
      if (attachment.fileSize <= 0 || attachment.fileSize > RESUME_AUTOFILL_LIMITS.bytes) {
        res.status(413).json({ code: "pdf_limit", error: "Choose a PDF up to 5 MB and 10 pages." }); return;
      }
      const bytes = await deps.storageGetBytes(attachment.fileKey);
      if (controller.signal.aborted) return;
      if (!bytes) throw new Error("Resume autofill document unavailable");
      const text = await parsePdf(bytes, { signal: controller.signal });
      if (!controller.signal.aborted) res.json(deriveResumeAutofill(text));
    })().catch(error => {
      if (controller.signal.aborted || res.destroyed) return;
      if (error instanceof ResumeAutofillPdfError && (error.code === "invalid_pdf" || error.code === "pdf_limit")) {
        res.status(error.code === "pdf_limit" ? 413 : 422).json({
          code: error.code,
          error: error.code === "pdf_limit" ? "Choose a PDF up to 5 MB and 10 pages with less text." : "We couldn't read that PDF. Try another PDF, or enter your details yourself.",
        });
        return;
      }
      // Parser/provider exceptions can contain document text or storage keys. Report a closed error only.
      captureServerError(new Error("Resume autofill failed"), { route: ROUTE });
      res.status(503).json({ code: "unavailable", error: UNAVAILABLE });
    }).finally(() => {
      req.off("aborted", abort);
      res.off("close", abort);
    });
  });
}
