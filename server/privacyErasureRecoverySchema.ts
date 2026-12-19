// PRIVACY-erasure-recovery: read-only schema readiness for the 0142 receipt table.
// Runs when the table exists (or erasure completion is switched on); never executes DDL.
import { z } from "zod";
import { sql } from "drizzle-orm";

type SchemaReader = { execute: (query: ReturnType<typeof sql>) => Promise<unknown> };
type Check = { key: string; ok: boolean };

const expectedColumns: ReadonlyArray<readonly [string, string, "NO" | "YES"]> = [
  ["requestId", "int", "NO"], ["v", "tinyint unsigned", "NO"], ["subjectUserId", "int", "NO"], ["subjectPersonId", "int", "YES"],
  ["accountIdsJson", "json", "NO"], ["revision", "bigint unsigned", "NO"], ["fence", "bigint unsigned", "NO"],
  ["leaseToken", "varchar(37)", "YES"], ["leaseClaimedAt", "datetime(3)", "YES"], ["leaseExpiresAt", "datetime(3)", "YES"],
  ["deletionStepsJson", "json", "NO"], ["deletionConfirmedAt", "datetime(3)", "YES"],
  ["deletionReason", "enum('waiting_on_referrer','unreleasable_hold','storage_unconfirmed','storage_unsupported','provider_unavailable','provider_failed','step_error')", "YES"],
  ["noticeKey", "varchar(37)", "NO"], ["messageDigest", "varchar(65)", "NO"], ["legacyNotice", "enum('none','uncertain')", "NO"],
  ["noticeState", "enum('pending','sending','sent','uncertain','failed','not_needed')", "NO"], ["noticeAttempts", "tinyint unsigned", "NO"],
  ["noticeProvider", "enum('zeptomail','resend')", "YES"], ["noticeAttemptedAt", "datetime(3)", "YES"], ["noticeRetryAt", "datetime(3)", "YES"],
  ["noticeAcceptedAt", "datetime(3)", "YES"], ["noticeEvidenceDigest", "varchar(65)", "YES"],
  ["recipientState", "enum('unresolved','unavailable','verified_absent','encrypted','purged')", "NO"],
  ["recipientCheckedAt", "datetime(3)", "YES"], ["recipientCapturedAt", "datetime(3)", "YES"], ["recipientExpiresAt", "datetime(3)", "YES"],
  ["recipientPurgedAt", "datetime(3)", "YES"], ["recipientAlgorithm", "enum('A256GCM')", "YES"], ["recipientKeyId", "varchar(65)", "YES"],
  ["recipientIv", "varchar(25)", "YES"], ["recipientTag", "varchar(33)", "YES"], ["recipientCiphertext", "varchar(2561)", "YES"],
  ["createdAt", "datetime(3)", "NO"], ["updatedAt", "datetime(3)", "NO"], ["completedAt", "datetime(3)", "YES"],
];
const expectedIndexes: ReadonlyArray<readonly [string, number, readonly string[]]> = [
  ["PRIMARY", 0, ["requestId"]], ["erasure_recovery_notice_unique", 0, ["noticeKey"]],
  ["erasure_recovery_due_idx", 1, ["noticeState", "noticeRetryAt", "requestId"]],
  ["erasure_recovery_lease_idx", 1, ["leaseExpiresAt", "requestId"]],
  ["erasure_recovery_purge_idx", 1, ["recipientState", "recipientExpiresAt", "requestId"]],
  ["erasure_recovery_user_idx", 1, ["subjectUserId"]], ["erasure_recovery_person_idx", 1, ["subjectPersonId"]],
];
const expectedForeignKeys: ReadonlyArray<readonly [string, string, string]> = [
  ["erasure_recovery_request_fk", "requestId", "privacyRequests"],
  ["erasure_recovery_user_fk", "subjectUserId", "users"], ["erasure_recovery_person_fk", "subjectPersonId", "canonicalPeople"],
];
const TABLE = "privacyErasureRecovery";
const lower = (value: string) => value.toLowerCase();

const columnRow = z.object({ COLUMN_NAME: z.string(), COLUMN_TYPE: z.string(), IS_NULLABLE: z.string() });
const indexRow = z.object({ INDEX_NAME: z.string(), NON_UNIQUE: z.coerce.number(), SEQ_IN_INDEX: z.coerce.number(), COLUMN_NAME: z.string() });
const fkRow = z.object({ CONSTRAINT_NAME: z.string(), COLUMN_NAME: z.string(), REFERENCED_TABLE_NAME: z.string(), DELETE_RULE: z.string(), UPDATE_RULE: z.string() });
const tableRow = z.object({ TABLE_TYPE: z.string(), ENGINE: z.string().nullable() });

function firstRows(result: unknown): unknown[] {
  if (Array.isArray(result) && Array.isArray(result[0])) return result[0] as unknown[];
  return Array.isArray(result) ? result : [];
}

export async function validatePrivacyErasureRecoverySchema(db: SchemaReader): Promise<Check[]> {
  const tables = z.array(tableRow).parse(firstRows(await db.execute(sql`SELECT TABLE_TYPE, ENGINE FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND LOWER(TABLE_NAME) = LOWER(${TABLE})`)));
  const columns = z.array(columnRow).parse(firstRows(await db.execute(sql`SELECT COLUMN_NAME, COLUMN_TYPE, IS_NULLABLE FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND LOWER(TABLE_NAME) = LOWER(${TABLE}) ORDER BY ORDINAL_POSITION`)));
  const indexes = z.array(indexRow).parse(firstRows(await db.execute(sql`SELECT INDEX_NAME, NON_UNIQUE, SEQ_IN_INDEX, COLUMN_NAME FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND LOWER(TABLE_NAME) = LOWER(${TABLE}) ORDER BY INDEX_NAME, SEQ_IN_INDEX`)));
  const foreignKeys = z.array(fkRow).parse(firstRows(await db.execute(sql`SELECT k.CONSTRAINT_NAME AS CONSTRAINT_NAME, k.COLUMN_NAME AS COLUMN_NAME, k.REFERENCED_TABLE_NAME AS REFERENCED_TABLE_NAME, r.DELETE_RULE AS DELETE_RULE, r.UPDATE_RULE AS UPDATE_RULE FROM information_schema.KEY_COLUMN_USAGE k JOIN information_schema.REFERENTIAL_CONSTRAINTS r ON r.CONSTRAINT_SCHEMA = k.CONSTRAINT_SCHEMA AND r.TABLE_NAME = k.TABLE_NAME AND r.CONSTRAINT_NAME = k.CONSTRAINT_NAME WHERE k.TABLE_SCHEMA = DATABASE() AND LOWER(k.TABLE_NAME) = LOWER(${TABLE})`)));
  const checks: Check[] = [
    { key: `erasure-recovery:table:${TABLE}`, ok: tables.length === 1 && tables[0]?.TABLE_TYPE === "BASE TABLE" && tables[0]?.ENGINE === "InnoDB" },
    { key: "erasure-recovery:columns:count", ok: columns.length === expectedColumns.length },
    ...expectedColumns.map(([name, type, nullable]) => {
      const matches = columns.filter(row => lower(row.COLUMN_NAME) === lower(name));
      return { key: `erasure-recovery:column:${name}`, ok: matches.length === 1 && matches[0]?.COLUMN_TYPE.toLowerCase() === type.toLowerCase() && matches[0]?.IS_NULLABLE === nullable };
    }),
    ...expectedIndexes.map(([name, nonUnique, columnNames]) => {
      const matches = indexes.filter(row => row.INDEX_NAME === name).sort((a, b) => a.SEQ_IN_INDEX - b.SEQ_IN_INDEX);
      return { key: `erasure-recovery:index:${name}`, ok: matches.length === columnNames.length && columnNames.every((column, position) =>
        lower(matches[position]?.COLUMN_NAME ?? "") === lower(column) && Number(matches[position]?.NON_UNIQUE) === nonUnique) };
    }),
    ...expectedForeignKeys.map(([name, column, referencedTable]) => {
      const matches = foreignKeys.filter(row => row.CONSTRAINT_NAME === name);
      const restrictRule = (rule: string | undefined) => rule === "RESTRICT" || rule === "NO ACTION";
      return { key: `erasure-recovery:fk:${name}`, ok: matches.length === 1 && lower(matches[0]?.COLUMN_NAME ?? "") === lower(column)
        && lower(matches[0]?.REFERENCED_TABLE_NAME ?? "") === lower(referencedTable) && restrictRule(matches[0]?.DELETE_RULE) && restrictRule(matches[0]?.UPDATE_RULE) };
    }),
  ];
  return checks;
}
