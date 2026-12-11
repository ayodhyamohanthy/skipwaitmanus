// PRIVACY-erasure-workflow (D-436): one audited administrator action completes a reviewed deletion request.
//
// runPrivacyErasure loads the in-review request, refuses the founder (D-400) and a person frozen for an
// identity review, then runs the steps in server/privacyErasureSteps.ts in order. Each step's outcome is
// saved to the request's existing `resolution` column before the next one starts, and to the operational
// activity log. A step that already finished is skipped on a retry, so a replay changes nothing twice. The
// first failure stops the run and leaves the request in_review with that step named; only a run where every
// step is done or not needed marks the request completed. No migration: the step log fits the existing column.
import { and, eq, or } from "drizzle-orm";
import { canonicalPeople, privacyRequests, users, verifiedLoginAliases } from "../drizzle/schema";
import {
  ERASURE_COMPLETE_EMAIL, ERASURE_STEPS, emptyErasureLog, encodeErasureResolution, isErasureComplete, parseErasureResolution,
  stepStateOf, withStepState, type ErasureFailureReason, type ErasureStepId,
} from "../shared/privacyErasure";
import { FounderProtectedError, getDb } from "./db";
import { captureServerError } from "./sentry";
import { ERASURE_STEP_RUNNERS, createDbErasurePort, isFounderSubject, type ErasurePort, type ErasureSubject, type StepOutcome } from "./privacyErasureSteps";

export type ErasureRequestRow = { readonly id: number; readonly userId: number; readonly status: string; readonly resolution: string | null };
export type ErasureRequestStore = {
  loadRequest(requestId: number): Promise<ErasureRequestRow | undefined>;
  resolveSubject(requestId: number, userId: number): Promise<ErasureSubject | undefined>;
  /** Writes the step log; `completed` also closes the request. Only an in_review row is ever changed. */
  saveProgress(input: { requestId: number; adminUserId: number; resolution: string; completed: boolean; now: Date }): Promise<void>;
};
export type ErasureActivity = { actorUserId: number; action: string; outcome: "success" | "failure"; resourceType: string; resourceId: number; metadata: Record<string, string | number> };
export type ErasureDeps = { store: ErasureRequestStore; port: ErasurePort; now?: () => Date; record?: (entry: ErasureActivity) => void };

export type ErasureRefusal = "not_found" | "not_in_review" | "identity_review" | "already_running";
export class ErasureRefusedError extends Error {
  constructor(readonly code: ErasureRefusal) { super(code); this.name = "ErasureRefusedError"; }
}

export type ErasureRunResult = {
  readonly request: { readonly id: number; readonly status: "in_review" | "completed"; readonly resolution: string };
  readonly erasure: { readonly outcome: "completed" | "incomplete"; readonly failedStep: ErasureStepId | null; readonly reason: ErasureFailureReason | null };
};

// One run per request in this process; steps are idempotent, so a run on another instance cannot double any effect.
const running = new Set<number>();

export async function runPrivacyErasure(input: { requestId: number; adminUserId: number }, deps: ErasureDeps): Promise<ErasureRunResult> {
  const now = deps.now ?? (() => new Date());
  const request = await deps.store.loadRequest(input.requestId);
  if (!request) throw new ErasureRefusedError("not_found");
  const { note, log: priorLog } = parseErasureResolution(request.resolution);
  if (request.status === "completed" && priorLog && isErasureComplete(priorLog)) {
    return { request: { id: request.id, status: "completed", resolution: request.resolution ?? "" }, erasure: { outcome: "completed", failedStep: null, reason: null } };
  }
  if (request.status !== "in_review") throw new ErasureRefusedError("not_in_review");
  const subject = await deps.store.resolveSubject(request.id, request.userId);
  if (!subject) throw new ErasureRefusedError("not_found");
  if (isFounderSubject(subject)) throw new FounderProtectedError();
  if (subject.identityReviewPending) throw new ErasureRefusedError("identity_review");
  if (running.has(request.id)) throw new ErasureRefusedError("already_running");
  running.add(request.id);
  try {
    let log = priorLog ? { ...priorLog, n: Math.min(9999, priorLog.n + 1), at: now().toISOString() } : emptyErasureLog(1, now());
    const save = async (completed: boolean) => {
      const resolution = encodeErasureResolution(note, log);
      await deps.store.saveProgress({ requestId: request.id, adminUserId: input.adminUserId, resolution, completed, now: now() });
      return resolution;
    };
    for (const step of ERASURE_STEPS) {
      const before = stepStateOf(log, step);
      if (before === "done" || before === "not_needed") continue;
      let outcome: StepOutcome;
      try { outcome = await ERASURE_STEP_RUNNERS[step](deps.port, subject, now()); } catch (error) {
        // Never silent: the step log names it, the activity log records it, and Sentry gets the error (no personal data in context).
        captureServerError(error, { job: "privacy-erasure", step, requestId: request.id });
        outcome = { state: "failed", reason: "step_error" };
      }
      log = outcome.state === "failed" ? withStepState(log, step, "failed", outcome.reason) : withStepState(log, step, outcome.state);
      deps.record?.({ actorUserId: input.adminUserId, action: "privacy.erasure_step", outcome: outcome.state === "failed" ? "failure" : "success", resourceType: "privacy_request", resourceId: request.id, metadata: { step, state: outcome.state, ...(outcome.state === "failed" ? { reason: outcome.reason } : {}), attempt: log.n } });
      if (outcome.state === "failed") {
        const resolution = await save(false);
        return { request: { id: request.id, status: "in_review", resolution }, erasure: { outcome: "incomplete", failedStep: step, reason: outcome.reason } };
      }
      await save(false);
    }
    const resolution = await save(true);
    deps.record?.({ actorUserId: input.adminUserId, action: "admin.privacy_request_completed", outcome: "success", resourceType: "privacy_request", resourceId: request.id, metadata: { attempt: log.n } });
    return { request: { id: request.id, status: "completed", resolution }, erasure: { outcome: "completed", failedStep: null, reason: null } };
  } finally {
    running.delete(request.id);
  }
}

// ---- Database adapter -------------------------------------------------------------------------------------
// Wired by default from the route, so the composition root needs no change. Every write is scoped to the
// subject's account ids, which came only from rows already linked to the same canonical person: nothing merges.

const unique = <T>(values: readonly (T | null | undefined)[]) => Array.from(new Set(values.filter((value): value is T => value !== null && value !== undefined && value !== "")));

export async function createDbErasureStore(): Promise<ErasureRequestStore> {
  const db = await getDb(); if (!db) throw new Error("Database unavailable");
  return {
    async loadRequest(requestId) {
      return (await db.select({ id: privacyRequests.id, userId: privacyRequests.userId, status: privacyRequests.status, resolution: privacyRequests.resolution }).from(privacyRequests).where(and(eq(privacyRequests.id, requestId), eq(privacyRequests.kind, "erasure"))).limit(1))[0];
    },
    async resolveSubject(requestId, userId) {
      const account = (await db.select({ id: users.id, personId: users.canonicalPersonId, email: users.email, openId: users.openId }).from(users).where(eq(users.id, userId)).limit(1))[0];
      if (!account) return undefined;
      const personId = account.personId;
      const siblings = personId ? await db.select({ id: users.id, email: users.email, openId: users.openId }).from(users).where(eq(users.canonicalPersonId, personId)) : [];
      const aliases = await db.select({ userId: verifiedLoginAliases.canonicalUserId, email: verifiedLoginAliases.normalizedVerifiedEmail, openId: verifiedLoginAliases.openId }).from(verifiedLoginAliases)
        .where(personId ? or(eq(verifiedLoginAliases.canonicalPersonId, personId), eq(verifiedLoginAliases.canonicalUserId, userId)) : eq(verifiedLoginAliases.canonicalUserId, userId));
      const person = personId ? (await db.select({ email: canonicalPeople.normalizedVerifiedEmail, reviewReason: canonicalPeople.reviewReason }).from(canonicalPeople).where(eq(canonicalPeople.id, personId)).limit(1))[0] : undefined;
      return {
        requestId, userId, personId,
        accountIds: unique([account.id, ...siblings.map(row => row.id), ...aliases.map(row => row.userId)]),
        openIds: unique([account.openId, ...siblings.map(row => row.openId), ...aliases.map(row => row.openId)]),
        emails: unique([account.email, ...siblings.map(row => row.email), ...aliases.map(row => row.email), person?.email]),
        identityReviewPending: Boolean(person?.reviewReason),
      };
    },
    async saveProgress({ requestId, adminUserId, resolution, completed, now }) {
      await db.update(privacyRequests).set(completed ? { status: "completed", activeKey: null, resolution, reviewedByUserId: adminUserId, reviewedAt: now } : { resolution })
        .where(and(eq(privacyRequests.id, requestId), eq(privacyRequests.status, "in_review")));
    },
  };
}

/** The route's default: the database store and port, the given email sender, and the activity recorder. */
export async function completePrivacyErasure(input: { requestId: number; adminUserId: number }, wiring: { sendEmail?: (message: { to: string; subject: string; html: string }) => Promise<{ sent: boolean }>; record?: (entry: ErasureActivity) => void }): Promise<ErasureRunResult> {
  const store = await createDbErasureStore();
  const port = await createDbErasurePort({ sendCompletionEmail: async to => wiring.sendEmail ? (await wiring.sendEmail({ to, subject: ERASURE_COMPLETE_EMAIL.subject, html: completionEmailHtml() })).sent : false });
  return runPrivacyErasure(input, { store, port, record: wiring.record });
}

const escapeHtml = (value: string) => value.replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" })[char] ?? char);
export const completionEmailHtml = () => ERASURE_COMPLETE_EMAIL.lines.map(line => `<p>${escapeHtml(line)}</p>`).join("");
