import type { ContinuityTx } from "./identityEmailOwnership";
import { ContinuityRefusalError, lockContinuityUserTx, readContinuityEmploymentTx } from "./referrerContinuityState";

export type CurrentReferrerEmploymentSnapshot = Readonly<Awaited<ReturnType<typeof readContinuityEmploymentTx>>> & {
  readonly canonicalUserId: number;
  readonly canonicalPersonId: number;
  readonly authority: "legacy" | "managed";
};

/** Acquire before referral/request/grant/dispatch locks. Inputs are server-selected;
 * this transaction-local snapshot does not prove selected-session authority. */
export async function readCurrentReferrerEmploymentTx(
  tx: ContinuityTx, input: { userId: number; now: Date }, options: { lock?: boolean } = {},
): Promise<CurrentReferrerEmploymentSnapshot> {
  const owner = await lockContinuityUserTx(tx, input.userId, undefined, options);
  const current = await readContinuityEmploymentTx(tx, owner.person.id, owner.user.id, input.now, options);
  return { ...current, canonicalUserId: owner.user.id, canonicalPersonId: owner.person.id,
    authority: current.employmentVersion === 0 ? "legacy" : "managed" };
}

/** Recheck within the caller's transaction; creation switches never bypass it. */
export async function assertReferrerEmploymentAccessTx(
  tx: ContinuityTx, input: { userId: number; companyDomain: string; employmentVersion?: number; now: Date },
): Promise<CurrentReferrerEmploymentSnapshot> {
  const current = await readCurrentReferrerEmploymentTx(tx, input);
  if (current.employment !== "verified" || current.companyDomain !== input.companyDomain
    || (input.employmentVersion !== undefined && current.employmentVersion !== input.employmentVersion)) {
    throw new ContinuityRefusalError("stale_employment");
  }
  return current;
}
