import express, { type Express, type Request } from "express";
import { and, eq } from "drizzle-orm";
import { referralAttachments } from "../drizzle/schema";
import {
  RESUME_AUTOFILL_ENABLED, RESUME_AUTOFILL_LIMITS,
  resumeAutofillInputSchema, type ResumeAutofillSuggestions,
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

/** The same owned-PDF flow inputs the person's route injects; shared with the agent path. */
export interface ResumeAutofillRunDeps {
  readonly storageGetBytes: (key: string) => Promise<Buffer | undefined>;
  readonly getOwnedResume?: (userId: number, attachmentId: number) => Promise<OwnedResume | undefined>;
  readonly parsePdf?: typeof parseResumeAutofillPdf;
  readonly limitStore?: DurableLimitStore | null;
  readonly now?: () => number;
}

/** One helper result for the person route and the agent path, so every rule stays single-sourced. */
export type ResumeAutofillRunResult =
  | { readonly ok: true; readonly suggestions: ResumeAutofillSuggestions }
  | { readonly ok: false; readonly status: number; readonly code: string; readonly error: string; readonly retryAfterSeconds?: number; readonly unavailablePath?: string };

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
const RATE_LIMITED = "You've used 20 resume checks this hour. Try again next hour, or enter your details yourself.";

/**
 * OPS-resume-autofill-503: distinct failures leave this route as the same closed 503 - a client abort at one of three
 * checkpoints, a limiter that could not answer, a missing document, any throw from the owned lookup, storage or the
 * parser, and the route's own catch-all. In Sentry they are indistinguishable: captureServerError carries only
 * { route } and the SDK drops its extra, which is why an intermittent 503 running since before 2026-12-25 could not
 * be attributed to any one of them. One structured line names the path that fired, with the person, the attachment
 * and the elapsed time, so the next occurrence identifies itself. It reads nothing: the leading hypothesis for this
 * route is connection pressure, so a failure path must not queue a query of its own. Nothing here carries resume
 * text, a storage key or a dependency's message.
 *
 * The console line alone was not enough: it runs in the container, and the container's stdout is collected nowhere
 * (skipwait-api has Workers Observability disabled and the account runs no Logpush). So the same closed path also
 * travels back on the result and lands in the error reporter's message, `path@stage`, where it is collected. That
 * splits one Sentry issue into one per path on purpose - a family that cannot name its path cannot be fixed.
 */

/** Closed error names only: a dependency message can carry document text or a storage key. */
function safeErrorName(error: unknown): string {
  const name = error instanceof Error ? error.name : typeof error;
  return /^[A-Za-z_$][A-Za-z0-9_$.]{0,40}$/.test(name) ? name : "unknown";
}

interface UnavailableFields {
  readonly userId: number | null;
  readonly attachmentId: number | null;
  readonly elapsedMs: number;
  readonly stage: string;
  readonly errorName?: string;
}

function logUnavailable(path: string, fields: UnavailableFields): void {
  console.warn("[resume-autofill] unavailable", {
    path,
    userId: fields.userId,
    attachmentId: fields.attachmentId,
    elapsedMs: fields.elapsedMs,
    stage: fields.stage,
    errorName: fields.errorName ?? null,
  });
}

/** A 503 this route raises itself, with a closed reason, so the log line names the path instead of inferring it. */
class ResumeAutofillUnavailable extends Error {
  constructor(readonly reason: "admission_limiter_unavailable" | "document_missing") {
    super("Resume autofill unavailable");
    this.name = "ResumeAutofillUnavailable";
  }
}

/**
 * D-443 (2), AGENT-ACT-resume-autofill: the owned-PDF suggestion flow the person's
 * POST /api/profile/resume-autofill route and the agent's POST /api/agent/v1/resume-autofill
 * share. Same durable per-person 20/hour key, owned lookup, PDF-only/size checks, parse and
 * deterministic derive; writes nothing, returns suggestions only and never the resume text.
 */
export async function runResumeAutofill(
  userId: number,
  attachmentId: number,
  deps: ResumeAutofillRunDeps,
  signal?: AbortSignal,
): Promise<ResumeAutofillRunResult> {
  const ownedResume = deps.getOwnedResume ?? getOwnedResume;
  const parsePdf = deps.parsePdf ?? parseResumeAutofillPdf;
  const now = deps.now ?? Date.now;
  const startedAt = now();
  let stage = "admission";
  const log503 = (path: string, errorName?: string): void => {
    logUnavailable(path, { userId, attachmentId, elapsedMs: now() - startedAt, stage, errorName });
  };
  /** The same closed path, logged and carried back so the reported message names it too. No ids, keys or text. */
  const fail = (path: string, errorName?: string): ResumeAutofillRunResult => {
    log503(path, errorName);
    return { ok: false, status: 503, code: "unavailable", error: UNAVAILABLE, unavailablePath: `${path}@${stage}` };
  };
  try {
    stage = "admission";
    const admission = await consumeDurableLimits([{
      key: durableLimiterKey("resume-autofill-user", String(userId)),
      windowMs: HOUR_MS, limit: RESUME_AUTOFILL_LIMITS.requestsPerHour,
    }], { store: deps.limitStore, now: now() });
    if (!admission.allowed) {
      if (admission.reason === "rate_limited") {
        return { ok: false, status: 429, code: "rate_limited", error: RATE_LIMITED, retryAfterSeconds: admission.retryAfterSeconds };
      }
      throw new ResumeAutofillUnavailable("admission_limiter_unavailable");
    }
    stage = "owned_lookup";
    const attachment = await ownedResume(userId, attachmentId);
    if (signal?.aborted) return fail("client_aborted_after_owned_lookup");
    if (!attachment) {
      return { ok: false, status: 404, code: "attachment_not_found", error: "That resume is not available in your account." };
    }
    if (attachment.mimeType !== "application/pdf") {
      return { ok: false, status: 415, code: "pdf_required", error: "Choose a PDF resume, or enter your details yourself." };
    }
    if (attachment.fileSize <= 0 || attachment.fileSize > RESUME_AUTOFILL_LIMITS.bytes) {
      return { ok: false, status: 413, code: "pdf_limit", error: "Choose a PDF up to 5 MB and 10 pages." };
    }
    stage = "storage";
    const bytes = await deps.storageGetBytes(attachment.fileKey);
    if (signal?.aborted) return fail("client_aborted_after_storage");
    if (!bytes) throw new ResumeAutofillUnavailable("document_missing");
    stage = "parse";
    const text = await parsePdf(bytes, { signal });
    if (signal?.aborted) return fail("client_aborted_after_parse");
    stage = "derive";
    return { ok: true, suggestions: deriveResumeAutofill(text) };
  } catch (error) {
    if (error instanceof ResumeAutofillPdfError && (error.code === "invalid_pdf" || error.code === "pdf_limit")) {
      return {
        ok: false,
        status: error.code === "pdf_limit" ? 413 : 422,
        code: error.code,
        error: error.code === "pdf_limit" ? "Choose a PDF up to 5 MB and 10 pages with less text." : "We couldn't read that PDF. Try another PDF, or enter your details yourself.",
      };
    }
    // A parser that rejects on abort arrives here as a contained error, so the signal decides the path before the type.
    const path = signal?.aborted
      ? `client_aborted_during_${stage}`
      : error instanceof ResumeAutofillUnavailable ? error.reason : "unexpected_error";
    return fail(path, safeErrorName(error));
  }
}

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
    const startedAt = now();
    let userId: number | null = null;
    let attachmentId: number | null = null;
    void (async () => {
      const identity = await deps.resolveIdentity(req);
      if (!identity) { res.status(401).json({ code: "sign_in_required", error: "Sign in to use your resume." }); return; }
      userId = identity.account.id;
      if (Buffer.byteLength(JSON.stringify(req.body ?? {})) > BODY_LIMIT) {
        res.status(413).json({ code: "invalid_input", error: "Request body is too large" }); return;
      }
      const input = resumeAutofillInputSchema.safeParse(req.body);
      if (!input.success) {
        res.status(400).json({ code: "invalid_input", error: "Choose one of your uploaded PDF resumes." }); return;
      }
      attachmentId = input.data.attachmentId;
      const result = await runResumeAutofill(identity.account.id, input.data.attachmentId, {
        storageGetBytes: deps.storageGetBytes, getOwnedResume: ownedResume, parsePdf, limitStore: deps.limitStore, now,
      }, controller.signal);
      if (controller.signal.aborted || res.destroyed) return;
      if (result.ok) { res.json(result.suggestions); return; }
      if (result.retryAfterSeconds !== undefined) res.set("Retry-After", String(result.retryAfterSeconds));
      // OPS-resume-autofill-503: the message names the path that fired, because the container line that was written
      // to name it is not collected. Closed vocabulary only, so this cannot carry a document key or resume text.
      if (result.status === 503) captureServerError(new Error(`Resume autofill failed: ${result.unavailablePath ?? "unknown"}`), { route: ROUTE });
      res.status(result.status).json({ code: result.code, error: result.error });
    })().catch(error => {
      if (controller.signal.aborted || res.destroyed) return;
      logUnavailable("route_threw", {
        userId, attachmentId, elapsedMs: now() - startedAt, stage: "route", errorName: safeErrorName(error),
      });
      // Parser/provider exceptions can contain document text or storage keys. Report a closed error only.
      captureServerError(new Error("Resume autofill failed: route_threw@route"), { route: ROUTE });
      res.status(503).json({ code: "unavailable", error: UNAVAILABLE });
    }).finally(() => {
      req.off("aborted", abort);
      res.off("close", abort);
    });
  });
}
