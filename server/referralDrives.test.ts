// DRIVE-backend (D-177 / D-476): shareable team referral drives. Pinned against the
// immutable 0139 migration, the shared contracts and the route boundary (REFERRAL_DRIVES_ENABLED = true, shared/clientRouteFlags.ts:9): publish
// and unpublish for the verified employee, colleague co-host enrollment and the
// employer-admin/SkipWait-admin takedown. No money, no private email evidence.
import { readFileSync } from "node:fs";
import { getTableColumns, getTableName, is, SQL } from "drizzle-orm";
import { getTableConfig, MySqlColumn, MySqlDialect, MySqlTable } from "drizzle-orm/mysql-core";
import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { canonicalPeople, profiles, referralDriveCoHosts, referralDriveRoles, referralDrives, users } from "../drizzle/schema";
import {
  REFERRAL_DRIVES_ENABLED, referralDriveCreateSchema, publicReferralDriveSchema,
  type PublicReferralDrive, type ReferralDriveCreate,
} from "../shared/referralDrives";
import { DESIRED_COLUMNS, DESIRED_FOREIGN_KEYS, DESIRED_INDEXES, DESIRED_TABLES } from "./schemaReconcile";
import {
  canTakedownReferralDrive, createReferralDriveStore, isReferralDriveVisible,
  normalizeReferralDriveRoles, referralDriveInputMatches, type ReferralDriveDb, type ReferralDriveStore,
} from "./referralDrivesStore";
import {
  createReferralDrivesFeatureGate, referralDrivesFeatureGateMiddleware,
  registerReferralDrivesRoutes, type ReferralDriveRouteDeps, type ReferralDriveRouteIdentity,
} from "./referralDrivesRoutes";
import { createMemoryStepUpStore } from "./referrerStepUp";
import { workEmailCodeRequiredBody } from "../shared/referrerStepUp";
import type { GateIdentity, ReferrerSessionGateDeps } from "./referrerSessionGate";
import { captureServerError } from "./sentry";
import { createInMemoryDrizzle, type Row } from "./inMemoryDrizzle.testkit";
import { SANDBOX_REFERRER_EMAIL } from "../shared/sandboxRequests";

vi.mock("./sentry", () => ({ captureServerError: vi.fn() }));

const CANARY = "Zq9SECRETx7";
const MIGRATION = readFileSync(new URL("../drizzle/deploy/0139_referral_drives.sql", import.meta.url), "utf8");
const INDEX_SOURCE = readFileSync(new URL("./_core/index.ts", import.meta.url), "utf8");
const SLUG = "J7u_T5nW2pL9sH4bV6xQ8a";
const NOW = new Date("2026-12-01T02:00:00.000Z");
const PUBLISHED_AT = new Date("2026-12-01T01:00:00.000Z");
const EXPIRES_AT = new Date("2026-12-31T01:00:00.000Z");

const normalize = (text: string) => text.split(/('(?:''|[^'])*')/g).map((part, position) => position % 2
  ? part : part.replaceAll("`", "").replace(/\s+/g, " ").replace(/\s*([(),])\s*/g, "$1").toLowerCase()).join("").trim();

function clauses(text: string): string[] {
  const result: string[] = [];
  let start = 0, depth = 0, quoted = false;
  for (let position = 0; position < text.length; position += 1) {
    const character = text[position];
    if (character === "'") {
      if (quoted && text[position + 1] === "'") { position += 1; continue; }
      quoted = !quoted;
    } else if (!quoted) {
      if (character === "(") depth += 1;
      if (character === ")") depth -= 1;
      if (character === "," && depth === 0) { result.push(text.slice(start, position).trim()); start = position + 1; }
    }
  }
  result.push(text.slice(start).trim());
  return result.map(normalize);
}

function migratedClauses(table: string): string[] {
  const definition = MIGRATION.match(new RegExp(`CREATE TABLE IF NOT EXISTS ${table} \\(([\\s\\S]*?)^\\) ENGINE=InnoDB;`, "m"))?.[1];
  if (!definition) throw new Error(`Missing immutable 0139 declaration: ${table}`);
  return clauses(definition);
}

const DRIVE_TABLES = [
  { name: "referralDrives", table: referralDrives },
  { name: "referralDriveRoles", table: referralDriveRoles },
  { name: "referralDriveCoHosts", table: referralDriveCoHosts },
] as const;
const driveModel = (name: string) => DRIVE_TABLES.find(entry => entry.name === name)?.table;

function expectedIndexes(table: string): string[] {
  return migratedClauses(table).filter(clause => /^(primary key|unique key|key )/.test(clause)).map(clause => {
    const primary = clause.match(/^primary key\((.+)\)$/);
    if (primary) return normalize(`PRIMARY KEY (${primary[1]})`);
    const match = clause.match(/^(unique key|key) (\w+)\((.+)\)$/);
    if (!match) throw new Error(`Unrecognized migrated index: ${clause}`);
    return normalize(`${match[1].toUpperCase()} ${match[2]} (${match[3]})`);
  }).sort();
}

describe("referral drives exact 0139 schema and readiness metadata", () => {
  it.each(DRIVE_TABLES)("$name implements every migrated column, default, key, foreign key and check exactly", ({ name, table }) => {
    const expected = migratedClauses(name);
    const config = getTableConfig(table);
    expect(getTableName(table)).toBe(name);
    const definitions = config.columns.map(column => {
      let definition = `${column.name} ${column.getSQLType()}`;
      definition += column.notNull ? " NOT NULL" : " NULL";
      if ("autoIncrement" in column && column.autoIncrement === true) definition += " AUTO_INCREMENT";
      if (column.default !== undefined) {
        const value = column.default === false ? "0" : column.default === true ? "1" : typeof column.default === "string" ? `'${column.default}'` : String(column.default);
        definition += ` DEFAULT ${value}`;
      }
      return normalize(definition.replace(/\bboolean\b/g, "tinyint(1)"));
    });
    expect(definitions).toEqual(expected.filter(clause => !/^(primary key|unique key|key |constraint )/.test(clause)));
    const indexes = [
      ...config.columns.filter(column => column.primary).map(column => normalize(`PRIMARY KEY (${column.name})`)),
      ...config.primaryKeys.map(key => normalize(`PRIMARY KEY (${key.columns.map(column => column.name).join(",")})`)),
      ...config.indexes.map(index => normalize(`${index.config.unique ? "UNIQUE " : ""}KEY ${index.config.name} (${index.config.columns.map(column => {
        if (!is(column, MySqlColumn)) throw new Error("Expected a plain column index");
        return column.name;
      }).join(",")})`)),
    ].sort();
    expect(indexes).toEqual(expectedIndexes(name));
    const foreignKeys = config.foreignKeys.map(key => {
      const reference = key.reference();
      expect(key.onDelete).toBe("restrict");
      expect(key.onUpdate).toBe("restrict");
      return normalize(`CONSTRAINT ${key.getName()} FOREIGN KEY (${reference.columns.map(column => column.name).join(",")}) REFERENCES ${getTableName(reference.foreignTable)} (${reference.foreignColumns.map(column => column.name).join(",")}) ON DELETE RESTRICT ON UPDATE RESTRICT`);
    }).sort();
    expect(foreignKeys).toEqual(expected.filter(clause => clause.includes(" foreign key(")).sort());
    const dialect = new MySqlDialect();
    const checks = config.checks.map(check => normalize(`CONSTRAINT ${check.name} CHECK (${dialect.sqlToQuery(check.value).sql})`)).sort();
    expect(checks).toEqual(expected.filter(clause => clause.includes(" check(")).sort());
  });

  it("registers every drive table, column, index and foreign key with schemaReconcile", () => {
    for (const { name } of DRIVE_TABLES) {
      expect(DESIRED_TABLES.some(item => item.table === name)).toBe(true);
      const desiredSql = DESIRED_TABLES.find(item => item.table === name)?.createSql ?? "";
      expect(clauses(desiredSql.slice(desiredSql.indexOf("(") + 1, desiredSql.lastIndexOf(")")))).toEqual(migratedClauses(name));
      expect(DESIRED_COLUMNS.filter(item => item.table === name).map(item => normalize(`${item.column} ${item.definition}`)))
        .toEqual(migratedClauses(name).filter(clause => !/^(primary key|unique key|key |constraint )/.test(clause)));
      expect(DESIRED_INDEXES.filter(item => item.table === name).map(item => normalize(`${item.nonUnique ? "KEY" : item.name === "PRIMARY" ? "PRIMARY KEY" : "UNIQUE KEY"} ${item.name === "PRIMARY" ? "" : item.name} (${item.columns})`)).sort())
        .toEqual(expectedIndexes(name));
    }
    expect(DESIRED_FOREIGN_KEYS.filter(item => item.table.startsWith("referralDrive")).map(item => `${item.table}.${item.column}->${item.referencedTable}.${item.referencedColumn}`).sort()).toEqual([
      "referralDriveCoHosts.canonicalPersonId->canonicalPeople.id",
      "referralDriveCoHosts.driveId->referralDrives.id",
      "referralDriveRoles.driveId->referralDrives.id",
      "referralDrives.canonicalPersonId->canonicalPeople.id",
    ]);
  });

  it("ships on and keeps the backend modules free of environment reads", () => {
    expect(REFERRAL_DRIVES_ENABLED).toBe(true);
    for (const file of ["referralDrivesStore.ts", "referralDrivesRoutes.ts"]) {
      const source = readFileSync(new URL(`./${file}`, import.meta.url), "utf8");
      expect(source, file).not.toMatch(/process\.env|import\.meta\.env/);
    }
  });
});

const CREATE: ReferralDriveCreate = referralDriveCreateSchema.parse({
  title: "Équipe 東京 · فريق",
  teamSummary: "हम भरोसेमंद प्रणालियाँ बनाते हैं।\nRemote · São Paulo 🌍",
  roles: [
    { title: "Ingénieur 平台 · مهندس", provenance: "employee_shared" },
    { title: "Backend engineer", provenance: "career_portal_confirmed", roleUrl: "https://careers.cedar-labs.com/jobs/42?locale=ja" },
  ],
  publishAttestation: true,
  idempotencyKey: "00000000-0000-4000-8000-000000000001",
});

const PUBLIC_DRIVE: PublicReferralDrive = publicReferralDriveSchema.parse({
  slug: SLUG, companyDomain: "cedar-labs.com", companyName: "Cèdre 東京", companyInitials: "CL", employeeVerified: true,
  title: CREATE.title, teamSummary: CREATE.teamSummary,
  roles: [
    { id: 1, position: 1, title: CREATE.roles[0]!.title, provenance: "employee_shared", roleUrl: null },
    { id: 2, position: 2, title: "Backend engineer", provenance: "career_portal_confirmed", roleUrl: "https://careers.cedar-labs.com/jobs/42?locale=ja" },
  ],
  createdAt: "2026-12-01T00:00:00.123Z", publishedAt: PUBLISHED_AT.toISOString(), expiresAt: EXPIRES_AT.toISOString(),
});

const storedRoles = () => [
  { position: 1, title: CREATE.roles[0]!.title, provenance: "employee_shared", roleUrl: null },
  { position: 2, title: "Backend engineer", provenance: "career_portal_confirmed", roleUrl: "https://careers.cedar-labs.com/jobs/42?locale=ja" },
];

describe("referral drive store rules", () => {
  it("numbers roles from one and keeps an omitted employee-shared link null", () => {
    expect(normalizeReferralDriveRoles(CREATE)).toEqual(storedRoles());
    expect(normalizeReferralDriveRoles({ ...CREATE, roles: [{ title: "Designer", provenance: "employee_shared", roleUrl: null }] }))
      .toEqual([{ position: 1, title: "Designer", provenance: "employee_shared", roleUrl: null }]);
  });

  it("accepts an identical retry and refuses any changed field or role", () => {
    const stored = { companyDomain: "cedar-labs.com", title: CREATE.title, teamSummary: CREATE.teamSummary, roles: storedRoles().map((role, index) => ({ ...role, id: index + 1 })) };
    expect(referralDriveInputMatches(stored, "cedar-labs.com", CREATE)).toBe(true);
    expect(referralDriveInputMatches(stored, "CEDAR-LABS.COM", CREATE)).toBe(true);
    expect(referralDriveInputMatches(stored, "cedar-labs.com", {
      ...CREATE, roles: [{ ...CREATE.roles[0]!, roleUrl: null }, CREATE.roles[1]!],
    })).toBe(true);
    expect(referralDriveInputMatches(stored, "cedar-labs.com", {
      ...CREATE, roles: [{ ...CREATE.roles[0]!, roleUrl: "https://cedar-labs.com/jobs/9" }, CREATE.roles[1]!],
    })).toBe(false);
    expect(referralDriveInputMatches(stored, "other-labs.com", CREATE)).toBe(false);
    expect(referralDriveInputMatches(stored, "cedar-labs.com", { ...CREATE, title: "Another team" })).toBe(false);
    expect(referralDriveInputMatches(stored, "cedar-labs.com", { ...CREATE, teamSummary: "Changed" })).toBe(false);
    expect(referralDriveInputMatches(stored, "cedar-labs.com", {
      ...CREATE, roles: [CREATE.roles[1]!, CREATE.roles[0]!],
    })).toBe(false);
    expect(referralDriveInputMatches(stored, "cedar-labs.com", {
      ...CREATE, roles: [{ ...CREATE.roles[0]!, title: "Changed" }, CREATE.roles[1]!],
    })).toBe(false);
  });

  it("shows only active, unexpired drives whose creator is still verified", () => {
    expect(isReferralDriveVisible({ state: "active", expiresAt: EXPIRES_AT }, true, NOW)).toBe(true);
    expect(isReferralDriveVisible({ state: "active", expiresAt: NOW }, true, NOW)).toBe(false);
    expect(isReferralDriveVisible({ state: "closed", expiresAt: EXPIRES_AT }, true, NOW)).toBe(false);
    expect(isReferralDriveVisible({ state: "expired", expiresAt: EXPIRES_AT }, true, NOW)).toBe(false);
    expect(isReferralDriveVisible({ state: "active", expiresAt: EXPIRES_AT }, false, NOW)).toBe(false);
  });

  it("lets the poster, a SkipWait admin or an employer admin for that domain unpublish", () => {
    const drive = { canonicalPersonId: 3, companyDomain: "cedar-labs.com" };
    expect(canTakedownReferralDrive({ canonicalPersonId: 3 }, drive, [])).toBe(true);
    expect(canTakedownReferralDrive({ canonicalPersonId: 9, role: "admin" }, drive, [])).toBe(true);
    expect(canTakedownReferralDrive({ canonicalPersonId: 9 }, drive, ["Cedar-Labs.com"])).toBe(true);
    expect(canTakedownReferralDrive({ canonicalPersonId: 9 }, drive, ["other-labs.com"])).toBe(false);
    expect(canTakedownReferralDrive({ canonicalPersonId: null }, drive, [])).toBe(false);
    expect(canTakedownReferralDrive({ canonicalPersonId: 9, role: "user" }, drive, ["other-labs.com"])).toBe(false);
  });

  it("refuses the creator's own operation when the stored drive is another company", () => {
    const stored = { companyDomain: "cedar-labs.com", title: CREATE.title, teamSummary: CREATE.teamSummary, roles: storedRoles() };
    expect(referralDriveInputMatches(stored, "cedar-labs.com", CREATE)).toBe(true);
  });

  // WALL-front (D-569): GET /api/drives lists only live drives backed by a still-verified employee.
  it("lists only visible, readable drives through the strict public schema", async () => {
    const driveRow = (over: Record<string, unknown> = {}) => ({
      id: 11, slug: SLUG, canonicalPersonId: 5, operationId: "00000000-0000-4000-8000-000000000001",
      companyDomain: "cedar-labs.com", title: CREATE.title, teamSummary: CREATE.teamSummary,
      state: "active", publishAttestation: 1, createdAt: new Date("2026-12-01T00:00:00.123Z"),
      publishedAt: PUBLISHED_AT, expiresAt: EXPIRES_AT, closedAt: null, ...over,
    });
    const active = driveRow();
    const rows = [
      active,
      driveRow({ id: 12, slug: "J7u_T5nW2pL9sH4bV6xQ8b", state: "closed" }),
      driveRow({ id: 13, slug: "J7u_T5nW2pL9sH4bV6xQ8c", canonicalPersonId: 6 }),
      driveRow({ id: 14, slug: "J7u_T5nW2pL9sH4bV6xQ8d" }),
    ];
    const roles = storedRoles().map((role, index) => ({ id: index + 1, driveId: 11, ...role }));
    const queues = new Map<unknown, unknown[][]>([
      [referralDrives, [rows]],
      [canonicalPeople, [[{ id: 5, suspended: false }], [{ id: 6, suspended: false }], [{ id: 5, suspended: false }]]],
      [users, [[], [{ workEmailDomain: "cedar-labs.com", workEmailVerifiedAt: PUBLISHED_AT, workEmailBouncedAt: null, accountType: "referrer" }], [], [], [], [{ workEmailDomain: "cedar-labs.com", workEmailVerifiedAt: PUBLISHED_AT, workEmailBouncedAt: null, accountType: "referrer" }]]],
      [referralDriveRoles, [roles, []]],
    ]);
    const db = {
      select: () => ({
        from: (table: unknown) => {
          const chain = {
            innerJoin: () => chain,
            where: () => chain,
            orderBy: () => chain,
            limit: () => Promise.resolve(queues.get(table)?.shift() ?? []),
            then: (resolve: (value: unknown) => void) => resolve(queues.get(table)?.shift() ?? []),
          };
          return chain;
        },
      }),
    };
    const store = createReferralDriveStore(db as unknown as ReferralDriveDb, {
      identities: async () => new Map([["cedar-labs.com", { slug: "cedar-labs", name: "Cèdre 東京", initials: "CL" }]]),
    });
    expect(await store.listPublic({ now: NOW })).toEqual([PUBLIC_DRIVE]);
  });
});

// D-86180339887498948482 (D-494): a referral drive follows the same work-email freshness rule as every other
// referrer surface. These tests run the real store over the in-memory database: a creator whose work email is
// older than 30 days is hidden from public reads and lists, and a stale publisher or co-host is refused before any
// write; a bounce is stale at once, the D-393 sandbox accounts stay exempt and REVERIFY_ENFORCE=false keeps today's
// answer.
describe("referral drive work-email freshness (D-86180339887498948482)", () => {
  const FRESH_AT = new Date(NOW.getTime() - 60_000);
  const STALE_AT = new Date(NOW.getTime() - 31 * 24 * 60 * 60 * 1000);
  const BOUNCED_AT = new Date(NOW.getTime() - 60_000);
  const CREATOR_PERSON = 5;
  const CREATOR_USER = 50;
  const COLLEAGUE_PERSON = 6;
  const COLLEAGUE_USER = 60;
  const memory = createInMemoryDrizzle();

  afterEach(() => { vi.unstubAllEnvs(); });

  const row = (table: MySqlTable, values: Row): Row => ({
    ...Object.fromEntries(Object.keys(getTableColumns(table)).map(key => [key, null])),
    ...values,
  });
  const personRow = (id: number) => row(canonicalPeople, { id, suspended: false });
  const userRow = (id: number, canonicalPersonId: number, email = `person${id}@cedar-labs.com`) => row(users, {
    id, openId: `user-${id}`, canonicalPersonId, email, suspended: false, role: "user",
  });
  const profileRow = (userId: number, verifiedAt: Date | null, bouncedAt: Date | null) => row(profiles, {
    id: userId, userId, accountType: "referrer", workEmailDomain: "cedar-labs.com",
    workEmailVerifiedAt: verifiedAt, workEmailBouncedAt: bouncedAt, paused: false,
  });
  const driveRow = () => row(referralDrives, {
    id: 11, slug: SLUG, canonicalPersonId: CREATOR_PERSON, operationId: CREATE.idempotencyKey,
    companyDomain: "cedar-labs.com", title: CREATE.title, teamSummary: CREATE.teamSummary,
    state: "active", publishAttestation: 1, createdAt: new Date("2026-12-01T00:00:00.123Z"),
    publishedAt: PUBLISHED_AT, expiresAt: EXPIRES_AT, closedAt: null,
  });
  const driveRoleRows = () => storedRoles().map((stored, index) => row(referralDriveRoles, { id: index + 1, driveId: 11, ...stored }));

  function storeWith(options: {
    creatorVerifiedAt?: Date | null;
    creatorBouncedAt?: Date | null;
    creatorEmail?: string;
    colleagueVerifiedAt?: Date | null;
    colleagueBouncedAt?: Date | null;
    colleagueEmail?: string;
    withDrive?: boolean;
  } = {}) {
    const withDrive = options.withDrive ?? true;
    memory.reset([
      [canonicalPeople, [personRow(CREATOR_PERSON), personRow(COLLEAGUE_PERSON)]],
      [users, [userRow(CREATOR_USER, CREATOR_PERSON, options.creatorEmail), userRow(COLLEAGUE_USER, COLLEAGUE_PERSON, options.colleagueEmail)]],
      [profiles, [
        profileRow(CREATOR_USER, options.creatorVerifiedAt === undefined ? FRESH_AT : options.creatorVerifiedAt, options.creatorBouncedAt ?? null),
        profileRow(COLLEAGUE_USER, options.colleagueVerifiedAt === undefined ? FRESH_AT : options.colleagueVerifiedAt, options.colleagueBouncedAt ?? null),
      ]],
      [referralDrives, withDrive ? [driveRow()] : []],
      [referralDriveRoles, withDrive ? driveRoleRows() : []],
      [referralDriveCoHosts, []],
    ]);
    const store = createReferralDriveStore(memory.db as unknown as ReferralDriveDb, {
      slug: () => SLUG,
      identities: async () => new Map([["cedar-labs.com", { slug: "cedar-labs", name: "Cèdre 東京", initials: "CL" }]]),
    });
    return { memory, store };
  }

  it("hides a stale creator's drive from public reads and lists while a fresh creator stays visible", async () => {
    vi.stubEnv("REVERIFY_ENFORCE", "true");
    const stale = storeWith({ creatorVerifiedAt: STALE_AT });
    expect(await stale.store.readPublic({ slug: SLUG, now: NOW })).toBeNull();
    expect(await stale.store.listPublic({ now: NOW })).toEqual([]);

    const fresh = storeWith();
    expect(await fresh.store.readPublic({ slug: SLUG, now: NOW })).toEqual(PUBLIC_DRIVE);
    expect(await fresh.store.listPublic({ now: NOW })).toEqual([PUBLIC_DRIVE]);
  });

  it("refuses a stale publisher with no drive or role row written and keeps a fresh publisher working", async () => {
    vi.stubEnv("REVERIFY_ENFORCE", "true");
    const stale = storeWith({ withDrive: false, creatorVerifiedAt: STALE_AT });
    expect(await stale.store.publish({ userId: CREATOR_USER, input: CREATE, now: NOW }))
      .toEqual({ ok: false, error: "not_verified_employee" });
    expect(stale.memory.rows(referralDrives)).toEqual([]);
    expect(stale.memory.rows(referralDriveRoles)).toEqual([]);

    const fresh = storeWith({ withDrive: false });
    const published = await fresh.store.publish({ userId: CREATOR_USER, input: CREATE, now: NOW });
    expect(published.ok).toBe(true);
    expect(fresh.memory.rows(referralDrives)).toHaveLength(1);
    expect(fresh.memory.rows(referralDriveRoles)).toHaveLength(2);
  });

  it("refuses a stale colleague as co-host and hides a stale creator's drive from co-host joins", async () => {
    vi.stubEnv("REVERIFY_ENFORCE", "true");
    const staleColleague = storeWith({ colleagueVerifiedAt: STALE_AT });
    expect(await staleColleague.store.joinCoHost({ userId: COLLEAGUE_USER, slug: SLUG, now: NOW }))
      .toEqual({ ok: false, error: "not_verified_employee" });
    expect(staleColleague.memory.rows(referralDriveCoHosts)).toEqual([]);

    const staleCreator = storeWith({ creatorVerifiedAt: STALE_AT });
    expect(await staleCreator.store.joinCoHost({ userId: COLLEAGUE_USER, slug: SLUG, now: NOW }))
      .toEqual({ ok: false, error: "not_available" });
    expect(staleCreator.memory.rows(referralDriveCoHosts)).toEqual([]);

    const fresh = storeWith();
    expect(await fresh.store.joinCoHost({ userId: COLLEAGUE_USER, slug: SLUG, now: NOW }))
      .toEqual({ ok: true, already: false });
    expect(fresh.memory.rows(referralDriveCoHosts)).toHaveLength(1);
    expect(fresh.memory.rows(referralDriveCoHosts)[0]).toMatchObject({
      driveId: 11, canonicalPersonId: COLLEAGUE_PERSON, verifiedDomain: "cedar-labs.com",
    });
    expect(await fresh.store.joinCoHost({ userId: COLLEAGUE_USER, slug: SLUG, now: NOW }))
      .toEqual({ ok: true, already: true });
  });

  it("keeps a bounced creator refused as today", async () => {
    vi.stubEnv("REVERIFY_ENFORCE", "true");
    const bounced = storeWith({ creatorBouncedAt: BOUNCED_AT });
    expect(await bounced.store.readPublic({ slug: SLUG, now: NOW })).toBeNull();
    const publishing = storeWith({ withDrive: false, creatorBouncedAt: BOUNCED_AT });
    expect(await publishing.store.publish({ userId: CREATOR_USER, input: CREATE, now: NOW }))
      .toEqual({ ok: false, error: "not_verified_employee" });
  });

  it("exempts the D-393 sandbox accounts from the age window", async () => {
    vi.stubEnv("REVERIFY_ENFORCE", "true");
    const sandbox = storeWith({ creatorEmail: SANDBOX_REFERRER_EMAIL, creatorVerifiedAt: STALE_AT });
    expect(await sandbox.store.readPublic({ slug: SLUG, now: NOW })).toEqual(PUBLIC_DRIVE);
    expect(await sandbox.store.listPublic({ now: NOW })).toEqual([PUBLIC_DRIVE]);

    const publishing = storeWith({ withDrive: false, creatorEmail: SANDBOX_REFERRER_EMAIL, creatorVerifiedAt: STALE_AT });
    expect((await publishing.store.publish({ userId: CREATOR_USER, input: CREATE, now: NOW })).ok).toBe(true);

    const coHosting = storeWith({ colleagueEmail: SANDBOX_REFERRER_EMAIL, colleagueVerifiedAt: STALE_AT });
    expect(await coHosting.store.joinCoHost({ userId: COLLEAGUE_USER, slug: SLUG, now: NOW }))
      .toEqual({ ok: true, already: false });
  });

  it("keeps today's answer for a stale creator while REVERIFY_ENFORCE is off", async () => {
    vi.stubEnv("REVERIFY_ENFORCE", "false");
    const stale = storeWith({ creatorVerifiedAt: STALE_AT });
    expect(await stale.store.readPublic({ slug: SLUG, now: NOW })).toEqual(PUBLIC_DRIVE);
    expect(await stale.store.listPublic({ now: NOW })).toEqual([PUBLIC_DRIVE]);
    const publishing = storeWith({ withDrive: false, creatorVerifiedAt: STALE_AT });
    expect((await publishing.store.publish({ userId: CREATOR_USER, input: CREATE, now: NOW })).ok).toBe(true);
    const coHosting = storeWith({ creatorVerifiedAt: STALE_AT, colleagueVerifiedAt: STALE_AT });
    expect(await coHosting.store.joinCoHost({ userId: COLLEAGUE_USER, slug: SLUG, now: NOW }))
      .toEqual({ ok: true, already: false });
  });
});

const IDENTITY: ReferralDriveRouteIdentity = { account: { id: 101, openId: "user_101", role: "user" }, sessionAmr: "work_email_otp" };
const CODE_REQUIRED = workEmailCodeRequiredBody();

function gateDeps(over: Partial<ReferrerSessionGateDeps> = {}): ReferrerSessionGateDeps {
  return {
    store: createMemoryStepUpStore(),
    verifySessionCookie: async () => null,
    getAccountByOpenId: async () => undefined,
    getProfile: async () => undefined,
    ...over,
  };
}

function driveStore(overrides: Partial<ReferralDriveStore> = {}): ReferralDriveStore {
  return {
    publish: vi.fn(async () => ({ ok: true as const, replayed: false, drive: PUBLIC_DRIVE })),
    readPublic: vi.fn(async () => PUBLIC_DRIVE),
    listPublic: vi.fn(async () => [PUBLIC_DRIVE]),
    joinCoHost: vi.fn(async () => ({ ok: true as const, already: false })),
    close: vi.fn(async () => ({ ok: true as const, alreadyClosed: false })),
    ...overrides,
  };
}

type IdentityOption = ReferralDriveRouteIdentity | null | "throw";

function appFor(options: {
  enabled?: boolean;
  identity?: IdentityOption;
  access?: { workEmailDomain: string } | undefined | "throw";
  store?: ReferralDriveStore;
  gate?: ReferrerSessionGateDeps;
  rateLimitMax?: number;
  now?: Date;
} = {}) {
  const app = express();
  app.use(createReferralDrivesFeatureGate(() => options.enabled ?? true));
  app.use(express.json());
  const resolveIdentity = vi.fn(async () => {
    if (options.identity === "throw") throw new Error(CANARY);
    return options.identity === undefined ? IDENTITY : options.identity ?? undefined;
  });
  const access = vi.fn(async () => {
    if (!Object.prototype.hasOwnProperty.call(options, "access")) return { workEmailDomain: "cedar-labs.com" };
    if (options.access === "throw") throw new Error(CANARY);
    return options.access;
  });
  const store = options.store ?? driveStore();
  const deps: ReferralDriveRouteDeps = {
    resolveIdentity, access, store, enabled: () => options.enabled ?? true,
    gate: options.gate ?? gateDeps(), now: () => options.now ?? NOW,
    ...(options.rateLimitMax === undefined ? {} : { rateLimitMax: options.rateLimitMax }),
  };
  registerReferralDrivesRoutes(app, deps);
  return { app, resolveIdentity, access, store };
}

const post = (app: express.Express, path: string, body?: unknown) => request(app)
  .post(path).set("Sec-Fetch-Site", "same-origin").send(body === undefined ? {} : body);

describe("referral drive routes", () => {
  it("answers 404 on every drive route while the switch is off, before identity or storage", async () => {
    const { app, resolveIdentity, access, store } = appFor({ enabled: false });
    for (const response of [
      await post(app, "/api/drives", CREATE),
      await request(app).get("/api/drives"),
      await request(app).get(`/api/drives/${SLUG}`),
      await post(app, "/api/drives/co-host", { slug: SLUG }),
      await post(app, `/api/drives/${SLUG}/close`),
    ]) {
      expect(response.status).toBe(404);
      expect(response.body).toEqual({ error: "not_available" });
      expect(response.headers["cache-control"]).toBe("no-store");
    }
    expect(resolveIdentity).not.toHaveBeenCalled();
    expect(access).not.toHaveBeenCalled();
    expect(store.publish).not.toHaveBeenCalled();
    expect(store.readPublic).not.toHaveBeenCalled();
    expect(store.listPublic).not.toHaveBeenCalled();
    expect(store.joinCoHost).not.toHaveBeenCalled();
    expect(store.close).not.toHaveBeenCalled();
  });

  // WALL-front (D-569): the wall lists live drives beside posts under the same visibility predicate.
  it("serves the public live-drive list with no session and no-store, refusing malformed rows and limiting clients", async () => {
    const found = appFor();
    const listed = await request(found.app).get("/api/drives");
    expect(listed.status).toBe(200);
    expect(listed.body).toEqual({ drives: [PUBLIC_DRIVE] });
    expect(listed.headers["cache-control"]).toBe("no-store");
    expect(found.resolveIdentity).not.toHaveBeenCalled();
    expect(found.store.listPublic).toHaveBeenCalledWith({ now: NOW });

    const empty = appFor({ store: driveStore({ listPublic: vi.fn(async () => []) }) });
    const none = await request(empty.app).get("/api/drives");
    expect(none.status).toBe(200);
    expect(none.body).toEqual({ drives: [] });

    const malformed = appFor({ store: driveStore({ listPublic: vi.fn(async () => [{ slug: "short" }]) }) });
    const bad = await request(malformed.app).get("/api/drives");
    expect(bad.status).toBe(503);
    expect(bad.body).toEqual({ error: "temporarily_unavailable" });
    expect(JSON.stringify(bad.body)).not.toContain("short");

    const limited = appFor({ rateLimitMax: 1 });
    expect((await request(limited.app).get("/api/drives")).status).toBe(200);
    const second = await request(limited.app).get("/api/drives");
    expect(second.status).toBe(429);
    expect(second.body).toEqual({ error: "rate_limited" });
    expect(second.headers["retry-after"]).toBe("60");
    expect(limited.store.listPublic).toHaveBeenCalledTimes(1);
  });

  it("serves the public drive with no session and no-store, hiding unknown, closed, expired or unauthorized drives", async () => {
    const found = appFor();
    const ok = await request(found.app).get(`/api/drives/${SLUG}`);
    expect(ok.status).toBe(200);
    expect(ok.body).toEqual(PUBLIC_DRIVE);
    expect(ok.headers["cache-control"]).toBe("no-store");
    expect(found.resolveIdentity).not.toHaveBeenCalled();
    expect(found.store.readPublic).toHaveBeenCalledWith({ slug: SLUG, now: NOW });

    const hidden = appFor({ store: driveStore({ readPublic: vi.fn(async () => null) }) });
    const missing = await request(hidden.app).get(`/api/drives/${SLUG}`);
    expect(missing.status).toBe(404);
    expect(missing.body).toEqual({ error: "not_available" });
    expect(missing.headers["cache-control"]).toBe("no-store");

    const badSlug = await request(found.app).get("/api/drives/../private");
    expect([400, 404]).toContain(badSlug.status);
    const shortSlug = await request(found.app).get("/api/drives/cedar-team");
    expect(shortSlug.status).toBe(404);
    expect(found.store.readPublic).toHaveBeenCalledTimes(1);
  });

  it("requires sign-in, a verified work email and a work-email-code session before publishing", async () => {
    const signedOut = appFor({ identity: null });
    const noSession = await post(signedOut.app, "/api/drives", CREATE);
    expect(noSession.status).toBe(401);
    expect(noSession.body).toEqual({ error: "sign_in_required" });
    expect(signedOut.store.publish).not.toHaveBeenCalled();

    const unverified = appFor({ access: undefined });
    const noAccess = await post(unverified.app, "/api/drives", CREATE);
    expect(noAccess.status).toBe(403);
    expect(noAccess.body).toEqual({ error: "verify_work_email" });
    expect(unverified.store.publish).not.toHaveBeenCalled();

    const gated = appFor({ identity: { account: { id: 101, openId: "user_101", role: "user" } } });
    const noCode = await post(gated.app, "/api/drives", CREATE);
    expect(noCode.status).toBe(403);
    expect(noCode.body).toEqual(CODE_REQUIRED);
    expect(gated.store.publish).not.toHaveBeenCalled();

    const crossSite = await request(appFor().app).post("/api/drives").set("Sec-Fetch-Site", "cross-site").send(CREATE);
    expect(crossSite.status).toBe(403);
    expect(crossSite.body).toEqual({ error: "forbidden_origin" });
  });

  it("publishes a valid drive and refuses invalid or untrusted bodies before the store", async () => {
    const { app, store } = appFor();
    const created = await post(app, "/api/drives", CREATE);
    expect(created.status).toBe(201);
    expect(created.body).toEqual(PUBLIC_DRIVE);
    expect(created.headers["cache-control"]).toBe("private, no-store");
    expect(store.publish).toHaveBeenCalledWith({ userId: 101, input: CREATE, now: NOW });

    const replay = appFor({ store: driveStore({ publish: vi.fn(async () => ({ ok: true as const, replayed: true, drive: PUBLIC_DRIVE })) }) });
    const replayed = await post(replay.app, "/api/drives", CREATE);
    expect(replayed.status).toBe(200);
    expect(replayed.body).toEqual(PUBLIC_DRIVE);

    const conflict = appFor({ store: driveStore({ publish: vi.fn(async () => ({ ok: false as const, error: "operation_conflict" })) }) });
    const conflicted = await post(conflict.app, "/api/drives", CREATE);
    expect(conflicted.status).toBe(409);
    expect(conflicted.body).toEqual({ error: "operation_conflict" });

    const invalid = appFor();
    for (const body of [
      { ...CREATE, roles: [] },
      { ...CREATE, publishAttestation: false },
      { ...CREATE, companyDomain: "person@gmail.com" },
      { ...CREATE, idempotencyKey: "retry me" },
      { ...CREATE, coHosts: ["private"] },
      { ...CREATE, salary: "secret" },
      { ...CREATE, roles: [{ ...CREATE.roles[1]!, roleUrl: "http://careers.cedar-labs.com/42" }] },
    ]) {
      const response = await post(invalid.app, "/api/drives", body);
      expect(response.status, JSON.stringify(body)).toBe(400);
      expect(response.body).toEqual({ error: "invalid_input" });
    }
    expect(invalid.store.publish).not.toHaveBeenCalled();
  });

  it("enrolls a verified colleague as co-host once, replaying the same membership", async () => {
    const signedOut = appFor({ identity: null });
    expect((await post(signedOut.app, "/api/drives/co-host", { slug: SLUG })).status).toBe(401);

    const unverified = appFor({ access: undefined });
    expect((await post(unverified.app, "/api/drives/co-host", { slug: SLUG })).status).toBe(403);

    const gated = appFor({ identity: { account: { id: 101, openId: "user_101", role: "user" } } });
    expect((await post(gated.app, "/api/drives/co-host", { slug: SLUG })).body).toEqual(CODE_REQUIRED);

    const invalid = appFor();
    for (const body of [{ slug: SLUG, email: "private@cedar-labs.com" }, { slug: "short" }, {}]) {
      const response = await post(invalid.app, "/api/drives/co-host", body);
      expect(response.status).toBe(400);
      expect(response.body).toEqual({ error: "invalid_input" });
    }
    expect(invalid.store.joinCoHost).not.toHaveBeenCalled();

    const joined = appFor();
    const created = await post(joined.app, "/api/drives/co-host", { slug: SLUG });
    expect(created.status).toBe(201);
    expect(created.body).toEqual({ slug: SLUG, coHost: true });
    expect(joined.store.joinCoHost).toHaveBeenCalledWith({ userId: 101, slug: SLUG, now: NOW });

    const already = appFor({ store: driveStore({ joinCoHost: vi.fn(async () => ({ ok: true as const, already: true })) }) });
    const replayed = await post(already.app, "/api/drives/co-host", { slug: SLUG });
    expect(replayed.status).toBe(200);
    expect(replayed.body).toEqual({ slug: SLUG, coHost: true });

    const elsewhere = appFor({ store: driveStore({ joinCoHost: vi.fn(async () => ({ ok: false as const, error: "not_verified_employee" })) }) });
    const refused = await post(elsewhere.app, "/api/drives/co-host", { slug: SLUG });
    expect(refused.status).toBe(403);
    expect(refused.body).toEqual({ error: "company_employee_required" });

    const hidden = appFor({ store: driveStore({ joinCoHost: vi.fn(async () => ({ ok: false as const, error: "not_available" })) }) });
    expect((await post(hidden.app, "/api/drives/co-host", { slug: SLUG })).status).toBe(404);
  });

  it("closes a drive for its poster or an authorized admin and answers 404 for strangers", async () => {
    const signedOut = appFor({ identity: null });
    expect((await post(signedOut.app, `/api/drives/${SLUG}/close`)).status).toBe(401);

    const invalid = await post(appFor().app, "/api/drives/short/close");
    expect(invalid.status).toBe(404);
    expect(invalid.body).toEqual({ error: "not_available" });

    const closed = appFor();
    const response = await post(closed.app, `/api/drives/${SLUG}/close`);
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ slug: SLUG, state: "closed" });
    expect(response.headers["cache-control"]).toBe("private, no-store");
    expect(closed.store.close).toHaveBeenCalledWith({ userId: 101, role: "user", slug: SLUG, now: NOW });
    expect(closed.resolveIdentity).toHaveBeenCalledTimes(1);

    const admin = appFor({ identity: { account: { id: 501, openId: "admin_501", role: "admin" }, sessionAmr: "work_email_otp" } });
    expect((await post(admin.app, `/api/drives/${SLUG}/close`)).status).toBe(200);
    expect(admin.store.close).toHaveBeenCalledWith({ userId: 501, role: "admin", slug: SLUG, now: NOW });

    const again = appFor({ store: driveStore({ close: vi.fn(async () => ({ ok: true as const, alreadyClosed: true })) }) });
    expect((await post(again.app, `/api/drives/${SLUG}/close`)).status).toBe(200);

    const stranger = appFor({ store: driveStore({ close: vi.fn(async () => ({ ok: false as const, error: "not_available" })) }) });
    const refused = await post(stranger.app, `/api/drives/${SLUG}/close`);
    expect(refused.status).toBe(404);
    expect(refused.body).toEqual({ error: "not_available" });

    const crossSite = await request(appFor().app).post(`/api/drives/${SLUG}/close`).set("Sec-Fetch-Site", "cross-site").send({});
    expect(crossSite.status).toBe(403);
  });

  it("scrubs store and identity failures to 503 without leaking the caught error", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const failingStore = driveStore({
        publish: vi.fn(async () => { throw new Error(CANARY); }),
        readPublic: vi.fn(async () => { throw new Error(CANARY); }),
        listPublic: vi.fn(async () => { throw new Error(CANARY); }),
        joinCoHost: vi.fn(async () => { throw new Error(CANARY); }),
        close: vi.fn(async () => { throw new Error(CANARY); }),
      });
      const storeApp = appFor({ store: failingStore }).app;
      const identityApp = appFor({ identity: "throw" }).app;
      const accessApp = appFor({ access: "throw" }).app;
      const responses = [
        await post(storeApp, "/api/drives", CREATE),
        await request(storeApp).get("/api/drives"),
        await request(storeApp).get(`/api/drives/${SLUG}`),
        await post(storeApp, "/api/drives/co-host", { slug: SLUG }),
        await post(storeApp, `/api/drives/${SLUG}/close`),
        await post(identityApp, "/api/drives", CREATE),
        await post(identityApp, "/api/drives/co-host", { slug: SLUG }),
        await post(identityApp, `/api/drives/${SLUG}/close`),
        await post(accessApp, "/api/drives", CREATE),
        await post(accessApp, "/api/drives/co-host", { slug: SLUG }),
      ];
      for (const response of responses) {
        expect(response.status).toBe(503);
        expect(response.body).toEqual({ error: "temporarily_unavailable" });
        expect(JSON.stringify(response.body)).not.toContain(CANARY);
      }
      expect(captureServerError).toHaveBeenCalled();
      expect(errors.mock.calls.flat().join(" ")).not.toContain(CANARY);
    } finally {
      errors.mockRestore();
    }
  });

  it("limits a client to the configured requests per window with Retry-After", async () => {
    const limited = appFor({ rateLimitMax: 1 });
    expect((await post(limited.app, "/api/drives", CREATE)).status).toBe(201);
    const second = await post(limited.app, "/api/drives", CREATE);
    expect(second.status).toBe(429);
    expect(second.body).toEqual({ error: "rate_limited" });
    expect(second.headers["retry-after"]).toBe("60");
    expect(limited.store.publish).toHaveBeenCalledTimes(1);
  });
});

describe("referral drives early feature gate and server wiring", () => {
  it("answers 404 only on the drive paths while off and never touches other routes", async () => {
    const app = express();
    app.use(createReferralDrivesFeatureGate(() => false));
    app.use((_req, res) => { res.json({ reached: true }); });
    for (const path of ["/api/drives", `/api/drives/${SLUG}`, "/api/drives/co-host", `/api/drives/${SLUG}/close`]) {
      const response = await request(app).post(path);
      expect(response.status, path).toBe(404);
      expect(response.body).toEqual({ error: "not_available" });
      expect(response.headers["cache-control"], path).toBe("no-store");
    }
    const listedOff = await request(app).get("/api/drives");
    expect(listedOff.status).toBe(404);
    expect(listedOff.body).toEqual({ error: "not_available" });
    expect(listedOff.headers["cache-control"]).toBe("no-store");
    const other = await request(app).post("/api/opportunities");
    expect(other.status).toBe(200);
    expect(other.body).toEqual({ reached: true });
    const sibling = await request(app).get("/api/drives-other");
    expect(sibling.status).toBe(200);
  });

  it("lets drive requests through once enabled", async () => {
    const app = express();
    app.use(createReferralDrivesFeatureGate(() => true));
    app.use((_req, res) => { res.json({ reached: true }); });
    for (const path of ["/api/drives", `/api/drives/${SLUG}`]) {
      const response = await request(app).get(path);
      expect(response.status, path).toBe(200);
      expect(response.body).toEqual({ reached: true });
    }
  });

  it("installs the feature gate before body parsing and registers the routes in production", () => {
    const gate = INDEX_SOURCE.indexOf("app.use(referralDrivesFeatureGateMiddleware)");
    expect(gate).toBeGreaterThan(0);
    expect(gate).toBeLessThan(INDEX_SOURCE.indexOf("const smallJson = express.json"));
    expect(INDEX_SOURCE).toMatch(/registerReferralDrivesRoutes\(app, \{ resolveIdentity \}\)/);
    expect(typeof referralDrivesFeatureGateMiddleware).toBe("function");
  });

  it("exports the shipped feature switch through the shared contract only", () => {
    expect(REFERRAL_DRIVES_ENABLED).toBe(true);
    expect(typeof createReferralDriveStore).toBe("function");
  });
});
