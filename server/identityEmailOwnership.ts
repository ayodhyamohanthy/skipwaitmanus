// D-057 storage only. No resolver, provider, session or employment behavior.
import { and, asc, eq, sql } from "drizzle-orm";
import type { MySql2Database } from "drizzle-orm/mysql2";
import { z } from "zod";
import { canonicalPeople, identityEmailOwners, users, verifiedLoginAliases } from "../drizzle/schema";
import { continuityEmailSchema, continuityTimeSchema } from "../shared/referrerContinuity";
import { isFounderSuperAdmin } from "./_core/adminIdentity";
import { isDuplicateKeyError } from "./dbErrors";

export type ContinuityDb = MySql2Database<Record<string, unknown>>;
export type ContinuityTx = Parameters<Parameters<ContinuityDb["transaction"]>[0]>[0];
export type ContinuityQueryTx = Pick<ContinuityTx, "select" | "insert">;

const identityId = z.number().int().positive().max(2_147_483_647);
const appDate = z.date().refine(value => continuityTimeSchema.safeParse(value.toISOString()).success, "Invalid application time");
const ownerPairSchema = z.strictObject({ personId: identityId, userId: identityId });
const verifiedEmailEvidenceSchema = z.strictObject({
  kind: z.literal("provider_verified"), email: continuityEmailSchema, verified: z.literal(true),
});
export type VerifiedEmailEvidence = z.infer<typeof verifiedEmailEvidenceSchema>;
const claimSchema = ownerPairSchema.extend({
  normalizedEmail: continuityEmailSchema, now: appDate, evidence: verifiedEmailEvidenceSchema,
}).refine(value => value.normalizedEmail === value.evidence.email);
export type ContinuityOwnerPair = z.infer<typeof ownerPairSchema>;
export type VerifiedIdentityEmailClaim = z.input<typeof claimSchema>;
export type IdentityEmailClaimStatus = { readonly status: "own" } | { readonly status: "conflict" };
export type LockedContinuityOwner = ContinuityOwnerPair & { readonly revocationEpoch: number; readonly founderProtected: boolean };
type PersonRow = Pick<typeof canonicalPeople.$inferSelect, "id" | "normalizedVerifiedEmail" | "suspended" | "reviewReason" | "sessionsValidAfter">;
type UserRow = Pick<typeof users.$inferSelect, "id" | "canonicalPersonId" | "email" | "suspended" | "sessionsValidAfter">;
type AliasRow = Pick<typeof verifiedLoginAliases.$inferSelect, "normalizedVerifiedEmail">;
type EmailOwnerRow = Pick<typeof identityEmailOwners.$inferSelect, "canonicalPersonId" | "canonicalUserId">;

export class ContinuityOwnershipError extends Error {
  constructor(readonly code: "identity_review_required" | "reauth_required") {
    super(code);
    this.name = "ContinuityOwnershipError";
  }
}

function parsePair(input: ContinuityOwnerPair): ContinuityOwnerPair {
  const parsed = ownerPairSchema.safeParse(input);
  if (!parsed.success) throw new ContinuityOwnershipError("reauth_required");
  return parsed.data;
}

function parseClaim(input: VerifiedIdentityEmailClaim): VerifiedIdentityEmailClaim {
  const parsed = claimSchema.safeParse(input);
  if (!parsed.success) throw new ContinuityOwnershipError("reauth_required");
  return { ...parsed.data, now: new Date(parsed.data.now.getTime()) };
}

/** Unexecuted Drizzle builders used by SQL-contract tests; no new connection. */
export function ownershipQueries(tx: ContinuityQueryTx) {
  return {
    insertClaim(input: VerifiedIdentityEmailClaim) {
      const claim = parseClaim(input);
      return tx.insert(identityEmailOwners).values({ normalizedVerifiedEmail: claim.normalizedEmail,
        canonicalPersonId: claim.personId, canonicalUserId: claim.userId, createdAt: claim.now })
        .onDuplicateKeyUpdate({ set: { normalizedVerifiedEmail: sql`${identityEmailOwners.normalizedVerifiedEmail}` } });
    },
    emailOwner: (email: string) => tx.select({ canonicalPersonId: identityEmailOwners.canonicalPersonId, canonicalUserId: identityEmailOwners.canonicalUserId })
      .from(identityEmailOwners).where(eq(identityEmailOwners.normalizedVerifiedEmail, email)).limit(1).for("update"),
    person: (pair: ContinuityOwnerPair) => tx.select({ id: canonicalPeople.id, normalizedVerifiedEmail: canonicalPeople.normalizedVerifiedEmail,
      suspended: canonicalPeople.suspended, reviewReason: canonicalPeople.reviewReason, sessionsValidAfter: canonicalPeople.sessionsValidAfter })
      .from(canonicalPeople).where(eq(canonicalPeople.id, pair.personId)).limit(1).for("update"),
    canonicalUsers: (pair: ContinuityOwnerPair) => tx.select({ id: users.id, canonicalPersonId: users.canonicalPersonId,
      email: users.email, suspended: users.suspended, sessionsValidAfter: users.sessionsValidAfter })
      .from(users).where(eq(users.canonicalPersonId, pair.personId)).orderBy(asc(users.id)).limit(2).for("update"),
    aliases: (pair: ContinuityOwnerPair) => tx.select({ normalizedVerifiedEmail: verifiedLoginAliases.normalizedVerifiedEmail })
      .from(verifiedLoginAliases).where(and(eq(verifiedLoginAliases.canonicalPersonId, pair.personId), eq(verifiedLoginAliases.canonicalUserId, pair.userId))),
  };
}

export function ownershipClaimStatus(input: ContinuityOwnerPair, owner: EmailOwnerRow | undefined): IdentityEmailClaimStatus {
  const pair = parsePair(input);
  if (!owner) throw new ContinuityOwnershipError("identity_review_required");
  return { status: owner.canonicalPersonId === pair.personId && owner.canonicalUserId === pair.userId ? "own" : "conflict" };
}

export function continuityOwnerSnapshot(input: ContinuityOwnerPair, person: PersonRow | undefined, accounts: readonly UserRow[], aliases: readonly AliasRow[]): LockedContinuityOwner {
  const pair = parsePair(input), account = accounts[0];
  if (!person || person.id !== pair.personId || person.reviewReason !== null || accounts.length !== 1
    || !account || account.id !== pair.userId || account.canonicalPersonId !== pair.personId) throw new ContinuityOwnershipError("identity_review_required");
  if (person.suspended || account.suspended) throw new ContinuityOwnershipError("reauth_required");
  const personEpoch = z.date().safeParse(person.sessionsValidAfter), userEpoch = z.date().safeParse(account.sessionsValidAfter);
  if (!personEpoch.success || !userEpoch.success) throw new ContinuityOwnershipError("identity_review_required");
  const revocationEpoch = Math.max(personEpoch.data.getTime(), userEpoch.data.getTime());
  if (!Number.isSafeInteger(revocationEpoch) || revocationEpoch < 0) throw new ContinuityOwnershipError("identity_review_required");
  return { ...pair, revocationEpoch, founderProtected: isFounderSuperAdmin(person.normalizedVerifiedEmail)
    || isFounderSuperAdmin(account.email) || aliases.some(alias => isFounderSuperAdmin(alias.normalizedVerifiedEmail)) };
}

export async function lockContinuityOwnerTx(tx: ContinuityQueryTx, input: ContinuityOwnerPair): Promise<LockedContinuityOwner> {
  const pair = parsePair(input), q = ownershipQueries(tx), person = (await q.person(pair))[0];
  if (!person || person.reviewReason !== null) throw new ContinuityOwnershipError("identity_review_required");
  if (person.suspended) throw new ContinuityOwnershipError("reauth_required");
  const accounts = await q.canonicalUsers(pair);
  const snapshot = continuityOwnerSnapshot(pair, person, accounts, []);
  const aliases = await q.aliases(pair);
  return { ...snapshot, founderProtected: snapshot.founderProtected || aliases.some(alias => isFounderSuperAdmin(alias.normalizedVerifiedEmail)) };
}

export async function claimVerifiedIdentityEmailTx(tx: ContinuityQueryTx, input: VerifiedIdentityEmailClaim): Promise<IdentityEmailClaimStatus> {
  const claim = parseClaim(input), pair = { personId: claim.personId, userId: claim.userId }, q = ownershipQueries(tx);
  try {
    await tx.insert(identityEmailOwners).values({ normalizedVerifiedEmail: claim.normalizedEmail,
      canonicalPersonId: claim.personId, canonicalUserId: claim.userId, createdAt: claim.now });
  } catch (error) {
    if (!isDuplicateKeyError(error)) throw error;
  }
  const owner = (await q.emailOwner(claim.normalizedEmail))[0];
  const status = ownershipClaimStatus(pair, owner);
  if (status.status === "conflict") return status;
  await lockContinuityOwnerTx(tx, pair);
  return status;
}
