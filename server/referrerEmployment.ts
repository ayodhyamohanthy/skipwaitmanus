import { createHash, randomBytes, randomUUID } from "node:crypto";
import { z } from "zod";
import { getDb } from "./db";
import {
  CONTINUITY_INTENT_TTL_MS, REFERRER_EMPLOYMENT_CHANGE_ENABLED, continuityChallengeSchema, continuityIntentActionSchema,
  continuityIntentSchema, continuityOperationIdSchema, continuityOperationResponseSchema, employmentChangeConfirmSchema,
  employmentChangeStartSchema, employmentGapSchema, type ContinuityIntent, type ContinuityOperationResponse,
  type ContinuitySourceBinding, type EmploymentChangeConfirm, type EmploymentChangeStart, type EmploymentGap,
  type EmploymentDisposition,
} from "../shared/referrerContinuity";
import { cancelContinuityIntentTx, createContinuityIntentTx, pinContinuityTargetTx, readContinuityIntentTx,
  recordContinuityAttemptTx, recordContinuityProofTx, type ContinuityContext } from "./referrerContinuityStore";
import { ContinuityRefusalError } from "./referrerContinuityState";
import { assertEmploymentStartLimitTx, commitEmploymentChangeTx, employmentReceiptDigest, requireEmploymentRecoveryTx, type EmploymentHandBack } from "./referrerEmploymentStore";
import type { ContinuityTx } from "./identityEmailOwnership";
import { workEmailStorageKeys } from "./workEmailKey";
import type { WorkEmailOtpSendResult } from "./workEmailOtp";

export interface EmploymentSource {
  source: ContinuitySourceBinding;
  assertSessionTx: ContinuityContext["assertSessionTx"];
  ip?: string;
}
export interface EmploymentDependencies {
  enabled?: () => boolean;
  now?: () => Date;
  otp: {
    sendCode(email: string, context: { ip?: string }): Promise<WorkEmailOtpSendResult>;
    verifyCode(email: string, code: string, context: { ip?: string }): Promise<boolean>;
    issueEnrollmentReceipt(email: string, userId: number): Promise<{ receipt: string; expiresAt: Date }>;
  };
  handBackOldWorkTx: EmploymentHandBack;
  deliverCurrentCompany(input: { userId: number; employmentVersion: number; companyDomain: string; operationId: string }): Promise<void>;
  /** D-433 (7), D-060: best-effort post-commit notice email for an old-company hand-back. */
  deliverEmploymentHandBack?(input: { leaverUserId: number; operationId: string; companyDomain: string; disposition: EmploymentDisposition; now: Date; employmentVersion: number }): Promise<void>;
  reportDeliveryFailure(input: { userId: number; employmentVersion: number; operationId: string }): Promise<void>;
}
const commitSchema = employmentChangeConfirmSchema.omit({ code: true }).extend({ receipt: continuityChallengeSchema });
const response = (intent: ContinuityIntent): ContinuityOperationResponse => continuityOperationResponseSchema.parse({
  version: 1, operationId: intent.operationId, intentId: intent.intentId, expiresAt: intent.expiresAt, state: intent.state,
  ...(intent.state === "committed" ? { result: intent.result } : {}),
});
function pending(source: ContinuitySourceBinding, operationId: string, target: ContinuityIntent["target"], now: Date) {
  return continuityIntentSchema.parse({ version: 1, operationId, intentId: randomUUID(), target, source,
    stateDigest: createHash("sha256").update(randomBytes(32)).digest("hex"), createdAt: now.toISOString(),
    expiresAt: new Date(now.getTime() + CONTINUITY_INTENT_TTL_MS).toISOString(), attempts: 0, state: "pending",
    proof: null, result: null, consumedAt: null, cancelledAt: null, expiredAt: null });
}

/** Services only: no route or default hand-back adapter. Network proof is outside
 * transactions; identity, existing receipt consumption and hand-back are atomic. */
export function createReferrerEmploymentService(deps: EmploymentDependencies) {
  const enabled = deps.enabled ?? (() => REFERRER_EMPLOYMENT_CHANGE_ENABLED);
  const clock = deps.now ?? (() => new Date());
  const context = (source: EmploymentSource): ContinuityContext => ({ source: source.source, assertSessionTx: source.assertSessionTx, now: clock() });
  const run = async <T>(work: (tx: ContinuityTx) => Promise<T>) => {
    const db = await getDb();
    if (!db) throw new ContinuityRefusalError("provider_unavailable");
    return db.transaction(work);
  };
  const requireEnabled = () => { if (!enabled()) throw new ContinuityRefusalError("not_available"); };
  const readOwned = async (source: EmploymentSource, selector: { intentId: string } | { operationId: string }) => run(tx => readContinuityIntentTx(tx, context(source), selector));
  const assertTarget = (intent: ContinuityIntent, email: string) => {
    if (intent.target.kind !== "work_email_otp" || intent.target.workEmailDomain !== email.split("@")[1]
      || intent.target.workEmailFingerprint !== workEmailStorageKeys(email).write) throw new ContinuityRefusalError("proof_invalid");
  };
  const deliver = async (intent: ContinuityIntent, changed: boolean) => {
    const state = intent.result?.state;
    if (!changed || !state?.companyDomain) return;
    try { await deps.deliverCurrentCompany({ userId: intent.source.sourceUserId, employmentVersion: state.employmentVersion, companyDomain: state.companyDomain, operationId: intent.operationId }); }
    catch { await deps.reportDeliveryFailure({ userId: intent.source.sourceUserId, employmentVersion: state.employmentVersion, operationId: intent.operationId }); }
  };
  const handBackNotice = async (committed: { intent: ContinuityIntent; changed: boolean;
    disposition?: EmploymentDisposition | null; handedBackCompanyDomain?: string | null }) => {
    if (!committed.changed || !committed.disposition || !committed.handedBackCompanyDomain || !deps.deliverEmploymentHandBack) return;
    const state = committed.intent.result?.state;
    if (!state) return;
    try {
      await deps.deliverEmploymentHandBack({ leaverUserId: committed.intent.source.sourceUserId, operationId: committed.intent.operationId,
        companyDomain: committed.handedBackCompanyDomain, disposition: committed.disposition, now: clock(), employmentVersion: state.employmentVersion });
    } catch {
      await deps.reportDeliveryFailure({ userId: committed.intent.source.sourceUserId, employmentVersion: state.employmentVersion, operationId: committed.intent.operationId });
    }
  };
  async function commitEmploymentChange(source: EmploymentSource, value: z.infer<typeof commitSchema>) {
    const input = commitSchema.parse(value);
    const existing = await readOwned(source, { intentId: input.intentId });
    if (!existing) throw new ContinuityRefusalError("proof_invalid");
    assertTarget(existing, input.email);
    if (existing.state === "committed") return response(existing);
    requireEnabled();
    const committed = await run(tx => commitEmploymentChangeTx(tx, context(source), input, deps.handBackOldWorkTx));
    await handBackNotice(committed);
    await deliver(committed.intent, committed.changed);
    return response(committed.intent);
  }
  return {
    async startEmploymentChange(source: EmploymentSource, value: EmploymentChangeStart) {
      requireEnabled();
      const input = employmentChangeStartSchema.parse(value);
      if (input.expectedEmploymentVersion !== source.source.expectedEmploymentVersion) throw new ContinuityRefusalError("stale_employment");
      const start = await run(async tx => {
        const ctx = context(source);
        const existing = await readContinuityIntentTx(tx, ctx, { operationId: input.operationId });
        if (existing) { assertTarget(existing, input.email); return { intent: existing, created: false }; }
        await assertEmploymentStartLimitTx(tx, ctx);
        const intent = await createContinuityIntentTx(tx, ctx, pending(ctx.source, input.operationId,
          { kind: "work_email_otp", workEmailDomain: input.email.split("@")[1], workEmailFingerprint: workEmailStorageKeys(input.email).write, receiptDigest: null }, ctx.now));
        const snapshot = await requireEmploymentRecoveryTx(tx, ctx, false);
        if (snapshot.current.workEmailFingerprint === workEmailStorageKeys(input.email).write) throw new ContinuityRefusalError("proof_invalid");
        return { intent, created: true };
      });
      if (start.created) {
        // Durable intent reserves this send. Uncertain sends are not repeated by
        // replaying the operation; the existing sender enforces email/IP limits.
        const sent = await deps.otp.sendCode(input.email, { ip: source.ip });
        if (!sent.sent) throw new ContinuityRefusalError(sent.reason === "rate_limited" ? "rate_limited" : "provider_unavailable");
      }
      return response(start.intent);
    },
    async verifyEmploymentChange(source: EmploymentSource, value: EmploymentChangeConfirm) {
      requireEnabled();
      const input = employmentChangeConfirmSchema.parse(value);
      const intent = await run(async tx => {
        const ctx = context(source);
        const current = await readContinuityIntentTx(tx, ctx, { intentId: input.intentId });
        if (!current) throw new ContinuityRefusalError("proof_invalid");
        assertTarget(current, input.email);
        if (current.state === "committed" || current.state === "proven") return current;
        if (current.state !== "pending" || current.attempts >= 5) throw new ContinuityRefusalError("proof_invalid");
        await recordContinuityAttemptTx(tx, ctx, current.intentId);
        return current;
      });
      if (intent.state === "committed") return response(intent);
      if (intent.state === "proven" && intent.proof?.kind === "work_email_otp") {
        const receiptDigest = intent.proof.receiptDigest;
        const committed = await run(tx => commitEmploymentChangeTx(tx, context(source),
          { intentId: intent.intentId, email: input.email, receiptDigest }, deps.handBackOldWorkTx));
        await handBackNotice(committed);
        await deliver(committed.intent, committed.changed);
        return response(committed.intent);
      }
      if (!await deps.otp.verifyCode(input.email, input.code, { ip: source.ip })) throw new ContinuityRefusalError("proof_invalid");
      const receipt = await deps.otp.issueEnrollmentReceipt(input.email, source.source.sourceUserId);
      await run(async tx => {
        const ctx = context(source);
        if (receipt.expiresAt <= ctx.now || intent.target.kind !== "work_email_otp") throw new ContinuityRefusalError("proof_expired");
        const digest = employmentReceiptDigest(receipt.receipt);
        await pinContinuityTargetTx(tx, ctx, intent.intentId, { ...intent.target, receiptDigest: digest });
        await recordContinuityProofTx(tx, ctx, { version: 1, intentId: intent.intentId, operationId: intent.operationId,
          source: intent.source, stateDigest: intent.stateDigest, provedAt: ctx.now.toISOString(), kind: "work_email_otp",
          purpose: "work_email_enrollment", workEmailDomain: intent.target.workEmailDomain,
          workEmailFingerprint: intent.target.workEmailFingerprint, receiptDigest: digest });
      });
      return commitEmploymentChange(source, { intentId: intent.intentId, email: input.email, receipt: receipt.receipt });
    },
    async enterEmploymentGap(source: EmploymentSource, value: EmploymentGap) {
      const input = employmentGapSchema.parse(value);
      const existing = await readOwned(source, { operationId: input.operationId });
      if (existing?.target.kind !== "gap" && existing) throw new ContinuityRefusalError("proof_invalid");
      if (existing?.state === "committed") return response(existing);
      requireEnabled();
      if (input.expectedEmploymentVersion !== source.source.expectedEmploymentVersion) throw new ContinuityRefusalError("stale_employment");
      const committed = await run(async tx => {
        const ctx = context(source);
        const prior = await readContinuityIntentTx(tx, ctx, { operationId: input.operationId });
        if (prior?.state === "committed") return { intent: prior, changed: false };
        if (!prior) await assertEmploymentStartLimitTx(tx, ctx);
        const intent = prior ?? await createContinuityIntentTx(tx, ctx, pending(ctx.source, input.operationId, { kind: "gap" }, ctx.now));
        await requireEmploymentRecoveryTx(tx, ctx, true);
        await recordContinuityProofTx(tx, ctx, { version: 1, intentId: intent.intentId, operationId: intent.operationId,
          source: intent.source, stateDigest: intent.stateDigest, provedAt: ctx.now.toISOString(), kind: "gap", personalLoginUsable: true });
        return commitEmploymentChangeTx(tx, ctx, { intentId: intent.intentId }, deps.handBackOldWorkTx);
      });
      await handBackNotice(committed);
      return response(committed.intent);
    },
    async recoverEmploymentOperation(source: EmploymentSource, input: { operationId: string }) {
      const intent = await readOwned(source, { operationId: continuityOperationIdSchema.parse(input.operationId) });
      if (!intent || !["gap", "work_email_otp"].includes(intent.target.kind)) throw new ContinuityRefusalError("proof_invalid");
      return response(intent);
    },
    async cancelEmploymentOperation(source: EmploymentSource, input: { intentId: string }) {
      const parsed = continuityIntentActionSchema.parse(input);
      const intent = await readOwned(source, parsed);
      if (!intent || !["gap", "work_email_otp"].includes(intent.target.kind)) throw new ContinuityRefusalError("proof_invalid");
      return response(await run(tx => cancelContinuityIntentTx(tx, context(source), parsed.intentId)));
    },
  };
}
