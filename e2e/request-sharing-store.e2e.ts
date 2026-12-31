import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { drizzle } from "drizzle-orm/mysql2";
import mysql, { type Pool, type RowDataPacket } from "mysql2/promise";
import { expect, test } from "playwright/test";
import { createRequestShareStore, RequestShareStoreError, type RequestShareDb } from "../server/requestShareStore";
import { REQUEST_SHARE_TTL_MS, type RequestShareCreateResponse } from "../shared/requestSharing";

const migrations = () => [
  readFileSync(new URL("../drizzle/deploy/0134_request_sharing.sql", import.meta.url), "utf8"),
  readFileSync(new URL("../drizzle/deploy/0160_request_share_publications.sql", import.meta.url), "utf8"),
];
const BASE = Date.parse("2026-12-05T12:34:56.123Z");
const BASE_DB = "2026-12-05 12:34:56.123";
const DDL = `
CREATE TABLE canonicalPeople (id INT NOT NULL PRIMARY KEY, suspended BOOLEAN NOT NULL DEFAULT 0,
  reviewReason VARCHAR(255) NULL, normalizedVerifiedEmail VARCHAR(320) NULL) ENGINE=InnoDB;
CREATE TABLE users (id INT NOT NULL PRIMARY KEY, canonicalPersonId INT NULL, suspended BOOLEAN NOT NULL DEFAULT 0,
  email VARCHAR(320) NULL) ENGINE=InnoDB;
CREATE TABLE verifiedLoginAliases (id INT NOT NULL AUTO_INCREMENT PRIMARY KEY, canonicalPersonId INT NOT NULL,
  canonicalUserId INT NOT NULL, normalizedVerifiedEmail VARCHAR(320) NULL) ENGINE=InnoDB;
CREATE TABLE companies (id INT NOT NULL PRIMARY KEY, name VARCHAR(160) NOT NULL,
  status ENUM('listed','hidden') NOT NULL DEFAULT 'listed') ENGINE=InnoDB;
CREATE TABLE companyDomains (id INT NOT NULL AUTO_INCREMENT PRIMARY KEY, companyId INT NOT NULL,
  domain VARCHAR(255) NOT NULL, UNIQUE KEY company_domains_domain_unique (domain)) ENGINE=InnoDB;
CREATE TABLE jobs (id INT NOT NULL PRIMARY KEY, company VARCHAR(160) NOT NULL, title VARCHAR(180) NOT NULL,
  description TEXT NOT NULL, referralRoleTitle VARCHAR(180) NULL, isPrivateReferral BOOLEAN NOT NULL DEFAULT 0,
  targetRoleUrl VARCHAR(2048) NULL) ENGINE=InnoDB;
CREATE TABLE referralRequests (id INT NOT NULL PRIMARY KEY, jobId INT NOT NULL, jobSeekerId INT NOT NULL,
  status VARCHAR(32) NOT NULL DEFAULT 'pending', waitingForCoverage BOOLEAN NOT NULL DEFAULT 0,
  coverageHeldAt DATETIME(3) NULL, createdAt DATETIME(3) NOT NULL, referrerId INT NULL,
  firstLookReferrerId INT NULL, firstLookUntil DATETIME(3) NULL, askRulesVersion VARCHAR(64) NULL,
  idempotencyKey VARCHAR(64) NULL) ENGINE=InnoDB;
CREATE TABLE profiles (id INT NOT NULL AUTO_INCREMENT PRIMARY KEY, userId INT NOT NULL,
  accountType VARCHAR(32) NULL, workEmailDomain VARCHAR(255) NULL, workEmailVerifiedAt DATETIME(3) NULL,
  workEmailBouncedAt DATETIME(3) NULL) ENGINE=InnoDB;
CREATE TABLE userBlocks (id INT NOT NULL AUTO_INCREMENT PRIMARY KEY, blockerUserId INT NOT NULL, blockedUserId INT NOT NULL) ENGINE=InnoDB;
CREATE TABLE referralTransitionEvents (id INT NOT NULL AUTO_INCREMENT PRIMARY KEY, referralRequestId INT NOT NULL,
  action VARCHAR(40) NOT NULL) ENGINE=InnoDB;
CREATE TABLE referralRequestPasses (id INT NOT NULL AUTO_INCREMENT PRIMARY KEY, referralRequestId INT NOT NULL,
  referrerId INT NOT NULL) ENGINE=InnoDB;
INSERT INTO canonicalPeople (id) VALUES (10),(20),(21),(30),(40);
INSERT INTO users (id,canonicalPersonId,email) VALUES (1,10,'seeker@example.test'),(2,10,'alias@example.test'),
  (3,20,'referrer@example.test'),(6,21,'second@example.test'),(4,30,'beta@example.test'),(5,40,'other@example.test');
INSERT INTO verifiedLoginAliases (canonicalPersonId,canonicalUserId) VALUES (10,1),(10,2),(20,3),(21,6),(30,4),(40,5);
INSERT INTO profiles (userId,accountType,workEmailDomain,workEmailVerifiedAt) VALUES
  (3,'referrer','acme.example','2026-11-01 00:00:00.000'),(6,'referrer','acme.example','2026-11-01 00:00:00.000'),
  (4,'referrer','beta.example','2026-11-01 00:00:00.000');
INSERT INTO companies (id,name,status) VALUES (71,'Acme','listed'),(72,'Beta','listed');
INSERT INTO companyDomains (companyId,domain) VALUES (71,'acme.example'),(71,'acme-alt.example'),(72,'beta.example');
`;

const jobsSeed = (): string => {
  const rows: string[] = [];
  for (let id = 101; id <= 106; id += 1) {
    rows.push(`( ${id},'acme.example','Private target','Private referral request routed from a Target Role URL.','Platform engineer',1,'https://private.example/job')`);
  }
  rows.push(`(107,'beta.example','Private target','Private referral request routed from a Target Role URL.','Platform engineer',1,'https://private.example/job')`);
  rows.push(`(201,'acme.example','Staff Engineer','Private referral request routed from a Target Role URL.','Staff Engineer',1,'https://boards.example.test/catalog/1')`);
  rows.push(`(202,'acme.example','Platform Engineer','Private referral request routed from a Target Role URL.','Platform Engineer',1,'https://private.example/opportunity')`);
  rows.push(`(203,'acme.example','Product Designer','Private referral request routed from a Target Role URL.','Product Designer',1,'https://private.example/url')`);
  rows.push(`(204,'acme.example','Open referral request','Private referral request to this company, with no specific job selected.','Open referral request',1,NULL)`);
  rows.push(`(205,'acme.example','Staff Engineer','Public job', 'Staff Engineer',0,NULL)`);
  rows.push(`(206,'acme.example','Staff Engineer','Private referral request routed from a Target Role URL.','Staff Engineer',0,'https://private.example/job')`);
  rows.push(`(207,'acme.example','Staff Engineer','Private referral request routed from a Target Role URL.','Staff Engineer',1,'https://private.example/job')`);
  return `INSERT INTO jobs (id,company,title,description,referralRoleTitle,isPrivateReferral,targetRoleUrl) VALUES ${rows.join(",")};`;
};
const requestsSeed = (): string => {
  const rows: string[] = [];
  for (let id = 1; id <= 6; id += 1) {
    rows.push(`(${id},${100 + id},1,'pending',0,NULL,'${BASE_DB}',NULL,NULL,NULL,NULL,'native-request-${id}')`);
  }
  rows.push(`(7,107,5,'pending',0,NULL,'${BASE_DB}',NULL,NULL,NULL,NULL,'native-request-7')`);
  for (const id of [201, 202, 203, 204, 206]) {
    rows.push(`(${id},${id},1,'pending',0,NULL,'${BASE_DB}',NULL,NULL,NULL,NULL,'native-request-${id}')`);
  }
  for (const id of [205, 207]) {
    rows.push(`(${id},${id},1,'pending',0,NULL,'${BASE_DB}',NULL,NULL,NULL,NULL,NULL)`);
  }
  return `INSERT INTO referralRequests (id,jobId,jobSeekerId,status,waitingForCoverage,coverageHeldAt,createdAt,referrerId,firstLookReferrerId,firstLookUntil,askRulesVersion,idempotencyKey) VALUES ${rows.join(",")};`;
};

type Fixture = {
  pool: Pool; db: RequestShareDb; clock: { now: number };
  store: ReturnType<typeof createRequestShareStore>; anotherStore: ReturnType<typeof createRequestShareStore>;
  makeStore: (clock: { now: number }) => ReturnType<typeof createRequestShareStore>;
};
async function withDatabase(run: (fixture: Fixture) => Promise<void>) {
  const url = new URL(process.env.E2E_DATABASE_URL || "mysql://root:e2e@127.0.0.1:3306/skipwait");
  if (!["localhost", "127.0.0.1"].includes(url.hostname)) throw new Error("Sharing store proof refuses a non-local database");
  const options = { host: url.hostname, port: Number(url.port || 3306), user: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password), multipleStatements: true, timezone: "Z" as const, connectTimeout: 5000,
    supportBigNumbers: true, bigNumberStrings: false };
  const database = `sw_share_store_${randomUUID().replaceAll("-", "")}`;
  const admin = await mysql.createConnection(options);
  let pool: Pool | undefined;
  let created = false;
  try {
    await admin.query(`CREATE DATABASE \`${database}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci`);
    created = true;
    pool = mysql.createPool({ ...options, database, connectionLimit: 14 });
    await pool.query(DDL);
    await pool.query(jobsSeed());
    await pool.query(requestsSeed());
    for (const migration of migrations()) await pool.query(migration);
    const db = drizzle(pool) as unknown as RequestShareDb;
    const clock = { now: BASE };
    const makeStore = (source: { now: number }) => createRequestShareStore(db, { clock: () => new Date(source.now) });
    await run({ pool, db, clock, store: makeStore(clock), anotherStore: makeStore(clock), makeStore });
  } finally {
    try { if (pool) await pool.end(); }
    finally {
      try { if (created) await admin.query(`DROP DATABASE \`${database}\``); }
      finally { await admin.end(); }
    }
  }
}

async function previewAndCreate(store: Fixture["store"], requestId = 1, userId = 1, operationId = randomUUID()) {
  const preview = await store.preview({ userId, requestId });
  const created = await store.create({ userId, requestId, operationId, publicationDigest: preview.publicationDigest });
  return { preview, operationId, created };
}
function tokenOf(response: RequestShareCreateResponse) {
  if (response.state !== "created") throw new Error("Expected a newly created generation");
  return response.url.slice("https://skipwait.me/request-share/".length);
}
async function snapshot(pool: Pool) {
  const [quota] = await pool.query<RowDataPacket[]>(`SELECT canonicalPersonId,
    DATE_FORMAT(createdAt,'%Y-%m-%d %H:%i:%s.%f') AS createdAt FROM requestShareQuotas ORDER BY 1`);
  const [links] = await pool.query<RowDataPacket[]>(`SELECT id,requestId,canonicalPersonId,operationId,tokenHash,activeRequestKey,state,
    DATE_FORMAT(createdAt,'%Y-%m-%d %H:%i:%s.%f') AS createdAt, DATE_FORMAT(expiresAt,'%Y-%m-%d %H:%i:%s.%f') AS expiresAt,
    DATE_FORMAT(revokedAt,'%Y-%m-%d %H:%i:%s.%f') AS revokedAt FROM requestShareLinks ORDER BY id`);
  const [publications] = await pool.query<RowDataPacket[]>(`SELECT linkId,companyId,publicationDigest,
    DATE_FORMAT(createdAt,'%Y-%m-%d %H:%i:%s.%f') AS createdAt FROM requestSharePublications ORDER BY linkId`);
  return { quota: quota.map(row => ({ ...row })), links: links.map(row => ({ ...row })), publications: publications.map(row => ({ ...row })) };
}

test.describe("request sharing store with real MySQL and immutable 0134/0160", () => {
  test("real native-source matrix publishes only directory company and safe role", async () => {
    await withDatabase(async ({ pool, store }) => {
      const catalog = await store.preview({ userId: 1, requestId: 201 });
      expect(catalog).toMatchObject({ companyName: "Acme", roleTitle: "Staff Engineer" });
      expect(await store.preview({ userId: 1, requestId: 202 })).toMatchObject({ roleTitle: "Platform Engineer" });
      expect(await store.preview({ userId: 1, requestId: 203 })).toMatchObject({ roleTitle: "Product Designer" });
      expect(await store.preview({ userId: 1, requestId: 204 })).toMatchObject({ roleTitle: "an open role" });
      expect(catalog).toMatchObject({ text: "Anyone at Acme who can refer me for Staff Engineer? I'm on SkipWait." });
      for (const requestId of [205, 206, 207]) {
        await expect(store.preview({ userId: 1, requestId })).rejects.toMatchObject({ code: "not_shareable", status: 409 });
        expect(await store.metadata({ userId: 1, requestId })).toEqual({ state: "none", expiresAt: null, canCreate: false });
      }
      expect(await snapshot(pool)).toEqual({ quota: [], links: [], publications: [] });
    });
  });

  test("hash-only create, alias replay, digest binding and preview_changed without a cap slot", async () => {
    await withDatabase(async ({ pool, store }) => {
      const input = await previewAndCreate(store, 1, 1);
      const token = tokenOf(input.created);
      const before = await snapshot(pool);
      expect(before.links).toHaveLength(1);
      expect(before.publications).toHaveLength(1);
      expect(before.links[0]).toMatchObject({ tokenHash: createHash("sha256").update(token).digest("hex"),
        activeRequestKey: "share:1", state: "active", canonicalPersonId: 10, requestId: 1 });
      expect(before.publications[0]).toMatchObject({ companyId: 71, publicationDigest: input.preview.publicationDigest });
      expect(JSON.stringify(before)).not.toContain(token);
      expect(await store.create({ userId: 2, requestId: 1, operationId: input.operationId,
        publicationDigest: input.preview.publicationDigest }))
        .toEqual({ state: "already_created", expiresAt: input.created.expiresAt });
      expect(await store.metadata({ userId: 2, requestId: 1 })).toEqual({ state: "active",
        expiresAt: input.created.expiresAt, canCreate: false, publicationCurrent: true });
      expect(await store.publicRead({ token })).toMatchObject({ publication: { state: "open", companyName: "Acme", roleTitle: "Platform engineer" } });
      expect(await store.publicRead({ token, viewerUserId: 3 })).toMatchObject({ publication: { state: "open" } });
      await expect(store.create({ userId: 1, requestId: 1, operationId: input.operationId,
        publicationDigest: "a".repeat(64) })).rejects.toMatchObject({ code: "invalid_input", status: 400 });
      await expect(store.create({ userId: 1, requestId: 1, operationId: randomUUID(),
        publicationDigest: input.preview.publicationDigest })).rejects.toMatchObject({ code: "link_active", status: 409 });
      expect(await snapshot(pool)).toEqual(before);

      const stalePreview = await store.preview({ userId: 1, requestId: 2 });
      await pool.query("UPDATE jobs SET referralRoleTitle='Senior platform engineer' WHERE id=102");
      await expect(store.create({ userId: 1, requestId: 2, operationId: randomUUID(),
        publicationDigest: stalePreview.publicationDigest })).rejects.toMatchObject({ code: "preview_changed", status: 409 });
      expect(await snapshot(pool)).toEqual(before);
      // The failed preview_changed create used no cap slot: four more generations fill the weekly cap exactly.
      for (const requestId of [2, 3, 4, 5]) await previewAndCreate(store, requestId, requestId % 2 ? 1 : 2);
      expect((await snapshot(pool)).links).toHaveLength(5);
      const sixth = await store.preview({ userId: 1, requestId: 6 });
      await expect(store.create({ userId: 1, requestId: 6, operationId: randomUUID(),
        publicationDigest: sixth.publicationDigest })).rejects.toMatchObject({ code: "weekly_link_cap", status: 429,
        response: { nextSlotAt: new Date(BASE + REQUEST_SHARE_TTL_MS).toISOString() } });
    });
  });

  test("concurrent identical operations and concurrent operations on one request each create one active link", async () => {
    await withDatabase(async ({ pool, store, anotherStore }) => {
      const preview = await store.preview({ userId: 1, requestId: 1 });
      const operationId = randomUUID();
      const identical = await Promise.all(Array.from({ length: 12 }, (_, index) =>
        (index % 2 ? store : anotherStore).create({ userId: index % 2 ? 2 : 1, requestId: 1, operationId,
          publicationDigest: preview.publicationDigest })));
      expect(identical.filter(result => result.state === "created")).toHaveLength(1);
      expect(identical.filter(result => result.state === "already_created")).toHaveLength(11);
      await store.revoke({ userId: 1, requestId: 1 });
      await expect(store.create({ userId: 1, requestId: 1, operationId,
        publicationDigest: preview.publicationDigest })).rejects.toMatchObject({ code: "not_shareable", status: 409 });

      const operations = await Promise.allSettled(Array.from({ length: 12 }, () =>
        store.create({ userId: 1, requestId: 2, operationId: randomUUID(), publicationDigest: preview.publicationDigest })));
      expect(operations.filter(result => result.status === "fulfilled")).toHaveLength(1);
      for (const result of operations) {
        if (result.status === "rejected") expect(result.reason).toMatchObject({ code: "link_active", status: 409 });
      }
      expect((await snapshot(pool)).links).toHaveLength(2);
      expect((await snapshot(pool)).publications).toHaveLength(2);
    });
  });

  test("six requests across aliases admit five generations with an exact rolling window", async () => {
    await withDatabase(async ({ pool, store, anotherStore, clock }) => {
      const previews = await Promise.all(Array.from({ length: 6 }, (_, index) =>
        (index % 2 ? anotherStore : store).preview({ userId: index % 2 ? 2 : 1, requestId: index + 1 })));
      const results = await Promise.allSettled(Array.from({ length: 6 }, (_, index) =>
        (index % 2 ? anotherStore : store).create({ userId: index % 2 ? 2 : 1, requestId: index + 1,
          operationId: randomUUID(), publicationDigest: previews[index]?.publicationDigest ?? "a".repeat(64) })));
      expect(results.filter(result => result.status === "fulfilled")).toHaveLength(5);
      const failed = results.find(result => result.status === "rejected");
      expect(failed).toMatchObject({ status: "rejected", reason: { code: "weekly_link_cap", status: 429,
        response: { nextSlotAt: new Date(BASE + REQUEST_SHARE_TTL_MS).toISOString() } } });
      const failedIndex = results.findIndex(result => result.status === "rejected");
      const pendingRequest = failedIndex + 1;
      const pendingUser = failedIndex % 2 ? 2 : 1;
      expect(await snapshot(pool)).toMatchObject({ quota: [{ canonicalPersonId: 10 }] });
      expect((await snapshot(pool)).links).toHaveLength(5);
      // Another canonical person has a separate quota row and cap.
      expect((await previewAndCreate(store, 7, 5)).created.state).toBe("created");
      const pending = await store.preview({ userId: pendingUser, requestId: pendingRequest });
      clock.now = BASE + REQUEST_SHARE_TTL_MS - 1;
      await expect(store.create({ userId: pendingUser, requestId: pendingRequest, operationId: randomUUID(),
        publicationDigest: pending.publicationDigest })).rejects.toMatchObject({ code: "weekly_link_cap" });
      clock.now = BASE + REQUEST_SHARE_TTL_MS;
      expect((await store.create({ userId: pendingUser, requestId: pendingRequest, operationId: randomUUID(),
        publicationDigest: pending.publicationDigest })).state).toBe("created");
    });
  });

  test("revocation, expiry, rotations and lost-response recovery never resurrect an operation", async () => {
    await withDatabase(async ({ pool, store, clock }) => {
      const first = await previewAndCreate(store, 1, 1);
      const token = tokenOf(first.created);
      expect(await store.revoke({ userId: 1, requestId: 1 })).toEqual({ revoked: true });
      expect(await store.revoke({ userId: 1, requestId: 1 })).toEqual({ revoked: false });
      expect(await store.publicRead({ token })).toBeNull();
      expect(await store.metadata({ userId: 1, requestId: 1 }))
        .toEqual({ state: "revoked", expiresAt: first.created.expiresAt, canCreate: true });
      await expect(store.create({ userId: 1, requestId: 1, operationId: first.operationId,
        publicationDigest: first.preview.publicationDigest })).rejects.toMatchObject({ code: "not_shareable" });
      const replacement = await previewAndCreate(store, 1, 1);
      expect(replacement.created.state).toBe("created");
      const replacementToken = tokenOf(replacement.created);
      clock.now = Date.parse(replacement.created.expiresAt) - 1;
      expect(await store.publicRead({ token: replacementToken })).not.toBeNull();
      clock.now = Date.parse(replacement.created.expiresAt);
      expect(await store.publicRead({ token: replacementToken })).toBeNull();
      expect(await store.metadata({ userId: 1, requestId: 1 }))
        .toEqual({ state: "expired", expiresAt: replacement.created.expiresAt, canCreate: true });
      expect((await snapshot(pool)).links.map(row => row.state)).toEqual(["revoked", "active"]);
      expect((await snapshot(pool)).publications).toHaveLength(2);
    });
  });

  test("company rename, secondary-domain move and role change close public reads and mark publicationCurrent false", async () => {
    await withDatabase(async ({ pool, store }) => {
      const renamed = await previewAndCreate(store, 1, 1);
      await pool.query("UPDATE companies SET name='Acme Renamed' WHERE id=71");
      expect(await store.publicRead({ token: tokenOf(renamed.created) })).toBeNull();
      expect(await store.metadata({ userId: 1, requestId: 1 }))
        .toMatchObject({ state: "active", publicationCurrent: false });
      await pool.query("UPDATE companies SET name='Acme' WHERE id=71");

      const moved = await previewAndCreate(store, 2, 1);
      await pool.query("UPDATE companyDomains SET companyId=72 WHERE domain='acme.example'");
      expect(await store.publicRead({ token: tokenOf(moved.created) })).toBeNull();
      expect(await store.metadata({ userId: 1, requestId: 2 }))
        .toMatchObject({ state: "active", publicationCurrent: false });
      await pool.query("UPDATE companyDomains SET companyId=71 WHERE domain='acme.example'");

      const role = await previewAndCreate(store, 3, 1);
      await pool.query("UPDATE jobs SET referralRoleTitle='Senior platform engineer' WHERE id=103");
      expect(await store.publicRead({ token: tokenOf(role.created) })).toBeNull();
      expect(await store.metadata({ userId: 1, requestId: 3 }))
        .toMatchObject({ state: "active", publicationCurrent: false });
      // Revoke remains available for a link whose publication is no longer current.
      expect(await store.revoke({ userId: 1, requestId: 3 })).toEqual({ revoked: true });
    });
  });

  test("failures at each write roll back every share/quota/publication change and sanitize errors", async () => {
    await withDatabase(async ({ pool, store, clock }) => {
      const before = await snapshot(pool);
      await pool.query("CREATE TRIGGER share_fail BEFORE INSERT ON requestShareQuotas FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='private SQL token canary'");
      const error = await store.preview({ userId: 1, requestId: 1 }).then(preview => store.create({ userId: 1, requestId: 1,
        operationId: randomUUID(), publicationDigest: preview.publicationDigest })).catch((caught: Error) => caught);
      expect(error).toBeInstanceOf(RequestShareStoreError);
      expect(error).toMatchObject({ code: "temporarily_unavailable", status: 503 });
      expect(String(error) + JSON.stringify(error)).not.toMatch(/private|SQL|token|canary/i);
      expect(await snapshot(pool)).toEqual(before);
      await pool.query("DROP TRIGGER share_fail");

      await previewAndCreate(store, 1, 1);
      const oneLink = await snapshot(pool);
      await pool.query("CREATE TRIGGER share_fail BEFORE INSERT ON requestShareLinks FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='injected'");
      await expect((async () => { const preview = await store.preview({ userId: 1, requestId: 2 });
        return store.create({ userId: 1, requestId: 2, operationId: randomUUID(), publicationDigest: preview.publicationDigest }); })())
        .rejects.toMatchObject({ code: "temporarily_unavailable", status: 503 });
      expect(await snapshot(pool)).toEqual(oneLink);
      await pool.query("DROP TRIGGER share_fail");

      await pool.query("CREATE TRIGGER share_fail BEFORE INSERT ON requestSharePublications FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='injected'");
      await expect((async () => { const preview = await store.preview({ userId: 1, requestId: 2 });
        return store.create({ userId: 1, requestId: 2, operationId: randomUUID(), publicationDigest: preview.publicationDigest }); })())
        .rejects.toMatchObject({ code: "temporarily_unavailable", status: 503 });
      expect(await snapshot(pool)).toEqual(oneLink);
      await pool.query("DROP TRIGGER share_fail");
      expect((await previewAndCreate(store, 2, 1)).created.state).toBe("created");

      clock.now = BASE + REQUEST_SHARE_TTL_MS;
      const stale = await snapshot(pool);
      await pool.query("CREATE TRIGGER share_fail BEFORE INSERT ON requestShareLinks FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='injected'");
      await expect((async () => { const preview = await store.preview({ userId: 1, requestId: 1 });
        return store.create({ userId: 1, requestId: 1, operationId: randomUUID(), publicationDigest: preview.publicationDigest }); })())
        .rejects.toMatchObject({ code: "temporarily_unavailable", status: 503 });
      expect(await snapshot(pool)).toEqual(stale);
      await pool.query("DROP TRIGGER share_fail");
      expect((await store.create({ userId: 1, requestId: 1, operationId: randomUUID(),
        publicationDigest: (await store.preview({ userId: 1, requestId: 1 })).publicationDigest })).state).toBe("created");

      const active = await snapshot(pool);
      await pool.query("CREATE TRIGGER share_fail BEFORE UPDATE ON requestShareLinks FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='injected'");
      await expect(store.revoke({ userId: 1, requestId: 1 })).rejects.toMatchObject({ code: "temporarily_unavailable", status: 503 });
      expect(await snapshot(pool)).toEqual(active);
      await pool.query("DROP TRIGGER share_fail");
      expect(await store.revoke({ userId: 1, requestId: 1 })).toEqual({ revoked: true });
    });
  });

  test("ownership change, suspension, review and blocks fail closed without anonymous fallback", async () => {
    await withDatabase(async ({ pool, store }) => {
      const { created } = await previewAndCreate(store, 1, 1);
      const token = tokenOf(created);
      for (const call of [
        () => store.preview({ userId: 5, requestId: 1 }),
        () => store.metadata({ userId: 5, requestId: 1 }),
        () => store.revoke({ userId: 5, requestId: 1 }),
      ]) await expect(call()).rejects.toMatchObject({ code: "not_available", status: 404 });
      await pool.query("UPDATE referralRequests SET jobSeekerId=5 WHERE id=1");
      expect(await store.publicRead({ token })).toBeNull();
      for (const userId of [1, 5]) await expect(store.metadata({ userId, requestId: 1 })).rejects.toMatchObject({ code: "not_available" });

      const second = await previewAndCreate(store, 2, 1);
      const secondToken = tokenOf(second.created);
      await pool.query("INSERT INTO userBlocks (blockerUserId,blockedUserId) VALUES (1,3)");
      expect(await store.publicRead({ token: secondToken, viewerUserId: 3 })).toBeNull();
      expect(await store.publicRead({ token: secondToken })).not.toBeNull();
      await pool.query("DELETE FROM userBlocks");

      await pool.query("UPDATE canonicalPeople SET reviewReason='operator review' WHERE id=10");
      await expect(store.metadata({ userId: 1, requestId: 2 })).rejects.toMatchObject({ code: "temporarily_unavailable", status: 503 });
      await pool.query("UPDATE canonicalPeople SET reviewReason=NULL WHERE id=10");
      await pool.query("INSERT INTO profiles (userId,accountType,workEmailDomain,workEmailVerifiedAt) VALUES (1,'job_seeker','acme.example','2026-11-01 00:00:00.000')");
      const ownEmployer = await store.preview({ userId: 1, requestId: 3 }).catch((caught: Error) => caught);
      expect(ownEmployer).toMatchObject({ code: "not_shareable", status: 409 });
    });
  });

  test("resolve reports review, waiting, held, awaiting_reconfirm and not_available without side effects", async () => {
    await withDatabase(async ({ pool, store, clock }) => {
      const { created } = await previewAndCreate(store, 1, 1);
      const token = tokenOf(created);
      const before = await snapshot(pool);
      expect(await store.resolve({ token, viewerUserId: 3 }))
        .toMatchObject({ response: { state: "review", nextHref: "/queue?request=1" } });
      expect(await store.resolve({ token, viewerUserId: 4 })).toMatchObject({ response: { state: "not_available" } });
      expect(await store.resolve({ token, viewerUserId: 2 })).toMatchObject({ response: { state: "not_available" } });
      expect(await snapshot(pool)).toEqual(before);

      await pool.query("UPDATE referralRequests SET waitingForCoverage=1 WHERE id=1");
      expect(await store.resolve({ token, viewerUserId: 3 })).toMatchObject({ response: { state: "waiting" } });
      await pool.query("UPDATE referralRequests SET coverageHeldAt=? WHERE id=1", [new Date(BASE)]);
      expect(await store.resolve({ token, viewerUserId: 3 })).toMatchObject({ response: { state: "held" } });
      await pool.query("UPDATE referralRequests SET createdAt=? WHERE id=1", [new Date(BASE - 31 * 86_400_000)]);
      expect(await store.resolve({ token, viewerUserId: 3 })).toMatchObject({ response: { state: "awaiting_reconfirm" } });

      const second = await previewAndCreate(store, 2, 1);
      const secondToken = tokenOf(second.created);
      const afterSecond = await snapshot(pool);
      await pool.query("UPDATE referralRequests SET firstLookReferrerId=3, firstLookUntil=? WHERE id=2", [new Date(BASE + 86_400_000)]);
      expect(await store.resolve({ token: secondToken, viewerUserId: 6 })).toMatchObject({ response: { state: "waiting" } });
      expect(await store.resolve({ token: secondToken, viewerUserId: 3 })).toMatchObject({ response: { state: "review" } });
      await pool.query("INSERT INTO referralRequestPasses (referralRequestId,referrerId) VALUES (2,3)");
      expect(await store.resolve({ token: secondToken, viewerUserId: 3 })).toMatchObject({ response: { state: "waiting" } });
      await pool.query("UPDATE referralRequests SET referrerId=3 WHERE id=2");
      expect(await store.resolve({ token: secondToken, viewerUserId: 6 })).toMatchObject({ response: { state: "waiting" } });
      expect(await snapshot(pool)).toEqual(afterSecond);
    });
  });
});
