import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import mysql, { type Connection, type RowDataPacket } from "mysql2/promise";

export const migration = () => readFileSync(new URL("../drizzle/deploy/0143_referrer_candidate_search.sql", import.meta.url), "utf8");
export const tables = ["referrerSearchConsents", "referrerSearchExclusions", "referrerSearchCardGrants", "referrerSearchDailyCounts", "referrerSearchInterests"] as const;
export const at = "2026-12-09 10:00:00.123";
export const expires = "2026-12-16 10:00:00.123";
export const card = "00000000-0000-4000-8000-000000000010";
export const interest = "00000000-0000-4000-8000-000000000020";
export const operation = "00000000-0000-4000-8000-000000000030";
export const profile = {
  role: "Ingénieure 東京", jobFunction: "Engineering", levelBand: "mid", yearsExperience: 4.5,
  skills: ["TypeScript", "MySQL"], location: { kind: "place", label: "東京" },
  openTo: ["Platform engineer"], pitch: "I build reliable distributed systems.", noticePeriodDays: 30,
};

export async function isolatedDatabase(run: (db: Connection) => Promise<void>) {
  const url = new URL(process.env.E2E_DATABASE_URL || "mysql://root:e2e@127.0.0.1:3306/skipwait");
  if (!["localhost", "127.0.0.1"].includes(url.hostname)) throw new Error("Candidate migration proof requires local MySQL");
  const options = { host: url.hostname, port: Number(url.port || 3306), user: decodeURIComponent(url.username), password: decodeURIComponent(url.password), multipleStatements: true, dateStrings: true, connectTimeout: 5_000 };
  const name = `sw_rsearch_${randomUUID().replaceAll("-", "")}`;
  const admin = await mysql.createConnection(options);
  let db: Connection | undefined;
  try {
    await admin.query(`CREATE DATABASE \`${name}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci`);
    db = await mysql.createConnection({ ...options, database: name });
    await db.query("SET SESSION sql_mode='STRICT_ALL_TABLES,NO_ENGINE_SUBSTITUTION'; SET SESSION time_zone='+00:00'");
    for (const table of ["canonicalPeople", "users", "companies", "jobs", "referralRequests"]) {
      await db.query(`CREATE TABLE \`${table}\` (id INT NOT NULL PRIMARY KEY, preserved INT NOT NULL) ENGINE=InnoDB`);
      await db.query(`INSERT INTO \`${table}\` VALUES (1,11),(2,22),(3,33)`);
    }
    await run(db);
  } finally {
    try { if (db) await db.end(); }
    finally { try { await admin.query(`DROP DATABASE IF EXISTS \`${name}\``); } finally { await admin.end(); } }
  }
}

export async function snapshot(db: Connection) {
  interface TableRow extends RowDataPacket { name: string }
  const [names] = await db.query<TableRow[]>("SELECT TABLE_NAME AS name FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() ORDER BY TABLE_NAME");
  const result: Record<string, { definition: RowDataPacket[]; rows: RowDataPacket[] }> = {};
  for (const { name } of names) {
    const [definition] = await db.query<RowDataPacket[]>(`SHOW CREATE TABLE \`${name}\``);
    const [rows] = await db.query<RowDataPacket[]>(`SELECT * FROM \`${name}\` ORDER BY 1`);
    result[name] = { definition, rows };
  }
  return result;
}

export async function seed(db: Connection) {
  await db.execute("INSERT INTO referrerSearchConsents (id,canonicalPersonId,actorUserId,operationId,payloadDigest,policyVersion,consent,profileJson,createdAt) VALUES (1,1,1,?,?,'referrer-search-v1',1,?,?)", [operation, "a".repeat(64), JSON.stringify(profile), at]);
  await db.execute("INSERT INTO referrerSearchExclusions VALUES (1,3)");
  await db.execute("INSERT INTO referrerSearchCardGrants (cardRef,consentId,seekerPersonId,referrerPersonId,companyId,createdAt,expiresAt) VALUES (?,1,1,2,2,?,?)", [card, at, "2026-12-09 11:00:00.123"]);
  await db.execute("INSERT INTO referrerSearchDailyCounts VALUES (2,'2026-12-09',1)");
  await insertInterest(db);
}

export async function insertInterest(db: Connection, input: { ref?: string; op?: string; seeker?: number; state?: string; request?: number | null; closed?: string | null; decision?: string | null; digest?: string | null } = {}) {
  await db.execute("INSERT INTO referrerSearchInterests (interestRef,cardRef,seekerPersonId,referrerPersonId,companyId,operationId,payloadDigest,jobJson,role,note,state,createdAt,expiresAt,closedAt,referralRequestId,decisionOperationId,decisionDigest,withdrawOperationId,withdrawDigest) VALUES (?,?,?,?,?,?,?,?,'Platform engineer','I can refer for this team.',?,?,?,?,?,?,?,NULL,NULL)", [input.ref ?? interest, card, input.seeker ?? 1, 2, 2, input.op ?? operation, "b".repeat(64), JSON.stringify({ kind: "catalog", catalogJobId: 1 }), input.state ?? "sent", at, expires, input.closed ?? null, input.request ?? null, input.decision ?? null, input.digest ?? null]);
}
