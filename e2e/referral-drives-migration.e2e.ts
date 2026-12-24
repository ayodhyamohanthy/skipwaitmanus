import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import mysql, { type Connection, type RowDataPacket } from "mysql2/promise";
import { expect, test } from "playwright/test";

const migration = () => readFileSync(new URL("../drizzle/deploy/0139_referral_drives.sql", import.meta.url), "utf8");
const createdAt = "2026-12-01 00:00:00.123";
const publishedAt = "2026-12-01 01:00:00.123";
const expiresAt = "2026-12-31 01:00:00.123";

async function isolatedDatabase(run: (db: Connection) => Promise<void>) {
  const url = new URL(process.env.E2E_DATABASE_URL || "mysql://root:e2e@127.0.0.1:3306/skipwait");
  if (!["localhost", "127.0.0.1"].includes(url.hostname)) throw new Error("Drive migration proof requires local MySQL");
  const options = { host: url.hostname, port: Number(url.port || 3306), user: decodeURIComponent(url.username), password: decodeURIComponent(url.password), multipleStatements: true, dateStrings: true };
  const database = `sw_drive_${randomUUID().replaceAll("-", "")}`;
  const admin = await mysql.createConnection(options);
  let db: Connection | undefined;
  let created = false;
  try {
    await admin.query(`CREATE DATABASE \`${database}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci`);
    created = true;
    db = await mysql.createConnection({ ...options, database });
    await db.query("SET SESSION sql_mode='STRICT_ALL_TABLES,NO_ENGINE_SUBSTITUTION'");
    await db.query("CREATE TABLE canonicalPeople (id INT NOT NULL PRIMARY KEY, preserved INT NOT NULL) ENGINE=InnoDB");
    await db.query("INSERT INTO canonicalPeople VALUES (1,11),(2,22)");
    await run(db);
  } finally {
    try { if (db) await db.end(); }
    finally {
      try { if (created) await admin.query(`DROP DATABASE \`${database}\``); }
      finally { await admin.end(); }
    }
  }
}

const driveTables = ["referralDrives", "referralDriveRoles", "referralDriveCoHosts"];
const firstSlug = "J7u_T5nW2pL9sH4bV6xQ8a";

async function snapshot(db: Connection, tables = driveTables) {
  const result: Record<string, RowDataPacket[]> = {};
  for (const table of ["canonicalPeople", ...tables]) {
    const [rows] = await db.query<RowDataPacket[]>("SELECT * FROM ?? ORDER BY 1", [table]);
    result[table] = rows;
  }
  return result;
}

function insertDrive(db: Connection, id: number, {
  slug = id === 1 ? firstSlug : `${firstSlug}_${id}`, creator = 1, operation = id,
  title = "Platform", attestation = 1, expiry = expiresAt,
} = {}) {
  const operationId = `00000000-0000-4000-8000-${String(operation).padStart(12, "0")}`;
  return db.execute(
    "INSERT INTO referralDrives (id,slug,canonicalPersonId,operationId,companyDomain,title,teamSummary,state,publishAttestation,createdAt,publishedAt,expiresAt,closedAt) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)",
    [id, slug, creator, operationId, "cedar-labs.com", title, "Summary", "active", attestation, createdAt, publishedAt, expiry, null],
  );
}

function insertRole(
  db: Connection, driveId: number, position: number, title = "Backend engineer",
  provenance: "career_portal_confirmed" | "employee_shared" = "career_portal_confirmed",
  roleUrl: string | null = "https://careers.cedar-labs.com/jobs/42",
) {
  return db.execute(
    "INSERT INTO referralDriveRoles (driveId,position,title,provenance,roleUrl) VALUES (?,?,?,?,?)",
    [driveId, position, title, provenance, roleUrl],
  );
}

function insertCoHost(db: Connection, driveId: number, personId: number) {
  return db.execute(
    "INSERT INTO referralDriveCoHosts (driveId,canonicalPersonId,verifiedDomain,joinedAt) VALUES (?,?,?,?)",
    [driveId, personId, "cedar-labs.com", publishedAt],
  );
}

test("drive migration applies twice, preserves rows and millisecond UTC timestamps", async () => {
  await isolatedDatabase(async db => {
    await db.query(migration());
    const initial = await snapshot(db);
    expect(initial.referralDrives).toEqual([]);
    expect(initial.referralDriveRoles).toEqual([]);
    expect(initial.referralDriveCoHosts).toEqual([]);
    expect(initial.canonicalPeople).toEqual([{ id: 1, preserved: 11 }, { id: 2, preserved: 22 }]);

    await insertDrive(db, 1, { title: "Équipe 東京" });
    await insertRole(db, 1, 1);
    await insertCoHost(db, 1, 2);

    const before = await snapshot(db);
    expect(before.referralDrives[0]).toMatchObject({ createdAt, publishedAt, expiresAt, closedAt: null });

    await db.query("SET SESSION time_zone='+05:30'");
    await db.query(migration());
    expect(await snapshot(db)).toEqual(before);
  });
});

test("drive checks enforce positive people, 30-day TTL, attestation, role bounds and HTTPS career links", async () => {
  await isolatedDatabase(async db => {
    await db.query(migration());
    await insertDrive(db, 1);
    const check = { code: "ER_CHECK_CONSTRAINT_VIOLATED" };
    // A matching parent isolates the positive-ID checks from the foreign keys.
    await db.query("INSERT INTO canonicalPeople VALUES (0,0)");
    await expect(insertDrive(db, 4, { creator: 0 })).rejects.toMatchObject(check);
    await expect(insertCoHost(db, 1, 0)).rejects.toMatchObject(check);
    await expect(insertDrive(db, 2, { attestation: 0 })).rejects.toMatchObject(check);
    await expect(insertDrive(db, 3, { expiry: "2026-12-08 01:00:00.123" })).rejects.toMatchObject(check);
    await expect(insertRole(db, 1, 0)).rejects.toMatchObject(check);
    await expect(insertRole(db, 1, 11, "Too many roles", "employee_shared", null)).rejects.toMatchObject(check);
    await expect(insertRole(db, 1, 1, "Missing URL", "career_portal_confirmed", null)).rejects.toMatchObject(check);
    await expect(insertRole(db, 1, 1, "HTTP", "career_portal_confirmed", "http://careers.cedar-labs.com/jobs/42")).rejects.toMatchObject(check);
    await insertRole(db, 1, 10, "Shared role", "employee_shared", null);
  });
});

test("a drive cannot have a closure time while active or close before publication", async () => {
  await isolatedDatabase(async db => {
    await db.query(migration());
    await insertDrive(db, 1);
    const check = { code: "ER_CHECK_CONSTRAINT_VIOLATED", sqlMessage: expect.stringContaining("referralDrives_state_ck") };
    await expect(db.execute("UPDATE referralDrives SET closedAt=? WHERE id=1", [publishedAt])).rejects.toMatchObject(check);
    const close = (at: string) => db.execute("UPDATE referralDrives SET state='closed', closedAt=? WHERE id=1", [at]);
    await expect(close(createdAt)).rejects.toMatchObject(check);
    await close(publishedAt);
    expect((await snapshot(db)).referralDrives[0]).toMatchObject({ state: "closed", closedAt: publishedAt });
  });
});

test("slugs are global, operations are per creator and roles and co-hosts are unique per drive", async () => {
  await isolatedDatabase(async db => {
    await db.query(migration());
    await db.query("INSERT INTO canonicalPeople VALUES (3,33)");
    const duplicate = { code: "ER_DUP_ENTRY" };
    await insertDrive(db, 1);
    await insertDrive(db, 2);
    await insertDrive(db, 3, { creator: 3, operation: 1 });
    await expect(insertDrive(db, 4, { creator: 3, slug: firstSlug })).rejects.toMatchObject(duplicate);
    await expect(insertDrive(db, 4, { operation: 1 })).rejects.toMatchObject(duplicate);

    await insertRole(db, 1, 1);
    await insertRole(db, 1, 2);
    await insertRole(db, 2, 1);
    await expect(insertRole(db, 1, 1, "Other role")).rejects.toMatchObject(duplicate);
    await insertCoHost(db, 1, 2);
    await insertCoHost(db, 1, 3);
    await insertCoHost(db, 2, 2);
    await expect(insertCoHost(db, 1, 2)).rejects.toMatchObject(duplicate);
  });
});

test("all four drive foreign keys reject missing parents and restrict deletion", async () => {
  await isolatedDatabase(async db => {
    await db.query(migration());
    const missing = { code: "ER_NO_REFERENCED_ROW_2" };
    await insertDrive(db, 1);
    await insertDrive(db, 2);
    await expect(insertDrive(db, 3, { creator: 99 })).rejects.toMatchObject(missing);
    await expect(insertRole(db, 99, 1)).rejects.toMatchObject(missing);
    await expect(insertCoHost(db, 99, 2)).rejects.toMatchObject(missing);
    await expect(insertCoHost(db, 2, 99)).rejects.toMatchObject(missing);

    // Each parent is referenced through only one of the four foreign keys.
    await insertRole(db, 1, 1);
    await insertCoHost(db, 2, 2);
    const referenced = { code: "ER_ROW_IS_REFERENCED_2" };
    for (const id of [1, 2]) {
      await expect(db.execute("DELETE FROM referralDrives WHERE id=?", [id])).rejects.toMatchObject(referenced);
      await expect(db.execute("DELETE FROM canonicalPeople WHERE id=?", [id])).rejects.toMatchObject(referenced);
    }
  });
});

for (const [existing, missing] of [
  ["referralDriveRoles", "referralDriveCoHosts"],
  ["referralDriveCoHosts", "referralDriveRoles"],
] as const) {
  test(`drive migration restores missing ${missing} and preserves every row on resume and replay`, async () => {
    await isolatedDatabase(async db => {
      // Use 0139's actual definitions; remove only the empty sibling in this scratch database.
      await db.query(migration());
      await insertDrive(db, 1);
      await insertDrive(db, 2);
      const populate = {
        referralDriveRoles: () => insertRole(db, 1, 1),
        referralDriveCoHosts: () => insertCoHost(db, 2, 2),
      };
      await populate[existing]();
      const before = await snapshot(db);
      await db.query("DROP TABLE ??", [missing]);
      await expect(db.query("SELECT 1 FROM ??", [missing])).rejects.toMatchObject({ code: "ER_NO_SUCH_TABLE" });
      await db.query(migration());
      expect(await snapshot(db)).toEqual(before);

      await populate[missing]();
      const resumed = await snapshot(db);
      await db.query(migration());
      expect(await snapshot(db)).toEqual(resumed);
    });
  });
}

for (const incompatible of driveTables) {
  test(`drive preflight rejects incompatible ${incompatible} before creating any other table`, async () => {
    await isolatedDatabase(async db => {
      await db.query("CREATE TABLE ?? (id INT PRIMARY KEY) ENGINE=InnoDB", [incompatible]);
      await db.query("INSERT INTO ?? VALUES (7),(15)", [incompatible]);
      const [tables] = await db.query("SHOW TABLES");
      const [definition] = await db.query("SHOW CREATE TABLE ??", [incompatible]);
      const before = await snapshot(db, [incompatible]);

      await expect(db.query(migration())).rejects.toMatchObject({ code: "ER_INVALID_JSON_TEXT_IN_PARAM" });
      expect((await db.query("SHOW TABLES"))[0]).toEqual(tables);
      expect((await db.query("SHOW CREATE TABLE ??", [incompatible]))[0]).toEqual(definition);
      expect(await snapshot(db, [incompatible])).toEqual(before);
    });
  });
}
