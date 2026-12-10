import { createHmac, timingSafeEqual } from "node:crypto";
import { and, asc, eq, inArray, ne, or } from "drizzle-orm";
import type { MySql2Database } from "drizzle-orm/mysql2";
import { z } from "zod";
import { canonicalPeople, reasonsCoachControl, reasonsCoachFundingPools, reasonsCoachReceipts, users } from "../drizzle/schema";
import { reasonsCoachControlSchema, reasonsCoachFundingSchema, reasonsCoachPrincipalSchema, reasonsCoachReceiptSchema, type ReasonsCoachAdmission, type ReasonsCoachFunding, type ReasonsCoachPrincipal } from "../shared/reasonsCoach";
import { reasonsCoachTimeSchema } from "../shared/reasonsCoachBudget";

export type CoachDatabase = MySql2Database<Record<string, never>>;
export type CoachTransaction = Parameters<Parameters<CoachDatabase["transaction"]>[0]>[0];
type DenialReason = Extract<ReasonsCoachAdmission, { state: "unavailable" }>["reason"];
export class CoachBudgetDenied extends Error {
  constructor(readonly reason: DenialReason) { super(`Reasons coach unavailable: ${reason}`); }
}
export function deny(reason: DenialReason): never { throw new CoachBudgetDenied(reason); }
export type ReasonsCoachBudgetOptions = {
  database: () => Promise<CoachDatabase | null>;
  rootKey: () => string;
  /** Caller must attest clock synchronization independently; a high-water mark is not that proof. */
  clock: () => { now: Date; trusted: boolean };
  enabled?: () => boolean;
  configuration: () => { poolId: string; policyRevision: number } | null;
  onFailure?: (stage: "storage" | "dispatch" | "completion") => void;
};
export const coachConfigurationSchema = z.strictObject({
  poolId: z.string().uuid().regex(/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/),
  policyRevision: z.number().int().min(1).max(4_294_967_295),
});
export function digest(root: string, message: string): string {
  return createHmac("sha256", root).update(message).digest("hex");
}
export function sameDigest(left: string, right: string): boolean {
  return /^[a-f0-9]{64}$/.test(left) && /^[a-f0-9]{64}$/.test(right)
    && timingSafeEqual(Buffer.from(left, "hex"), Buffer.from(right, "hex"));
}
export function rootKey(options: ReasonsCoachBudgetOptions): string {
  const key = options.rootKey();
  if (Buffer.byteLength(key, "utf8") < 32) deny("root_mismatch");
  return key;
}
export function timestamp(value: Date): string {
  if (!(value instanceof Date) || !Number.isFinite(value.getTime())) deny("storage");
  return reasonsCoachTimeSchema.parse(value.toISOString());
}
export function sampleClock(options: ReasonsCoachBudgetOptions, previous: string | null): Date {
  const sample = options.clock();
  if (!sample.trusted || !(sample.now instanceof Date) || !Number.isFinite(sample.now.getTime())) deny("clock");
  const time = sample.now.toISOString();
  if (!reasonsCoachTimeSchema.safeParse(time).success || (previous !== null && time < previous)) deny("clock");
  return new Date(sample.now.getTime());
}
export async function lockCoachControl(tx: CoachTransaction, options: ReasonsCoachBudgetOptions, advanceTime = true) {
  const [row] = await tx.select().from(reasonsCoachControl).where(eq(reasonsCoachControl.id, 1)).for("update");
  if (!row) deny("storage");
  const control = reasonsCoachControlSchema.parse({ ...row, highWaterAt: row.highWaterAt === null ? null : timestamp(row.highWaterAt), enabled: row.enabled === 1 });
  if (row.enabled !== 0 && row.enabled !== 1) deny("storage");
  const root = rootKey(options);
  const check = digest(root, "skipwait/reasons-coach/root/v1");
  if (control.rootKeyCheck !== null && !sameDigest(control.rootKeyCheck, check)) deny("root_mismatch");
  const now = sampleClock(options, control.highWaterAt);
  if (advanceTime && control.activePoolId !== null) await tx.update(reasonsCoachControl).set({ highWaterAt: now }).where(eq(reasonsCoachControl.id, 1));
  return { control, root, check, now };
}
export async function lockCoachIdentity(tx: CoachTransaction, accountId: number): Promise<{ principal: ReasonsCoachPrincipal; accountIds: number[] }> {
  // The peek grants no authority. Lock the FK parent first, then every affected account in id order.
  const [peek] = await tx.select({ person: users.canonicalPersonId }).from(users).where(eq(users.id, accountId)).limit(1);
  if (!peek) deny("identity_changed");
  if (peek.person !== null) {
    const [person] = await tx.select({ id: canonicalPeople.id, suspended: canonicalPeople.suspended }).from(canonicalPeople)
      .where(eq(canonicalPeople.id, peek.person)).for("update");
    if (!person || person.suspended) deny("identity_changed");
  }
  const principal = reasonsCoachPrincipalSchema.parse(peek.person === null ? `account:${accountId}` : `person:${peek.person}`);
  const historical = await tx.select({ accountId: reasonsCoachReceipts.accountId }).from(reasonsCoachReceipts)
    .where(eq(reasonsCoachReceipts.principal, principal));
  const historicalIds = Array.from(new Set([accountId, ...historical.map(row => row.accountId)]));
  const accounts = await tx.select({ id: users.id, person: users.canonicalPersonId, suspended: users.suspended }).from(users)
    .where(peek.person === null ? inArray(users.id, historicalIds) : or(inArray(users.id, historicalIds), eq(users.canonicalPersonId, peek.person)))
    .orderBy(asc(users.id)).for("update");
  const own = accounts.find(account => account.id === accountId);
  if (!own || own.person !== peek.person || historicalIds.some(id => !accounts.some(account => account.id === id))
    || accounts.some(account => account.suspended || account.person !== peek.person)) deny("identity_changed");
  return { principal: reasonsCoachPrincipalSchema.parse(peek.person === null ? `account:${accountId}` : `person:${peek.person}`), accountIds: accounts.map(account => account.id) };
}
export async function assertCoachIdentityHistory(tx: CoachTransaction, identity: { principal: ReasonsCoachPrincipal; accountIds: number[] }): Promise<void> {
  const [changed] = await tx.select({ principal: reasonsCoachReceipts.principal }).from(reasonsCoachReceipts)
    .where(and(inArray(reasonsCoachReceipts.accountId, identity.accountIds), ne(reasonsCoachReceipts.principal, identity.principal))).limit(1).for("update");
  if (changed) deny("identity_changed");
}
export function decodeCoachPool(row: typeof reasonsCoachFundingPools.$inferSelect): ReasonsCoachFunding {
  if (row.state !== "authorized") return reasonsCoachFundingSchema.parse({ state: row.state });
  return reasonsCoachFundingSchema.parse({
    state: row.state, poolId: row.id, fundingAccountRef: row.fundingAccountRef, policyRevision: row.policyRevision,
    lifetimeCeilingMicros: row.lifetimeCeilingMicros.toString(), consumedMicros: row.consumedMicros.toString(),
    dailyCeilingMicros: row.dailyCeilingMicros.toString(), expiresAt: row.expiresAt === null ? null : timestamp(row.expiresAt),
    fundingEvidenceRef: row.fundingEvidenceRef, hardStopEvidenceRef: row.hardStopEvidenceRef, policy: row.policyJson,
  });
}
export function decodeCoachReceipt(row: typeof reasonsCoachReceipts.$inferSelect) {
  const fields = { ...row, liabilityMicros: row.liabilityMicros.toString(), reservedAt: timestamp(row.reservedAt),
    dispatchedAt: row.dispatchedAt === null ? null : timestamp(row.dispatchedAt) };
  if (row.state === "reserved") {
    if (row.completedAt !== null) deny("storage");
    const { completedAt: _completedAt, ...reserved } = fields;
    return reasonsCoachReceiptSchema.parse(reserved);
  }
  return reasonsCoachReceiptSchema.parse({ ...fields, completedAt: row.completedAt === null ? null : timestamp(row.completedAt) });
}
