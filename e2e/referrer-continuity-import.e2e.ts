import { expect, test } from "playwright/test";
import { execFile } from "node:child_process";
import { mkdtemp, copyFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import type { Connection, RowDataPacket } from "mysql2/promise";
import { importVerifiedEmailOwners } from "../scripts/referrerContinuityOwnerImportDb";
import { createdAt, legacySnapshot, withDatabase } from "./referrerContinuitySchema.testkit";

const now = new Date("2026-12-01T00:00:00.123Z");
async function owners(db: Connection) {
  const [rows] = await db.query<RowDataPacket[]>("SELECT * FROM identityEmailOwners ORDER BY normalizedVerifiedEmail");
  return rows;
}

test("imports all equivalent verified evidence once, using the resolver's NFKC normalization", async () => {
  await withDatabase(async ({ db }) => {
    await db.query("DELETE FROM users WHERE id=4");
    await db.query("UPDATE verifiedLoginAliases SET normalizedVerifiedEmail=' ＥＭＰＬＯＹＥＥ@example.test　' WHERE id=3");
    const before = await legacySnapshot(db);
    const first = await importVerifiedEmailOwners(db, now);
    expect(first).toEqual({ status: "imported", candidateCount: 2, existingCount: 0, insertedCount: 2 });
    const persisted = await owners(db);
    expect(persisted.map(row => row.normalizedVerifiedEmail)).toEqual(["employee@example.test", "founder-fixture@example.test"]);
    expect(persisted.every(row => row.createdAt === createdAt)).toBe(true);
    expect(await importVerifiedEmailOwners(db, new Date(now.getTime() + 1000))).toEqual({
      status: "imported", candidateCount: 2, existingCount: 2, insertedCount: 0,
    });
    expect(await owners(db)).toEqual(persisted);
    expect(await legacySnapshot(db)).toEqual(before);
    // Restore only this test's deliberately changed legacy fixture before its preservation assertion.
    await db.query("UPDATE verifiedLoginAliases SET normalizedVerifiedEmail='employee@example.test' WHERE id=3");
    await db.query("INSERT INTO users SELECT 4,'fixture-same-person',2,NULL,NULL,'user',0,'2026-11-30','2026-11-30','2026-11-30','2026-11-30'");
  });
});

test("ambiguous canonical users refuse the entire import without leaking an address or changing rows", async () => {
  await withDatabase(async ({ db, original }) => {
    const result = await importVerifiedEmailOwners(db, now);
    expect(result.status).toBe("conflict");
    if (result.status !== "conflict") throw new Error("Expected conflict");
    expect(result.conflictCounts.ambiguousMultiUserCandidate).toBe(1);
    expect(JSON.stringify(result)).not.toMatch(/@|canonicalPersonId|canonicalUserId/);
    expect(await owners(db)).toEqual([]);
    expect(await legacySnapshot(db)).toEqual(original);
  });
});

test("revalidates competing aliases and pre-existing ownership before writing any claims", async () => {
  await withDatabase(async ({ db }) => {
    await db.query("DELETE FROM users WHERE id=4");
    await db.query("UPDATE verifiedLoginAliases SET normalizedVerifiedEmail='employee@example.test' WHERE id=1");
    expect((await importVerifiedEmailOwners(db, now)).status).toBe("conflict");
    expect(await owners(db)).toEqual([]);
    await db.query("UPDATE verifiedLoginAliases SET normalizedVerifiedEmail='founder-fixture@example.test' WHERE id=1");
    await db.execute("INSERT INTO identityEmailOwners VALUES ('employee@example.test',3,3,?)", [createdAt]);
    const before = await owners(db);
    expect((await importVerifiedEmailOwners(db, now)).status).toBe("conflict");
    expect(await owners(db)).toEqual(before);
    await db.query("INSERT INTO users SELECT 4,'fixture-same-person',2,NULL,NULL,'user',0,'2026-11-30','2026-11-30','2026-11-30','2026-11-30'");
  });
});

test("failed insertion rolls back earlier claims and releases the identity writer fence", async () => {
  await withDatabase(async ({ db, connect }) => {
    await db.query("DELETE FROM users WHERE id=4");
    await db.query(`CREATE TRIGGER reject_test_owner BEFORE INSERT ON identityEmailOwners FOR EACH ROW
      BEGIN IF NEW.canonicalPersonId=1 THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='fixture failure'; END IF; END`);
    await expect(importVerifiedEmailOwners(db, now)).rejects.toMatchObject({ code: "ER_SIGNAL_EXCEPTION" });
    expect(await owners(db)).toEqual([]);
    const other = await connect();
    try { await other.query("SET SESSION lock_wait_timeout=1"); await other.query("UPDATE users SET id=id WHERE id=2"); }
    finally { await other.end(); }
    await db.query("DROP TRIGGER reject_test_owner");
    expect((await importVerifiedEmailOwners(db, now)).status).toBe("imported");
    await db.query("INSERT INTO users SELECT 4,'fixture-same-person',2,NULL,NULL,'user',0,'2026-11-30','2026-11-30','2026-11-30','2026-11-30'");
  });
});

test("the fenced snapshot waits for legacy writers and sees their newly committed conflicting evidence", async () => {
  await withDatabase(async ({ db, connect }) => {
    await db.query("DELETE FROM users WHERE id=4");
    const writer = await connect(), importer = await connect();
    try {
      await writer.beginTransaction();
      await writer.query("UPDATE verifiedLoginAliases SET normalizedVerifiedEmail='employee@example.test' WHERE id=1");
      const [ids] = await importer.query<RowDataPacket[]>("SELECT CONNECTION_ID() AS id");
      const pending = importVerifiedEmailOwners(importer, now);
      await expect.poll(async () => {
        const [rows] = await db.execute<RowDataPacket[]>("SELECT STATE FROM information_schema.PROCESSLIST WHERE ID=?", [ids[0]?.id]);
        return rows.some(row => /lock/i.test(String(row.STATE)));
      }).toBe(true);
      await writer.commit();
      expect((await pending).status).toBe("conflict");
      expect(await owners(db)).toEqual([]);
      await db.query("UPDATE verifiedLoginAliases SET normalizedVerifiedEmail='founder-fixture@example.test' WHERE id=1");
    } finally { await writer.rollback(); await writer.end(); await importer.end(); }
    await db.query("INSERT INTO users SELECT 4,'fixture-same-person',2,NULL,NULL,'user',0,'2026-11-30','2026-11-30','2026-11-30','2026-11-30'");
  });
});


test("the actual migration runner withholds its checksum on conflict, then imports and replays once", async () => {
  await withDatabase(async ({ db }) => {
    const folder = await mkdtemp(join(tmpdir(), "continuity-runner-"));
    try {
      await copyFile(new URL("../drizzle/deploy/0129_referrer_continuity.sql", import.meta.url), join(folder, "0129_referrer_continuity.sql"));
      const [names] = await db.query<RowDataPacket[]>("SELECT DATABASE() AS name");
      const url = new URL(process.env.E2E_DATABASE_URL || "mysql://root:e2e@127.0.0.1:3306/skipwait");
      const env = { ...process.env, DEPLOY_MIGRATIONS_DIR: folder, DB_HOST: url.hostname,
        DB_PORT: url.port || "3306", DB_USER: decodeURIComponent(url.username), MYSQL_PWD: decodeURIComponent(url.password),
        DB_NAME: String(names[0]?.name), GITHUB_SHA: "fixture-ownership-import", GITHUB_STEP_SUMMARY: "" };
      const run = () => promisify(execFile)("bash", ["scripts/apply-deploy-migrations.sh"], { env, cwd: new URL("..", import.meta.url), timeout: 30000 });
      const refusal = await run().then(() => ({ code: 0, stdout: "", stderr: "" }),
        (error: { code: number; stdout: string; stderr: string }) => error);
      expect(refusal.code, `${refusal.stdout}\n${refusal.stderr}`).toBe(3);
      const [pending] = await db.query<RowDataPacket[]>("SELECT * FROM schemaDeployMigrations");
      expect(pending).toEqual([]);
      expect(await owners(db)).toEqual([]);
      await db.query("DELETE FROM users WHERE id=4");
      const applied = (await run()).stdout;
      expect(applied).toContain('"insertedCount":2');
      expect(applied).toContain("continuity receipt: 0129_referrer_continuity.sql sha256=");
      expect(applied).toContain("continuity schema: tables=3 retirement_columns=3");
      const [receipts] = await db.query<RowDataPacket[]>("SELECT filename,sha256,commitSha FROM schemaDeployMigrations");
      expect(receipts).toHaveLength(1);
      expect(receipts[0]).toMatchObject({ filename: "0129_referrer_continuity.sql", commitSha: "fixture-ownership-import" });
      expect(receipts[0]?.sha256).toMatch(/^[a-f0-9]{64}$/);
      const persisted = await owners(db);
      expect((await run()).stdout).toContain("migration gate passed: 0 applied");
      expect(await owners(db)).toEqual(persisted);
      await db.query("INSERT INTO users SELECT 4,'fixture-same-person',2,NULL,NULL,'user',0,'2026-11-30','2026-11-30','2026-11-30','2026-11-30'");
    } finally { await rm(folder, { recursive: true, force: true }); }
  });
});
