import { createHash, randomBytes } from "node:crypto";
import mysql from "mysql2/promise";
import { count } from "drizzle-orm";
import { drizzle } from "drizzle-orm/mysql2";
import { afterEach, describe, expect, it, vi } from "vitest";
import { billingReviewOutbox } from "../drizzle/schema";
import migration0187Sql from "../drizzle/deploy/0187_one_obligation_per_event.sql?raw";
import { BILLING_REVIEW_0187_EVENT_KEY_PREFIX, billingReviewKey, listBillingReview0187Summary } from "./billingReviewOutbox";

const DUPLICATE_EVENT_ID = "ev_16Bl2NVeO6l702cEJ";

const SETUP_SQL = `CREATE TABLE \`billingReviewOutbox\` (
 \`id\` int AUTO_INCREMENT NOT NULL PRIMARY KEY,
 \`obligationKey\` varchar(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 \`payload\` text NULL,
 \`conflictDigest\` varchar(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 \`envelope\` text NULL,
 \`submissionState\` varchar(20) NOT NULL DEFAULT 'never_submitted',
 \`updatedAt\` timestamp(3) NOT NULL,
 \`status\` varchar(16) NOT NULL DEFAULT 'pending',
 \`attempts\` int NOT NULL DEFAULT 0,
 \`nextAttemptAt\` timestamp(3) NOT NULL,
 \`leaseOwner\` varchar(64) NULL,
 \`leaseUntil\` timestamp(3) NULL,
 \`firstAttemptAt\` timestamp(3) NULL,
 \`acceptedAt\` timestamp(3) NULL,
 \`providerMessageId\` varchar(255) NULL,
 \`lastError\` varchar(255) NULL,
 \`resolution\` varchar(200) NULL,
 \`resolvedAt\` timestamp(3) NULL,
 \`createdAt\` timestamp(3) NOT NULL,
 UNIQUE INDEX \`billing_review_obligation_unique\` (\`obligationKey\`),
 INDEX \`billing_review_due_idx\` (\`status\`, \`nextAttemptAt\`, \`id\`)
) ENGINE=InnoDB;`;

/** Statements of a repository migration script: comment lines dropped, split on statement-ending semicolons. */
function sqlStatements(script: string): string[] {
  return script
    .split("\n")
    .filter(line => !line.trimStart().startsWith("--"))
    .join("\n")
    .split(/;\s*(?:\n|$)/)
    .map(statement => statement.trim())
    .filter(Boolean);
}

/**
 * Runs one fixed script statement on the isolated connection through MySQL's own prepared-statement
 * path: the text is bound as a parameter (never spliced into the statement) and executed as-is.
 */
async function runStatement(connection: mysql.PoolConnection, statement: string) {
  await connection.query("SET @migration_statement = ?", [statement]);
  await connection.query("PREPARE migration_statement FROM @migration_statement");
  try {
    await connection.query("EXECUTE migration_statement");
  } finally {
    await connection.query("DEALLOCATE PREPARE migration_statement");
  }
}

afterEach(() => vi.unstubAllEnvs());

describe("0187 event key literal", () => {
  it("pins the migration's hand-built event-key literal byte-for-byte against billingReviewKey", () => {
    vi.stubEnv("BILLING_ENV", "live");
    vi.stubEnv("CHARGEBEE_LIVE_SITE", "skipwait");
    expect(migration0187Sql).toContain(`SHA2(CONCAT('${BILLING_REVIEW_0187_EVENT_KEY_PREFIX}',`);
    expect(BILLING_REVIEW_0187_EVENT_KEY_PREFIX).toBe('["billing-review-v1","chargebee","live","skipwait","event","');
    const handBuilt = createHash("sha256").update(`${BILLING_REVIEW_0187_EVENT_KEY_PREFIX}${DUPLICATE_EVENT_ID}"]`).digest("hex");
    expect(handBuilt).toBe(billingReviewKey({ reason: "unsupported_plan", eventId: DUPLICATE_EVENT_ID }));
  });
});

// Explicit opt-in isolated fixture only. Never reads production application environment.
const isolatedUrl = process.env.D067_ISOLATED_MYSQL_URL;
it.runIf(!!isolatedUrl)("applies 0187 to the duplicate event pair and the summary reads tombstoned 1, survivingOnEventKey 1, candidatesRemaining 0, duplicateLiveEventIds 0", async () => {
  const url = isolatedUrl;
  if (!url || !url.includes("127.0.0.1:34879")) throw new Error("Only isolated fixture allowed");
  const target = new URL(url);
  if (target.hostname !== "127.0.0.1" || target.port !== "34879" || (target.pathname && target.pathname !== "/" && !/^\/d067_worker_[a-zA-Z0-9_]+$/.test(target.pathname))) throw new Error("Explicit isolated worker database required");
  const database = `d067_worker_${randomBytes(8).toString("hex")}`;
  const admin = await mysql.createConnection(url);
  await admin.query("CREATE DATABASE ??", [database]);
  target.pathname = database;
  const pool = mysql.createPool({ uri: target.toString(), connectionLimit: 2, timezone: "Z" });
  const db = drizzle(pool);
  vi.stubEnv("BILLING_ENV", "live");
  vi.stubEnv("CHARGEBEE_LIVE_SITE", "skipwait");
  try {
    const connection = await pool.getConnection();
    try {
      for (const statement of sqlStatements(SETUP_SQL)) await runStatement(connection, statement);
      const payload = JSON.stringify({ version: 1, classification: "unsupported", trigger: "subscription", evidence: { reason: "unsupported_plan", eventId: DUPLICATE_EVENT_ID } });
      const now = new Date("2026-12-24T00:00:00.000Z");
      const activityLogKey = createHash("sha256").update("backfill:unmatched-invoice:216412").digest("hex");
      const eventKey = billingReviewKey({ reason: "unsupported_plan", eventId: DUPLICATE_EVENT_ID });
      await db.insert(billingReviewOutbox).values([
        { obligationKey: activityLogKey, conflictDigest: "a".repeat(64), payload, status: "pending", submissionState: "never_submitted", attempts: 0, nextAttemptAt: now, updatedAt: now, createdAt: now },
        { obligationKey: eventKey, conflictDigest: "b".repeat(64), payload, status: "pending", submissionState: "never_submitted", attempts: 0, nextAttemptAt: now, updatedAt: now, createdAt: now },
      ]);
      expect(await listBillingReview0187Summary(db)).toEqual({ tombstoned: 0, survivingOnEventKey: 1, candidatesRemaining: 1, duplicateLiveEventIds: 1, tombstonedEventIds: [] });
      for (const statement of sqlStatements(migration0187Sql)) await runStatement(connection, statement);
      const migrated = await listBillingReview0187Summary(db);
      expect(migrated).toEqual({ tombstoned: 1, survivingOnEventKey: 1, candidatesRemaining: 0, duplicateLiveEventIds: 0, tombstonedEventIds: [DUPLICATE_EVENT_ID] });
      const rows = await db.select({ id: billingReviewOutbox.id, obligationKey: billingReviewOutbox.obligationKey, status: billingReviewOutbox.status, resolution: billingReviewOutbox.resolution }).from(billingReviewOutbox).orderBy(billingReviewOutbox.id);
      expect(rows).toHaveLength(2);
      const tombstonedRow = rows.find(row => row.status === "resolved");
      expect(tombstonedRow?.obligationKey).toBe(createHash("sha256").update(`superseded:${tombstonedRow?.id}`).digest("hex"));
      expect(String(tombstonedRow?.resolution)).toContain(`this row duplicated event ${DUPLICATE_EVENT_ID}`);
      expect(rows.find(row => row.id !== tombstonedRow?.id)?.obligationKey).toBe(eventKey);
      for (const statement of sqlStatements(migration0187Sql)) await runStatement(connection, statement);
      const reRun = await listBillingReview0187Summary(db);
      expect(reRun).toEqual(migrated);
      expect((await db.select({ value: count() }).from(billingReviewOutbox))[0]?.value).toBe(2);
    } finally {
      connection.release();
    }
  } finally {
    await pool.end(); await admin.end();
    // Preserve the isolated database as evidence, never delete a caller's fixture.
  }
}, 30000);
