// Actual MySQL factory + immutable 0133, collected by the existing MySQL 8 CI.
// No browser/server fixture, alternate state machine, or missing-database skip.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { drizzle } from "drizzle-orm/mysql2";
import mysql, { type Pool, type RowDataPacket } from "mysql2/promise";
import { expect, test } from "playwright/test";
import type { getDb } from "../server/db";
import { serializeCompanySeoSnapshot, type CompanySeoSnapshotInput } from "../server/companySeoSnapshot";
import { createMysqlCompanySeoStore, CompanySeoStoreUnavailableError, type CompanySeoStore } from "../server/companySeoStore";

const migration = readFileSync(new URL("../drizzle/deploy/0133_company_seo_snapshots.sql", import.meta.url), "utf8");
const NOW = Date.parse("2026-12-03T12:00:00.123Z"), DOMAIN = "fictional-seo.com", AGE = 6 * 60 * 60_000;
const iso = (time: number) => new Date(time).toISOString();
type Fixture = { pool: Pool; store: CompanySeoStore; restart: () => CompanySeoStore };
interface CounterRow extends RowDataPacket { refreshGeneration: string; generation: string | null }

async function withDatabase(run: (fixture: Fixture) => Promise<void>): Promise<void> {
  const url = new URL(process.env.E2E_DATABASE_URL || "mysql://root:e2e@127.0.0.1:3306/skipwait");
  if (url.protocol !== "mysql:" || !["localhost", "127.0.0.1"].includes(url.hostname))
    throw new Error("Company SEO store proof refuses a non-local MySQL database");
  const options = { host: url.hostname, port: Number(url.port || 3306), user: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password), multipleStatements: true, timezone: "Z" };
  const database = `sw_seo_store_${randomUUID().replaceAll("-", "")}`;
  const admin = await mysql.createConnection(options);
  let pool: Pool | undefined, created = false;
  try {
    await admin.query(`CREATE DATABASE \`${database}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
    created = true;
    pool = mysql.createPool({ ...options, database, connectionLimit: 12 });
    await pool.query("CREATE TABLE companies (id INT NOT NULL PRIMARY KEY, name VARCHAR(160) NOT NULL, preserved INT NOT NULL) ENGINE=InnoDB");
    await pool.query("INSERT INTO companies VALUES (1,'Fictional SEO company',73),(2,'Unchanged control company',91)");
    const [before] = await pool.query<RowDataPacket[]>("SELECT * FROM companies ORDER BY id");
    await pool.query(migration);
    const connectionPool = pool;
    const getDatabase: typeof getDb = async () => drizzle(connectionPool.pool);
    const restart = () => createMysqlCompanySeoStore(getDatabase);
    await run({ pool, store: restart(), restart });
    const [after] = await pool.query<RowDataPacket[]>("SELECT * FROM companies ORDER BY id");
    expect(after, "both referenced control rows remain unchanged").toEqual(before);
  } finally {
    try { if (pool) await pool.end(); }
    finally { try { if (created) await admin.query(`DROP DATABASE \`${database}\``); } finally { await admin.end(); } }
  }
}

function payload(nowMs = NOW, domain = DOMAIN, title = "Platform engineer"): CompanySeoSnapshotInput {
  return {
    version: 1, state: "ready", identity: { kind: "worldwide", domain }, canonicalPath: `/companies/${domain}`,
    name: "Fictional SEO company", officialWebsite: `https://${domain}/careers`,
    jobs: [{ id: "public-role-1", sourceKey: "careers", title, locations: ["Remote"], level: 4,
      jobFunction: "Engineering", publishedAt: null, applyUrl: `https://${domain}/careers/role-1` }],
    sources: [{ key: "careers", provider: "greenhouse", boardUrl: `https://${domain}/careers`, checkedAt: iso(nowMs) }],
    checkedAt: iso(nowMs), total: 1, truncated: false, generatedAt: iso(nowMs), validUntil: iso(nowMs + AGE),
  };
}
// Discovery validates the real fixtures before any missing MySQL can mask them.
const fixtureDomains = [DOMAIN, "a-reserved-seo.com", "b-expired-seo.com", "c-corrupt-seo.com", "d-0-seo.com", "d-seo.com", "d0-seo.com"];
for (const domain of fixtureDomains) {
  for (const offset of [-AGE, 0, AGE + 1]) serializeCompanySeoSnapshot(payload(NOW + offset, domain), NOW + offset);
}
console.info(`Company SEO fixtures: ${fixtureDomains.length * 3} production serializer validations passed before database access`);
function publication(generation: string, nowMs = NOW, domain = DOMAIN, title = "Platform engineer") {
  return { domain, generation, companyId: null, payload: payload(nowMs, domain, title), nowMs };
}
async function rows(pool: Pool) {
  return (await pool.query<CounterRow[]>(`SELECT domain,companyId,schemaVersion,
    CAST(refreshGeneration AS CHAR) AS refreshGeneration,CAST(generation AS CHAR) AS generation,
    payload,digest,checkedAt,expiresAt,generatedAt,contentLastmod,updatedAt FROM companySeoSnapshots ORDER BY domain COLLATE ascii_bin`))[0];
}
async function unavailable<T>(operation: Promise<T>) {
  await expect(operation).rejects.toBeInstanceOf(CompanySeoStoreUnavailableError);
  await expect(operation).rejects.toMatchObject({ name: "CompanySeoStoreUnavailableError", message: "Company SEO storage unavailable" });
}
const failUpdate = (pool: Pool) => pool.query("CREATE TRIGGER seo_fail_update BEFORE UPDATE ON companySeoSnapshots FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='injected private-driver-sentinel'");

test.describe("company SEO production store on MySQL 8 with 0133", () => {
  test("independent connections reserve unique exact committed tokens concurrently", async () => {
    await withDatabase(async ({ pool, restart, store }) => {
      const tokens = await Promise.all(Array.from({ length: 8 }, () => restart().reserveRefresh(DOMAIN, NOW)));
      expect(tokens.sort()).toEqual(["1", "2", "3", "4", "5", "6", "7", "8"]);
      expect(await rows(pool)).toEqual([expect.objectContaining({ domain: DOMAIN, refreshGeneration: "8", generation: null, payload: null })]);
      expect(await store.readByDomain(DOMAIN, NOW)).toEqual({ status: "reserved", refreshGeneration: "8" });
      expect(await store.listCurrent(null, 10, NOW)).toEqual({ snapshots: [], nextCursor: null });
    });
  });

  test("the newer reservation wins when the older source read completes last", async () => {
    await withDatabase(async ({ pool, store, restart }) => {
      const old = await store.reserveRefresh(DOMAIN, NOW), newerStore = restart();
      const fresh = await newerStore.reserveRefresh(DOMAIN, NOW + 1);
      expect(await newerStore.upsertSuccessful(publication(fresh, NOW + 2))).toBe("published");
      const before = await rows(pool);
      expect(await store.upsertSuccessful(publication(old, NOW + 3, DOMAIN, "Old role"))).toBe("stale");
      expect(await rows(pool)).toEqual(before);
      expect(await store.readByDomain(DOMAIN, NOW + 3)).toMatchObject({ status: "current", snapshot: {
        generation: fresh, refreshGeneration: fresh, payload: serializeCompanySeoSnapshot(payload(NOW + 2), NOW + 2).payload,
      } });
    });
  });

  test("exact-generation replay and changed-content conflict issue no mutation", async () => {
    await withDatabase(async ({ pool, store }) => {
      const generation = await store.reserveRefresh(DOMAIN, NOW), input = publication(generation);
      expect(await store.upsertSuccessful(input)).toBe("published");
      const before = await rows(pool);
      await failUpdate(pool); // Even an identical SQL UPDATE would fail this proof.
      expect(await store.upsertSuccessful(input)).toBe("replay");
      expect(await store.upsertSuccessful(publication(generation, NOW + 1))).toBe("replay");
      expect(await store.upsertSuccessful(publication(generation, NOW + 1, DOMAIN, "Changed role"))).toBe("conflict");
      expect(await rows(pool)).toEqual(before);
    });
  });

  test("a failed initial reservation rolls back its inserted row and retries the same operation", async () => {
    await withDatabase(async ({ pool, store }) => {
      await failUpdate(pool);
      await unavailable(store.reserveRefresh(DOMAIN, NOW));
      expect(await rows(pool)).toEqual([]);
      expect(await store.readByDomain(DOMAIN, NOW)).toEqual({ status: "missing" });
      await pool.query("DROP TRIGGER seo_fail_update");
      expect(await store.reserveRefresh(DOMAIN, NOW)).toBe("1");
      expect(await store.readByDomain(DOMAIN, NOW)).toEqual({ status: "reserved", refreshGeneration: "1" });
    });
  });

  test("a failed publication retains the entire successful tuple and retries the reserved token", async () => {
    await withDatabase(async ({ pool, store }) => {
      const first = await store.reserveRefresh(DOMAIN, NOW);
      expect(await store.upsertSuccessful(publication(first))).toBe("published");
      const generation = await store.reserveRefresh(DOMAIN, NOW + 1);
      const input = publication(generation, NOW + 2, DOMAIN, "Replacement role"), before = await rows(pool);
      await failUpdate(pool);
      await unavailable(store.upsertSuccessful(input));
      expect(await rows(pool)).toEqual(before);
      expect(await store.readByDomain(DOMAIN, NOW + 2)).toMatchObject({ status: "current", snapshot: { generation: first, refreshGeneration: generation } });
      await pool.query("DROP TRIGGER seo_fail_update");
      expect(await store.upsertSuccessful(input)).toBe("published");
      const committed = await rows(pool);
      expect(await store.upsertSuccessful(input)).toBe("replay");
      expect(await rows(pool)).toEqual(committed);
    });
  });

  test("new factory instances retain reservations, successful evidence and millisecond UTC times", async () => {
    await withDatabase(async ({ store, restart }) => {
      expect(await store.readByDomain(DOMAIN, NOW)).toEqual({ status: "missing" });
      const generation = await store.reserveRefresh(DOMAIN, NOW);
      expect(await restart().readByDomain(DOMAIN, NOW)).toEqual({ status: "reserved", refreshGeneration: generation });
      expect(await restart().upsertSuccessful(publication(generation))).toBe("published");
      const expected = { domain: DOMAIN, companyId: null, generation, refreshGeneration: generation,
        payload: serializeCompanySeoSnapshot(payload(), NOW).payload, contentLastmod: iso(NOW) };
      expect(await restart().readByDomain(DOMAIN, NOW)).toEqual({ status: "current", snapshot: expected });
      expect(await restart().listCurrent(null, 10, NOW)).toEqual({ snapshots: [expected], nextCursor: null });
    });
  });

  test("both BIGINT counters stay exact beyond 2^53 in locked, single and keyset reads", async () => {
    await withDatabase(async ({ pool, store }) => {
      await store.reserveRefresh(DOMAIN, NOW);
      await pool.execute("UPDATE companySeoSnapshots SET refreshGeneration=? WHERE domain=?", ["9007199254740992", DOMAIN]);
      expect(await store.readByDomain(DOMAIN, NOW)).toEqual({ status: "reserved", refreshGeneration: "9007199254740992" });
      const generation = await store.reserveRefresh(DOMAIN, NOW);
      expect(generation).toBe("9007199254740993");
      expect(await store.upsertSuccessful(publication(generation))).toBe("published");
      const next = await store.reserveRefresh(DOMAIN, NOW + 1);
      expect(next).toBe("9007199254740994");
      expect(await store.readByDomain(DOMAIN, NOW + 1)).toMatchObject({ status: "current", snapshot: { generation, refreshGeneration: next } });
      expect((await store.listCurrent(null, 10, NOW + 1)).snapshots).toMatchObject([{ generation, refreshGeneration: next }]);
      expect(await store.upsertSuccessful(publication(next, NOW + 1))).toBe("published");
      expect(await store.upsertSuccessful(publication(next, NOW + 1))).toBe("replay");
      expect(await rows(pool)).toMatchObject([{ generation: next, refreshGeneration: next }]);
    });
  });

  test("the maximum unsigned-64 token publishes exactly and overflow refuses without mutation", async () => {
    await withDatabase(async ({ pool, store }) => {
      await store.reserveRefresh(DOMAIN, NOW);
      await pool.execute("UPDATE companySeoSnapshots SET refreshGeneration=? WHERE domain=?", ["18446744073709551614", DOMAIN]);
      const generation = await store.reserveRefresh(DOMAIN, NOW);
      expect(generation).toBe("18446744073709551615");
      expect(await store.upsertSuccessful(publication(generation))).toBe("published");
      expect(await store.readByDomain(DOMAIN, NOW)).toMatchObject({ status: "current", snapshot: { generation, refreshGeneration: generation } });
      expect((await store.listCurrent(null, 10, NOW)).snapshots).toMatchObject([{ generation, refreshGeneration: generation }]);
      const before = await rows(pool);
      await unavailable(store.reserveRefresh(DOMAIN, NOW + 1));
      expect(await rows(pool)).toEqual(before);
    });
  });

  test("evidence expires at the exact six-hour boundary without mutating retained rows", async () => {
    await withDatabase(async ({ pool, store }) => {
      const generation = await store.reserveRefresh(DOMAIN, NOW);
      expect(await store.upsertSuccessful(publication(generation))).toBe("published");
      const before = await rows(pool);
      expect((await store.readByDomain(DOMAIN, NOW + AGE - 1)).status).toBe("current");
      expect((await store.listCurrent(null, 10, NOW + AGE - 1)).snapshots).toHaveLength(1);
      // COMPANY-seo-stale-copy: an expired read hands the snapshot back, so a caller can serve the copy it has,
      // marked, instead of answering as if the company had never been described. The row itself is unchanged.
      const expired = await store.readByDomain(DOMAIN, NOW + AGE);
      expect(expired.status).toBe("expired");
      expect(expired.status === "expired" && expired.snapshot.payload.identity.domain).toBe(DOMAIN);
      expect(await store.listCurrent(null, 10, NOW + AGE)).toEqual({ snapshots: [], nextCursor: null });
      expect(await rows(pool)).toEqual(before);
    });
  });

  test("a corrupt JSON payload is withheld and refuses reservation and publication without repair", async () => {
    await withDatabase(async ({ pool, store }) => {
      const generation = await store.reserveRefresh(DOMAIN, NOW);
      await store.upsertSuccessful(publication(generation));
      await pool.execute("UPDATE companySeoSnapshots SET payload=JSON_SET(payload,'$.privateCanary','private-sentinel') WHERE domain=?", [DOMAIN]);
      const before = await rows(pool);
      expect(await store.readByDomain(DOMAIN, NOW)).toEqual({ status: "corrupt" });
      expect(await store.readByDomain(DOMAIN, NOW + AGE)).toEqual({ status: "corrupt" });
      expect(await store.listCurrent(null, 10, NOW)).toEqual({ snapshots: [], nextCursor: null });
      await unavailable(store.reserveRefresh(DOMAIN, NOW));
      await unavailable(store.upsertSuccessful(publication(generation)));
      expect(await rows(pool)).toEqual(before);
    });
  });

  for (const lastmod of ["original", "null"]) {
    test(`same-content generations preserve ${lastmod} lastmod; changed content advances it`, async () => {
      await withDatabase(async ({ pool, store }) => {
        const generation = await store.reserveRefresh(DOMAIN, NOW);
        await store.upsertSuccessful(publication(generation));
        if (lastmod === "null") await pool.execute("UPDATE companySeoSnapshots SET contentLastmod=NULL WHERE domain=?", [DOMAIN]);
        const next = await store.reserveRefresh(DOMAIN, NOW + AGE);
        expect(await store.upsertSuccessful(publication(next, NOW + AGE))).toBe("published");
        const same = await store.readByDomain(DOMAIN, NOW + AGE);
        expect(same).toMatchObject({ status: "current", snapshot: { generation: next,
          contentLastmod: lastmod === "null" ? null : iso(NOW), payload: { digest: serializeCompanySeoSnapshot(payload(), NOW).digest } } });
        const changed = await store.reserveRefresh(DOMAIN, NOW + AGE + 1);
        expect(await store.upsertSuccessful(publication(changed, NOW + AGE + 1, DOMAIN, "New role"))).toBe("published");
        expect(await store.readByDomain(DOMAIN, NOW + AGE + 1)).toMatchObject({ status: "current", snapshot: {
          generation: changed, contentLastmod: iso(NOW + AGE + 1),
          payload: { digest: serializeCompanySeoSnapshot(payload(NOW + AGE + 1, DOMAIN, "New role"), NOW + AGE + 1).digest },
        } });
      });
    });
  }

  test("binary keyset pages continue past reserved, expired and corrupt rows to a terminal empty page", async () => {
    await withDatabase(async ({ pool, store }) => {
      await store.reserveRefresh("a-reserved-seo.com", NOW);
      for (const domain of ["d0-seo.com", "c-corrupt-seo.com", "d-seo.com", "b-expired-seo.com", "d-0-seo.com"]) {
        const time = domain === "b-expired-seo.com" ? NOW - AGE : NOW;
        const generation = await store.reserveRefresh(domain, time);
        expect(await store.upsertSuccessful(publication(generation, time, domain))).toBe("published");
      }
      await pool.execute("UPDATE companySeoSnapshots SET digest=? WHERE domain='c-corrupt-seo.com'", ["0".repeat(64)]);
      const before = await rows(pool), first = await store.listCurrent(null, 2, NOW);
      expect(first).toEqual({ snapshots: [], nextCursor: "b-expired-seo.com" });
      const second = await store.listCurrent(first.nextCursor, 2, NOW);
      expect(second.snapshots.map(row => row.domain)).toEqual(["d-0-seo.com"]);
      expect(second.nextCursor).toBe("d-0-seo.com");
      const third = await store.listCurrent(second.nextCursor, 2, NOW);
      expect(third.snapshots.map(row => row.domain)).toEqual(["d-seo.com", "d0-seo.com"]);
      expect(third.nextCursor).toBe("d0-seo.com");
      expect(await store.listCurrent(third.nextCursor, 2, NOW)).toEqual({ snapshots: [], nextCursor: null });
      expect(await rows(pool)).toEqual(before);
    });
  });
});
