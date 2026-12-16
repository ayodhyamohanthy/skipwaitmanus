import { and, eq } from "drizzle-orm";
import { reasonsCoachFundingPools, reasonsCoachReceipts, reasonsCoachGlobalDays, reasonsCoachUserDays } from "../drizzle/schema";
import { REASONS_COACH_ENABLED, reasonsCoachInputSchema, serializeReasonsCoachInput, type ReasonsCoachAdmission, type ReasonsCoachFunding, type ReasonsCoachInput } from "../shared/reasonsCoach";
import type { ReasonsCoachPolicy } from "../shared/reasonsCoachBudget";
import {
  assertCoachIdentityHistory, CoachBudgetDenied, coachConfigurationSchema, decodeCoachPool, decodeCoachReceipt, deny,
  digest, lockCoachControl, lockCoachIdentity, sameDigest, type CoachDatabase, type CoachTransaction, type ReasonsCoachBudgetOptions,
} from "./reasonsCoachBudgetAuthority";
import { coachAttemptSchema, reserveCoachAttempt, type CoachAttempt } from "./reasonsCoachBudgetReservation";
import { provisionCoachFunding, revokeCoachFunding, type CoachOperatorResult } from "./reasonsCoachBudgetOperator";
import { validateReasonsCoachSchema } from "./reasonsCoachSchemaValidation";
import { captureServerError } from "./sentry";

export type { ReasonsCoachBudgetOptions } from "./reasonsCoachBudgetAuthority";
const capabilityBrand: unique symbol = Symbol("reasons-coach-capability");
export type ReasonsCoachCapability = { readonly [capabilityBrand]: true };
type Admitted = Extract<ReasonsCoachAdmission, { state: "admitted" }>;
export type ReasonsCoachBudgetAdmission = Exclude<ReasonsCoachAdmission, Admitted> | (Admitted & { capability: ReasonsCoachCapability });
export type CoachDispatchResult<T> = { state: "completed"; outcome: "succeeded" | "failed" | "unknown"; value: T } | { state: "unavailable" };
type Minted = { receipt: Admitted["receipt"]; deadline: string };

/** No provider access, process-local budget or recovery redispatch. Only confirmed reservations mint authority. */
export function createReasonsCoachBudgetStore(options: ReasonsCoachBudgetOptions) {
  const minted = new WeakMap<ReasonsCoachCapability, Minted>();
  const enabled = options.enabled ?? (() => REASONS_COACH_ENABLED);
  function failure(stage: "storage" | "dispatch" | "completion") {
    captureServerError(new Error(`Reasons coach budget ${stage} failure`), { feature: "reasons_coach_budget", stage });
    options.onFailure?.(stage);
  }
  async function database(): Promise<CoachDatabase> {
    const db = await options.database();
    if (!db) deny("storage");
    const checks = await validateReasonsCoachSchema(db, true);
    if (checks.length === 0 || checks.some(check => !check.ok)) deny("storage");
    return db;
  }
  async function authorize(tx: CoachTransaction, record: Minted, accountId: number, input: ReasonsCoachInput): Promise<{ input: ReasonsCoachInput; policy: ReasonsCoachPolicy; deadline: Date }> {
    if (!enabled()) deny("disabled");
    const { control, root, now } = await lockCoachControl(tx, options);
    const identity = await lockCoachIdentity(tx, accountId);
    if (identity.principal !== record.receipt.principal || accountId !== record.receipt.accountId) deny("identity_changed");
    if (!sameDigest(record.receipt.inputHmac, digest(root, serializeReasonsCoachInput(input)))) deny("policy");
    const configuration = coachConfigurationSchema.safeParse(options.configuration());
    if (!configuration.success || !control.enabled || control.activePoolId !== record.receipt.poolId
      || control.policyRevision !== record.receipt.policyRevision || configuration.data.poolId !== record.receipt.poolId
      || configuration.data.policyRevision !== record.receipt.policyRevision) deny("policy");
    const [pool] = await tx.select().from(reasonsCoachFundingPools).where(eq(reasonsCoachFundingPools.id, record.receipt.poolId)).for("update");
    if (!pool) deny("storage");
    const funding = decodeCoachPool(pool);
    if (funding.state !== "authorized") deny(funding.state);
    if (funding.policyRevision !== record.receipt.policyRevision) deny("policy");
    if (now.toISOString() >= record.deadline || now.toISOString() >= funding.expiresAt || now.toISOString() >= funding.policy.evidenceExpiresAt) deny("expired");
    const [global] = await tx.select().from(reasonsCoachGlobalDays).where(eq(reasonsCoachGlobalDays.dayUtc, record.receipt.dayUtc)).for("update");
    const [user] = await tx.select().from(reasonsCoachUserDays).where(and(eq(reasonsCoachUserDays.dayUtc, record.receipt.dayUtc), eq(reasonsCoachUserDays.principal, identity.principal))).for("update");
    if (!global || !user) deny("storage");
    await assertCoachIdentityHistory(tx, identity);
    const where = and(eq(reasonsCoachReceipts.principal, record.receipt.principal), eq(reasonsCoachReceipts.keyDigest, record.receipt.keyDigest));
    const [row] = await tx.select().from(reasonsCoachReceipts).where(where).for("update");
    if (!row) deny("storage");
    const receipt = decodeCoachReceipt(row);
    if (receipt.state !== "reserved" || receipt.dispatchedAt !== null || receipt.accountId !== accountId
      || receipt.poolId !== record.receipt.poolId || receipt.policyRevision !== record.receipt.policyRevision
      || !sameDigest(receipt.inputHmac, record.receipt.inputHmac)) deny("policy");
    await tx.update(reasonsCoachReceipts).set({ dispatchedAt: now }).where(where);
    return { input, policy: funding.policy, deadline: new Date(record.deadline) };
  }
  return {
    async admit(raw: CoachAttempt): Promise<ReasonsCoachBudgetAdmission> {
      if (!enabled()) return { state: "unavailable", reason: "disabled" };
      try {
        const attempt = coachAttemptSchema.parse(raw);
        const db = await database();
        const result = await db.transaction(tx => reserveCoachAttempt(tx, options, attempt));
        if (result.state !== "admitted") return result;
        const capability: ReasonsCoachCapability = Object.freeze({ [capabilityBrand]: true });
        const receipt = Object.freeze(result.receipt);
        minted.set(capability, { receipt, deadline: result.deadline });
        return { state: "admitted", receipt, deadline: result.deadline, capability };
      } catch (error) {
        if (error instanceof CoachBudgetDenied) return { state: "unavailable", reason: error.reason };
        failure("storage");
        return { state: "unavailable", reason: "storage" };
      }
    },
    async dispatch<T>(request: { capability: ReasonsCoachCapability; accountId: number; input: ReasonsCoachInput },
      operation: (context: { input: ReasonsCoachInput; policy: ReasonsCoachPolicy; deadline: Date }) => Promise<{ state: "succeeded" | "failed" | "unknown"; value: T }>): Promise<CoachDispatchResult<T>> {
      const record = minted.get(request.capability);
      if (!record) return { state: "unavailable" };
      // Consume synchronously before any await, including rejection and uncertain COMMIT paths.
      minted.delete(request.capability);
      if (!enabled()) return { state: "unavailable" };
      let db: CoachDatabase;
      let context: { input: ReasonsCoachInput; policy: ReasonsCoachPolicy; deadline: Date };
      try {
        const input = reasonsCoachInputSchema.parse(request.input);
        db = await database();
        context = await db.transaction(tx => authorize(tx, record, request.accountId, input));
      } catch (error) {
        if (!(error instanceof CoachBudgetDenied)) failure("dispatch");
        return { state: "unavailable" };
      }
      const complete = async (state: "succeeded" | "failed" | "unknown") => {
        try {
          await db.transaction(async tx => {
            const { now } = await lockCoachControl(tx, options);
            const identity = await lockCoachIdentity(tx, request.accountId);
            if (identity.principal !== record.receipt.principal) deny("identity_changed");
            await tx.select({ id: reasonsCoachFundingPools.id }).from(reasonsCoachFundingPools).where(eq(reasonsCoachFundingPools.id, record.receipt.poolId)).for("update");
            await tx.select({ dayUtc: reasonsCoachGlobalDays.dayUtc }).from(reasonsCoachGlobalDays).where(eq(reasonsCoachGlobalDays.dayUtc, record.receipt.dayUtc)).for("update");
            await tx.select({ principal: reasonsCoachUserDays.principal }).from(reasonsCoachUserDays).where(and(eq(reasonsCoachUserDays.dayUtc, record.receipt.dayUtc), eq(reasonsCoachUserDays.principal, identity.principal))).for("update");
            await assertCoachIdentityHistory(tx, identity);
            const where = and(eq(reasonsCoachReceipts.principal, record.receipt.principal), eq(reasonsCoachReceipts.keyDigest, record.receipt.keyDigest));
            const [row] = await tx.select().from(reasonsCoachReceipts).where(where).for("update");
            if (!row) deny("storage");
            const receipt = decodeCoachReceipt(row);
            if (receipt.state !== "reserved" || receipt.dispatchedAt === null || now.toISOString() < receipt.dispatchedAt) deny("storage");
            await tx.update(reasonsCoachReceipts).set({ state, completedAt: now }).where(where);
          });
        } catch { failure("completion"); }
      };
      let result: { state: "succeeded" | "failed" | "unknown"; value: T };
      try { result = await operation(context); }
      catch { failure("dispatch"); await complete("unknown"); return { state: "unavailable" }; }
      await complete(result.state);
      return { state: "completed", outcome: result.state, value: result.value };
    },
    async provision(input: { funding: Extract<ReasonsCoachFunding, { state: "authorized" }>; enabled: boolean; dryRun: boolean }): Promise<CoachOperatorResult> {
      try { return await (await database()).transaction(tx => provisionCoachFunding(tx, options, input)); }
      catch (error) {
        if (error instanceof CoachBudgetDenied) return { state: "unavailable", reason: error.reason };
        failure("storage"); return { state: "unavailable", reason: "storage" };
      }
    },
    async revoke(input: { poolId: string; dryRun: boolean }): Promise<CoachOperatorResult> {
      try { return await (await database()).transaction(tx => revokeCoachFunding(tx, options, input)); }
      catch (error) {
        if (error instanceof CoachBudgetDenied) return { state: "unavailable", reason: error.reason };
        failure("storage"); return { state: "unavailable", reason: "storage" };
      }
    },
  };
}
