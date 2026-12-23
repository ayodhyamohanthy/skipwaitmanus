import { and, eq } from "drizzle-orm";
import { reasonsCoachControl, reasonsCoachFundingPools, reasonsCoachGlobalDays } from "../drizzle/schema";
import { reasonsCoachFundingSchema, type ReasonsCoachFunding } from "../shared/reasonsCoach";
import { decodeCoachPool, deny, lockCoachControl, type CoachTransaction, type ReasonsCoachBudgetOptions } from "./reasonsCoachBudgetAuthority";

type AuthorizedFunding = Extract<ReasonsCoachFunding, { state: "authorized" }>;
export type CoachOperatorResult = { state: "ready" | "applied" } | { state: "unavailable"; reason: string };

/** Operator-only API; a structural evidence digest is not authorization to provision real funds. */
export async function provisionCoachFunding(tx: CoachTransaction, options: ReasonsCoachBudgetOptions,
  input: { funding: AuthorizedFunding; enabled: boolean; dryRun: boolean }): Promise<CoachOperatorResult> {
  const funding = reasonsCoachFundingSchema.parse(input.funding);
  if (funding.state !== "authorized") deny("policy");
  const { control, check, now } = await lockCoachControl(tx, options, !input.dryRun);
  if (funding.expiresAt <= now.toISOString() || funding.policy.evidenceExpiresAt <= now.toISOString()) deny("expired");
  const [old] = await tx.select().from(reasonsCoachFundingPools).where(eq(reasonsCoachFundingPools.id, funding.poolId)).for("update");
  const [sameAccount] = await tx.select({ id: reasonsCoachFundingPools.id }).from(reasonsCoachFundingPools)
    .where(eq(reasonsCoachFundingPools.fundingAccountRef, funding.fundingAccountRef)).for("update");
  if (sameAccount && sameAccount.id !== funding.poolId) deny("policy");
  if (old) {
    const decoded = decodeCoachPool(old);
    if (decoded.state === "revoked" || decoded.state === "expired") deny(decoded.state);
    // Rotating a credential/model/policy never creates money or renews an evidence-backed funding expiry.
    if (old.fundingAccountRef !== funding.fundingAccountRef || old.lifetimeCeilingMicros.toString() !== funding.lifetimeCeilingMicros
      || old.consumedMicros.toString() !== funding.consumedMicros || old.expiresAt?.toISOString() !== funding.expiresAt
      || old.fundingEvidenceRef !== funding.fundingEvidenceRef || old.hardStopEvidenceRef !== funding.hardStopEvidenceRef
      || funding.policyRevision <= old.policyRevision) deny("policy");
  } else if (funding.consumedMicros !== "0") deny("policy");
  const dayUtc = now.toISOString().slice(0, 10);
  const [global] = await tx.select().from(reasonsCoachGlobalDays).where(eq(reasonsCoachGlobalDays.dayUtc, dayUtc)).for("update");
  if (input.dryRun) return { state: "ready" };
  const values = {
    id: funding.poolId, fundingAccountRef: funding.fundingAccountRef, state: funding.state,
    lifetimeCeilingMicros: BigInt(funding.lifetimeCeilingMicros), consumedMicros: BigInt(funding.consumedMicros),
    dailyCeilingMicros: BigInt(funding.dailyCeilingMicros), policyRevision: funding.policyRevision, policyJson: funding.policy,
    fundingEvidenceRef: funding.fundingEvidenceRef, hardStopEvidenceRef: funding.hardStopEvidenceRef, expiresAt: new Date(funding.expiresAt),
  };
  if (old) await tx.update(reasonsCoachFundingPools).set(values).where(eq(reasonsCoachFundingPools.id, funding.poolId));
  else await tx.insert(reasonsCoachFundingPools).values(values);
  if (global && BigInt(funding.dailyCeilingMicros) < global.ceilingMicros) {
    const ceilingMicros = BigInt(funding.dailyCeilingMicros) < global.consumedMicros ? global.consumedMicros : BigInt(funding.dailyCeilingMicros);
    await tx.update(reasonsCoachGlobalDays).set({ ceilingMicros }).where(eq(reasonsCoachGlobalDays.dayUtc, dayUtc));
  } else if (!global) {
    await tx.insert(reasonsCoachGlobalDays).values({ dayUtc, ceilingMicros: BigInt(funding.dailyCeilingMicros) });
  }
  await tx.update(reasonsCoachControl).set({ enabled: input.enabled ? 1 : 0, activePoolId: funding.poolId,
    policyRevision: funding.policyRevision, rootKeyCheck: control.rootKeyCheck ?? check, highWaterAt: now }).where(eq(reasonsCoachControl.id, 1));
  return { state: "applied" };
}

export async function revokeCoachFunding(tx: CoachTransaction, options: ReasonsCoachBudgetOptions,
  input: { poolId: string; dryRun: boolean }): Promise<CoachOperatorResult> {
  const { control } = await lockCoachControl(tx, options, !input.dryRun);
  const [pool] = await tx.select().from(reasonsCoachFundingPools).where(eq(reasonsCoachFundingPools.id, input.poolId)).for("update");
  if (!pool) deny("unfunded");
  if (input.dryRun) return { state: "ready" };
  await tx.update(reasonsCoachFundingPools).set({ state: "revoked" }).where(eq(reasonsCoachFundingPools.id, input.poolId));
  if (control.activePoolId === input.poolId) await tx.update(reasonsCoachControl).set({ enabled: 0 })
    .where(and(eq(reasonsCoachControl.id, 1), eq(reasonsCoachControl.activePoolId, input.poolId)));
  return { state: "applied" };
}
