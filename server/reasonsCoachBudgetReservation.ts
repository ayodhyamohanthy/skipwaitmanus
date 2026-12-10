import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { reasonsCoachFundingPools, reasonsCoachGlobalDays, reasonsCoachReceipts, reasonsCoachUserDays } from "../drizzle/schema";
import {
  REASONS_COACH_GLOBAL_DAILY, REASONS_COACH_USER_DAILY, reasonsCoachGlobalDaySchema, reasonsCoachInputSchema,
  reasonsCoachRequestKeySchema, reasonsCoachUserDaySchema, serializeReasonsCoachInput, serializeReasonsCoachReplayKey,
  type ReasonsCoachAdmission, type ReasonsCoachInput,
} from "../shared/reasonsCoach";
import { calculateReasonsCoachLiability, canReserveReasonsCoachLiability, type ReasonsCoachPolicy } from "../shared/reasonsCoachBudget";
import {
  assertCoachIdentityHistory, coachConfigurationSchema, decodeCoachPool, decodeCoachReceipt, deny, digest,
  lockCoachControl, lockCoachIdentity, sameDigest, type CoachTransaction, type ReasonsCoachBudgetOptions,
} from "./reasonsCoachBudgetAuthority";

export const coachAttemptSchema = z.strictObject({ accountId: z.number().int().min(1).max(2_147_483_647), key: z.string(), input: reasonsCoachInputSchema });
export type CoachAttempt = { accountId: number; key: string; input: ReasonsCoachInput };
export type CoachReservation = Exclude<ReasonsCoachAdmission, { state: "admitted" }>
  | (Extract<ReasonsCoachAdmission, { state: "admitted" }> & { policy: ReasonsCoachPolicy });

/** Called only inside a transaction. Its result has no dispatch authority until COMMIT is confirmed. */
export async function reserveCoachAttempt(tx: CoachTransaction, options: ReasonsCoachBudgetOptions, attempt: CoachAttempt): Promise<CoachReservation> {
  const { control, root, now } = await lockCoachControl(tx, options);
  const identity = await lockCoachIdentity(tx, attempt.accountId);
  const key = reasonsCoachRequestKeySchema.parse(attempt.key);
  if (key.state !== "keyed") deny("policy");
  const keyDigest = digest(root, serializeReasonsCoachReplayKey(identity.principal, key.key));
  const inputHmac = digest(root, serializeReasonsCoachInput(attempt.input));
  const receiptWhere = and(eq(reasonsCoachReceipts.principal, identity.principal), eq(reasonsCoachReceipts.keyDigest, keyDigest));
  // The non-locking peek only chooses the old pool/day lock keys for a possible replay.
  const [peek] = await tx.select({ poolId: reasonsCoachReceipts.poolId, dayUtc: reasonsCoachReceipts.dayUtc })
    .from(reasonsCoachReceipts).where(receiptWhere).limit(1);
  const poolId = peek?.poolId ?? control.activePoolId;
  if (poolId === null) deny("unfunded");
  const [poolRow] = await tx.select().from(reasonsCoachFundingPools).where(eq(reasonsCoachFundingPools.id, poolId)).for("update");
  if (!poolRow) deny("storage");
  const funding = decodeCoachPool(poolRow);
  const dayUtc = peek?.dayUtc ?? now.toISOString().slice(0, 10);
  // Never create a fresh namespace on a replay or rotation.
  if (!peek) {
    if (!control.enabled) deny("disabled");
    if (funding.state !== "authorized") deny(funding.state);
    await tx.insert(reasonsCoachGlobalDays).values({ dayUtc, ceilingMicros: BigInt(funding.dailyCeilingMicros) })
      .onDuplicateKeyUpdate({ set: { dayUtc } });
  }
  const [globalRow] = await tx.select().from(reasonsCoachGlobalDays).where(eq(reasonsCoachGlobalDays.dayUtc, dayUtc)).for("update");
  if (!globalRow) deny("storage");
  const global = reasonsCoachGlobalDaySchema.parse({ ...globalRow, ceilingMicros: globalRow.ceilingMicros.toString(), consumedMicros: globalRow.consumedMicros.toString() });
  const userWhere = and(eq(reasonsCoachUserDays.dayUtc, dayUtc), eq(reasonsCoachUserDays.principal, identity.principal));
  if (!peek) await tx.insert(reasonsCoachUserDays).values({ dayUtc, principal: identity.principal }).onDuplicateKeyUpdate({ set: { principal: identity.principal } });
  const [userRow] = await tx.select().from(reasonsCoachUserDays).where(userWhere).for("update");
  if (!userRow) deny("storage");
  const user = reasonsCoachUserDaySchema.parse(userRow);
  await assertCoachIdentityHistory(tx, identity);
  const [existing] = await tx.select().from(reasonsCoachReceipts).where(receiptWhere).for("update");
  if (existing) {
    const receipt = decodeCoachReceipt(existing);
    if (receipt.poolId !== poolId || receipt.dayUtc !== dayUtc) deny("storage");
    return { state: sameDigest(receipt.inputHmac, inputHmac) ? "replay" : "key_conflict" };
  }
  if (peek) deny("storage");
  const configuration = coachConfigurationSchema.safeParse(options.configuration());
  if (!configuration.success || control.activePoolId !== configuration.data.poolId || control.policyRevision !== configuration.data.policyRevision) deny("policy");
  if (!control.enabled) deny("disabled");
  if (funding.state !== "authorized") deny(funding.state);
  if (funding.policyRevision !== control.policyRevision || funding.poolId !== control.activePoolId) deny("policy");
  if (now.toISOString() >= funding.expiresAt || now.toISOString() >= funding.policy.evidenceExpiresAt) deny("expired");
  const tightened = BigInt(funding.dailyCeilingMicros) < globalRow.ceilingMicros ? BigInt(funding.dailyCeilingMicros) : globalRow.ceilingMicros;
  // A tighter policy below spent liability freezes that day at spent, never raises or refunds it.
  const retained = tightened < globalRow.consumedMicros ? globalRow.consumedMicros : tightened;
  if (retained !== globalRow.ceilingMicros) await tx.update(reasonsCoachGlobalDays).set({ ceilingMicros: retained }).where(eq(reasonsCoachGlobalDays.dayUtc, dayUtc));
  const { inputTokensMax, billableOutputTokensMax, inputMicrosPerMillion, outputMicrosPerMillion, fixedChargeMicros } = funding.policy;
  const liability = calculateReasonsCoachLiability({ inputTokensMax, billableOutputTokensMax, inputMicrosPerMillion, outputMicrosPerMillion, fixedChargeMicros });
  if (user.requestCount >= REASONS_COACH_USER_DAILY || global.requestCount >= REASONS_COACH_GLOBAL_DAILY
    || !canReserveReasonsCoachLiability(funding.consumedMicros, liability.toString(), funding.lifetimeCeilingMicros)
    || !canReserveReasonsCoachLiability(global.consumedMicros, liability.toString(), tightened.toString())) {
    const midnight = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1);
    return { state: "exhausted", retryAfterSeconds: Math.max(1, Math.ceil((midnight - now.getTime()) / 1_000)) };
  }
  const receipt = {
    principal: identity.principal, keyDigest, accountId: attempt.accountId, inputHmac, inputVersion: 1 as const, hmacVersion: 1 as const,
    poolId, policyRevision: funding.policyRevision, dayUtc, liabilityMicros: liability.toString(), state: "reserved" as const,
    reservedAt: now.toISOString(), dispatchedAt: null,
  };
  await tx.update(reasonsCoachFundingPools).set({ consumedMicros: BigInt(funding.consumedMicros) + liability }).where(eq(reasonsCoachFundingPools.id, poolId));
  await tx.update(reasonsCoachGlobalDays).set({ requestCount: global.requestCount + 1, consumedMicros: globalRow.consumedMicros + liability }).where(eq(reasonsCoachGlobalDays.dayUtc, dayUtc));
  await tx.update(reasonsCoachUserDays).set({ requestCount: user.requestCount + 1 }).where(userWhere);
  await tx.insert(reasonsCoachReceipts).values({ ...receipt, liabilityMicros: liability, reservedAt: now });
  const deadline = new Date(Math.min(now.getTime() + 10_000, Date.parse(funding.expiresAt), Date.parse(funding.policy.evidenceExpiresAt))).toISOString();
  // Mutations above, including control high-water, commit together before the factory mints a capability.
  return { state: "admitted", receipt, deadline, policy: funding.policy };
}
