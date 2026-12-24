// CIRCLE-release (D-476, D-414, D-086/D-429 k=3 floor): composed HTTP + real MySQL 8 proof that
// Trusted Referral Circles keep people private. Real: the Express routes (behind the production
// early feature gate and the same-origin POST guard), createReferralCircleStore, the shared
// aggregate helper and migration 0165 applied exactly as shipped. Fixture: a header-driven
// identity resolver. Each test gets a throwaway database with the minimal parent tables the store
// reads (canonicalPeople, users, profiles, companies, companyDomains, userBlocks, jobs,
// referralRequests); it is dropped afterwards.
//
// Rules proven: the switch answers 404 before any work; create/join/rotate/leave replay safely and
// only members see a circle; counts are distinct canonical people with no exact number below 3;
// the viewer is never counted and never shown their own employer (any linked account, D-414);
// nothing is shown until 3 other active people remain; subdomains belong to their parent company;
// blocks and suspensions apply to whole people either way; the 500-member cap holds under races;
// a database fault answers the closed 503 and leaves no partial rows; no response carries identity.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { drizzle } from "drizzle-orm/mysql2";
import express from "express";
import mysql, { type Pool, type RowDataPacket } from "mysql2/promise";
import { expect, test } from "playwright/test";
import {
  REFERRAL_CIRCLE_CAPACITY_ERROR, REFERRAL_CIRCLE_MAX_MEMBERS, extractReferralCircleInviteCode,
  referralCircleCreateResponseSchema, referralCircleJoinResponseSchema, referralCircleRevokeInviteResponseSchema,
  referralCircleSummariesResponseSchema,
  type ReferralCircleAggregateCount, type ReferralCircleCompanyAggregate, type ReferralCircleKind,
} from "../shared/referralCircles";
import {
  REFERRAL_CIRCLE_ERROR_MESSAGES, createReferralCirclesFeatureGate, registerReferralCirclesRoutes,
  type ReferralCircleErrorCode,
} from "../server/referralCirclesRoutes";
import { createReferralCircleStore, type ReferralCircleDb, type ReferralCircleStore } from "../server/referralCirclesStore";

const MIGRATION = readFileSync(new URL("../drizzle/deploy/0165_referral_circles.sql", import.meta.url), "utf8");
const START = Date.parse("2026-12-17T09:00:00.000Z");
const VERIFIED_AT = "2026-11-02 08:30:00";
const CANARY = "circle-db-canary-7Qx";
/** The D-086/D-429/D-476 floor, written out here so a changed constant in the code fails these tests. */
const K_FLOOR = 3;
const key = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
const iso = (ms: number) => new Date(ms).toISOString();

// ---------------------------------------------------------------------------------------------
// Database: throwaway schema, minimal parents, 0165 as shipped, a fixed company directory.

const PARENT_DDL = [
  `CREATE TABLE canonicalPeople (id INT NOT NULL PRIMARY KEY, suspended BOOLEAN NOT NULL DEFAULT FALSE, reviewReason VARCHAR(255) NULL) ENGINE=InnoDB`,
  `CREATE TABLE users (id INT NOT NULL PRIMARY KEY, canonicalPersonId INT NULL, name VARCHAR(120) NULL, email VARCHAR(320) NULL,
    suspended BOOLEAN NOT NULL DEFAULT FALSE,
    CONSTRAINT users_person_fk FOREIGN KEY (canonicalPersonId) REFERENCES canonicalPeople (id) ON DELETE RESTRICT) ENGINE=InnoDB`,
  `CREATE TABLE profiles (id INT NOT NULL AUTO_INCREMENT PRIMARY KEY, userId INT NOT NULL UNIQUE, workEmailDomain VARCHAR(255) NULL,
    workEmailVerifiedAt TIMESTAMP NULL, CONSTRAINT profiles_user_fk FOREIGN KEY (userId) REFERENCES users (id) ON DELETE CASCADE) ENGINE=InnoDB`,
  `CREATE TABLE companies (id INT NOT NULL PRIMARY KEY, slug VARCHAR(48) NOT NULL UNIQUE, name VARCHAR(160) NOT NULL,
    status ENUM('listed','hidden') NOT NULL DEFAULT 'listed') ENGINE=InnoDB`,
  `CREATE TABLE companyDomains (id INT NOT NULL AUTO_INCREMENT PRIMARY KEY, companyId INT NOT NULL, domain VARCHAR(255) NOT NULL UNIQUE,
    isPrimary BOOLEAN NOT NULL DEFAULT FALSE,
    CONSTRAINT company_domains_company_fk FOREIGN KEY (companyId) REFERENCES companies (id) ON DELETE CASCADE) ENGINE=InnoDB`,
  `CREATE TABLE userBlocks (id INT NOT NULL AUTO_INCREMENT PRIMARY KEY, blockerUserId INT NOT NULL, blockedUserId INT NOT NULL,
    UNIQUE KEY user_blocks_pair_unique (blockerUserId, blockedUserId)) ENGINE=InnoDB`,
  `CREATE TABLE jobs (id INT NOT NULL PRIMARY KEY, company VARCHAR(160) NOT NULL) ENGINE=InnoDB`,
  `CREATE TABLE referralRequests (id INT NOT NULL PRIMARY KEY, jobId INT NOT NULL, jobSeekerId INT NOT NULL,
    status ENUM('pending','approved','declined','intro_made','interview','offer','closed','withdrawn') NOT NULL DEFAULT 'pending',
    CONSTRAINT referral_requests_job_fk FOREIGN KEY (jobId) REFERENCES jobs (id),
    CONSTRAINT referral_requests_seeker_fk FOREIGN KEY (jobSeekerId) REFERENCES users (id)) ENGINE=InnoDB`,
];

const DIRECTORY = [
  { id: 640101, slug: "northwind", name: "Northwind Traders", status: "listed", domains: ["northwind-traders.test", "nwt-mail.test"] },
  { id: 640102, slug: "contoso", name: "Contoso Labs", status: "listed", domains: ["contoso-labs.test"] },
  { id: 640103, slug: "fabrikam", name: "Fabrikam Systems", status: "listed", domains: ["fabrikam.test"] },
  { id: 640104, slug: "quiet-holdings", name: "Quiet Holdings", status: "hidden", domains: ["quiet-holdings.test"] },
  { id: 640105, slug: "acme", name: "Acme Corporation", status: "listed", domains: ["acme.test", "acme-mail.test"] },
] as const;
const DIRECTORY_IDS = DIRECTORY.map(company => String(company.id));

type CircleDatabase = { pool: Pool; db: ReferralCircleDb; openPool: () => Pool };

async function withCircleDatabase(run: (database: CircleDatabase) => Promise<void>): Promise<void> {
  const url = new URL(process.env.E2E_DATABASE_URL || "mysql://root:e2e@127.0.0.1:3306/skipwait");
  if (!["localhost", "127.0.0.1"].includes(url.hostname)) throw new Error("Circle privacy proof requires local MySQL");
  const options = {
    host: url.hostname, port: Number(url.port || 3306), user: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password), multipleStatements: true, dateStrings: true, connectTimeout: 5_000,
  };
  const name = `sw_circles_${randomUUID().replaceAll("-", "")}`;
  const admin = await mysql.createConnection(options);
  const pools: Pool[] = [];
  let created = false;
  try {
    await admin.query(`CREATE DATABASE \`${name}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci`);
    created = true;
    const openPool = () => {
      const pool = mysql.createPool({ ...options, database: name, connectionLimit: 12, timezone: "Z" });
      pools.push(pool);
      return pool;
    };
    const pool = openPool();
    for (const statement of PARENT_DDL) await pool.query(statement);
    await pool.query(MIGRATION);
    for (const company of DIRECTORY) {
      await pool.query("INSERT INTO companies (id, slug, name, status) VALUES (?, ?, ?, ?)", [company.id, company.slug, company.name, company.status]);
      for (let index = 0; index < company.domains.length; index += 1) {
        await pool.query("INSERT INTO companyDomains (companyId, domain, isPrimary) VALUES (?, ?, ?)", [company.id, company.domains[index], index === 0 ? 1 : 0]);
      }
    }
    await run({ pool, db: drizzle(pool) as unknown as ReferralCircleDb, openPool });
  } finally {
    for (const pool of pools) {
      try { await pool.end(); } catch { /* already closed by the failure test */ }
    }
    try { if (created) await admin.query(`DROP DATABASE IF EXISTS \`${name}\``); } finally { await admin.end(); }
  }
}

type AccountSeed = { id: number; name: string; email: string; work?: string; unverified?: boolean };
type PersonSeed = { id: number; accounts: readonly AccountSeed[] };

/** A realistic account: personal email from the name, optional work-email domain on its profile. */
const account = (id: number, name: string, work?: string, extra: Partial<AccountSeed> = {}): AccountSeed =>
  ({ id, name, email: `${name.toLowerCase().replace(/[^a-z]+/g, ".")}@mailbox.test`, work, ...extra });
const person = (id: number, ...accounts: AccountSeed[]): PersonSeed => ({ id, accounts });

async function seedPeople(pool: Pool, people: readonly PersonSeed[]): Promise<void> {
  for (const seed of people) {
    await pool.query("INSERT INTO canonicalPeople (id) VALUES (?)", [seed.id]);
    for (const login of seed.accounts) {
      await pool.query("INSERT INTO users (id, canonicalPersonId, name, email) VALUES (?, ?, ?, ?)", [login.id, seed.id, login.name, login.email]);
      if (login.work) {
        await pool.query("INSERT INTO profiles (userId, workEmailDomain, workEmailVerifiedAt) VALUES (?, ?, ?)",
          [login.id, login.work, login.unverified ? null : VERIFIED_AT]);
      }
    }
  }
}

type RequestRow = readonly [id: number, seeker: number, domain: string, status?: "pending" | "withdrawn"];
/** jobs.company holds the company domain, as in production. */
async function seedRequests(pool: Pool, rows: readonly RequestRow[]): Promise<void> {
  for (const [id, seeker, domain, status = "pending"] of rows) {
    await pool.query("INSERT INTO jobs (id, company) VALUES (?, ?)", [id, domain]);
    await pool.query("INSERT INTO referralRequests (id, jobId, jobSeekerId, status) VALUES (?, ?, ?, ?)", [id, id, seeker, status]);
  }
}

const block = (pool: Pool, blocker: number, blocked: number) =>
  pool.query("INSERT INTO userBlocks (blockerUserId, blockedUserId) VALUES (?, ?)", [blocker, blocked]);
const suspendPerson = (pool: Pool, personId: number, suspended = true) =>
  pool.query("UPDATE canonicalPeople SET suspended = ? WHERE id = ?", [suspended ? 1 : 0, personId]);
/** An identity frozen for operator review (an ambiguous historic duplicate): it acts nowhere until cleared. */
const reviewPerson = (pool: Pool, personId: number, reason: string | null = "ambiguous_duplicate") =>
  pool.query("UPDATE canonicalPeople SET reviewReason = ? WHERE id = ?", [reason, personId]);
const suspendAccount = (pool: Pool, userId: number, suspended = true) =>
  pool.query("UPDATE users SET suspended = ? WHERE id = ?", [suspended ? 1 : 0, userId]);

async function scalar(pool: Pool, sql: string, params: (string | number)[] = []): Promise<number> {
  const [rows] = await pool.query<RowDataPacket[]>(sql, params);
  return Number(Object.values(rows[0] ?? {})[0]);
}
const tableCounts = async (pool: Pool) => ({
  circles: await scalar(pool, "SELECT COUNT(*) FROM referralCircles"),
  members: await scalar(pool, "SELECT COUNT(*) FROM referralCircleMembers"),
});
const activeMembers = (pool: Pool, circleId: number) =>
  scalar(pool, "SELECT COUNT(*) FROM referralCircleMembers WHERE circleId = ? AND leftAt IS NULL", [circleId]);
async function membership(pool: Pool, circleId: number, personId: number) {
  const [rows] = await pool.query<RowDataPacket[]>(
    "SELECT role, joinOperationId, leaveOperationId, leftAt FROM referralCircleMembers WHERE circleId = ? AND canonicalPersonId = ?", [circleId, personId]);
  return rows.map(row => ({ ...row }));
}
async function inviteHash(pool: Pool, circleId: number): Promise<string | null> {
  const [rows] = await pool.query<RowDataPacket[]>("SELECT inviteCodeHash FROM referralCircles WHERE id = ?", [circleId]);
  const value: unknown = rows[0]?.inviteCodeHash;
  return typeof value === "string" ? value : null;
}

// ---------------------------------------------------------------------------------------------
// HTTP: the production gate + JSON parser + routes on a random 127.0.0.1 port, called with fetch.

type Reply = { status: number; text: string; body: unknown; cacheControl: string | null };
type TranscriptEntry = { actor: number | null; text: string; cacheControl: string | null };

async function startCircleApi(store: ReferralCircleStore, options: { gate?: boolean } = {}) {
  const state = { enabled: true, identityCalls: 0, storeCalls: 0, clock: START };
  const transcript: TranscriptEntry[] = [];
  const spied: ReferralCircleStore = {
    create: input => { state.storeCalls += 1; return store.create(input); },
    join: input => { state.storeCalls += 1; return store.join(input); },
    revokeInvite: input => { state.storeCalls += 1; return store.revokeInvite(input); },
    leave: input => { state.storeCalls += 1; return store.leave(input); },
    summaries: input => { state.storeCalls += 1; return store.summaries(input); },
  };
  const app = express();
  if (options.gate !== false) app.use(createReferralCirclesFeatureGate(() => state.enabled));
  app.use(express.json());
  registerReferralCirclesRoutes(app, {
    resolveIdentity: async req => {
      state.identityCalls += 1;
      const raw = req.header("x-circle-account");
      return raw && /^\d+$/.test(raw) ? { account: { id: Number(raw) } } : undefined;
    },
    store: spied,
    enabled: () => state.enabled,
    // One minute per store write, so stored times are distinct and deterministic.
    now: () => { const at = new Date(state.clock); state.clock += 60_000; return at; },
    rateLimitMax: 10_000,
  });
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve, reject) => { server.once("listening", resolve); server.once("error", reject); });
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Circle API did not bind a TCP port");
  const origin = `http://127.0.0.1:${address.port}`;

  async function call(method: "GET" | "POST", path: string, actor: number | null, rawBody?: string, headers: Record<string, string> = {}): Promise<Reply> {
    const response = await fetch(`${origin}${path}`, {
      method,
      headers: {
        ...(actor === null ? {} : { "x-circle-account": String(actor) }),
        // A browser's same-origin POST: JSON plus this server's own Origin (isTrustedAuthPost).
        ...(method === "POST" ? { "content-type": "application/json", origin } : {}),
        ...headers,
      },
      body: rawBody,
    });
    const text = await response.text();
    const cacheControl = response.headers.get("cache-control");
    transcript.push({ actor, text, cacheControl });
    const body: unknown = text ? JSON.parse(text) : null;
    return { status: response.status, text, body, cacheControl };
  }
  return {
    state, transcript,
    list: (actor: number | null) => call("GET", "/api/circles", actor),
    post: (path: string, actor: number | null, body: unknown, headers?: Record<string, string>) =>
      call("POST", path, actor, JSON.stringify(body), headers),
    postRaw: (path: string, actor: number | null, rawBody: string) => call("POST", path, actor, rawBody),
    close: () => new Promise<void>(resolve => { server.closeAllConnections(); server.close(() => resolve()); }),
  };
}
type CircleApi = Awaited<ReturnType<typeof startCircleApi>>;

function expectError(reply: Reply, status: number, code: ReferralCircleErrorCode): void {
  expect(reply.status, reply.text).toBe(status);
  expect(reply.body).toEqual({ error: REFERRAL_CIRCLE_ERROR_MESSAGES[code], code });
  expect(reply.cacheControl).toBe("private, no-store");
}

async function createCircle(api: CircleApi, owner: number, name: string, kind: ReferralCircleKind, n: number) {
  const reply = await api.post("/api/circles", owner, { name, kind, idempotencyKey: key(n) });
  expect(reply.status, reply.text).toBe(201);
  const parsed = referralCircleCreateResponseSchema.parse(reply.body);
  const inviteCode = extractReferralCircleInviteCode(parsed.invitePath);
  if (!inviteCode) throw new Error("Create returned no invite code");
  return { circleId: parsed.circle.circleId, inviteCode, invitePath: parsed.invitePath };
}

async function joinAll(api: CircleApi, inviteCode: string, actors: readonly number[], firstKey: number): Promise<void> {
  for (let index = 0; index < actors.length; index += 1) {
    const actor = actors[index];
    const reply = await api.post("/api/circles/join", actor, { inviteCode, idempotencyKey: key(firstKey + index) });
    expect(reply.status, `join by ${actor}: ${reply.text}`).toBe(201);
  }
}

/** The viewer's aggregate list for one circle over HTTP, parsed with the shared strict contract. */
async function coverage(api: CircleApi, viewer: number, circleId: number): Promise<ReferralCircleCompanyAggregate[]> {
  const reply = await api.list(viewer);
  expect(reply.status, reply.text).toBe(200);
  const circle = referralCircleSummariesResponseSchema.parse(reply.body).circles.find(entry => entry.circle.circleId === circleId);
  if (!circle) throw new Error(`Account ${viewer} does not see circle ${circleId}`);
  return circle.companies;
}

/** Distinct people as the response must show them: none, few below the floor, an exact count at or above it. */
const shown = (people: number): ReferralCircleAggregateCount =>
  people === 0 ? { state: "none" } : people < K_FLOOR ? { state: "few" } : { state: "count", people };
const line = (companySlug: string, companyName: string) => (insiders: number, requesting = 0): ReferralCircleCompanyAggregate =>
  ({ companySlug, companyName, verifiedInsiders: shown(insiders), requestingPeople: shown(requesting) });
const NORTHWIND = line("northwind", "Northwind Traders");
const CONTOSO = line("contoso", "Contoso Labs");
const FABRIKAM = line("fabrikam", "Fabrikam Systems");
const ACME = line("acme", "Acme Corporation");

const RESPONSE_KEYS = new Set([
  "circles", "circle", "companies", "circleId", "name", "kind", "role", "joinedAt", "companySlug", "companyName",
  "verifiedInsiders", "requestingPeople", "state", "people", "invitePath", "left", "error", "code",
]);
function collectKeys(value: unknown, keys: Set<string>): void {
  if (Array.isArray(value)) value.forEach(item => collectKeys(item, keys));
  else if (value !== null && typeof value === "object") {
    for (const [name, child] of Object.entries(value)) { keys.add(name); collectKeys(child, keys); }
  }
}

/** Names, emails, user ids, canonical person ids and work-email domains of the seeded people. */
const identityStrings = (people: readonly PersonSeed[]) => people.flatMap(seed => [
  String(seed.id), ...seed.accounts.flatMap(login => [String(login.id), login.name, login.email, ...(login.work ? [login.work] : [])]),
]);

/**
 * Every response this API sent: aggregate-only keys, private no-store, none of the forbidden
 * strings anywhere in the raw JSON text, and invite codes only in the owner's own responses.
 */
function expectAggregateOnly(api: CircleApi, forbidden: readonly string[], invite: { codes: readonly string[]; ownerAccounts: readonly number[] }): void {
  const keys = new Set<string>();
  for (const entry of api.transcript) {
    expect(entry.cacheControl).toBe("private, no-store");
    collectKeys(entry.text ? JSON.parse(entry.text) : null, keys);
  }
  expect(Array.from(keys).filter(name => !RESPONSE_KEYS.has(name))).toEqual([]);
  const raw = api.transcript.map(entry => entry.text).join("\n");
  for (const value of forbidden) expect(raw.includes(value), `a response body contains "${value}"`).toBe(false);
  for (const entry of api.transcript) {
    if (entry.actor !== null && invite.ownerAccounts.includes(entry.actor)) continue;
    for (const code of invite.codes) expect(entry.text.includes(code), `account ${entry.actor} received an invite code`).toBe(false);
  }
}

// ---------------------------------------------------------------------------------------------

test("switch off: every circles path answers 404 before identity, body parsing or storage work", async () => {
  await withCircleDatabase(async ({ pool, db }) => {
    const PRIYA = 7110011;
    await seedPeople(pool, [person(8110001, account(PRIYA, "Priya Shah", "northwind-traders.test"))]);
    const store = createReferralCircleStore(db);
    const createBody = { name: "Weekend Builders", kind: "friends", idempotencyKey: key(101) };
    // With the production early gate, and with only the routes' own switch check behind it.
    for (const gate of [true, false]) {
      const api = await startCircleApi(store, { gate });
      try {
        api.state.enabled = false;
        const replies = [
          await api.list(PRIYA),
          await api.list(null),
          await api.post("/api/circles", PRIYA, createBody),
          await api.post("/api/circles/join", PRIYA, { inviteCode: "A".repeat(43), idempotencyKey: key(102) }),
          await api.post("/api/circles/1/invite/revoke", PRIYA, { circleId: 1, idempotencyKey: key(103) }),
          await api.post("/api/circles/1/leave", PRIYA, { circleId: 1, idempotencyKey: key(104) }),
          await api.post("/api/circles", PRIYA, createBody, { origin: "https://attacker.example" }),
        ];
        // The gate answers before express.json, so even a malformed body gets the same 404.
        if (gate) replies.push(await api.postRaw("/api/circles", PRIYA, "{not json"));
        for (const reply of replies) expectError(reply, 404, "not_found");
        expect({ identityCalls: api.state.identityCalls, storeCalls: api.state.storeCalls }).toEqual({ identityCalls: 0, storeCalls: 0 });
      } finally { await api.close(); }
    }
    expect(await tableCounts(pool)).toEqual({ circles: 0, members: 0 });

    // The same create with the switch on succeeds: the 404s above came from the switch alone.
    const api = await startCircleApi(store);
    try {
      expect((await api.post("/api/circles", PRIYA, createBody)).status).toBe(201);
      expect({ identityCalls: api.state.identityCalls, storeCalls: api.state.storeCalls }).toEqual({ identityCalls: 1, storeCalls: 1 });
    } finally { await api.close(); }
    expect(await tableCounts(pool)).toEqual({ circles: 1, members: 1 });
  });
});

test("create replays by operation, only members list or act, the owner alone rotates the invite, members leave and owners cannot", async () => {
  await withCircleDatabase(async ({ pool, db }) => {
    const OWNER = 7210011, OWNER_ALIAS = 7210012, MEMBER = 7210021, STRANGER = 7210031, LATE = 7210041;
    const people = [
      person(8210001, account(OWNER, "Olivia Mensah"), account(OWNER_ALIAS, "Liv Mensah")),
      person(8210002, account(MEMBER, "Marco Silva")),
      person(8210003, account(STRANGER, "Sofia Petrov")),
      person(8210004, account(LATE, "Leo Tanaka")),
    ];
    await seedPeople(pool, people);
    const api = await startCircleApi(createReferralCircleStore(db));
    try {
      const body = { name: "Riverside Bootcamp Cohort", kind: "cohort", idempotencyKey: key(201) };
      // Signed-out and cross-site requests stop before any storage work.
      expectError(await api.list(null), 401, "sign_in_required");
      expectError(await api.post("/api/circles", null, body), 401, "sign_in_required");
      const identityBefore = api.state.identityCalls;
      expectError(await api.post("/api/circles", OWNER, body, { origin: "https://attacker.example" }), 403, "forbidden_origin");
      expect(api.state.identityCalls).toBe(identityBefore);
      expect(api.state.storeCalls).toBe(0);

      const created = await api.post("/api/circles", OWNER, body);
      expect(created.status, created.text).toBe(201);
      const first = referralCircleCreateResponseSchema.parse(created.body);
      const circleId = first.circle.circleId;
      expect(first.circle).toEqual({ circleId, name: body.name, kind: "cohort", role: "owner", joinedAt: iso(START) });
      const oldCode = extractReferralCircleInviteCode(first.invitePath);
      if (!oldCode) throw new Error("Create returned no invite code");

      // Replays (also from the owner's linked account) return the same circle and the same link.
      for (const actor of [OWNER, OWNER_ALIAS]) {
        const replay = await api.post("/api/circles", actor, body);
        expect(replay.status).toBe(200);
        expect(replay.body).toEqual(created.body);
      }
      // A changed body under the same operation id is a conflict, never a second circle.
      expectError(await api.post("/api/circles", OWNER, { ...body, name: "Riverside Cohort 2027" }), 409, "operation_conflict");
      expectError(await api.post("/api/circles", OWNER, { ...body, kind: "alumni" }), 409, "operation_conflict");
      expect(await tableCounts(pool)).toEqual({ circles: 1, members: 1 });

      // A second person joins with the owner's code and sees the circle as a member.
      const joined = await api.post("/api/circles/join", MEMBER, { inviteCode: oldCode, idempotencyKey: key(202) });
      expect(joined.status, joined.text).toBe(201);
      expect(referralCircleJoinResponseSchema.parse(joined.body).circle).toMatchObject({ circleId, role: "member" });
      const joinReplay = await api.post("/api/circles/join", MEMBER, { inviteCode: oldCode, idempotencyKey: key(202) });
      expect(joinReplay.status).toBe(200);
      expect(joinReplay.body).toEqual(joined.body);
      const memberList = referralCircleSummariesResponseSchema.parse((await api.list(MEMBER)).body);
      expect(memberList.circles.map(entry => ({ id: entry.circle.circleId, role: entry.circle.role, companies: entry.companies })))
        .toEqual([{ id: circleId, role: "member", companies: [] }]);
      expect(referralCircleSummariesResponseSchema.parse((await api.list(OWNER)).body).circles.map(entry => entry.circle.role)).toEqual(["owner"]);

      // A stranger never sees the circle and cannot change it.
      expect((await api.list(STRANGER)).body).toEqual({ circles: [] });
      expectError(await api.post(`/api/circles/${circleId}/invite/revoke`, STRANGER, { circleId, idempotencyKey: key(203) }), 403, "owner_required");
      // Pinned as the code defines it: a non-member's leave is an idempotent 200 that writes nothing,
      // while an unknown id answers 404 (so existence of a circle id is observable; see the report).
      const strangerLeave = await api.post(`/api/circles/${circleId}/leave`, STRANGER, { circleId, idempotencyKey: key(204) });
      expect(strangerLeave.status).toBe(200);
      expect(strangerLeave.body).toEqual({ circleId, left: true });
      expect(await membership(pool, circleId, 8210003)).toEqual([]);
      expectError(await api.post("/api/circles/join", STRANGER, { inviteCode: "Z".repeat(43), idempotencyKey: key(205) }), 404, "not_available");
      expectError(await api.post("/api/circles/999999/invite/revoke", STRANGER, { circleId: 999999, idempotencyKey: key(206) }), 404, "not_available");
      expectError(await api.post("/api/circles/999999/leave", STRANGER, { circleId: 999999, idempotencyKey: key(207) }), 404, "not_available");

      // A member who is not the owner cannot rotate the invite; the stored hash is unchanged.
      const hashBefore = await inviteHash(pool, circleId);
      expectError(await api.post(`/api/circles/${circleId}/invite/revoke`, MEMBER, { circleId, idempotencyKey: key(208) }), 403, "owner_required");
      expect(await inviteHash(pool, circleId)).toBe(hashBefore);

      // The owner rotates: the old code admits nobody, the new code does, and a replay returns the same link.
      const rotated = await api.post(`/api/circles/${circleId}/invite/revoke`, OWNER, { circleId, idempotencyKey: key(209) });
      expect(rotated.status, rotated.text).toBe(200);
      const rotation = referralCircleRevokeInviteResponseSchema.parse(rotated.body);
      const newCode = rotation.invitePath ? extractReferralCircleInviteCode(rotation.invitePath) : null;
      if (!newCode) throw new Error("Rotation returned no invite code");
      expect(newCode).not.toBe(oldCode);
      expect(await inviteHash(pool, circleId)).not.toBe(hashBefore);
      for (const actor of [OWNER, OWNER_ALIAS]) {
        expect((await api.post(`/api/circles/${circleId}/invite/revoke`, actor, { circleId, idempotencyKey: key(209) })).body).toEqual(rotated.body);
      }
      expectError(await api.post("/api/circles/join", LATE, { inviteCode: oldCode, idempotencyKey: key(210) }), 404, "not_available");
      expect((await api.post("/api/circles/join", LATE, { inviteCode: newCode, idempotencyKey: key(211) })).status).toBe(201);
      expect(referralCircleSummariesResponseSchema.parse((await api.list(LATE)).body).circles.map(entry => entry.circle.circleId)).toEqual([circleId]);

      // A member leaves (idempotently) and the circle drops from their list; the owner cannot leave.
      const left = await api.post(`/api/circles/${circleId}/leave`, MEMBER, { circleId, idempotencyKey: key(212) });
      expect(left.status).toBe(200);
      expect(left.body).toEqual({ circleId, left: true });
      expect((await api.post(`/api/circles/${circleId}/leave`, MEMBER, { circleId, idempotencyKey: key(212) })).body).toEqual({ circleId, left: true });
      expect((await api.list(MEMBER)).body).toEqual({ circles: [] });
      expect(await membership(pool, circleId, 8210002)).toEqual([
        { role: "member", joinOperationId: key(202), leaveOperationId: key(212), leftAt: expect.stringMatching(/^2026-12-17 /) },
      ]);
      for (const actor of [OWNER, OWNER_ALIAS]) {
        expectError(await api.post(`/api/circles/${circleId}/leave`, actor, { circleId, idempotencyKey: key(213) }), 409, "owner_cannot_leave");
      }
      expectError(await api.post(`/api/circles/${circleId}/leave`, LATE, { circleId: circleId + 1, idempotencyKey: key(214) }), 400, "invalid_input");
      expect(await activeMembers(pool, circleId)).toBe(2);

      expectAggregateOnly(api, identityStrings(people), { codes: [oldCode, newCode], ownerAccounts: [OWNER, OWNER_ALIAS] });
    } finally { await api.close(); }
  });
});

test("k=3 floor: distinct-person counts only, two accounts count once, outsiders and hidden companies never appear, no identity leaks", async () => {
  await withCircleDatabase(async ({ pool, db }) => {
    const OWNER = 7310011, WEN = 7310111, BILAL = 7310021, BILAL_ALIAS = 7310022, CHEN = 7310031, DANA = 7310041,
      ELIF = 7310051, FARAH = 7310061, KOFI = 7310121, GUS = 7310071, HANA = 7310081, INES = 7310091, JONAS = 7310101, XAVIER = 7310991;
    const people = [
      person(8310001, account(OWNER, "Asha Raman")),
      person(8310011, account(WEN, "Wen Zhou")),
      // One person, two accounts, both verified at Northwind (main and alias directory domain).
      person(8310002, account(BILAL, "Bilal Okafor", "northwind-traders.test"), account(BILAL_ALIAS, "Bilal Okafor Work", "nwt-mail.test")),
      person(8310003, account(CHEN, "Chen Wei", "contoso-labs.test")),
      person(8310004, account(DANA, "Dana Kowalski", "contoso-labs.test")),
      person(8310005, account(ELIF, "Elif Demir", "northwind-traders.test", { unverified: true })),
      person(8310006, account(FARAH, "Farah Haddad", "northwind-traders.test")),
      person(8310012, account(KOFI, "Kofi Mensah", "northwind-traders.test")),
      person(8310007, account(GUS, "Gustavo Lima", "quiet-holdings.test")),
      person(8310008, account(HANA, "Hana Sato", "quiet-holdings.test")),
      person(8310009, account(INES, "Ines Moreau", "quiet-holdings.test")),
      person(8310010, account(JONAS, "Jonas Berg", "contoso-labs.test")),
      // Never joins: an outsider's work email and request must never reach the circle.
      person(8310099, account(XAVIER, "Xavier Dupont", "contoso-labs.test")),
    ];
    await seedPeople(pool, people);
    const requests: RequestRow[] = [
      [9310001, BILAL, "fabrikam.test"], [9310002, BILAL_ALIAS, "fabrikam.test"], [9310003, CHEN, "fabrikam.test"],
      [9310004, DANA, "fabrikam.test"], [9310005, FARAH, "fabrikam.test", "withdrawn"], [9310006, XAVIER, "fabrikam.test"],
    ];
    await seedRequests(pool, requests);
    const api = await startCircleApi(createReferralCircleStore(db));
    try {
      const circle = await createCircle(api, OWNER, "Bay Area Alumni 2019", "alumni", 301);
      await joinAll(api, circle.inviteCode, [WEN, BILAL, CHEN, DANA, ELIF, FARAH, KOFI, GUS, HANA, INES], 310);
      // Bilal's second account is the same canonical person: already a member, one row.
      expect((await api.post("/api/circles/join", BILAL_ALIAS, { inviteCode: circle.inviteCode, idempotencyKey: key(330) })).status).toBe(200);
      expect(await membership(pool, circle.circleId, 8310002)).toHaveLength(1);

      // Neutral viewers (no work email, no request). Northwind: Bilal (two accounts, once), Farah, Kofi = 3,
      // never Elif's unverified email. Contoso: Chen, Dana = 2, shown as "few" with no number. Fabrikam demand:
      // Bilal (two requests, once), Chen, Dana = 3, never the withdrawn or the outsider's request. The hidden
      // company is never named, even with three insiders.
      for (const viewer of [OWNER, WEN]) {
        expect(await coverage(api, viewer, circle.circleId)).toEqual([NORTHWIND(3), CONTOSO(2), FABRIKAM(0, 3)]);
      }
      // A third distinct Contoso person crosses the floor: named with an aggregate count only.
      await joinAll(api, circle.inviteCode, [JONAS], 340);
      for (const viewer of [OWNER, WEN, GUS]) {
        expect(await coverage(api, viewer, circle.circleId)).toEqual([CONTOSO(3), NORTHWIND(3), FABRIKAM(0, 3)]);
      }
      // Members see the same lines minus their own employer and minus themselves.
      for (const viewer of [BILAL, BILAL_ALIAS]) expect(await coverage(api, viewer, circle.circleId)).toEqual([CONTOSO(3), FABRIKAM(0, 2)]);
      expect(await coverage(api, CHEN, circle.circleId)).toEqual([NORTHWIND(3), FABRIKAM(0, 2)]);

      expectAggregateOnly(api, [
        ...identityStrings(people), ...requests.map(([id]) => String(id)), ...DIRECTORY_IDS, "Quiet Holdings", "quiet-holdings",
      ], { codes: [circle.inviteCode], ownerAccounts: [OWNER] });
    } finally { await api.close(); }
  });
});

test("viewer rule: a verified member never sees their own employer, through any linked account, and is never in their own counts", async () => {
  await withCircleDatabase(async ({ pool, db }) => {
    const NOOR = 7410011, ROHAN = 7410021, ROHAN_ALIAS = 7410022, LENA = 7410031, LENA_WORK = 7410032, KAREN = 7410041,
      KWAME = 7410051, MILO = 7410091, SAM = 7410061, SARA = 7410071, SEAN = 7410081;
    const people = [
      person(8410001, account(NOOR, "Noor Haddad")),
      // Rohan works at Acme; his open Fabrikam request was placed from his other account.
      person(8410002, account(ROHAN, "Rohan Iyer", "acme.test"), account(ROHAN_ALIAS, "Rohan Iyer Personal")),
      // Lena works at Acme only through her linked account on Acme's alias domain.
      person(8410003, account(LENA, "Lena Fischer"), account(LENA_WORK, "Lena Fischer Acme", "acme-mail.test")),
      person(8410004, account(KAREN, "Karen Lowe", "acme.test")),
      person(8410005, account(KWAME, "Kwame Boateng", "acme.test")),
      // Milo's work email is on an Acme subdomain.
      person(8410009, account(MILO, "Milo Grant", "eu.acme.test")),
      person(8410006, account(SAM, "Sam Keller")),
      person(8410007, account(SARA, "Sara Lindgren")),
      person(8410008, account(SEAN, "Sean Murphy")),
    ];
    await seedPeople(pool, people);
    const requests: RequestRow[] = [
      [9410001, ROHAN_ALIAS, "fabrikam.test"], [9410002, SAM, "fabrikam.test"], [9410003, SARA, "fabrikam.test"], [9410004, SEAN, "fabrikam.test"],
      [9410005, SAM, "contoso-labs.test"], [9410006, SARA, "contoso-labs.test"], [9410007, SEAN, "contoso-labs.test"],
    ];
    await seedRequests(pool, requests);
    const store = createReferralCircleStore(db);
    const api = await startCircleApi(store);
    try {
      const circle = await createCircle(api, NOOR, "Spring Mentors Network", "alumni", 401);
      await joinAll(api, circle.inviteCode, [ROHAN, LENA, KAREN, KWAME, MILO, SAM, SARA, SEAN], 410);
      // Store level, no route in between.
      const view = async (userId: number) => {
        const result = await store.summaries({ userId });
        if (!result.ok) throw new Error(`summaries failed for ${userId}: ${result.error}`);
        const found = result.circles.find(entry => entry.circle.circleId === circle.circleId);
        if (!found) throw new Error(`Account ${userId} does not see circle ${circle.circleId}`);
        return found.companies;
      };
      // Neutral control: Acme 5 (Rohan, Lena, Karen, Kwame, Milo); Fabrikam demand 4; Contoso demand 3.
      expect(await view(NOOR)).toEqual([ACME(5), FABRIKAM(0, 4), CONTOSO(0, 3)]);
      // Rohan, through either account: no Acme at all, and his own Fabrikam request is not in his count.
      for (const viewer of [ROHAN, ROHAN_ALIAS]) expect(await view(viewer)).toEqual([CONTOSO(0, 3), FABRIKAM(0, 3)]);
      // Lena on the account with no work email, Karen, and Milo on the subdomain: no Acme either.
      for (const viewer of [LENA, LENA_WORK, KAREN, MILO]) expect(await view(viewer)).toEqual([FABRIKAM(0, 4), CONTOSO(0, 3)]);
      // Sam sees Acme in full, Fabrikam without himself (3) and Contoso without himself (2: no number).
      expect(await view(SAM)).toEqual([ACME(5), FABRIKAM(0, 3), CONTOSO(0, 2)]);

      // The route returns the same view, and nothing it sends an Acme employee names Acme.
      const acmeEmployees = [ROHAN, ROHAN_ALIAS, LENA, LENA_WORK, KAREN, MILO];
      for (const viewer of acmeEmployees) expect(await coverage(api, viewer, circle.circleId)).toEqual(await view(viewer));
      for (const entry of api.transcript.filter(item => item.actor !== null && acmeEmployees.includes(item.actor))) {
        for (const value of ["acme", "Acme Corporation"]) expect(entry.text).not.toContain(value);
      }
      expectAggregateOnly(api, [...identityStrings(people), ...requests.map(([id]) => String(id)), ...DIRECTORY_IDS, "fabrikam.test", "contoso-labs.test"],
        { codes: [circle.inviteCode], ownerAccounts: [NOOR] });
    } finally { await api.close(); }
  });
});

test("D-414: a member's request at their own employer is never counted, even when the work email sits on another linked account", async () => {
  await withCircleDatabase(async ({ pool, db }) => {
    const QUINN = 7510011, ZARA = 7510081, VIKRAM = 7510021, VIKRAM_WORK = 7510022, IVY = 7510031, IAN = 7510041,
      ROSA = 7510051, RAJ = 7510061, REMY = 7510071;
    const people = [
      person(8510001, account(QUINN, "Quinn Avery")),
      person(8510008, account(ZARA, "Zara Ahmed")),
      // Vikram works at Contoso through his linked work account; his seeker account asks Contoso and Northwind.
      person(8510002, account(VIKRAM, "Vikram Nair"), account(VIKRAM_WORK, "Vikram Nair Contoso", "contoso-labs.test")),
      person(8510003, account(IVY, "Ivy Chen", "contoso-labs.test")),
      person(8510004, account(IAN, "Ian Brooks", "contoso-labs.test")),
      person(8510005, account(ROSA, "Rosa Delgado")),
      person(8510006, account(RAJ, "Raj Patel")),
      // An unverified Contoso email neither makes Remy an insider nor hides his Contoso request or Contoso itself.
      person(8510007, account(REMY, "Remy Laurent", "contoso-labs.test", { unverified: true })),
    ];
    await seedPeople(pool, people);
    const requests: RequestRow[] = [
      [9510001, VIKRAM, "contoso-labs.test"], [9510002, VIKRAM, "northwind-traders.test"],
      [9510003, ROSA, "contoso-labs.test"], [9510004, ROSA, "northwind-traders.test"],
      [9510005, RAJ, "contoso-labs.test"], [9510006, RAJ, "northwind-traders.test"],
      [9510007, REMY, "contoso-labs.test"],
    ];
    await seedRequests(pool, requests);
    const api = await startCircleApi(createReferralCircleStore(db));
    try {
      const circle = await createCircle(api, QUINN, "Spring Layoff Pod", "layoff_pod", 501);
      await joinAll(api, circle.inviteCode, [ZARA, VIKRAM, IVY, IAN, ROSA, RAJ, REMY], 510);
      // Contoso: insiders Vikram (via his work account), Ivy, Ian = 3; demand Rosa, Raj, Remy = 3, never Vikram
      // (4 if D-414 failed). Northwind is not his employer, so his request there counts (Vikram, Rosa, Raj).
      for (const viewer of [QUINN, ZARA]) expect(await coverage(api, viewer, circle.circleId)).toEqual([CONTOSO(3, 3), NORTHWIND(0, 3)]);
      // His colleagues never see Contoso at all; he sees neither Contoso nor himself in Northwind's demand.
      expect(await coverage(api, IVY, circle.circleId)).toEqual([NORTHWIND(0, 3)]);
      for (const viewer of [VIKRAM, VIKRAM_WORK]) expect(await coverage(api, viewer, circle.circleId)).toEqual([NORTHWIND(0, 2)]);
      // Remy's unverified Contoso email hides nothing; only his own request leaves his view (Rosa, Raj = 2).
      expect(await coverage(api, REMY, circle.circleId)).toEqual([CONTOSO(3, 2), NORTHWIND(0, 3)]);
      expectAggregateOnly(api, [
        ...identityStrings(people), ...requests.map(([id]) => String(id)), ...DIRECTORY_IDS, "northwind-traders.test",
      ], { codes: [circle.inviteCode], ownerAccounts: [QUINN] });
    } finally { await api.close(); }
  });
});

test("circle floor: nothing is shown until 3 other active people remain after leaving, suspension and blocks", async () => {
  await withCircleDatabase(async ({ pool, db }) => {
    const OPAL = 7610011, NIA = 7610021, NED = 7610031, NOEL = 7610041, PIP = 7610051;
    const people = [
      person(8610001, account(OPAL, "Opal Hughes")),
      person(8610002, account(NIA, "Nia Johnson", "northwind-traders.test")),
      person(8610003, account(NED, "Ned Rahman", "northwind-traders.test")),
      person(8610004, account(NOEL, "Noel Becker", "northwind-traders.test")),
      person(8610005, account(PIP, "Pip Ward")),
    ];
    await seedPeople(pool, people);
    await seedRequests(pool, [[9610001, PIP, "fabrikam.test"]]);
    const api = await startCircleApi(createReferralCircleStore(db));
    try {
      const circle = await createCircle(api, OPAL, "Climbing Crew", "friends", 601);
      const opal = () => coverage(api, OPAL, circle.circleId);
      // Two others, both at Northwind: no line at all, not even "few".
      await joinAll(api, circle.inviteCode, [NIA, NED], 610);
      expect(await opal()).toEqual([]);
      expect(await coverage(api, NIA, circle.circleId)).toEqual([]);
      // A third other person: the circle is big enough.
      await joinAll(api, circle.inviteCode, [NOEL], 620);
      expect(await opal()).toEqual([NORTHWIND(3)]);
      await joinAll(api, circle.inviteCode, [PIP], 630);
      expect(await opal()).toEqual([NORTHWIND(3), FABRIKAM(0, 1)]);

      // Suspension leaves Nia, Ned, Pip: still three others, and "few" lines stay above the floor.
      await suspendAccount(pool, NOEL);
      expect(await opal()).toEqual([NORTHWIND(2), FABRIKAM(0, 1)]);
      expect(await coverage(api, PIP, circle.circleId)).toEqual([NORTHWIND(2)]);
      // Opal's block on Ned leaves two others: nothing.
      await block(pool, OPAL, NED);
      expect(await opal()).toEqual([]);
      await pool.query("DELETE FROM userBlocks");
      expect(await opal()).toEqual([NORTHWIND(2), FABRIKAM(0, 1)]);
      // Nia leaves: two others again, nothing; Noel's return brings it back.
      expect((await api.post(`/api/circles/${circle.circleId}/leave`, NIA, { circleId: circle.circleId, idempotencyKey: key(640) })).status).toBe(200);
      expect(await opal()).toEqual([]);
      await suspendAccount(pool, NOEL, false);
      expect(await opal()).toEqual([NORTHWIND(2), FABRIKAM(0, 1)]);
      expectAggregateOnly(api, [...identityStrings(people), "9610001", ...DIRECTORY_IDS], { codes: [circle.inviteCode], ownerAccounts: [OPAL] });
    } finally { await api.close(); }
  });
});

test("subdomains: a work email or request on a subdomain belongs to its parent company and is never a line of its own", async () => {
  await withCircleDatabase(async ({ pool, db }) => {
    const OTTO = 7710011, WILL = 7710021, SIMA = 7710031, SOLA = 7710041, STAN = 7710051, HEDY = 7710061,
      UMA = 7710071, UDO = 7710081, URI = 7710091, RENE = 7710101, RIKA = 7710111, ROSS = 7710121, RUTH = 7710131;
    const people = [
      person(8710001, account(OTTO, "Otto Weber")),
      person(8710002, account(WILL, "Will Foster")),
      // Northwind: main domain, a subdomain of it, and a subdomain of its alias domain.
      person(8710003, account(SIMA, "Sima Rahimi", "eu.northwind-traders.test")),
      person(8710004, account(SOLA, "Sola Adeyemi", "uk.nwt-mail.test")),
      person(8710005, account(STAN, "Stan Kowal", "northwind-traders.test")),
      // A subdomain of a hidden company is never shown.
      person(8710006, account(HEDY, "Hedy Lamarr", "labs.quiet-holdings.test")),
      // An unlisted employer: its subdomains fold into the parent that is also present.
      person(8710007, account(UMA, "Uma Thurman", "quietstartup.test")),
      person(8710008, account(UDO, "Udo Kier", "eng.quietstartup.test")),
      person(8710009, account(URI, "Uri Geller", "eu.quietstartup.test")),
      // Fabrikam demand from subdomain job links; Ruth works at Fabrikam on a subdomain, so her request never counts.
      person(8710010, account(RENE, "Rene Dubois")),
      person(8710011, account(RIKA, "Rika Tanaka")),
      person(8710012, account(ROSS, "Ross Geller")),
      person(8710013, account(RUTH, "Ruth Bader", "eu.fabrikam.test")),
    ];
    await seedPeople(pool, people);
    const requests: RequestRow[] = [
      [9710001, RENE, "careers.fabrikam.test"], [9710002, RIKA, "fabrikam.test"], [9710003, ROSS, "jobs.fabrikam.test"], [9710004, RUTH, "fabrikam.test"],
    ];
    await seedRequests(pool, requests);
    const api = await startCircleApi(createReferralCircleStore(db));
    try {
      const circle = await createCircle(api, OTTO, "Berlin Founders", "community", 701);
      await joinAll(api, circle.inviteCode, [WILL, SIMA, SOLA, STAN, HEDY, UMA, UDO, URI, RENE, RIKA, ROSS, RUTH], 710);
      const QUIETSTARTUP = line("quietstartup", "quietstartup.test");
      // Northwind 3 (Sima, Sola, Stan); quietstartup 3 under its own domain; Fabrikam insider Ruth (few),
      // demand Rene, Rika, Ross = 3 (Ruth excluded by D-414 through her subdomain email).
      for (const viewer of [OTTO, WILL, HEDY]) {
        expect(await coverage(api, viewer, circle.circleId)).toEqual([NORTHWIND(3), QUIETSTARTUP(3), FABRIKAM(1, 3)]);
      }
      // A subdomain employee is an employee of the parent: their own employer is left out for them too.
      expect(await coverage(api, SIMA, circle.circleId)).toEqual([QUIETSTARTUP(3), FABRIKAM(1, 3)]);
      expect(await coverage(api, UDO, circle.circleId)).toEqual([NORTHWIND(3), FABRIKAM(1, 3)]);
      expect(await coverage(api, RUTH, circle.circleId)).toEqual([NORTHWIND(3), QUIETSTARTUP(3)]);
      // The unlisted employer's own name is its domain (accepted); no subdomain ever appears as a name.
      const forbidden = [...identityStrings(people), ...requests.map(([id]) => String(id)), ...DIRECTORY_IDS,
        "careers.fabrikam.test", "jobs.fabrikam.test", "Quiet Holdings", "quiet-holdings", "\"companySlug\":\"eu\"", "\"companySlug\":\"uk\""]
        .filter(value => value !== "quietstartup.test");
      expectAggregateOnly(api, forbidden, { codes: [circle.inviteCode], ownerAccounts: [OTTO] });
    } finally { await api.close(); }
  });
});

test("blocks and suspension: whole people leave the counts, and a block between any linked accounts applies to both people", async () => {
  await withCircleDatabase(async ({ pool, db }) => {
    const VALE = 7810011, VALE_ALIAS = 7810012, WREN = 7810091, PIA = 7810101, PAUL = 7810111, AMARA = 7810041, BEN = 7810051,
      CARA = 7810061, CARA_ALIAS = 7810062, DEV = 7810071, ESME = 7810081, ESME_ALIAS = 7810082, HUGO = 7810121;
    const people = [
      person(8810001, account(VALE, "Valentina Rossi"), account(VALE_ALIAS, "Valentina Rossi Personal")),
      person(8810009, account(WREN, "Wren Okoro")),
      person(8810010, account(PIA, "Pia Lindqvist")),
      person(8810011, account(PAUL, "Paul Mbeki")),
      person(8810004, account(AMARA, "Amara Nwosu", "northwind-traders.test")),
      person(8810005, account(BEN, "Ben Carter", "northwind-traders.test")),
      person(8810006, account(CARA, "Cara Singh", "northwind-traders.test"), account(CARA_ALIAS, "Cara Singh Personal")),
      person(8810007, account(DEV, "Dev Malhotra", "northwind-traders.test")),
      person(8810008, account(ESME, "Esme Novak", "northwind-traders.test"), account(ESME_ALIAS, "Esme Novak Personal")),
      person(8810012, account(HUGO, "Hugo Varga", "northwind-traders.test")),
    ];
    await seedPeople(pool, people);
    const requests: RequestRow[] = [[9810001, VALE, "fabrikam.test"], [9810002, PIA, "fabrikam.test"], [9810003, PAUL, "fabrikam.test"]];
    await seedRequests(pool, requests);
    const api = await startCircleApi(createReferralCircleStore(db));
    try {
      const circle = await createCircle(api, VALE, "Product Guild", "community", 801);
      await joinAll(api, circle.inviteCode, [WREN, PIA, PAUL, AMARA, BEN, CARA, DEV, ESME, HUGO], 810);
      const see = (viewer: number) => coverage(api, viewer, circle.circleId);
      // Wren is a neutral third party: no work email, no request, in no block.
      expect(await see(WREN)).toEqual([NORTHWIND(6), FABRIKAM(0, 3)]);

      // A suspended canonical person stops counting and can neither list nor join.
      await suspendPerson(pool, 8810007);
      expect(await see(WREN)).toEqual([NORTHWIND(5), FABRIKAM(0, 3)]);
      expectError(await api.list(DEV), 404, "not_available");
      expectError(await api.post("/api/circles/join", DEV, { inviteCode: circle.inviteCode, idempotencyKey: key(830) }), 404, "not_available");
      // One suspended account removes the whole person, although Cara's work account is active.
      await suspendAccount(pool, CARA_ALIAS);
      expect(await see(WREN)).toEqual([NORTHWIND(4), FABRIKAM(0, 3)]);
      expectError(await api.list(CARA), 404, "not_available");

      // Valentina blocks Amara from one account: both of Valentina's accounts lose Amara (Northwind 3 of
      // Ben, Esme, Hugo; Fabrikam without Valentina herself = 2), Amara loses Valentina's request, Wren loses nothing.
      await block(pool, VALE, AMARA);
      for (const viewer of [VALE, VALE_ALIAS]) expect(await see(viewer)).toEqual([NORTHWIND(3), FABRIKAM(0, 2)]);
      expect(await see(AMARA)).toEqual([FABRIKAM(0, 2)]);
      expect(await see(WREN)).toEqual([NORTHWIND(4), FABRIKAM(0, 3)]);

      // A block naming Esme's personal account removes Esme's whole person from Valentina's view, and
      // removes Valentina from Esme's view on either of Esme's accounts.
      await block(pool, VALE, ESME_ALIAS);
      for (const viewer of [VALE, VALE_ALIAS]) expect(await see(viewer)).toEqual([NORTHWIND(2), FABRIKAM(0, 2)]);
      for (const viewer of [ESME, ESME_ALIAS]) expect(await see(viewer)).toEqual([FABRIKAM(0, 2)]);

      // A block made by a member against Valentina's other account applies to Valentina on her main account.
      await block(pool, BEN, VALE_ALIAS);
      expect(await see(VALE)).toEqual([NORTHWIND(1), FABRIKAM(0, 2)]);
      expect(await see(BEN)).toEqual([FABRIKAM(0, 2)]);
      expect(await see(WREN)).toEqual([NORTHWIND(4), FABRIKAM(0, 3)]);

      await pool.query("DELETE FROM userBlocks");
      expect(await see(VALE)).toEqual([NORTHWIND(4), FABRIKAM(0, 2)]);
      // A suspended requester's demand stops counting too.
      await suspendPerson(pool, 8810011);
      expect(await see(WREN)).toEqual([NORTHWIND(4), FABRIKAM(0, 2)]);
      expectError(await api.list(PAUL), 404, "not_available");

      // A person frozen for identity review counts nowhere and can neither list nor join until cleared.
      await reviewPerson(pool, 8810012);
      expect(await see(WREN)).toEqual([NORTHWIND(3), FABRIKAM(0, 2)]);
      expectError(await api.list(HUGO), 404, "not_available");
      expectError(await api.post("/api/circles/join", HUGO, { inviteCode: circle.inviteCode, idempotencyKey: key(831) }), 404, "not_available");
      await reviewPerson(pool, 8810012, null);
      expect(await see(WREN)).toEqual([NORTHWIND(4), FABRIKAM(0, 2)]);

      expectAggregateOnly(api, [...identityStrings(people), ...requests.map(([id]) => String(id)), ...DIRECTORY_IDS, "northwind-traders.test", "fabrikam.test"],
        { codes: [circle.inviteCode], ownerAccounts: [VALE, VALE_ALIAS] });
    } finally { await api.close(); }
  });
});

test("capacity and concurrency: at 499 members exactly one of two racing joins is admitted, and every replay is idempotent", async () => {
  await withCircleDatabase(async ({ pool, db }) => {
    const OWNER = 7910011, JO = 7910021, JIN = 7910031, JUDE = 7910041, KAI = 7910051, KIM = 7910061, KIT = 7910071;
    await seedPeople(pool, [
      person(8910001, account(OWNER, "Nadia Farouk")), person(8910002, account(JO, "Jo Park")),
      person(8910003, account(JIN, "Jin Yamamoto")), person(8910004, account(JUDE, "Jude Osei")),
      person(8910005, account(KAI, "Kai Nakamura")), person(8910006, account(KIM, "Kim Laurent")),
      person(8910007, account(KIT, "Kit Moreno")),
    ]);
    const api = await startCircleApi(createReferralCircleStore(db));
    try {
      // Two identical creates in flight: one circle, one 201 and one replayed 200 with the same link.
      const createBody = { name: "Second Pod", kind: "friends", idempotencyKey: key(900) };
      const creates = await Promise.all([api.post("/api/circles", OWNER, createBody), api.post("/api/circles", OWNER, createBody)]);
      expect(creates.map(reply => reply.status).sort()).toEqual([200, 201]);
      expect(creates[0]?.body).toEqual(creates[1]?.body);
      expect(await scalar(pool, "SELECT COUNT(*) FROM referralCircles WHERE operationId = ?", [key(900)])).toBe(1);

      const circle = await createCircle(api, OWNER, "Layoff Support Pod", "layoff_pod", 901);
      const filler = Array.from({ length: REFERRAL_CIRCLE_MAX_MEMBERS - 3 }, (_, index) => 8990001 + index);
      await pool.query("INSERT INTO canonicalPeople (id) VALUES ?", [filler.map(id => [id])]);
      await pool.query("INSERT INTO referralCircleMembers (circleId, canonicalPersonId, role, joinOperationId, joinedAt) VALUES ?",
        [filler.map((id, index) => [circle.circleId, id, "member", key(900_000 + index), "2026-12-17 08:00:00.000"])]);
      expect(await activeMembers(pool, circle.circleId)).toBe(498);

      const join = (actor: number, n: number) => api.post("/api/circles/join", actor, { inviteCode: circle.inviteCode, idempotencyKey: key(n) });
      // The same join twice at once: one membership, one 201 and one 200 with the same body.
      const twin = await Promise.all([join(JO, 902), join(JO, 902)]);
      expect(twin.map(reply => reply.status).sort()).toEqual([200, 201]);
      expect(twin[0]?.body).toEqual(twin[1]?.body);
      expect(await activeMembers(pool, circle.circleId)).toBe(499);

      // Two different people race for the last seat.
      const race = await Promise.all([join(JIN, 903), join(JUDE, 904)]);
      expect(race.map(reply => reply.status).sort()).toEqual([201, 409]);
      const loserIndex = race.findIndex(reply => reply.status === 409);
      const loser = race[loserIndex];
      if (!loser) throw new Error("No capacity refusal");
      expectError(loser, 409, "circle_full");
      expect(loser.body).toEqual({ error: REFERRAL_CIRCLE_CAPACITY_ERROR, code: "circle_full" });
      expect(await activeMembers(pool, circle.circleId)).toBe(REFERRAL_CIRCLE_MAX_MEMBERS);
      const [winnerActor, winnerKey, loserActor, loserKey] = loserIndex === 0 ? [JUDE, 904, JIN, 903] : [JIN, 903, JUDE, 904];

      // Replays: admitted joins answer 200, the refused one stays refused, nothing grows.
      expect((await join(winnerActor, winnerKey)).status).toBe(200);
      expect((await join(JO, 902)).status).toBe(200);
      expectError(await join(loserActor, loserKey), 409, "circle_full");
      expect(await activeMembers(pool, circle.circleId)).toBe(REFERRAL_CIRCLE_MAX_MEMBERS);
      expect((await api.list(OWNER)).status).toBe(200);

      // One seat frees up and four people race for it: exactly one is admitted.
      expect((await api.post(`/api/circles/${circle.circleId}/leave`, JO, { circleId: circle.circleId, idempotencyKey: key(905) })).status).toBe(200);
      const burst = await Promise.all([join(loserActor, loserKey), join(KAI, 906), join(KIM, 907), join(KIT, 908)]);
      expect(burst.map(reply => reply.status).sort()).toEqual([201, 409, 409, 409]);
      for (const reply of burst.filter(item => item.status === 409)) expectError(reply, 409, "circle_full");
      expect(await activeMembers(pool, circle.circleId)).toBe(REFERRAL_CIRCLE_MAX_MEMBERS);
      // A former member coming back through the rejoin path meets the same cap, and stays left.
      expectError(await join(JO, 909), 409, "circle_full");
      expect(await membership(pool, circle.circleId, 8910002)).toEqual([
        { role: "member", joinOperationId: key(902), leaveOperationId: key(905), leftAt: expect.stringMatching(/^2026-12-17 /) },
      ]);
      expect(await activeMembers(pool, circle.circleId)).toBe(REFERRAL_CIRCLE_MAX_MEMBERS);
    } finally { await api.close(); }
  });
});

test("failure: a database fault mid-request answers 503 with the closed message and leaves no partial rows", async () => {
  await withCircleDatabase(async ({ pool, db, openPool }) => {
    const OWNER = 7950011, MEMBER = 7950021, LATE = 7950031;
    await seedPeople(pool, [
      person(8950001, account(OWNER, "Grace Achebe")), person(8950002, account(MEMBER, "Tomas Ruiz")), person(8950003, account(LATE, "Mina Park")),
    ]);
    const logged: string[] = [];
    const original = { error: console.error, warn: console.warn };
    console.error = (...args: unknown[]) => { logged.push(JSON.stringify(args)); };
    console.warn = (...args: unknown[]) => { logged.push(JSON.stringify(args)); };
    const api = await startCircleApi(createReferralCircleStore(db));
    const lostPool = openPool();
    const lost = await startCircleApi(createReferralCircleStore(drizzle(lostPool) as unknown as ReferralCircleDb));
    const trigger = (name: string, timing: string) =>
      pool.query(`CREATE TRIGGER ${name} ${timing} FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = '${CANARY}'`);
    try {
      // Create fails after the circle row was written inside the transaction: everything rolls back,
      // and the same request succeeds once the fault is gone.
      const createBody = { name: "Night Shift Friends", kind: "friends", idempotencyKey: key(951) };
      await trigger("fail_member_insert", "BEFORE INSERT ON referralCircleMembers");
      expectError(await api.post("/api/circles", OWNER, createBody), 503, "temporarily_unavailable");
      expect(await tableCounts(pool)).toEqual({ circles: 0, members: 0 });
      await pool.query("DROP TRIGGER fail_member_insert");
      const circle = await createCircle(api, OWNER, createBody.name, "friends", 951);

      // Join fails the same way and admits nobody.
      await trigger("fail_member_insert", "BEFORE INSERT ON referralCircleMembers");
      const joinBody = { inviteCode: circle.inviteCode, idempotencyKey: key(952) };
      expectError(await api.post("/api/circles/join", MEMBER, joinBody), 503, "temporarily_unavailable");
      expect(await tableCounts(pool)).toEqual({ circles: 1, members: 1 });
      await pool.query("DROP TRIGGER fail_member_insert");
      expect((await api.post("/api/circles/join", MEMBER, joinBody)).status).toBe(201);

      // Leave fails and the member stays active; the retry then leaves.
      const leaveBody = { circleId: circle.circleId, idempotencyKey: key(953) };
      await trigger("fail_member_update", "BEFORE UPDATE ON referralCircleMembers");
      expectError(await api.post(`/api/circles/${circle.circleId}/leave`, MEMBER, leaveBody), 503, "temporarily_unavailable");
      expect(await membership(pool, circle.circleId, 8950002)).toEqual([{ role: "member", joinOperationId: key(952), leaveOperationId: null, leftAt: null }]);
      await pool.query("DROP TRIGGER fail_member_update");
      expect((await api.post(`/api/circles/${circle.circleId}/leave`, MEMBER, leaveBody)).status).toBe(200);

      // Rotation fails and the old invite keeps working.
      const hash = await inviteHash(pool, circle.circleId);
      await trigger("fail_circle_update", "BEFORE UPDATE ON referralCircles");
      expectError(await api.post(`/api/circles/${circle.circleId}/invite/revoke`, OWNER, { circleId: circle.circleId, idempotencyKey: key(954) }),
        503, "temporarily_unavailable");
      expect(await inviteHash(pool, circle.circleId)).toBe(hash);
      await pool.query("DROP TRIGGER fail_circle_update");
      expect((await api.post("/api/circles/join", LATE, { inviteCode: circle.inviteCode, idempotencyKey: key(955) })).status).toBe(201);

      // The database goes away entirely: every route answers the same closed 503 and writes nothing.
      const before = await tableCounts(pool);
      await lostPool.end();
      for (const reply of [
        await lost.list(OWNER),
        await lost.post("/api/circles", OWNER, { name: "Ghost Circle", kind: "friends", idempotencyKey: key(956) }),
        await lost.post("/api/circles/join", LATE, { inviteCode: circle.inviteCode, idempotencyKey: key(957) }),
        await lost.post(`/api/circles/${circle.circleId}/invite/revoke`, OWNER, { circleId: circle.circleId, idempotencyKey: key(958) }),
        await lost.post(`/api/circles/${circle.circleId}/leave`, LATE, { circleId: circle.circleId, idempotencyKey: key(959) }),
      ]) expectError(reply, 503, "temporarily_unavailable");
      expect(await tableCounts(pool)).toEqual(before);

      // Nothing about the fault reached a response body or a log line; each failure was logged.
      const surfaced = [...api.transcript, ...lost.transcript].map(entry => entry.text).join("\n") + logged.join("\n");
      for (const secret of [CANARY, "SIGNAL", "45000", "referralCircleMembers", "Pool is closed"]) expect(surfaced).not.toContain(secret);
      expect(logged.filter(entry => entry.includes("[ReferralCircles] request failed"))).toHaveLength(9);
    } finally {
      console.error = original.error;
      console.warn = original.warn;
      await api.close();
      await lost.close();
    }
  });
});
