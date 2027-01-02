// Real-MySQL proof for durable both-roles dismissal, canonical aliases, and fail-closed eligibility.
// The deliberately minimal tables below exist only in a random database on a validated loopback server.
import { randomUUID } from "node:crypto";
import { drizzle } from "drizzle-orm/mysql2";
import mysql, { type Pool, type RowDataPacket, type ResultSetHeader, type ConnectionOptions } from "mysql2/promise";
import { expect, test } from "playwright/test";
import { bothRolesPromptFor, drizzleBothRolesPromptStore } from "../server/bothRolesPrompt";
import { BOTH_ROLES_PROMPT_DISMISS_ACTION } from "../shared/bothRolesPrompt";

type Fixture = { readonly pool: Pool; readonly store: ReturnType<typeof drizzleBothRolesPromptStore>; readonly options: ConnectionOptions };
type PersonAccount = { readonly userId: number; readonly requestId: number };

function localOptions(): ConnectionOptions {
  const raw = process.env.E2E_DATABASE_URL;
  if (!raw) throw new Error("Set E2E_DATABASE_URL to a local MySQL URL for this proof");
  let url: URL;
  try { url = new URL(raw); } catch { throw new Error("E2E_DATABASE_URL must be a valid local MySQL URL"); }
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (!["localhost", "127.0.0.1", "::1"].includes(host)) throw new Error("Both-roles prompt proof refuses a non-loopback database");
  if (!url.username || !["mysql:", "mysql2:"].includes(url.protocol)) throw new Error("E2E_DATABASE_URL must identify a local MySQL server");
  return {
    host,
    port: Number(url.port || 3306),
    user: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password),
    multipleStatements: true,
  };
}

async function createFixtureTables(pool: Pool): Promise<void> {
  // These are intentionally isolated test fixtures, not migration or production schema definitions.
  const statements = [
    "CREATE TABLE canonicalPeople (id INT NOT NULL AUTO_INCREMENT PRIMARY KEY, suspended BOOLEAN NOT NULL DEFAULT FALSE, reviewReason VARCHAR(255) NULL) ENGINE=InnoDB",
    "CREATE TABLE users (id INT NOT NULL AUTO_INCREMENT PRIMARY KEY, openId VARCHAR(64) NOT NULL UNIQUE, canonicalPersonId INT NULL, suspended BOOLEAN NOT NULL DEFAULT FALSE, INDEX users_canonical_person_idx (canonicalPersonId)) ENGINE=InnoDB",
    "CREATE TABLE profiles (id INT NOT NULL AUTO_INCREMENT PRIMARY KEY, userId INT NOT NULL UNIQUE, workEmailDomain VARCHAR(255) NULL, workEmailVerifiedAt DATETIME(3) NULL, profileMarker VARCHAR(80) NOT NULL) ENGINE=InnoDB",
    "CREATE TABLE referralRequests (id INT NOT NULL AUTO_INCREMENT PRIMARY KEY, jobSeekerId INT NOT NULL, requestMarker VARCHAR(80) NOT NULL, INDEX referral_requests_seeker_idx (jobSeekerId)) ENGINE=InnoDB",
    "CREATE TABLE operationalActivityLogs (id INT NOT NULL AUTO_INCREMENT PRIMARY KEY, actorUserId INT NULL, action VARCHAR(100) NOT NULL, outcome VARCHAR(16) NOT NULL, resourceType VARCHAR(80) NULL, resourceId VARCHAR(120) NULL, companyDomain VARCHAR(255) NULL, activeKey VARCHAR(80) NULL, metadata TEXT NULL, createdAt TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3), INDEX operational_activity_action_idx (action), INDEX operational_activity_actor_idx (actorUserId), UNIQUE INDEX operational_activity_active_key_unique (activeKey)) ENGINE=InnoDB",
    "CREATE TABLE tokenBalances (userId INT NOT NULL PRIMARY KEY, balance INT NOT NULL, walletMarker VARCHAR(80) NOT NULL) ENGINE=InnoDB",
  ];
  for (const statement of statements) await pool.query(statement);
}

async function withDatabase(run: (fixture: Fixture) => Promise<void>): Promise<void> {
  const options = localOptions();
  const database = `sw_both_roles_${randomUUID().replaceAll("-", "")}`;
  const admin = await mysql.createConnection(options);
  let pool: Pool | undefined;
  let created = false;
  try {
    await admin.query(`CREATE DATABASE \`${database}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
    created = true;
    pool = mysql.createPool({ ...options, database, connectionLimit: 12 });
    await createFixtureTables(pool);
    await run({ pool, store: drizzleBothRolesPromptStore(drizzle(pool)), options: { ...options, database } });
  } finally {
    try { if (pool) await pool.end(); }
    finally {
      try { if (created) await admin.query(`DROP DATABASE \`${database}\``); }
      finally { await admin.end(); }
    }
  }
}

async function addPerson(pool: Pool, suspended = false): Promise<number> {
  const [result] = await pool.execute<ResultSetHeader>("INSERT INTO canonicalPeople (suspended) VALUES (?)", [suspended]);
  return result.insertId;
}

async function addAccount(pool: Pool, canonicalPersonId: number | null = null, suspended = false): Promise<number> {
  const [result] = await pool.execute<ResultSetHeader>("INSERT INTO users (openId, canonicalPersonId, suspended) VALUES (?, ?, ?)", [randomUUID(), canonicalPersonId, suspended]);
  const userId = result.insertId;
  await pool.execute("INSERT INTO profiles (userId, workEmailDomain, workEmailVerifiedAt, profileMarker) VALUES (?, NULL, NULL, ?)", [userId, `profile-${userId}`]);
  await pool.execute("INSERT INTO tokenBalances (userId, balance, walletMarker) VALUES (?, 17, ?)", [userId, `wallet-${userId}`]);
  return userId;
}

async function addRequest(pool: Pool, userId: number, marker = "first"): Promise<number> {
  const [result] = await pool.execute<ResultSetHeader>("INSERT INTO referralRequests (jobSeekerId, requestMarker) VALUES (?, ?)", [userId, marker]);
  return result.insertId;
}

async function personAccount(pool: Pool, personId: number | null = null, verifiedAt: string | null = null): Promise<PersonAccount> {
  const userId = await addAccount(pool, personId);
  if (verifiedAt) await pool.execute("UPDATE profiles SET workEmailDomain='company.example', workEmailVerifiedAt=? WHERE userId=?", [verifiedAt, userId]);
  return { userId, requestId: await addRequest(pool, userId) };
}

async function receiptCount(pool: Pool): Promise<number> {
  const [rows] = await pool.execute<RowDataPacket[]>("SELECT COUNT(*) AS count FROM operationalActivityLogs WHERE action=?", [BOTH_ROLES_PROMPT_DISMISS_ACTION]);
  return Number(rows[0]?.count ?? 0);
}

async function businessSnapshot(pool: Pool) {
  const [profiles] = await pool.query<RowDataPacket[]>("SELECT userId, workEmailDomain, CAST(workEmailVerifiedAt AS CHAR) AS verifiedAt, profileMarker FROM profiles ORDER BY userId");
  const [requests] = await pool.query<RowDataPacket[]>("SELECT id, jobSeekerId, requestMarker FROM referralRequests ORDER BY id");
  const [wallets] = await pool.query<RowDataPacket[]>("SELECT userId, balance, walletMarker FROM tokenBalances ORDER BY userId");
  return {
    profiles: profiles.map(row => ({ userId: Number(row.userId), workEmailDomain: row.workEmailDomain, verifiedAt: row.verifiedAt, marker: row.profileMarker })),
    requests: requests.map(row => ({ id: Number(row.id), userId: Number(row.jobSeekerId), marker: row.requestMarker })),
    wallets: wallets.map(row => ({ userId: Number(row.userId), balance: Number(row.balance), marker: row.walletMarker })),
  };
}

test.describe("both-roles prompt dismissal on isolated MySQL", () => {
  test("canonical aliases race to one receipt; GET suppression and response-loss retry preserve business data", async () => {
    await withDatabase(async ({ pool, store }) => {
      const personId = await addPerson(pool);
      const first = await personAccount(pool, personId);
      const aliasId = await addAccount(pool, personId);
      const before = await businessSnapshot(pool);

      const results = await Promise.all([
        store.dismiss({ userId: first.userId, requestId: first.requestId }),
        store.dismiss({ userId: aliasId, requestId: first.requestId }),
      ]);
      expect(results.filter(result => result === "recorded")).toHaveLength(1);
      expect(results.filter(result => result === "replayed")).toHaveLength(1);
      expect(await receiptCount(pool)).toBe(1);
      expect(await bothRolesPromptFor(store, { userId: first.userId, requestId: first.requestId })).toBe(false);
      expect(await store.dismiss({ userId: aliasId, requestId: first.requestId })).toBe("replayed");
      expect(await receiptCount(pool)).toBe(1);
      expect(await businessSnapshot(pool)).toEqual(before);
    });
  });

  test("a first request is refused when a second request already exists", async () => {
    await withDatabase(async ({ pool, store }) => {
      const account = await personAccount(pool);
      await addRequest(pool, account.userId, "second");
      const before = await businessSnapshot(pool);
      expect(await store.dismiss({ userId: account.userId, requestId: account.requestId })).toBe("not_eligible");
      expect(await receiptCount(pool)).toBe(0);
      expect(await businessSnapshot(pool)).toEqual(before);
    });
  });

  test("cross-user and missing requests create no receipt", async () => {
    await withDatabase(async ({ pool, store }) => {
      const owner = await personAccount(pool);
      const other = await personAccount(pool);
      const before = await businessSnapshot(pool);
      expect(await store.dismiss({ userId: owner.userId, requestId: other.requestId })).toBe("not_eligible");
      expect(await store.dismiss({ userId: owner.userId, requestId: other.requestId + 1000 })).toBe("not_eligible");
      expect(await bothRolesPromptFor(store, { userId: owner.userId, requestId: other.requestId })).toBe(false);
      expect(await receiptCount(pool)).toBe(0);
      expect(await businessSnapshot(pool)).toEqual(before);
    });
  });

  test("a verified work email suppresses the offer and rejects a fresh dismissal", async () => {
    await withDatabase(async ({ pool, store }) => {
      const personId = await addPerson(pool);
      const account = await personAccount(pool, personId);
      const aliasId = await addAccount(pool, personId);
      await pool.execute("UPDATE profiles SET workEmailDomain='company.example', workEmailVerifiedAt='2026-12-01 00:00:00.000' WHERE userId=?", [aliasId]);
      const before = await businessSnapshot(pool);
      expect(await bothRolesPromptFor(store, { userId: account.userId, requestId: account.requestId })).toBe(false);
      expect(await store.dismiss({ userId: account.userId, requestId: account.requestId })).toBe("not_eligible");
      expect(await receiptCount(pool)).toBe(0);
      expect(await businessSnapshot(pool)).toEqual(before);
    });
  });

  test("a dismissed null-person account stays suppressed after canonical identity adoption", async () => {
    await withDatabase(async ({ pool, store }) => {
      const account = await personAccount(pool);
      expect(await store.dismiss({ userId: account.userId, requestId: account.requestId })).toBe("recorded");
      const [beforeAdoption] = await pool.execute<RowDataPacket[]>("SELECT resourceId FROM operationalActivityLogs WHERE action=?", [BOTH_ROLES_PROMPT_DISMISS_ACTION]);
      expect(beforeAdoption[0]?.resourceId).toBe(`user:${account.userId}`);
      const personId = await addPerson(pool);
      await pool.execute("UPDATE users SET canonicalPersonId=? WHERE id=?", [personId, account.userId]);
      expect(await bothRolesPromptFor(store, { userId: account.userId, requestId: account.requestId })).toBe(false);
      expect(await store.dismiss({ userId: account.userId, requestId: account.requestId })).toBe("replayed");
      expect(await receiptCount(pool)).toBe(1);
    });
  });

  test("malformed matching receipts fail closed", async () => {
    await withDatabase(async ({ pool, store }) => {
      const personId = await addPerson(pool);
      const account = await personAccount(pool, personId);
      await pool.execute(
        "INSERT INTO operationalActivityLogs (actorUserId, action, outcome, resourceType, resourceId, metadata) VALUES (?, ?, 'success', 'both_roles_prompt', ?, '{}')",
        [account.userId, BOTH_ROLES_PROMPT_DISMISS_ACTION, `person:${personId}`],
      );
      await expect(bothRolesPromptFor(store, { userId: account.userId, requestId: account.requestId })).rejects.toThrow("Malformed both-role dismissal receipt");
      await expect(store.dismiss({ userId: account.userId, requestId: account.requestId })).rejects.toThrow("Malformed both-role dismissal receipt");
      expect(await receiptCount(pool)).toBe(1);
    });
  });

  test("suspended people or accounts cannot record a dismissal", async () => {
    await withDatabase(async ({ pool, store }) => {
      const suspendedPersonId = await addPerson(pool, true);
      const suspendedPerson = await personAccount(pool, suspendedPersonId);
      expect(await store.dismiss({ userId: suspendedPerson.userId, requestId: suspendedPerson.requestId })).toBe("not_eligible");

      const activePersonId = await addPerson(pool);
      const suspendedAccount = await personAccount(pool, activePersonId);
      await pool.execute("UPDATE users SET suspended=TRUE WHERE id=?", [suspendedAccount.userId]);
      expect(await store.dismiss({ userId: suspendedAccount.userId, requestId: suspendedAccount.requestId })).toBe("not_eligible");
      expect(await receiptCount(pool)).toBe(0);
    });
  });

  test("an identity change while waiting for the person lock aborts without a receipt", async () => {
    await withDatabase(async ({ pool, store, options }) => {
      const oldPersonId = await addPerson(pool);
      const newPersonId = await addPerson(pool);
      const account = await personAccount(pool, oldPersonId);
      const blocker = await mysql.createConnection(options);
      let pending: Promise<"recorded" | "replayed" | "not_eligible"> | undefined;
      try {
        await blocker.beginTransaction();
        await blocker.execute("UPDATE canonicalPeople SET suspended=suspended WHERE id=?", [oldPersonId]);
        pending = store.dismiss({ userId: account.userId, requestId: account.requestId });
        const observed = pending.catch(error => error);
        let waiting = false;
        const deadline = Date.now() + 5000;
        while (!waiting && Date.now() < deadline) {
          const [queries] = await pool.execute<RowDataPacket[]>(
            "SELECT COUNT(*) AS count FROM information_schema.PROCESSLIST WHERE DB=DATABASE() AND INFO LIKE '%canonicalPeople%'",
          );
          waiting = Number(queries[0]?.count ?? 0) > 0;
          if (!waiting) await new Promise(resolve => setTimeout(resolve, 25));
        }
        expect(waiting, "dismissal should be blocked on the old canonical-person lock").toBe(true);
        await blocker.execute("UPDATE users SET canonicalPersonId=? WHERE id=?", [newPersonId, account.userId]);
        await blocker.commit();
        await expect(observed).resolves.toMatchObject({ message: "Canonical identity changed during prompt dismissal" });
        expect(await receiptCount(pool)).toBe(0);
      } finally {
        await blocker.rollback().catch(() => undefined);
        if (pending) await pending.catch(() => "not_eligible");
        await blocker.end();
      }
    });
  });
});
