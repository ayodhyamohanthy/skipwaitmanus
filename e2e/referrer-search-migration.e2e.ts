import { expect, test } from "playwright/test";
import { REFERRER_SEARCH_ENABLED, referrerSearchProfileSchema } from "../shared/referrerSearch";
import { at, card, expires, insertInterest, isolatedDatabase, migration, operation, profile, seed, snapshot, tables } from "./referrer-search-migration.fixture";

test("migration keeps the released switch on and applies twice without changing identities or populated receipts", async () => {
  expect(REFERRER_SEARCH_ENABLED).toBe(true);
  expect(referrerSearchProfileSchema.parse(profile)).toEqual(profile);
  await isolatedDatabase(async db => {
    const before = await snapshot(db);
    await db.query(migration());
    const empty = await snapshot(db);
    for (const table of tables) expect(empty[table]?.rows).toEqual([]);
    for (const [table, rows] of Object.entries(before)) expect(empty[table]).toEqual(rows);
    await seed(db);
    const populated = await snapshot(db);
    expect(populated.referrerSearchConsents?.rows[0]).toMatchObject({ createdAt: at });
    expect(populated.referrerSearchInterests?.rows[0]).toMatchObject({ expiresAt: expires, liveSeekerPersonId: 1 });
    await db.query("SET SESSION group_concat_max_len=4; SET SESSION time_zone='+05:30'");
    await db.query(migration());
    expect(await snapshot(db)).toEqual(populated);
  });
});

test("active pair, canonical replay and request uniqueness survive closure and retries", async () => {
  await isolatedDatabase(async db => {
    await db.query(migration()); await seed(db);
    const next = "00000000-0000-4000-8000-000000000021";
    await expect(insertInterest(db, { ref: next, op: next })).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
    await db.execute("UPDATE referrerSearchInterests SET state='declined',closedAt=?,decisionOperationId=?,decisionDigest=?", [at, operation, "c".repeat(64)]);
    await expect(insertInterest(db, { ref: next })).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
    await insertInterest(db, { ref: next, op: next });
    await db.execute("UPDATE referrerSearchInterests SET state='accepted',closedAt=?,referralRequestId=1,decisionOperationId=?,decisionDigest=? WHERE interestRef=?", [at, next, "d".repeat(64), next]);
    await expect(insertInterest(db, { ref: "00000000-0000-4000-8000-000000000022", op: "00000000-0000-4000-8000-000000000022", state: "accepted", request: 1, closed: at, decision: operation, digest: "e".repeat(64) })).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
  });
});

test("consent, profile, daily cap, state, lifetime and opaque-reference checks reject malformed storage", async () => {
  await isolatedDatabase(async db => {
    await db.query(migration()); await seed(db);
    const queries: Array<[string, (string | number | null)[]]> = [
      ["UPDATE referrerSearchConsents SET consent=2", []],
      ["UPDATE referrerSearchConsents SET consent=0", []],
      ["UPDATE referrerSearchConsents SET profileJson=?", [JSON.stringify({ ...profile, email: "private@example.com" })]],
      ["UPDATE referrerSearchConsents SET profileJson=?", [JSON.stringify({ ...profile, yearsExperience: -1 })]],
      ["UPDATE referrerSearchConsents SET operationId=?", [operation + " "]],
      ["UPDATE referrerSearchConsents SET payloadDigest=?", ["a".repeat(64) + " "]],
      ["UPDATE referrerSearchDailyCounts SET sentCount=6", []],
      ["UPDATE referrerSearchInterests SET state='accepted'", []],
      ["UPDATE referrerSearchInterests SET state='expired',closedAt=?", [at]],
      ["UPDATE referrerSearchInterests SET expiresAt=?", [at]],
      ["UPDATE referrerSearchInterests SET jobJson=?", [JSON.stringify({ kind: "catalog", catalogJobId: -1 })]],
      ["UPDATE referrerSearchCardGrants SET expiresAt=?", ["2026-12-09 11:00:00.124"]],
      ["UPDATE referrerSearchInterests SET seekerPersonId=3", []],
    ];
    const before = await snapshot(db);
    for (const [sql, values] of queries) await expect(db.execute(sql, values), sql).rejects.toThrow();
    expect(await snapshot(db)).toEqual(before);
    await db.execute("INSERT INTO referrerSearchConsents (id,canonicalPersonId,actorUserId,operationId,payloadDigest,policyVersion,consent,profileJson,createdAt) VALUES (2,1,1,?,?,'referrer-search-v1',0,NULL,?)", ["00000000-0000-4000-8000-000000000031", "f".repeat(64), at]);
  });
});


test("restrictive foreign keys preserve canonical identity and card ownership", async () => {
  await isolatedDatabase(async db => {
    await db.query(migration()); await seed(db);
    for (const sql of ["DELETE FROM canonicalPeople WHERE id=1", "DELETE FROM canonicalPeople WHERE id=2", "DELETE FROM users WHERE id=1", "DELETE FROM companies WHERE id=2", "DELETE FROM referrerSearchConsents WHERE id=1", `DELETE FROM referrerSearchCardGrants WHERE cardRef='${card}'`]) await expect(db.query(sql)).rejects.toMatchObject({ code: "ER_ROW_IS_REFERENCED_2" });
    await expect(db.query("INSERT INTO referrerSearchExclusions VALUES (1,99)")).rejects.toMatchObject({ code: "ER_NO_REFERENCED_ROW_2" });
    await expect(db.query("INSERT INTO referrerSearchExclusions VALUES (1,3)")).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
  });
});

for (const table of tables) test(`preflight rejects incompatible ${table} before creating any missing target`, async () => {
  await isolatedDatabase(async db => {
    await db.query(`CREATE TABLE \`${table}\` (id INT PRIMARY KEY, preserved INT NOT NULL) ENGINE=InnoDB`);
    await db.query(`INSERT INTO \`${table}\` VALUES (1,77)`);
    const before = await snapshot(db);
    await expect(db.query(migration())).rejects.toThrow();
    expect(await snapshot(db)).toEqual(before);
  });
});

test("compatible partial installation resumes and refuses weakened checks or disabled integrity", async () => {
  await isolatedDatabase(async db => {
    await db.query(migration()); await seed(db);
    await db.query("DROP TABLE referrerSearchInterests");
    await db.query(migration());
    expect((await snapshot(db)).referrerSearchConsents?.rows).toHaveLength(1);
    await db.query("ALTER TABLE referrerSearchDailyCounts DROP CHECK rsearch_daily_count_ck");
    const drift = await snapshot(db);
    await expect(db.query(migration())).rejects.toThrow();
    expect(await snapshot(db)).toEqual(drift);
  });
  for (const setting of ["foreign_key_checks", "unique_checks"]) await isolatedDatabase(async db => {
    await db.query(`SET SESSION ${setting}=0`);
    const before = await snapshot(db);
    await expect(db.query(migration())).rejects.toThrow();
    expect(await snapshot(db)).toEqual(before);
  });
});
