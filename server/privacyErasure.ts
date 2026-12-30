// PRIVACY-erasure-recovery (D-436/D-481): truthful, durable completion of a reviewed deletion request.
//
// A reviewed erasure is driven by the v2 recovery receipt (shared/privacyErasureRecovery.ts) stored in
// privacyErasureRecovery. The verified completion address is captured before identity removal into a
// 24-hour encrypted envelope, every deletion step is confirmed before any completion notice is dispatched,
// dispatch is checkpointed before network I/O, and an ambiguous outcome becomes `uncertain` and is
// reconciled (never blindly resent). The frozen erasure-v1 `resolution` log mirrors the receipt positions
// for the admin page. ERASURE_COMPLETION_ENABLED is "true" in wrangler.jsonc (overriding the shared/privacyErasure.ts runtimeFlag default false); false is the one-line rollback.
import { randomUUID } from "node:crypto";
import { and, eq, or } from "drizzle-orm";
import { canonicalPeople, privacyRequests, users, verifiedLoginAliases } from "../drizzle/schema";
import {
  encodeErasureResolution, isErasureComplete, parseErasureResolution, type ErasureFailureReason, type ErasureStepId,
} from "../shared/privacyErasure";
import {
  decodeLegacyErasureRecovery, erasureDeliveryObservationSchema, erasureRecoveryAdminView,
  type ErasureRecoveryAdminView, type ErasureRecoveryReceipt,
} from "../shared/privacyErasureRecovery";
import { FounderProtectedError, getDb } from "./db";
import { captureServerError } from "./sentry";
import { ERASURE_STEP_RUNNERS, createDbErasurePort, isFounderSubject, type ErasurePort, type ErasureSubject, type StepOutcome } from "./privacyErasureSteps";
import {
  createErasureNoticeDelivery, createInjectedSendEmailDelivery, decryptErasureRecipient, erasureNoticeContent,
  erasureNoticeHtml, erasureNoticeMessageDigest, erasureRecoveryKeyRingFromEnv, ErasureRecoveryKeyRingError,
  type ErasureNoticeDelivery, type ErasureNoticeObservation, type ErasureRecoveryKeyRing,
} from "./privacyErasureDelivery";
import {
  applyErasureDeletionOutcome, applyErasureNoticeAcceptance, applyErasureNoticeRejection, applyErasureNoticeUncertain,
  captureErasureRecipient, erasureLogForReceipt, erasureRecoveryRunAction, expireErasureRecipient, finalizeAcceptedErasure,
  finalizeSettledErasure, markErasureNoticeDispatch, nextErasureDeletionStep, normalizeExpiredLease, releaseErasureLease,
  type ErasureDeletionOutcome,
} from "./privacyErasureRecoveryState";
import { createDbErasureRecoveryStore, ErasureRecoveryConflictError, type ErasureRecoveryPersistence } from "./privacyErasureRecoveryStore";

export type ErasureRequestRow = { readonly id: number; readonly userId: number; readonly status: string; readonly resolution: string | null };

/** The composition root's store: request/subject reads plus the durable v2 recovery persistence. */
export type ErasureRequestStore = {
  loadRequest(requestId: number): Promise<ErasureRequestRow | undefined>;
  resolveSubject(requestId: number, userId: number): Promise<ErasureSubject | undefined>;
} & ErasureRecoveryPersistence;

export type ErasureActivity = { actorUserId: number; action: string; outcome: "success" | "failure"; resourceType: string; resourceId: number; metadata: Record<string, string | number> };
export type ErasureDeps = {
  store: ErasureRequestStore;
  port: ErasurePort;
  delivery: ErasureNoticeDelivery;
  recipientKeyRing: ErasureRecoveryKeyRing;
  now?: () => Date;
  record?: (entry: ErasureActivity) => void;
};

export type ErasureRefusal = "not_found" | "not_in_review" | "identity_review" | "already_running" | "invalid_state" | "clock_untrusted" | "key_unavailable";
export class ErasureRefusedError extends Error {
  constructor(readonly code: ErasureRefusal) { super(code); this.name = "ErasureRefusedError"; }
}

export type ErasureRunResult = {
  readonly request: { readonly id: number; readonly status: "in_review" | "completed"; readonly resolution: string };
  readonly erasure: { readonly outcome: "completed" | "incomplete"; readonly failedStep: ErasureStepId | null; readonly reason: ErasureFailureReason | null };
  /** Optional strict admin view of durable recovery truth; never contains scope, envelope or provider receipts. */
  readonly recovery?: ErasureRecoveryAdminView;
};

class ErasureCasConflict extends Error {
  constructor() { super("The erasure recovery state changed concurrently"); this.name = "ErasureCasConflict"; }
}
const MAX_ATTEMPT_TURNS = 40;
const MAX_RUN_ATTEMPTS = 4;

export async function runPrivacyErasure(input: { requestId: number; adminUserId: number }, deps: ErasureDeps): Promise<ErasureRunResult> {
  for (let attempt = 1; attempt <= MAX_RUN_ATTEMPTS; attempt += 1) {
    try { return await runRecoveryAttempt(input, deps); }
    catch (error) {
      if (error instanceof ErasureCasConflict || error instanceof ErasureRecoveryConflictError) {
        if (attempt < MAX_RUN_ATTEMPTS) continue;
        throw new ErasureRefusedError("already_running");
      }
      throw error;
    }
  }
  throw new ErasureRefusedError("already_running");
}

async function runRecoveryAttempt(input: { requestId: number; adminUserId: number }, deps: ErasureDeps): Promise<ErasureRunResult> {
  const now = deps.now ?? (() => new Date());
  const request = await deps.store.loadRequest(input.requestId);
  if (!request) throw new ErasureRefusedError("not_found");
  const { note, log: priorLog } = parseErasureResolution(request.resolution);
  if (request.status === "completed") {
    const settled = await deps.store.loadRecovery(request.id);
    if (settled?.completedAt) return completedResult(request, settled, request.resolution ?? "", now());
    if (priorLog && isErasureComplete(priorLog)) {
      return { request: { id: request.id, status: "completed", resolution: request.resolution ?? "" }, erasure: { outcome: "completed", failedStep: null, reason: null } };
    }
    throw new ErasureRefusedError("not_in_review");
  }
  if (request.status !== "in_review") throw new ErasureRefusedError("not_in_review");
  const subject = await deps.store.resolveSubject(request.id, request.userId);
  if (!subject) throw new ErasureRefusedError("not_found");
  if (isFounderSubject(subject)) throw new FounderProtectedError();
  if (subject.identityReviewPending) throw new ErasureRefusedError("identity_review");
  const existingRecovery = await deps.store.loadRecovery(request.id);
  const legacy = existingRecovery ? { kind: "none" as const } : decodeLegacyErasureRecovery(request.resolution);
  if (!existingRecovery && legacy.kind === "invalid") throw new ErasureRefusedError("invalid_state");
  const noticeKey = randomUUID();
  const messageDigest = erasureNoticeMessageDigest(noticeKey);
  let receipt = await deps.store.ensureRecovery({ requestId: request.id, subject, legacy, noticeKey, messageDigest, now: now() });
  let leaseToken: string | null = null;
  let lastResolution = request.resolution ?? "";
  const logNumber = priorLog ? Math.min(9999, priorLog.n + 1) : 1;
  const runAt = now().toISOString();

  const persist = async (
    next: ErasureRecoveryReceipt, current: ErasureRecoveryReceipt,
    requestUpdate?: { resolution: string; completed: boolean; adminUserId: number; now: Date },
  ): Promise<ErasureRecoveryReceipt> => {
    const expected = { requestId: next.requestId, revision: current.revision, fence: current.fence, leaseToken: current.lease?.token ?? null };
    let saved: ErasureRecoveryReceipt | null = null;
    try { saved = await deps.store.saveRecovery({ expected, next, request: requestUpdate }); }
    catch (error) {
      if (error instanceof ErasureRecoveryConflictError) throw new ErasureCasConflict();
      // A lost database response is re-read before deciding; the exact failure escapes when nothing landed.
      let durable: ErasureRecoveryReceipt | undefined;
      try { durable = await deps.store.loadRecovery(next.requestId); } catch { throw error; }
      if (durable && durable.revision === next.revision && durable.fence === next.fence && durable.notice.key === next.notice.key) return durable;
      if (durable && durable.revision === current.revision && durable.fence === current.fence) throw error;
      throw new ErasureCasConflict();
    }
    if (!saved) throw new ErasureCasConflict();
    return saved;
  };

  const ensureLease = async (current: ErasureRecoveryReceipt, at: Date): Promise<ErasureRecoveryReceipt> => {
    if (current.lease) {
      if (leaseToken === current.lease.token) {
        if (Date.parse(current.lease.expiresAt) - at.getTime() <= 10_000) {
          const renewed = await deps.store.renewRecoveryLease({ requestId: current.requestId, leaseToken: current.lease.token, expectedRevision: current.revision, expectedFence: current.fence, now: at });
          if (!renewed) throw new ErasureCasConflict();
          return renewed;
        }
        return current;
      }
      if (at.getTime() < Date.parse(current.lease.expiresAt)) throw new ErasureRefusedError("already_running");
      throw new ErasureCasConflict();
    }
    const token = randomUUID();
    const claimed = await deps.store.claimRecoveryLease({ requestId: current.requestId, leaseToken: token, expectedRevision: current.revision, expectedFence: current.fence, now: at });
    if (!claimed) {
      const again = await deps.store.loadRecovery(current.requestId);
      if (again?.lease && at.getTime() < Date.parse(again.lease.expiresAt)) throw new ErasureRefusedError("already_running");
      throw new ErasureCasConflict();
    }
    leaseToken = token;
    return claimed;
  };

  const incomplete = (current: ErasureRecoveryReceipt, failedStep: ErasureStepId | null, reason: ErasureFailureReason | null, resolution: string, at: Date): ErasureRunResult => ({
    request: { id: request.id, status: "in_review", resolution },
    erasure: { outcome: "incomplete", failedStep, reason },
    recovery: erasureRecoveryAdminView(current, at.toISOString()),
  });

  const releaseOwnLease = async (current: ErasureRecoveryReceipt, at: Date): Promise<ErasureRecoveryReceipt> => {
    if (!current.lease || current.lease.token !== leaseToken || at.getTime() >= Date.parse(current.lease.expiresAt)) return current;
    return persist(releaseErasureLease(current, at), current);
  };

  const settleNotice = async (current: ErasureRecoveryReceipt, observation: ErasureNoticeObservation): Promise<ErasureRunResult> => {
    if (observation.outcome === "accepted" && observation.evidenceDigest) {
      const at = now();
      const next = applyErasureNoticeAcceptance(current, { evidenceDigest: observation.evidenceDigest, observedAt: observation.observedAt, now: at });
      const log = erasureLogForReceipt(next, logNumber, runAt);
      const resolution = encodeErasureResolution(note, log);
      const saved = await persist(next, current, { resolution, completed: true, adminUserId: input.adminUserId, now: at });
      receipt = saved;
      deps.record?.({ actorUserId: input.adminUserId, action: "privacy.erasure_step", outcome: "success", resourceType: "privacy_request", resourceId: request.id, metadata: { step: "completion_email_sent", state: "done", attempt: log.n } });
      deps.record?.({ actorUserId: input.adminUserId, action: "admin.privacy_request_completed", outcome: "success", resourceType: "privacy_request", resourceId: request.id, metadata: { attempt: log.n } });
      return completedResult(request, saved, resolution, at);
    }
    if (observation.outcome === "not_accepted" && observation.evidenceDigest) {
      const at = now();
      const rejected = applyErasureNoticeRejection(current, at).receipt;
      const log = erasureLogForReceipt(rejected, logNumber, runAt);
      const resolution = encodeErasureResolution(note, log);
      const saved = await persist(rejected, current, { resolution, completed: false, adminUserId: input.adminUserId, now: at });
      receipt = saved;
      deps.record?.({ actorUserId: input.adminUserId, action: "privacy.erasure_step", outcome: "failure", resourceType: "privacy_request", resourceId: request.id, metadata: { step: "completion_email_sent", state: "failed", reason: "email_failed", attempt: log.n } });
      return incomplete(saved, "completion_email_sent", "email_failed", resolution, at);
    }
    const at = now();
    const uncertain = applyErasureNoticeUncertain(current, at);
    const log = erasureLogForReceipt(uncertain, logNumber, runAt);
    const resolution = encodeErasureResolution(note, log);
    const saved = await persist(uncertain, current, { resolution, completed: false, adminUserId: input.adminUserId, now: at });
    receipt = saved;
    deps.record?.({ actorUserId: input.adminUserId, action: "privacy.erasure_step", outcome: "failure", resourceType: "privacy_request", resourceId: request.id, metadata: { step: "completion_email_sent", state: "failed", reason: "email_failed", noticeState: "uncertain", attempt: log.n } });
    return incomplete(saved, null, null, resolution, at);
  };

  for (let turns = 0; turns < MAX_ATTEMPT_TURNS; turns += 1) {
    const at = now();
    const normalized = normalizeExpiredLease(receipt, at);
    if (normalized.changed) {
      receipt = await persist(normalized.receipt, receipt);
      continue;
    }
    const action = erasureRecoveryRunAction(receipt, at, leaseToken);
    if (action === "complete") return completedResult(request, receipt, lastResolution || (request.resolution ?? ""), at);
    if (action === "clock_untrusted") throw new ErasureRefusedError("clock_untrusted");
    if (action === "wait") {
      if (receipt.lease && at.getTime() < Date.parse(receipt.lease.expiresAt)) throw new ErasureRefusedError("already_running");
      return incomplete(receipt, null, null, lastResolution, at);
    }
    if (action === "operator_recovery") {
      const released = await releaseOwnLease(receipt, at);
      return incomplete(released, null, null, lastResolution, at);
    }
    if (action === "capture_recipient") {
      const leased = await ensureLease(receipt, at);
      const address = await deps.port.lastVerifiedAddress(subject);
      const capturedAt = now();
      const next = captureErasureRecipient(leased, address, capturedAt, deps.recipientKeyRing);
      receipt = await persist(next, leased);
      continue;
    }
    if (action === "resume_deletion") {
      const leased = await ensureLease(receipt, at);
      const step = nextErasureDeletionStep(leased);
      if (!step) throw new ErasureCasConflict();
      let outcome: ErasureDeletionOutcome;
      try {
        const result: StepOutcome = await ERASURE_STEP_RUNNERS[step](deps.port, subject, now());
        outcome = result.state === "failed"
          ? { state: "failed", reason: result.reason === "email_failed" ? "step_error" : result.reason }
          : { state: result.state };
      } catch (error) {
        captureServerError(error, { job: "privacy-erasure", step, requestId: request.id });
        outcome = { state: "failed", reason: "step_error" };
      }
      const savedAt = now();
      const next = applyErasureDeletionOutcome(leased, step, outcome, savedAt);
      const log = erasureLogForReceipt(next, logNumber, runAt);
      const resolution = encodeErasureResolution(note, log);
      const saved = await persist(next, leased, { resolution, completed: false, adminUserId: input.adminUserId, now: savedAt });
      lastResolution = resolution; receipt = saved;
      deps.record?.({ actorUserId: input.adminUserId, action: "privacy.erasure_step", outcome: outcome.state === "failed" ? "failure" : "success", resourceType: "privacy_request", resourceId: request.id, metadata: { step, state: outcome.state, ...(outcome.state === "failed" ? { reason: outcome.reason } : {}), attempt: log.n } });
      if (outcome.state === "failed") return incomplete(saved, step, outcome.reason, resolution, savedAt);
      continue;
    }
    if (action === "send_notice") {
      if (receipt.legacyNotice !== "none" || receipt.recipient.state !== "encrypted") throw new ErasureCasConflict();
      const leased = await ensureLease(receipt, at);
      // Decrypt before the durable dispatch checkpoint; a missing key or bad tag refuses before any network activity.
      const address = decryptErasureRecipient(leased, deps.recipientKeyRing);
      const provider = leased.notice.provider ?? deps.delivery.chooseProvider();
      const dispatched = markErasureNoticeDispatch(leased, provider, now());
      const current = await persist(dispatched, leased);
      receipt = current;
      const content = erasureNoticeContent();
      let observation: ErasureNoticeObservation;
      try {
        const raw = await deps.delivery.adapter(provider).dispatch({
          key: current.notice.key, provider, to: address, subject: content.subject, html: content.html, text: content.text, messageDigest: current.notice.messageDigest,
        });
        observation = validateObservation(raw, current.notice.key, provider);
      } catch { observation = { outcome: "uncertain", observedAt: now().toISOString() }; }
      return await settleNotice(current, observation);
    }
    if (action === "reconcile_notice") {
      if (receipt.legacyNotice === "uncertain" || receipt.notice.provider === null) {
        const released = await releaseOwnLease(receipt, at);
        return incomplete(released, null, null, lastResolution, at);
      }
      const leased = await ensureLease(receipt, at);
      const provider = leased.notice.provider;
      if (!provider) throw new ErasureCasConflict();
      let observation: ErasureNoticeObservation;
      try {
        const raw = await deps.delivery.adapter(provider).reconcile({ key: leased.notice.key, messageDigest: leased.notice.messageDigest, observedAt: now() });
        observation = validateObservation(raw, leased.notice.key, provider);
      } catch { observation = { outcome: "uncertain", observedAt: now().toISOString() }; }
      return await settleNotice(leased, observation);
    }
    if (action === "purge_recipient") {
      if (receipt.recipient.state !== "encrypted") throw new ErasureCasConflict();
      if (at.getTime() >= Date.parse(receipt.recipient.expiresAt)) {
        const next = expireErasureRecipient(receipt, at).receipt;
        const log = erasureLogForReceipt(next, logNumber, runAt);
        const resolution = encodeErasureResolution(note, log);
        const saved = await persist(next, receipt, { resolution, completed: false, adminUserId: input.adminUserId, now: at });
        lastResolution = resolution; receipt = saved;
        const purged = await deps.store.loadRecovery(saved.requestId);
        if (!purged || purged.recipient.state !== "purged") throw new Error("Recipient purge could not be confirmed by readback");
        return incomplete(saved, null, null, resolution, at);
      }
      if (receipt.notice.state === "sent") {
        const next = finalizeAcceptedErasure(receipt, at);
        const log = erasureLogForReceipt(next, logNumber, runAt);
        const resolution = encodeErasureResolution(note, log);
        const saved = await persist(next, receipt, { resolution, completed: true, adminUserId: input.adminUserId, now: at });
        lastResolution = resolution; receipt = saved;
        deps.record?.({ actorUserId: input.adminUserId, action: "admin.privacy_request_completed", outcome: "success", resourceType: "privacy_request", resourceId: request.id, metadata: { attempt: log.n } });
        return completedResult(request, saved, resolution, at);
      }
      throw new ErasureCasConflict();
    }
    if (action === "finalize") {
      const finalAt = now();
      const next = finalizeSettledErasure(receipt, finalAt);
      const log = erasureLogForReceipt(next, logNumber, runAt);
      const resolution = encodeErasureResolution(note, log);
      const saved = await persist(next, receipt, { resolution, completed: true, adminUserId: input.adminUserId, now: finalAt });
      lastResolution = resolution; receipt = saved;
      deps.record?.({ actorUserId: input.adminUserId, action: "admin.privacy_request_completed", outcome: "success", resourceType: "privacy_request", resourceId: request.id, metadata: { attempt: log.n } });
      return completedResult(request, saved, resolution, finalAt);
    }
    throw new ErasureCasConflict();
  }
  throw new ErasureRefusedError("already_running");
}

function validateObservation(observation: ErasureNoticeObservation, key: string, provider: "zeptomail" | "resend"): ErasureNoticeObservation {
  const parsed = erasureDeliveryObservationSchema.safeParse({
    key, provider, observedAt: observation.observedAt, outcome: observation.outcome,
    ...(observation.evidenceDigest ? { evidenceDigest: observation.evidenceDigest } : {}),
  });
  return parsed.success
    ? { outcome: parsed.data.outcome, observedAt: parsed.data.observedAt, ...(parsed.data.outcome === "uncertain" ? {} : { evidenceDigest: parsed.data.evidenceDigest }) }
    : { outcome: "uncertain", observedAt: new Date().toISOString() };
}

function completedResult(request: ErasureRequestRow, receipt: ErasureRecoveryReceipt, resolution: string, at: Date): ErasureRunResult {
  return {
    request: { id: request.id, status: "completed", resolution },
    erasure: { outcome: "completed", failedStep: null, reason: null },
    recovery: erasureRecoveryAdminView(receipt, at.toISOString()),
  };
}

// ---- Database adapter -------------------------------------------------------------------------------------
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
    ...createDbErasureRecoveryStore(db),
  };
}

export type ErasureCompletionWiring = {
  sendEmail?: (message: { to: string; subject: string; html: string }) => Promise<{ sent: boolean; reason?: string; providerStatus?: number; requestId?: string }>;
  record?: (entry: ErasureActivity) => void;
  delivery?: ErasureNoticeDelivery;
  recipientKeyRing?: ErasureRecoveryKeyRing;
  now?: () => Date;
};

function completionDelivery(wiring: ErasureCompletionWiring): ErasureNoticeDelivery {
  if (wiring.delivery) return wiring.delivery;
  const configuredProvider = Boolean(process.env.ZEPTOMAIL_API_KEY || process.env.RESEND_API_KEY);
  if (wiring.sendEmail && !configuredProvider) return createInjectedSendEmailDelivery(wiring.sendEmail);
  return createErasureNoticeDelivery();
}

/** The route's default: the database store and port, the scoped delivery adapter, the configured key ring and the activity recorder. */
export async function completePrivacyErasure(input: { requestId: number; adminUserId: number }, wiring: ErasureCompletionWiring): Promise<ErasureRunResult> {
  let recipientKeyRing: ErasureRecoveryKeyRing;
  try { recipientKeyRing = wiring.recipientKeyRing ?? erasureRecoveryKeyRingFromEnv(); }
  catch (error) {
    if (error instanceof ErasureRecoveryKeyRingError) throw new ErasureRefusedError("key_unavailable");
    throw error;
  }
  const store = await createDbErasureStore();
  const port = await createDbErasurePort({ sendCompletionEmail: async to => wiring.sendEmail ? (await wiring.sendEmail({ to, subject: erasureNoticeContent().subject, html: erasureNoticeHtml() })).sent : false });
  return runPrivacyErasure(input, { store, port, delivery: completionDelivery(wiring), recipientKeyRing, now: wiring.now, record: wiring.record });
}

export const completionEmailHtml = () => erasureNoticeHtml();
