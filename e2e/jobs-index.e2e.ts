// SEARCH-jobs-index-release (D-432 (3), D-465 (5)): the jobs index admission on real MySQL 8, with
// the production table definitions copied from the prepared e2e schema into a random throwaway
// database. It proves the durable daily cap under a real race (two distinct companies never both
// spend the last admission), that a same-board retry adds nothing, that a failure rolls back whole,
// and the conflict, hidden, day-boundary, proof-failure and switch-off answers. Every company,
// domain and board here is fictional; nothing reads a provider.
import { randomUUID } from "node:crypto";
import { drizzle } from "drizzle-orm/mysql2";
import * as mysql from "mysql2/promise";
import type { Pool, RowDataPacket } from "mysql2/promise";
import { expect, test } from "playwright/test";
import { createDrizzleJobsIndexStore, createJobsIndex, type JobsIndexLookup, type JobsIndexRegistration } from "../server/jobsIndex";
import { createJobsIndexSweep, type JobsIndexSweepStore } from "../server/jobsIndexSweep";
import { JOBS_INDEX_COMPANY_ADDED_ACTION, JOBS_INDEX_SOURCE_ADDED_ACTION, boardSourceFromUrl, type JobsIndexBoardSource } from "../shared/jobsIndex";

// FK order: every referenced table is created before the table that references it.
const TABLES = ["canonicalPeople", "users", "companies", "companyDomains", "companyJobSources", "catalogJobs", "operationalActivityLogs"] as const;
const DAY = "2031-03-01";
const NOON = new Date(`${DAY}T12:00:00.000Z`);

interface DefinitionRow extends RowDataPacket { "Create Table": string }
interface CountRow extends RowDataPacket { total: number }
interface StatusRow extends RowDataPacket { domain: string; status: string }

type Fixture = { pool: Pool; store: ReturnType<typeof createDrizzleJobsIndexStore> };

async function withIndexSchema(run: (fixture: Fixture) => Promise<void>): Promise<void> {
  const url = new URL(process.env.E2E_DATABASE_URL || "mysql://root:e2e@127.0.0.1:3306/skipwait");
  if (url.protocol !== "mysql:" || !["localhost", "127.0.0.1"].includes(url.hostname))
    throw new Error("Jobs index proof refuses a non-local MySQL database");
  const prepared = decodeURIComponent(url.pathname.slice(1));
  const options = { host: url.hostname, port: Number(url.port || 3306), user: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password), multipleStatements: true, timezone: "Z" };
  const database = `sw_jobs_index_${randomUUID().replaceAll("-", "")}`;
  const admin = await mysql.createConnection(options);
  let pool: Pool | undefined, created = false;
  try {
    await admin.query(`CREATE DATABASE \`${database}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
    created = true;
    pool = mysql.createPool({ ...options, database, connectionLimit: 6 });
    // The production definitions, exactly as the prepared e2e schema holds them after every migration.
    for (const table of TABLES) {
      const [rows] = await admin.query<DefinitionRow[]>(`SHOW CREATE TABLE \`${prepared}\`.\`${table}\``);
      const definition = rows[0]?.["Create Table"];
      if (!definition) throw new Error(`The prepared e2e schema has no ${table}; run scripts/e2e-server.mjs prepare first`);
      await pool.query(definition);
    }
    const db = drizzle(pool);
    await run({ pool, store: createDrizzleJobsIndexStore({ db: async () => db }) });
  } finally {
    try { if (pool) await pool.end(); }
    finally { try { if (created) await admin.query(`DROP DATABASE \`${database}\``); } finally { await admin.end(); } }
  }
}

function board(token: string): JobsIndexBoardSource {
  const source = boardSourceFromUrl("greenhouse", `https://job-boards.greenhouse.io/${token}`);
  if (!source) throw new Error(`Invalid fixture board ${token}`);
  return source;
}

function registration(slug: string, changes: Partial<JobsIndexRegistration> = {}): JobsIndexRegistration {
  return { company: { name: `${slug[0]?.toUpperCase()}${slug.slice(1)} Labs`, domain: `${slug}-fixture.dev` }, source: board(slug), origin: "seed", now: NOON, dailyLimit: 3, ...changes };
}

async function total(pool: Pool, sql: string, params: unknown[] = []): Promise<number> {
  const [rows] = await pool.query<CountRow[]>(sql, params);
  return Number(rows[0]?.total ?? 0);
}

/** Every row any admission writes for one domain: company, domain, source and both audit actions. */
async function footprint(pool: Pool, domain: string) {
  return {
    domains: await total(pool, "SELECT COUNT(*) AS total FROM companyDomains WHERE domain=?", [domain]),
    companies: await total(pool, "SELECT COUNT(*) AS total FROM companies c JOIN companyDomains d ON d.companyId=c.id WHERE d.domain=?", [domain]),
    sources: await total(pool, "SELECT COUNT(*) AS total FROM companyJobSources s JOIN companyDomains d ON d.companyId=s.companyId WHERE d.domain=?", [domain]),
    audits: await total(pool, "SELECT COUNT(*) AS total FROM operationalActivityLogs WHERE companyDomain=? AND action IN (?, ?)", [domain, JOBS_INDEX_COMPANY_ADDED_ACTION, JOBS_INDEX_SOURCE_ADDED_ACTION]),
  };
}
const NOTHING = { domains: 0, companies: 0, sources: 0, audits: 0 };
const ONE_ADMISSION = { domains: 1, companies: 1, sources: 1, audits: 2 };

async function additionsOn(pool: Pool, day: string): Promise<number> {
  return total(pool, "SELECT COUNT(*) AS total FROM operationalActivityLogs WHERE action=? AND outcome='success' AND createdAt >= ? AND createdAt < ? + INTERVAL 1 DAY",
    [JOBS_INDEX_SOURCE_ADDED_ACTION, `${day} 00:00:00`, `${day} 00:00:00`]);
}

/** Holds every admission between its cap read and its first write, so concurrent ones really overlap. */
async function overlapAdmissions(pool: Pool): Promise<void> {
  await pool.query("CREATE TRIGGER jobs_index_overlap BEFORE INSERT ON companies FOR EACH ROW DO SLEEP(0.4)");
}

test("two distinct companies racing for the last admission of the day: exactly one is added, the other leaves nothing", async () => {
  await withIndexSchema(async ({ pool, store }) => {
    expect(await store.registerSource(registration("alder"))).toBe("added");
    expect(await store.registerSource(registration("birch"))).toBe("added");
    await overlapAdmissions(pool);
    const outcomes = await Promise.all([store.registerSource(registration("cedar")), store.registerSource(registration("dogwood"))]);
    expect([...outcomes].sort()).toEqual(["added", "daily_cap"]);
    expect(await additionsOn(pool, DAY)).toBe(3);
    const winner = outcomes[0] === "added" ? "cedar" : "dogwood";
    const loser = winner === "cedar" ? "dogwood" : "cedar";
    expect(await footprint(pool, `${winner}-fixture.dev`)).toEqual(ONE_ADMISSION);
    expect(await footprint(pool, `${loser}-fixture.dev`)).toEqual(NOTHING);
  });
});

test("the first admission ever, raced three ways with one place: one is added, the deadlock losers retry and are refused", async () => {
  await withIndexSchema(async ({ pool, store }) => {
    // No audit row exists yet, so every locking read takes the same gap lock; InnoDB refuses all but
    // one insert as a deadlock, and each retry then counts the committed winner.
    await overlapAdmissions(pool);
    const slugs = ["fig", "gum", "hazel"];
    const outcomes = await Promise.all(slugs.map((slug) => store.registerSource(registration(slug, { dailyLimit: 1 }))));
    expect([...outcomes].sort()).toEqual(["added", "daily_cap", "daily_cap"]);
    expect(await additionsOn(pool, DAY)).toBe(1);
    for (let index = 0; index < slugs.length; index += 1)
      expect(await footprint(pool, `${slugs[index]}-fixture.dev`)).toEqual(outcomes[index] === "added" ? ONE_ADMISSION : NOTHING);
  });
});

test("the same board admitted twice at once adds it once; the retry reads the winner as already indexed", async () => {
  await withIndexSchema(async ({ pool, store }) => {
    await overlapAdmissions(pool);
    const outcomes = await Promise.all([store.registerSource(registration("elm")), store.registerSource(registration("elm"))]);
    expect([...outcomes].sort()).toEqual(["added", "already_indexed"]);
    expect(await footprint(pool, "elm-fixture.dev")).toEqual(ONE_ADMISSION);
    expect(await store.registerSource(registration("elm"))).toBe("already_indexed");
    expect(await additionsOn(pool, DAY)).toBe(1);
  });
});

test("a failure inside the admission rolls back the company, domain, source and audit together", async () => {
  await withIndexSchema(async ({ pool, store }) => {
    await pool.query(`CREATE TRIGGER jobs_index_fail BEFORE INSERT ON operationalActivityLogs FOR EACH ROW
      BEGIN IF NEW.action = '${JOBS_INDEX_SOURCE_ADDED_ACTION}' AND NEW.companyDomain = 'fir-fixture.dev' THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'e2e forced audit failure'; END IF; END`);
    await expect(store.registerSource(registration("fir"))).rejects.toThrow();
    expect(await footprint(pool, "fir-fixture.dev")).toEqual(NOTHING);
    expect(await total(pool, "SELECT COUNT(*) AS total FROM companies")).toBe(0);
    await pool.query("DROP TRIGGER jobs_index_fail");
    expect(await store.registerSource(registration("fir"))).toBe("added");
    expect(await footprint(pool, "fir-fixture.dev")).toEqual(ONE_ADMISSION);
  });
});

test("a board already registered to another company is a conflict and writes nothing", async () => {
  await withIndexSchema(async ({ pool, store }) => {
    expect(await store.registerSource(registration("gum"))).toBe("added");
    expect(await store.registerSource(registration("hazel", { source: board("gum") }))).toBe("conflict");
    expect(await footprint(pool, "hazel-fixture.dev")).toEqual(NOTHING);
    expect(await additionsOn(pool, DAY)).toBe(1);
  });
});

test("a hidden company is never given a source, and a listed one with a source already is left alone", async () => {
  await withIndexSchema(async ({ pool, store }) => {
    expect(await store.registerSource(registration("ivy"))).toBe("added");
    await pool.query("UPDATE companies SET status='hidden'");
    expect(await store.registerSource(registration("ivy", { source: board("ivy-two") }))).toBe("hidden");
    await pool.query("UPDATE companies SET status='listed'");
    expect(await store.registerSource(registration("ivy", { source: board("ivy-two") }))).toBe("already_indexed");
    expect(await total(pool, "SELECT COUNT(*) AS total FROM companyJobSources")).toBe(1);
    expect(await additionsOn(pool, DAY)).toBe(1);
  });
});

test("the cap counts one UTC day: the last second of a full day is refused and the next day's first second is added", async () => {
  await withIndexSchema(async ({ pool, store }) => {
    const lastSecond = new Date(`${DAY}T23:59:59.999Z`);
    expect(await store.registerSource(registration("juniper", { dailyLimit: 1, now: new Date(`${DAY}T00:00:00.000Z`) }))).toBe("added");
    expect(await store.registerSource(registration("kapok", { dailyLimit: 1, now: lastSecond }))).toBe("daily_cap");
    expect(await footprint(pool, "kapok-fixture.dev")).toEqual(NOTHING);
    expect(await store.registerSource(registration("kapok", { dailyLimit: 1, now: new Date("2031-03-02T00:00:00.000Z") }))).toBe("added");
    expect(await additionsOn(pool, DAY)).toBe(1);
    expect(await additionsOn(pool, "2031-03-02")).toBe(1);
  });
});

test("a board that does not prove the company, or cannot be read, writes nothing", async () => {
  await withIndexSchema(async ({ pool, store }) => {
    const answers: Record<string, Awaited<ReturnType<JobsIndexLookup>>> = {
      "larch-fixture.dev": { state: "none", source: null },
      "maple-fixture.dev": { state: "degraded", source: null },
      // Found by name only, for a candidate whose name is not trusted: not enough (D-424 (3)).
      "nutmeg-fixture.dev": { state: "listed", source: { provider: "greenhouse", boardUrl: "https://job-boards.greenhouse.io/nutmeg" }, name: "Nutmeg", proof: "name" },
    };
    const index = createJobsIndex({ store, lookup: async candidate => answers[candidate.domain] ?? { state: "none", source: null } });
    expect(await index.indexCandidate({ name: "Larch", domain: "larch-fixture.dev" }, NOON)).toEqual({ status: "not_proven" });
    expect(await index.indexCandidate({ name: "Maple", domain: "maple-fixture.dev" }, NOON)).toEqual({ status: "unavailable" });
    expect(await index.indexCandidate({ name: "Nutmeg", domain: "nutmeg-fixture.dev" }, NOON, { nameTrusted: false })).toEqual({ status: "not_proven" });
    expect(await index.indexCandidate({ name: "<bad>", domain: "not a domain" }, NOON)).toEqual({ status: "not_proven" });
    for (const domain of Object.keys(answers)) expect(await footprint(pool, domain)).toEqual(NOTHING);
  });
});

test("while the switch is off the sweep reads no candidate, board or database", async () => {
  let touched = 0;
  const untouchable = new Proxy({}, { get: () => () => { touched += 1; throw new Error("the switched-off sweep read its store"); } });
  const sweep = createJobsIndexSweep({
    enabled: () => false,
    store: untouchable as JobsIndexSweepStore,
    indexCandidate: async () => { touched += 1; return { status: "added" }; },
    resolveName: async () => { touched += 1; return null; },
  });
  expect(await sweep({ nowMs: NOON.getTime(), windowKey: "2031-03-01T12" })).toEqual({ processed: 0, added: 0, failed: 0, skipped: "flag_off" });
  expect(touched).toBe(0);
});

test("only these statuses come back from the store", async () => {
  await withIndexSchema(async ({ pool, store }) => {
    expect(await store.registerSource(registration("olive"))).toBe("added");
    const [rows] = await pool.query<StatusRow[]>("SELECT d.domain AS domain, s.status AS status FROM companyJobSources s JOIN companyDomains d ON d.companyId=s.companyId");
    expect(rows).toEqual([{ domain: "olive-fixture.dev", status: "verified" }]);
  });
});
