import type { Connection, RowDataPacket } from "mysql2/promise";
import { z } from "zod";
import { continuityTimeSchema } from "../shared/referrerContinuity";
import { planVerifiedEmailOwners, type OwnerImportConflict, type OwnershipSourceSnapshot } from "./referrerContinuityOwnerImport";

const id = z.number().int().positive();
const peopleSchema = z.array(z.object({ id, normalizedVerifiedEmail: z.string().nullable() }).strict());
const usersSchema = z.array(z.object({ id, canonicalPersonId: id.nullable() }).strict());
const aliasesSchema = z.array(z.object({ canonicalPersonId: id, canonicalUserId: id,
  normalizedVerifiedEmail: z.string().nullable(), verifiedAt: z.string().nullable() }).strict());
const ownersSchema = z.array(z.object({ normalizedVerifiedEmail: z.string(), canonicalPersonId: id,
  canonicalUserId: id, createdAt: z.string() }).strict());

export interface OwnerImportSuccess {
  readonly status: "imported";
  readonly candidateCount: number;
  readonly existingCount: number;
  readonly insertedCount: number;
}
export type OwnerImportOutcome = OwnerImportSuccess | OwnerImportConflict;

async function snapshot(db: Connection): Promise<OwnershipSourceSnapshot> {
  const [people] = await db.query<RowDataPacket[]>("SELECT id,normalizedVerifiedEmail FROM canonicalPeople");
  const [users] = await db.query<RowDataPacket[]>("SELECT id,canonicalPersonId FROM users");
  const [aliases] = await db.query<RowDataPacket[]>(`SELECT canonicalPersonId,canonicalUserId,
    normalizedVerifiedEmail,CAST(verifiedAt AS CHAR) AS verifiedAt FROM verifiedLoginAliases`);
  const [owners] = await db.query<RowDataPacket[]>(`SELECT normalizedVerifiedEmail,canonicalPersonId,
    canonicalUserId,CAST(createdAt AS CHAR) AS createdAt FROM identityEmailOwners`);
  const parsed = z.object({ canonicalPeople: peopleSchema, users: usersSchema,
    aliases: aliasesSchema, owners: ownersSchema }).safeParse({ canonicalPeople: people, users, aliases, owners });
  // Zod issues can contain source values. Only the fixed boundary name may escape.
  if (!parsed.success) throw new Error("Invalid continuity ownership source snapshot");
  return parsed.data;
}

/** Dedicated connection only. The lock covers every legacy identity writer, including inserts into empty tables. */
export async function importVerifiedEmailOwners(db: Connection, now: Date): Promise<OwnerImportOutcome> {
  const time = continuityTimeSchema.safeParse(Number.isFinite(now.getTime()) ? now.toISOString() : "");
  if (!time.success) throw new Error("Invalid continuity ownership import time");
  let locked = false;
  await db.query("SET SESSION lock_wait_timeout=15,innodb_lock_wait_timeout=15");
  await db.query("SET autocommit=0");
  try {
    // LOCK TABLES implicitly commits: acquire it BEFORE reading/starting DML, never after beginTransaction.
    // InnoDB's internal locks last until commit; the explicit table locks last until UNLOCK TABLES.
    await db.query(`LOCK TABLES identityEmailOwners WRITE,canonicalPeople WRITE,users WRITE,verifiedLoginAliases WRITE`);
    locked = true;
    const plan = planVerifiedEmailOwners(await snapshot(db));
    if (plan.status === "conflict") {
      await db.rollback();
      return plan;
    }
    for (const claim of plan.claims) {
      await db.execute(`INSERT INTO identityEmailOwners
        (normalizedVerifiedEmail,canonicalPersonId,canonicalUserId,createdAt) VALUES (?,?,?,?)`,
      [claim.normalizedVerifiedEmail, claim.canonicalPersonId, claim.canonicalUserId,
        time.data.replace("T", " ").replace("Z", "")]);
    }
    await db.commit();
    return { status: "imported", candidateCount: plan.candidateCount, existingCount: plan.existingCount,
      insertedCount: plan.claims.length };
  } catch (error) {
    await db.rollback();
    throw error;
  } finally {
    // The caller closes this dedicated connection even if cleanup fails.
    if (locked) await db.query("UNLOCK TABLES");
    await db.query("SET autocommit=1");
  }
}
