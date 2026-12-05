import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/mysql2";
import mysql, { type Pool, type RowDataPacket } from "mysql2/promise";
import { expect, test } from "playwright/test";
import { z } from "zod";
import { referralRequests, users } from "../drizzle/schema";
import { createRequestShareStore, RequestShareStoreError, type RequestShareStoreDependencies } from "../server/requestShareStore";
import { REQUEST_SHARE_TTL_MS, type RequestShareCreateResponse } from "../shared/requestSharing";

const migration = readFileSync(new URL("../drizzle/deploy/0134_request_sharing.sql", import.meta.url), "utf8");
const START = Date.parse("2026-12-05T12:34:56.123Z");
const publication = { companyName: "Fictional Company", status: "pending", visibility: "waiting", isPrivate: false,
  role: { source: "presentation", title: "Platform engineer" } } as const;
const readEligibility: NonNullable<RequestShareStoreDependencies["readEligibility"]> = async (tx, input) => {
  const rows = await tx.select({ id: referralRequests.id, ownerUserId: referralRequests.jobSeekerId,
    status: referralRequests.status, canonicalPersonId: users.canonicalPersonId }).from(referralRequests)
    .innerJoin(users, eq(users.id, referralRequests.jobSeekerId)).where(eq(referralRequests.id, input.requestId)).limit(1);
  const row = rows[0];
  if (!row || row.status !== "pending") return { state: "unavailable" };
  const canonicalPersonId = z.number().int().positive().parse(row.canonicalPersonId);
  return { state: "eligible", requestId: row.id, ownerUserId: row.ownerUserId, canonicalPersonId, companyId: 1,
    companyDomain: "fictional.invalid", companyDomains: ["fictional.invalid"], publication };
};

async function withDatabase(run: (fixture: {
  pool: Pool; store: ReturnType<typeof createRequestShareStore>; anotherStore: ReturnType<typeof createRequestShareStore>;
  clock: { now: number }; makeStore: (read?: NonNullable<RequestShareStoreDependencies["readEligibility"]>) => ReturnType<typeof createRequestShareStore>;
}) => Promise<void>) {
  const url = new URL(process.env.E2E_DATABASE_URL || "mysql://root:e2e@127.0.0.1:3306/skipwait");
  if (!["localhost", "127.0.0.1"].includes(url.hostname)) throw new Error("Sharing store proof refuses a non-local database");
  const options = { host: url.hostname, port: Number(url.port || 3306), user: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password), multipleStatements: true, timezone: "Z", connectTimeout: 5000 };
  const database = `sw_share_store_${randomUUID().replaceAll("-", "")}`;
  const admin = await mysql.createConnection(options);
  let pool: Pool | undefined;
  let created = false;
  try {
    await admin.query(`CREATE DATABASE \`${database}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci`);
    created = true;
    pool = mysql.createPool({ ...options, database, connectionLimit: 12 });
    await pool.query(`CREATE TABLE canonicalPeople (id INT NOT NULL PRIMARY KEY, suspended BOOLEAN NOT NULL DEFAULT 0, reviewReason VARCHAR(255) NULL) ENGINE=InnoDB;
      CREATE TABLE users (id INT NOT NULL PRIMARY KEY, canonicalPersonId INT NULL, suspended BOOLEAN NOT NULL DEFAULT 0) ENGINE=InnoDB;
      CREATE TABLE verifiedLoginAliases (id INT NOT NULL AUTO_INCREMENT PRIMARY KEY, canonicalPersonId INT NOT NULL, canonicalUserId INT NOT NULL) ENGINE=InnoDB;
      CREATE TABLE referralRequests (id INT NOT NULL PRIMARY KEY, jobSeekerId INT NOT NULL, status VARCHAR(32) NOT NULL DEFAULT 'pending', preserved INT NOT NULL DEFAULT 73) ENGINE=InnoDB;
      INSERT INTO canonicalPeople (id) VALUES (1),(2);
      INSERT INTO users (id,canonicalPersonId) VALUES (1,1),(2,1),(3,2),(4,NULL);
      INSERT INTO verifiedLoginAliases (canonicalPersonId,canonicalUserId) VALUES (1,1),(1,2),(2,3)`);
    for (let id = 1; id <= 8; id++) await pool.execute("INSERT INTO referralRequests (id,jobSeekerId) VALUES (?,?)", [id, id === 8 ? 3 : id % 2 ? 1 : 2]);
    await pool.query(migration);
    const clock = { now: START };
    const db = drizzle(pool);
    const makeStore = (read = readEligibility) => createRequestShareStore(db, { readEligibility: read, clock: () => new Date(clock.now) });
    await run({ pool, store: makeStore(), anotherStore: makeStore(), clock, makeStore });
    const [rows] = await pool.query<RowDataPacket[]>("SELECT COUNT(*) AS n FROM referralRequests WHERE preserved=73");
    expect(Number(rows[0]?.n)).toBe(8);
  } finally {
    try { if (pool) await pool.end(); }
    finally { try { if (created) await admin.query(`DROP DATABASE \`${database}\``); } finally { await admin.end(); } }
  }
}
const create = (requestId = 1, userId = 1, operationId = randomUUID()) => ({ requestId, userId, operationId });
function secret(response: RequestShareCreateResponse) {
  if (response.state !== "created") throw new Error("Expected a newly created generation");
  return response.url.slice("https://skipwait.me/request-share/".length);
}
async function snapshot(pool: Pool) {
  const [quota] = await pool.query<RowDataPacket[]>("SELECT canonicalPersonId,CAST(createdAt AS CHAR) AS createdAt FROM requestShareQuotas ORDER BY 1");
  const [links] = await pool.query<RowDataPacket[]>("SELECT id,requestId,canonicalPersonId,operationId,tokenHash,activeRequestKey,state,CAST(createdAt AS CHAR) AS createdAt,CAST(expiresAt AS CHAR) AS expiresAt,CAST(revokedAt AS CHAR) AS revokedAt FROM requestShareLinks ORDER BY id");
  return { quota: quota.map(row => ({ ...row })), links: links.map(row => ({ ...row })) };
}

test.describe("request sharing store with real MySQL and immutable 0134", () => {
  test("hash-only one-time create, alias replay, operation binding and unchanged public/metadata reads", async () => {
    await withDatabase(async ({ pool, store }) => {
      const input = create();
      const response = await store.create(input);
      const token = secret(response);
      expect(token).toMatch(/^[\w-]{43}$/);
      const before = await snapshot(pool);
      expect(before.links).toHaveLength(1);
      expect(before.links[0]).toMatchObject({ tokenHash: createHash("sha256").update(token).digest("hex"), activeRequestKey: "share:1" });
      expect(JSON.stringify(before)).not.toContain(token);
      expect(await store.create({ ...input, userId: 2 })).toEqual({ state: "already_created", expiresAt: response.expiresAt });
      await expect(store.create(create())).rejects.toMatchObject({ code: "link_active", status: 409 });
      await expect(store.create({ ...input, requestId: 2 })).rejects.toMatchObject({ code: "not_available", status: 404 });
      expect(await store.metadata({ userId: 2, requestId: 1 })).toEqual({ state: "active", expiresAt: response.expiresAt, canCreate: false });
      expect(await store.publicRead({ token })).toEqual({ shareId: before.links[0]?.id,
        publication: { state: "open", companyName: publication.companyName, roleTitle: publication.role.title } });
      expect(await snapshot(pool)).toEqual(before);
      await expect(store.metadata({ userId: 3, requestId: 1 })).rejects.toMatchObject({ code: "not_available" });
    });
  });

  test("twelve simultaneous identical operations return one URL and eleven metadata replays", async () => {
    await withDatabase(async ({ pool, store, anotherStore }) => {
      const input = create();
      const results = await Promise.all(Array.from({ length: 12 }, (_, i) => (i % 2 ? store : anotherStore).create({ ...input, userId: i % 2 + 1 })));
      expect(results.filter(result => result.state === "created")).toHaveLength(1);
      expect(results.filter(result => result.state === "already_created")).toHaveLength(11);
      expect((await snapshot(pool)).links).toHaveLength(1);
    });
  });

  test("twelve operations on one request use just one cap slot", async () => {
    await withDatabase(async ({ pool, store }) => {
      const results = await Promise.allSettled(Array.from({ length: 12 }, () => store.create(create())));
      expect(results.filter(result => result.status === "fulfilled")).toHaveLength(1);
      for (const result of results) if (result.status === "rejected") expect(result.reason).toMatchObject({ code: "link_active" });
      expect((await snapshot(pool)).links).toHaveLength(1);
    });
  });

  test("six requests across aliases and independent store instances admit only five generations", async () => {
    await withDatabase(async ({ pool, store, anotherStore }) => {
      const results = await Promise.allSettled(Array.from({ length: 6 }, (_, i) => (i % 2 ? store : anotherStore).create(create(i + 1, i % 2 + 1))));
      expect(results.filter(result => result.status === "fulfilled")).toHaveLength(5);
      for (const result of results) if (result.status === "rejected") expect(result.reason).toMatchObject({ code: "weekly_link_cap", status: 429,
        response: { error: "weekly_link_cap", nextSlotAt: new Date(START + REQUEST_SHARE_TTL_MS).toISOString() } });
      expect((await snapshot(pool)).links).toHaveLength(5);
      expect((await snapshot(pool)).quota).toHaveLength(1);
      expect((await store.create(create(8, 3))).state).toBe("created");
    });
  });

  test("revocation and rotations retain operation receipts and count all states until the exact cutoff", async () => {
    await withDatabase(async ({ pool, store, clock }) => {
      const original = create();
      const first = await store.create(original);
      expect(await store.revoke(original)).toEqual({ revoked: true });
      expect(await store.revoke(original)).toEqual({ revoked: false });
      await expect(store.create(original)).rejects.toMatchObject({ code: "not_shareable" });
      for (let n = 1; n < 5; n++) { clock.now = START + n; await store.create(create()); await store.revoke({ userId: 2, requestId: 1 }); }
      await expect(store.create(create())).rejects.toMatchObject({ code: "weekly_link_cap",
        response: { nextSlotAt: new Date(START + REQUEST_SHARE_TTL_MS).toISOString() } });
      clock.now = START + REQUEST_SHARE_TTL_MS - 1;
      await expect(store.create(create())).rejects.toMatchObject({ code: "weekly_link_cap" });
      clock.now++;
      expect((await store.create(create())).state).toBe("created");
      await expect(store.create(original)).rejects.toMatchObject({ code: "not_shareable" });
      expect(await store.publicRead({ token: secret(first) })).toBeNull();
      expect((await snapshot(pool)).links).toHaveLength(6);
    });
  });

  test("expiry is exclusive at the exact millisecond; reads do not clean up or remint expired operations", async () => {
    await withDatabase(async ({ pool, store, clock }) => {
      const input = create();
      const response = await store.create(input);
      clock.now += REQUEST_SHARE_TTL_MS - 1;
      expect(await store.publicRead({ token: secret(response) })).not.toBeNull();
      const before = await snapshot(pool);
      clock.now++;
      expect(await store.publicRead({ token: secret(response) })).toBeNull();
      expect(await store.metadata(input)).toEqual({ state: "expired", expiresAt: response.expiresAt, canCreate: true });
      await expect(store.create(input)).rejects.toMatchObject({ code: "not_shareable" });
      expect(await snapshot(pool)).toEqual(before);
      expect((await store.create(create())).state).toBe("created");
      const after = await snapshot(pool);
      expect(after.links.map(row => row.state)).toEqual(["expired", "active"]);
    });
  });

  test("closed/private publication can still be revoked; failed viewer checks never become anonymous reads", async () => {
    await withDatabase(async ({ pool, store, makeStore }) => {
      const response = await store.create(create());
      const token = secret(response);
      const denying = makeStore(async () => ({ state: "unavailable" }));
      expect(await denying.publicRead({ token })).toBeNull();
      expect(await denying.metadata({ userId: 1, requestId: 1 })).toMatchObject({ canCreate: false });
      const failing = makeStore(async (_tx, input) => {
        if (input.mode === "public" && input.viewerUserId !== undefined) throw new Error("SELECT private token canary");
        return readEligibility(_tx, input);
      });
      expect(await failing.publicRead({ token })).not.toBeNull();
      await expect(failing.publicRead({ token, viewerUserId: 3 })).rejects.toMatchObject({ code: "temporarily_unavailable", status: 503 });
      await pool.execute("UPDATE referralRequests SET status='closed' WHERE id=?", [1]);
      expect(await store.publicRead({ token })).toBeNull();
      expect(await denying.revoke({ userId: 2, requestId: 1 })).toEqual({ revoked: true });
      expect(await store.publicRead({ token })).toBeNull();
    });
  });

  test("missing identity, alias conflict, review and suspension fail closed without quota receipts", async () => {
    await withDatabase(async ({ pool, store }) => {
      await expect(store.create(create(1, 4))).rejects.toMatchObject({ code: "temporarily_unavailable" });
      await pool.execute("UPDATE canonicalPeople SET reviewReason=? WHERE id=1", ["operator review"]);
      await expect(store.create(create())).rejects.toMatchObject({ code: "temporarily_unavailable" });
      await pool.execute("UPDATE canonicalPeople SET reviewReason=NULL WHERE id=1");
      await pool.execute("UPDATE users SET suspended=1 WHERE id=2");
      await expect(store.create(create())).rejects.toMatchObject({ code: "not_available" });
      await pool.execute("UPDATE users SET suspended=0 WHERE id=2");
      await pool.execute("UPDATE verifiedLoginAliases SET canonicalPersonId=2 WHERE canonicalUserId=1");
      await expect(store.create(create())).rejects.toMatchObject({ code: "temporarily_unavailable" });
      expect(await snapshot(pool)).toEqual({ quota: [], links: [] });
    });
  });

  test("a canonical ownership change cannot transfer an existing link, metadata or cap", async () => {
    await withDatabase(async ({ pool, store }) => {
      const response = await store.create(create());
      await pool.execute("UPDATE referralRequests SET jobSeekerId=3 WHERE id=1");
      expect(await store.publicRead({ token: secret(response) })).toBeNull();
      for (const userId of [1, 3]) {
        await expect(store.metadata({ userId, requestId: 1 })).rejects.toMatchObject({ code: "not_available" });
        await expect(store.revoke({ userId, requestId: 1 })).rejects.toMatchObject({ code: "not_available" });
        await expect(store.create(create(1, userId))).rejects.toMatchObject({ code: "not_available" });
      }
      expect((await snapshot(pool)).quota).toHaveLength(1);
    });
  });

  for (const [table, event] of [["requestShareQuotas", "INSERT"], ["requestShareQuotas", "UPDATE"], ["requestShareLinks", "INSERT"], ["requestShareLinks", "UPDATE"]] as const) {
    test(`failure at ${table} ${event} rolls back every share/quota write and sanitizes errors`, async () => {
      await withDatabase(async ({ pool, store, clock }) => {
        if (event === "UPDATE") { await store.create(create()); clock.now += REQUEST_SHARE_TTL_MS; }
        const before = await snapshot(pool);
        await pool.query(`CREATE TRIGGER share_injected BEFORE ${event} ON \`${table}\` FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='private SQL token canary'`);
        const input = create(event === "UPDATE" && table === "requestShareQuotas" ? 2 : 1);
        const error = await store.create(input).catch((caught: Error) => caught);
        expect(error).toBeInstanceOf(RequestShareStoreError);
        expect(error).toMatchObject({ code: "temporarily_unavailable", status: 503 });
        expect(String(error) + JSON.stringify(error)).not.toMatch(/private|SQL|token|canary/);
        expect(await snapshot(pool)).toEqual(before);
        await pool.query("DROP TRIGGER share_injected");
        expect((await store.create(input)).state).toBe("created");
      });
    });
  }

  test("a failed insert after expiring a generation rolls expiry back; failed revoke also leaves it active", async () => {
    await withDatabase(async ({ pool, store, clock }) => {
      await store.create(create());
      const before = await snapshot(pool);
      clock.now += REQUEST_SHARE_TTL_MS;
      await pool.query("CREATE TRIGGER share_insert_fail BEFORE INSERT ON requestShareLinks FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='injected'");
      await expect(store.create(create())).rejects.toMatchObject({ code: "temporarily_unavailable" });
      expect(await snapshot(pool)).toEqual(before);
      await pool.query("DROP TRIGGER share_insert_fail");
      clock.now = START + 1;
      await pool.query("CREATE TRIGGER share_revoke_fail BEFORE UPDATE ON requestShareLinks FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='injected'");
      await expect(store.revoke({ userId: 1, requestId: 1 })).rejects.toMatchObject({ code: "temporarily_unavailable" });
      expect(await snapshot(pool)).toEqual(before);
      await pool.query("DROP TRIGGER share_revoke_fail");
      expect(await store.revoke({ userId: 1, requestId: 1 })).toEqual({ revoked: true });
    });
  });
});
