// SEARCH-full-description (D-465 (6)): the eligibility read on real MySQL 8 with the two immutable
// job-catalog migrations (0120, 0136). The unit suite proves the store's validation against
// hand-made rows; this proves the SQL itself: only an open job of a listed company, on a verified
// board that belongs to that same company, is ever handed to the provider reader, and that answer
// is asked afresh on every call. A random throwaway database, never the URL's own schema.
// Every company, board and link below is fictional.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { drizzle } from "drizzle-orm/mysql2";
import mysql, { type Pool, type RowDataPacket } from "mysql2/promise";
import { expect, test } from "playwright/test";
import { createJobDescriptionStore, type JobDescriptionStore } from "../server/jobDescriptionStore";

const catalogMigration = readFileSync(new URL("../drizzle/deploy/0120_job_catalog.sql", import.meta.url), "utf8");
const validatorMigration = readFileSync(new URL("../drizzle/deploy/0136_company_job_source_validator.sql", import.meta.url), "utf8");

const LISTED = 1, HIDDEN = 2, OTHER = 3;
const SOURCE = { verified: 11, unverified: 12, failing: 13, hiddenCompany: 14, otherCompany: 15 };
const JOB = { eligible: 101, closed: 102, unverifiedSource: 103, failingSource: 104, hiddenCompany: 105, crossCompany: 106, unsafeLink: 107 };
const ELIGIBLE_RECORD = {
  jobId: JOB.eligible, companyId: LISTED, sourceId: SOURCE.verified, sourceCompanyId: LISTED,
  companyName: "Kestrel Pay", companyStatus: "listed", closedAt: null, sourceStatus: "verified",
  provider: "greenhouse", boardToken: "kestrelpay", evidenceUrl: "https://boards.greenhouse.io/kestrelpay",
  externalId: "4012345", applyUrl: "https://boards.greenhouse.io/kestrelpay/jobs/4012345",
};

type Fixture = { pool: Pool; store: JobDescriptionStore; statements: () => number };
interface CountRow extends RowDataPacket { total: number }

async function withCatalog(run: (fixture: Fixture) => Promise<void>): Promise<void> {
  const url = new URL(process.env.E2E_DATABASE_URL || "mysql://root:e2e@127.0.0.1:3306/skipwait");
  if (url.protocol !== "mysql:" || !["localhost", "127.0.0.1"].includes(url.hostname))
    throw new Error("Job description store proof refuses a non-local MySQL database");
  const options = { host: url.hostname, port: Number(url.port || 3306), user: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password), multipleStatements: true, timezone: "Z" };
  const database = `sw_job_description_${randomUUID().replaceAll("-", "")}`;
  const admin = await mysql.createConnection(options);
  let pool: Pool | undefined, created = false;
  try {
    await admin.query(`CREATE DATABASE \`${database}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
    created = true;
    pool = mysql.createPool({ ...options, database, connectionLimit: 4 });
    // Only the three company columns the read touches, with the production status values.
    await pool.query(`CREATE TABLE companies (id INT NOT NULL PRIMARY KEY, name VARCHAR(160) NOT NULL,
      status ENUM('listed','hidden') NOT NULL DEFAULT 'listed') ENGINE=InnoDB`);
    await pool.query(catalogMigration);
    await pool.query(validatorMigration);
    await pool.query("INSERT INTO companies (id, name, status) VALUES (?, 'Kestrel Pay', 'listed'), (?, 'Harbor Hidden', 'hidden'), (?, 'Otter Freight', 'listed')",
      [LISTED, HIDDEN, OTHER]);
    await pool.query(`INSERT INTO companyJobSources (id, companyId, provider, boardToken, evidenceUrl, status) VALUES
      (?, ?, 'greenhouse', 'kestrelpay', 'https://boards.greenhouse.io/kestrelpay', 'verified'),
      (?, ?, 'lever', 'kestrelpay', 'https://jobs.lever.co/kestrelpay', 'unverified'),
      (?, ?, 'ashby', 'kestrelpay', 'https://jobs.ashbyhq.com/kestrelpay', 'failing'),
      (?, ?, 'greenhouse', 'harborhidden', 'https://boards.greenhouse.io/harborhidden', 'verified'),
      (?, ?, 'greenhouse', 'otterfreight', 'https://boards.greenhouse.io/otterfreight', 'verified')`,
      [SOURCE.verified, LISTED, SOURCE.unverified, LISTED, SOURCE.failing, LISTED, SOURCE.hiddenCompany, HIDDEN, SOURCE.otherCompany, OTHER]);
    const job = (id: number, companyId: number, sourceId: number, externalId: string, applyUrl: string, closed = false) =>
      [id, companyId, sourceId, externalId, "Staff Engineer", "[]", 4, applyUrl, closed ? new Date("2026-12-01T00:00:00.000Z") : null];
    await pool.query("INSERT INTO catalogJobs (id, companyId, sourceId, externalId, title, locations, level, applyUrl, closedAt) VALUES ?", [[
      job(JOB.eligible, LISTED, SOURCE.verified, "4012345", ELIGIBLE_RECORD.applyUrl),
      job(JOB.closed, LISTED, SOURCE.verified, "4012346", "https://boards.greenhouse.io/kestrelpay/jobs/4012346", true),
      job(JOB.unverifiedSource, LISTED, SOURCE.unverified, "0f1e2d3c-aaaa-bbbb-cccc-123456789abc", "https://jobs.lever.co/kestrelpay/0f1e2d3c-aaaa-bbbb-cccc-123456789abc"),
      job(JOB.failingSource, LISTED, SOURCE.failing, "9a8b7c6d-1111-2222-3333-abcdefabcdef", "https://jobs.ashbyhq.com/kestrelpay/9a8b7c6d-1111-2222-3333-abcdefabcdef"),
      job(JOB.hiddenCompany, HIDDEN, SOURCE.hiddenCompany, "4012347", "https://boards.greenhouse.io/harborhidden/jobs/4012347"),
      // The foreign keys allow this row: a Kestrel Pay job pointing at Otter Freight's board.
      job(JOB.crossCompany, LISTED, SOURCE.otherCompany, "4012348", "https://boards.greenhouse.io/otterfreight/jobs/4012348"),
      // Eligible in every other way, but the stored link is not a web address.
      job(JOB.unsafeLink, LISTED, SOURCE.verified, "4012349", "javascript:alert(1)"),
    ]]);
    const runtime = drizzle(pool);
    let statements = 0;
    const store = createJobDescriptionStore({
      database: async () => ({ execute: statement => { statements += 1; return runtime.execute(statement); } }),
    });
    await run({ pool, store, statements: () => statements });
  } finally {
    try { if (pool) await pool.end(); }
    finally { try { if (created) await admin.query(`DROP DATABASE \`${database}\``); } finally { await admin.end(); } }
  }
}

test.describe("job description eligibility on MySQL 8 with 0120 and 0136", () => {
  test("hands over exactly one record for an open job of a listed company on its own verified board", async () => {
    await withCatalog(async ({ store, statements }) => {
      expect(await store.get(JOB.eligible)).toEqual(ELIGIBLE_RECORD);
      expect(statements(), "one read-only statement per answer").toBe(1);
    });
  });

  test("answers nothing for a closed job, an unproven or failing board, a hidden company, another company's board or an unknown job", async () => {
    await withCatalog(async ({ store, pool }) => {
      for (const [reason, jobId] of Object.entries({
        closed: JOB.closed, unverifiedSource: JOB.unverifiedSource, failingSource: JOB.failingSource,
        hiddenCompany: JOB.hiddenCompany, crossCompany: JOB.crossCompany, unknown: 999_999,
      })) {
        expect(await store.get(jobId), reason).toBeNull();
      }
      // Each refusal above is the rule at work, not a missing fixture.
      const [rows] = await pool.query<CountRow[]>("SELECT COUNT(*) AS total FROM catalogJobs WHERE id IN (?)",
        [[JOB.closed, JOB.unverifiedSource, JOB.failingSource, JOB.hiddenCompany, JOB.crossCompany]]);
      expect(Number(rows[0]?.total)).toBe(5);
    });
  });

  test("asks afresh every time: closing the job, hiding the company or failing the board withdraws the record at once", async () => {
    await withCatalog(async ({ store, pool }) => {
      expect(await store.get(JOB.eligible)).toEqual(ELIGIBLE_RECORD);

      await pool.query("UPDATE catalogJobs SET closedAt = '2026-12-09 12:00:00' WHERE id = ?", [JOB.eligible]);
      expect(await store.get(JOB.eligible), "closed").toBeNull();
      await pool.query("UPDATE catalogJobs SET closedAt = NULL WHERE id = ?", [JOB.eligible]);
      expect(await store.get(JOB.eligible), "reopened").toEqual(ELIGIBLE_RECORD);

      await pool.query("UPDATE companies SET status = 'hidden' WHERE id = ?", [LISTED]);
      expect(await store.get(JOB.eligible), "company hidden").toBeNull();
      await pool.query("UPDATE companies SET status = 'listed' WHERE id = ?", [LISTED]);

      for (const status of ["failing", "unverified"]) {
        await pool.query("UPDATE companyJobSources SET status = ? WHERE id = ?", [status, SOURCE.verified]);
        expect(await store.get(JOB.eligible), `board ${status}`).toBeNull();
      }
      await pool.query("UPDATE companyJobSources SET status = 'verified' WHERE id = ?", [SOURCE.verified]);

      // The board is moved to another company while the job row still names it.
      await pool.query("UPDATE companyJobSources SET companyId = ? WHERE id = ?", [OTHER, SOURCE.verified]);
      expect(await store.get(JOB.eligible), "board no longer this company's").toBeNull();
      await pool.query("UPDATE companyJobSources SET companyId = ? WHERE id = ?", [LISTED, SOURCE.verified]);

      await pool.query("UPDATE companies SET name = 'Kestrel Pay Group' WHERE id = ?", [LISTED]);
      expect(await store.get(JOB.eligible), "current company name, never a remembered one")
        .toEqual({ ...ELIGIBLE_RECORD, companyName: "Kestrel Pay Group" });
    });
  });

  test("refuses a stored row it cannot vouch for instead of passing it on, and writes nothing", async () => {
    await withCatalog(async ({ store, pool }) => {
      const snapshot = async () => (await pool.query<RowDataPacket[]>(`SELECT
        (SELECT COUNT(*) FROM companies) AS companies, (SELECT COUNT(*) FROM companyJobSources) AS sources,
        (SELECT COUNT(*) FROM catalogJobs) AS jobs, (SELECT MAX(updatedAt) FROM catalogJobs) AS jobsUpdated,
        (SELECT MAX(updatedAt) FROM companyJobSources) AS sourcesUpdated`))[0].map(row => ({ ...row }));
      const before = await snapshot();
      await expect(store.get(JOB.unsafeLink)).rejects.toThrow();
      for (const invalid of [0, -1, 1.5, Number.NaN, Number.MAX_SAFE_INTEGER + 1]) await expect(store.get(invalid)).rejects.toThrow();
      expect(await store.get(JOB.eligible)).toEqual(ELIGIBLE_RECORD);
      expect(await snapshot(), "a read-only store leaves every table as it found it").toEqual(before);
    });
  });
});

test("the mounted route is on and answers only for an eligible catalog job", async ({ request }) => {
  // The real server, built from this commit with the switch on (SEARCH-full-description-release).
  // Anything but a canonical catalog number is refused before the clock, the limiter or the store.
  const invalid = await request.get("/api/jobs/not-a-job/description");
  expect(invalid.status()).toBe(400);
  expect(await invalid.json()).toEqual({ error: "Invalid job" });
  expect(invalid.headers()["cache-control"]).toBe("no-store");
  // A number with no eligible catalog job reaches the store and stops there: no provider read.
  const missing = await request.get("/api/jobs/999999999/description");
  expect(missing.status()).toBe(404);
  expect(await missing.json()).toEqual({ error: "Job not found" });
  expect(missing.headers()["cache-control"]).toBe("no-store");
  // The neighbouring job search is untouched by the mount.
  expect((await request.get("/api/jobs/results")).status()).toBe(200);
});
