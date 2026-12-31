// CIRCLE-backend (D-476, migration 0165): Trusted Referral Circles API (REFERRAL_CIRCLES_ENABLED = true, shared/clientRouteFlags.ts:7).
// Pinned against the immutable 0165 migration, the shared contracts, the aggregate
// privacy helpers and the route boundary: create, join, invite rotation, leave and
// aggregate-only summaries. No member identity, contact field, money or priority.
import { readFileSync } from "node:fs";
import { getTableName, is, SQL } from "drizzle-orm";
import { getTableConfig, MySqlColumn, MySqlDialect, MySqlTable } from "drizzle-orm/mysql-core";
import express from "express";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { referralCircleMembers, referralCircles } from "../drizzle/schema";
import {
  REFERRAL_CIRCLE_CAPACITY_ERROR, REFERRAL_CIRCLES_ENABLED,
  type ReferralCircleCompanyAggregate, type ReferralCircleMembership, type ReferralCircleSummary,
} from "../shared/referralCircles";
import { DESIRED_COLUMNS, DESIRED_FOREIGN_KEYS, DESIRED_INDEXES, DESIRED_TABLES } from "./schemaReconcile";
import {
  buildCircleCompanyEntries, buildCircleMemberEntries, buildCircleOpenRequestEntries, circleDomainLookupKeys,
  createReferralCircleStore, deriveReferralCircleInviteCode, referralCircleInputMatches,
  referralCircleInviteHash, type ReferralCircleStore,
} from "./referralCirclesStore";
import {
  REFERRAL_CIRCLE_ERROR_MESSAGES, createReferralCirclesFeatureGate, referralCirclesFeatureGateMiddleware,
  registerReferralCirclesRoutes, type ReferralCircleRouteDeps, type ReferralCircleRouteIdentity,
} from "./referralCirclesRoutes";
import { captureServerError } from "./sentry";

vi.mock("./sentry", () => ({ captureServerError: vi.fn() }));

const CANARY = "Zq9SECRETx7";
const MIGRATION = readFileSync(new URL("../drizzle/deploy/0165_referral_circles.sql", import.meta.url), "utf8");
const INDEX_SOURCE = readFileSync(new URL("./_core/index.ts", import.meta.url), "utf8");
const NOW = new Date("2026-12-17T09:15:30.123Z");
const IDEMPOTENCY = "00000000-0000-4000-8000-000000000001";
const ROTATE_KEY = "00000000-0000-4000-8000-000000000002";
const INVITE_PATH = `/circles/join/${"a".repeat(43)}`;
const INVITE_CODE = "a".repeat(43);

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
  const definition = MIGRATION.match(new RegExp(`CREATE TABLE IF NOT EXISTS ${table} \\(([\\s\\S]*?)^\\) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;`, "m"))?.[1];
  if (!definition) throw new Error(`Missing immutable 0165 declaration: ${table}`);
  return clauses(definition);
}

const CIRCLE_TABLES = [
  { name: "referralCircles", table: referralCircles },
  { name: "referralCircleMembers", table: referralCircleMembers },
] as const;

function expectedIndexes(table: string): string[] {
  return migratedClauses(table).filter(clause => /^(primary key|unique key|key )/.test(clause)).map(clause => {
    const primary = clause.match(/^primary key\((.+)\)$/);
    if (primary) return normalize(`PRIMARY KEY (${primary[1]})`);
    const match = clause.match(/^(unique key|key) (\w+)\((.+)\)$/);
    if (!match) throw new Error(`Unrecognized migrated index: ${clause}`);
    return normalize(`${match[1].toUpperCase()} ${match[2]} (${match[3]})`);
  }).sort();
}

describe("referral circles exact 0165 schema and readiness metadata", () => {
  it.each(CIRCLE_TABLES)("$name implements every migrated column, default, key, foreign key and check exactly", ({ name, table }) => {
    const expected = migratedClauses(name);
    const config = getTableConfig(table);
    expect(getTableName(table)).toBe(name);
    const definitions = config.columns.map(column => {
      let definition = `${column.name} ${column.getSQLType()}`;
      definition += column.notNull ? " NOT NULL" : " NULL";
      if ("autoIncrement" in column && column.autoIncrement === true) definition += " AUTO_INCREMENT";
      return normalize(definition);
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

  it("registers every circle table, column, index and foreign key with schemaReconcile", () => {
    for (const { name } of CIRCLE_TABLES) {
      expect(DESIRED_TABLES.some(item => item.table === name)).toBe(true);
      const desiredSql = DESIRED_TABLES.find(item => item.table === name)?.createSql ?? "";
      expect(clauses(desiredSql.slice(desiredSql.indexOf("(") + 1, desiredSql.lastIndexOf(")")))).toEqual(migratedClauses(name));
      expect(DESIRED_COLUMNS.filter(item => item.table === name).map(item => normalize(`${item.column} ${item.definition}`)))
        .toEqual(migratedClauses(name).filter(clause => !/^(primary key|unique key|key |constraint )/.test(clause)));
      expect(DESIRED_INDEXES.filter(item => item.table === name).map(item => normalize(`${item.nonUnique ? "KEY" : item.name === "PRIMARY" ? "PRIMARY KEY" : "UNIQUE KEY"} ${item.name === "PRIMARY" ? "" : item.name} (${item.columns})`)).sort())
        .toEqual(expectedIndexes(name));
    }
    expect(DESIRED_FOREIGN_KEYS.filter(item => item.table.startsWith("referralCircle")).map(item => `${item.table}.${item.column}->${item.referencedTable}.${item.referencedColumn}`).sort()).toEqual([
      "referralCircleMembers.canonicalPersonId->canonicalPeople.id",
      "referralCircleMembers.circleId->referralCircles.id",
      "referralCircles.ownerCanonicalPersonId->canonicalPeople.id",
    ]);
  });

  it("reads the released shared switch (CIRCLE-release) and no environment in the route module", () => {
    expect(REFERRAL_CIRCLES_ENABLED).toBe(true);
    const routesSource = readFileSync(new URL("./referralCirclesRoutes.ts", import.meta.url), "utf8");
    expect(routesSource).not.toMatch(/process\.env|import\.meta\.env/);
    expect(typeof createReferralCircleStore).toBe("function");
  });
});

describe("referral circle store pure rules", () => {
  it("derives deterministic 43-character invite codes separated by purpose and hashes them to 64 hex", () => {
    const env = { JWT_SECRET: "test-circle-secret" };
    const created = deriveReferralCircleInviteCode(12, IDEMPOTENCY, "create", env);
    expect(created).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(deriveReferralCircleInviteCode(12, IDEMPOTENCY, "create", env)).toBe(created);
    expect(deriveReferralCircleInviteCode(13, IDEMPOTENCY, "create", env)).not.toBe(created);
    expect(deriveReferralCircleInviteCode(12, ROTATE_KEY, "create", env)).not.toBe(created);
    expect(deriveReferralCircleInviteCode(12, IDEMPOTENCY, "rotate", env)).not.toBe(created);
    expect(referralCircleInviteHash(created)).toMatch(/^[0-9a-f]{64}$/);
    expect(referralCircleInviteHash(created)).not.toBe(referralCircleInviteHash(deriveReferralCircleInviteCode(12, ROTATE_KEY, "create", env)));
  });

  it("treats an identical create retry as a replay and refuses any changed circle fact", () => {
    const stored = { name: "Bay Area Alumni", kind: "alumni" as const };
    expect(referralCircleInputMatches(stored, { name: "Bay Area Alumni", kind: "alumni", idempotencyKey: IDEMPOTENCY })).toBe(true);
    expect(referralCircleInputMatches(stored, { name: "Bay Area Alumni 2", kind: "alumni", idempotencyKey: IDEMPOTENCY })).toBe(false);
    expect(referralCircleInputMatches(stored, { name: "Bay Area Alumni", kind: "friends", idempotencyKey: IDEMPOTENCY })).toBe(false);
  });

  it("merges canonical aliases, keeps verified work emails and marks a suspended alias as excluded", () => {
    const entries = buildCircleMemberEntries({
      memberPersonIds: [3, 4, 5],
      people: [{ id: 3, suspended: false }, { id: 4, suspended: false }, { id: 5, suspended: false }],
      users: [
        { id: 10, canonicalPersonId: 3, suspended: false },
        { id: 11, canonicalPersonId: 3, suspended: false },
        { id: 12, canonicalPersonId: 4, suspended: true },
        { id: 13, canonicalPersonId: 5, suspended: false },
      ],
      profiles: [
        { userId: 10, workEmailDomain: "Acme.com", workEmailVerifiedAt: NOW },
        { userId: 11, workEmailDomain: "beta.io", workEmailVerifiedAt: NOW },
        { userId: 12, workEmailDomain: "gamma.io", workEmailVerifiedAt: NOW },
        { userId: 13, workEmailDomain: "unverified.io", workEmailVerifiedAt: null },
      ],
    });
    expect(entries).toHaveLength(3);
    expect(entries.find(entry => entry.canonicalPersonId === 3)).toMatchObject({
      userId: 10, canonicalPersonId: 3, userSuspended: false, personSuspended: false,
      verifiedWorkEmails: [
        { workEmailDomain: "Acme.com", workEmailVerifiedAt: NOW },
        { workEmailDomain: "beta.io", workEmailVerifiedAt: NOW },
      ],
    });
    expect(entries.find(entry => entry.canonicalPersonId === 4)).toMatchObject({ userId: 12, userSuspended: true, personSuspended: true });
    expect(entries.find(entry => entry.canonicalPersonId === 5)).toMatchObject({ verifiedWorkEmails: [] });
  });

  it("leaves a person under identity review out of members and requests, like a suspended person", () => {
    const people = [{ id: 3, suspended: false, reviewReason: "ambiguous_duplicate" }, { id: 4, suspended: false, reviewReason: null }];
    const users = [{ id: 10, canonicalPersonId: 3, suspended: false }, { id: 11, canonicalPersonId: 4, suspended: false }];
    const profiles = [{ userId: 10, workEmailDomain: "acme.com", workEmailVerifiedAt: NOW }];
    const members = buildCircleMemberEntries({ memberPersonIds: [3, 4], people, users, profiles });
    expect(members.find(entry => entry.canonicalPersonId === 3)).toMatchObject({ personSuspended: true });
    expect(members.find(entry => entry.canonicalPersonId === 4)).toMatchObject({ personSuspended: false });
    const requests = buildCircleOpenRequestEntries({
      memberPersonIds: [3, 4], people, users, profiles,
      requests: [{ companyDomain: "beta.io", seekerUserId: 10 }, { companyDomain: "beta.io", seekerUserId: 11 }],
    });
    expect(requests.find(entry => entry.seekerCanonicalPersonId === 3)).toMatchObject({ seekerPersonSuspended: true });
    expect(requests.find(entry => entry.seekerCanonicalPersonId === 4)).toMatchObject({ seekerPersonSuspended: false });
  });

  it("maps a work-email subdomain to its company, never to a separate entry, and never surfaces a hidden company's subdomain", () => {
    const entries = buildCircleCompanyEntries({
      domains: ["eu.contoso-labs.test", "eu.hidden.io", "mail.quiet.test", "quiet.test"],
      directory: [
        { companyId: 1, slug: "contoso", name: "Contoso", status: "listed", domains: ["contoso-labs.test"] },
        { companyId: 2, slug: "hidden", name: "Hidden Co", status: "hidden", domains: ["hidden.io"] },
      ],
    });
    expect(entries).toEqual(expect.arrayContaining([{ slug: "contoso", name: "Contoso", domains: ["contoso-labs.test"] }]));
    expect(entries.some(entry => entry.slug === "eu" || entry.domains.some(domain => domain.startsWith("eu.")))).toBe(false);
    const underDomain = (domain: string, root: string) => domain === root || domain.endsWith(`.${root}`);
    expect(entries.some(entry => entry.domains.some(domain => underDomain(domain, "hidden.io")))).toBe(false);
    // An unlisted employer's subdomain folds into its own root, so it is one entry.
    expect(entries.filter(entry => entry.domains.some(domain => underDomain(domain, "quiet.test")))).toEqual([{ slug: "quiet", name: "quiet.test", domains: ["mail.quiet.test", "quiet.test"] }]);
  });

  it("looks a work-email domain up together with its parent domains, so a subdomain finds its directory company", () => {
    expect(circleDomainLookupKeys(["eu.contoso-labs.test", "acme.com", "Acme.com", "a.b.c.example.org"]).sort()).toEqual([
      "acme.com", "b.c.example.org", "c.example.org", "contoso-labs.test", "eu.contoso-labs.test", "example.org", "a.b.c.example.org",
    ].sort());
  });

  it("maps only listed or factual opening-only companies and never exposes a hidden company", () => {
    const entries = buildCircleCompanyEntries({
      domains: ["acme.com", "acme.co.uk", "hidden.io", "Cedar-Labs.com", "cedar-labs.com", "bad domain"],
      directory: [
        { companyId: 1, slug: "acme", name: "Acme", status: "listed", domains: ["acme.com", "acme.co.uk"] },
        { companyId: 2, slug: "hidden", name: "Hidden Co", status: "hidden", domains: ["hidden.io"] },
      ],
    });
    expect(entries).toEqual(expect.arrayContaining([
      { slug: "acme", name: "Acme", domains: ["acme.co.uk", "acme.com"] },
      { slug: "cedar-labs", name: "cedar-labs.com", domains: ["cedar-labs.com"] },
    ]));
    expect(entries.some(entry => entry.slug === "hidden" || entry.domains.includes("hidden.io"))).toBe(false);
    expect(entries.some(entry => entry.domains.includes("bad domain"))).toBe(false);
    expect(entries.filter(entry => entry.slug === "acme")).toHaveLength(1);
  });

  it("maps only open requests from circle members with canonical suspension and verified work email facts", () => {
    const entries = buildCircleOpenRequestEntries({
      memberPersonIds: [3, 4],
      requests: [
        { companyDomain: "Acme.com", seekerUserId: 10 },
        { companyDomain: "other.io", seekerUserId: 12 },
        { companyDomain: "outsider.io", seekerUserId: 20 },
      ],
      people: [{ id: 3, suspended: false }, { id: 4, suspended: true }],
      users: [
        { id: 10, canonicalPersonId: 3, suspended: false },
        { id: 12, canonicalPersonId: 4, suspended: false },
        { id: 20, canonicalPersonId: 9, suspended: false },
      ],
      profiles: [{ userId: 10, workEmailDomain: "acme.com", workEmailVerifiedAt: NOW }],
    });
    expect(entries).toEqual([
      { companyDomain: "acme.com", seekerUserId: 10, seekerCanonicalPersonId: 3, seekerUserSuspended: false, seekerPersonSuspended: false,
        seekerVerifiedWorkEmails: [{ workEmailDomain: "acme.com", workEmailVerifiedAt: NOW }] },
      { companyDomain: "other.io", seekerUserId: 12, seekerCanonicalPersonId: 4, seekerUserSuspended: false, seekerPersonSuspended: true,
        seekerVerifiedWorkEmails: [] },
    ]);
  });
});

const OWNER_MEMBERSHIP: ReferralCircleMembership = {
  circleId: 12, name: "Bay Area Alumni", kind: "alumni", role: "owner", joinedAt: "2026-12-17T09:00:00.000Z",
};
const MEMBER_MEMBERSHIP: ReferralCircleMembership = { ...OWNER_MEMBERSHIP, role: "member" };
const COMPANY: ReferralCircleCompanyAggregate = {
  companySlug: "acme", companyName: "Acme",
  verifiedInsiders: { state: "count", people: 3 }, requestingPeople: { state: "few" },
};
const SUMMARY: ReferralCircleSummary = { circle: OWNER_MEMBERSHIP, companies: [COMPANY] };

const CREATE_INPUT = { name: "Bay Area Alumni", kind: "alumni" as const, idempotencyKey: IDEMPOTENCY };
const JOIN_INPUT = { inviteCode: INVITE_CODE, idempotencyKey: IDEMPOTENCY };
const REVOKE_INPUT = { circleId: 12, idempotencyKey: ROTATE_KEY };
const LEAVE_INPUT = { circleId: 12, idempotencyKey: ROTATE_KEY };
const IDENTITY: ReferralCircleRouteIdentity = { account: { id: 101 } };

function circleStore(overrides: Partial<ReferralCircleStore> = {}): ReferralCircleStore {
  return {
    create: vi.fn(async () => ({ ok: true as const, replayed: false, circle: OWNER_MEMBERSHIP, invitePath: INVITE_PATH })),
    join: vi.fn(async () => ({ ok: true as const, already: false, circle: MEMBER_MEMBERSHIP })),
    revokeInvite: vi.fn(async () => ({ ok: true as const, circleId: 12, invitePath: INVITE_PATH })),
    leave: vi.fn(async () => ({ ok: true as const, circleId: 12 })),
    summaries: vi.fn(async () => ({ ok: true as const, circles: [SUMMARY] })),
    ...overrides,
  };
}

type IdentityOption = ReferralCircleRouteIdentity | null | "throw";
function appFor(options: {
  enabled?: boolean; identity?: IdentityOption; store?: ReferralCircleStore;
  rateLimitMax?: number; now?: Date;
} = {}) {
  const app = express();
  app.use(createReferralCirclesFeatureGate(() => options.enabled ?? true));
  app.use(express.json());
  const resolveIdentity = vi.fn(async () => {
    if (options.identity === "throw") throw new Error(CANARY);
    return options.identity === undefined ? IDENTITY : options.identity ?? undefined;
  });
  const store = options.store ?? circleStore();
  const deps: ReferralCircleRouteDeps = {
    resolveIdentity, store, enabled: () => options.enabled ?? true, now: () => options.now ?? NOW,
    ...(options.rateLimitMax === undefined ? {} : { rateLimitMax: options.rateLimitMax }),
  };
  registerReferralCirclesRoutes(app, deps);
  return { app, resolveIdentity, store };
}

const post = (app: express.Express, path: string, body?: unknown) => request(app)
  .post(path).set("Sec-Fetch-Site", "same-origin").send(body === undefined ? {} : body);

describe("referral circle routes", () => {
  it("answers 404 on every circle route while the switch is off, before identity or storage", async () => {
    const { app, resolveIdentity, store } = appFor({ enabled: false });
    for (const response of [
      await request(app).get("/api/circles"),
      await post(app, "/api/circles", CREATE_INPUT),
      await post(app, "/api/circles/join", JOIN_INPUT),
      await post(app, "/api/circles/12/invite/revoke", REVOKE_INPUT),
      await post(app, "/api/circles/12/leave", LEAVE_INPUT),
    ]) {
      expect(response.status).toBe(404);
      expect(response.body).toEqual({ error: "Not found", code: "not_found" });
      expect(response.headers["cache-control"]).toBe("private, no-store");
    }
    expect(resolveIdentity).not.toHaveBeenCalled();
    expect(store.create).not.toHaveBeenCalled();
    expect(store.join).not.toHaveBeenCalled();
    expect(store.revokeInvite).not.toHaveBeenCalled();
    expect(store.leave).not.toHaveBeenCalled();
    expect(store.summaries).not.toHaveBeenCalled();
  });

  it("requires sign-in, refuses cross-site posts and scrubs a throwing identity resolver", async () => {
    const signedOut = appFor({ identity: null });
    for (const response of [
      await request(signedOut.app).get("/api/circles"),
      await post(signedOut.app, "/api/circles", CREATE_INPUT),
      await post(signedOut.app, "/api/circles/join", JOIN_INPUT),
      await post(signedOut.app, "/api/circles/12/invite/revoke", REVOKE_INPUT),
      await post(signedOut.app, "/api/circles/12/leave", LEAVE_INPUT),
    ]) {
      expect(response.status).toBe(401);
      expect(response.body).toEqual({ error: REFERRAL_CIRCLE_ERROR_MESSAGES.sign_in_required, code: "sign_in_required" });
    }
    expect(signedOut.store.create).not.toHaveBeenCalled();

    const crossSite = await request(appFor().app).post("/api/circles").set("Sec-Fetch-Site", "cross-site").send(CREATE_INPUT);
    expect(crossSite.status).toBe(403);
    expect(crossSite.body).toEqual({ error: REFERRAL_CIRCLE_ERROR_MESSAGES.forbidden_origin, code: "forbidden_origin" });

    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const thrown = await post(appFor({ identity: "throw" }).app, "/api/circles", CREATE_INPUT);
      expect(thrown.status).toBe(503);
      expect(thrown.body).toEqual({ error: REFERRAL_CIRCLE_ERROR_MESSAGES.temporarily_unavailable, code: "temporarily_unavailable" });
      expect(JSON.stringify(thrown.body)).not.toContain(CANARY);
      expect(captureServerError).toHaveBeenCalled();
      expect(errors.mock.calls.flat().join(" ")).not.toContain(CANARY);
    } finally { errors.mockRestore(); }
  });

  it("creates a circle with strict input parsing and replayed 200 responses", async () => {
    const { app, store } = appFor();
    const created = await post(app, "/api/circles", CREATE_INPUT);
    expect(created.status).toBe(201);
    expect(created.body).toEqual({ circle: OWNER_MEMBERSHIP, invitePath: INVITE_PATH });
    expect(created.headers["cache-control"]).toBe("private, no-store");
    expect(store.create).toHaveBeenCalledWith({ userId: 101, input: CREATE_INPUT, now: NOW });

    const replayStore = circleStore({ create: vi.fn(async () => ({ ok: true as const, replayed: true, circle: OWNER_MEMBERSHIP, invitePath: INVITE_PATH })) });
    const replayed = await post(appFor({ store: replayStore }).app, "/api/circles", CREATE_INPUT);
    expect(replayed.status).toBe(200);
    expect(replayed.body).toEqual({ circle: OWNER_MEMBERSHIP, invitePath: INVITE_PATH });

    const conflict = appFor({ store: circleStore({ create: vi.fn(async () => ({ ok: false as const, error: "operation_conflict" as const })) }) });
    const conflicted = await post(conflict.app, "/api/circles", CREATE_INPUT);
    expect(conflicted.status).toBe(409);
    expect(conflicted.body).toEqual({ error: REFERRAL_CIRCLE_ERROR_MESSAGES.operation_conflict, code: "operation_conflict" });

    const invalid = appFor();
    for (const body of [
      { ...CREATE_INPUT, name: " " },
      { ...CREATE_INPUT, kind: "company" },
      { ...CREATE_INPUT, idempotencyKey: "retry me" },
      { ...CREATE_INPUT, ownerUserId: 42 },
    ]) {
      const response = await post(invalid.app, "/api/circles", body);
      expect(response.status, JSON.stringify(body)).toBe(400);
      expect(response.body).toEqual({ error: REFERRAL_CIRCLE_ERROR_MESSAGES.invalid_input, code: "invalid_input" });
    }
    expect(invalid.store.create).not.toHaveBeenCalled();
  });

  it("joins with an opaque invite code, refuses capacity and hides unknown invites", async () => {
    const joined = appFor();
    const created = await post(joined.app, "/api/circles/join", JOIN_INPUT);
    expect(created.status).toBe(201);
    expect(created.body).toEqual({ circle: MEMBER_MEMBERSHIP });
    expect(joined.store.join).toHaveBeenCalledWith({ userId: 101, input: JOIN_INPUT, now: NOW });

    const already = appFor({ store: circleStore({ join: vi.fn(async () => ({ ok: true as const, already: true, circle: MEMBER_MEMBERSHIP })) }) });
    expect((await post(already.app, "/api/circles/join", JOIN_INPUT)).status).toBe(200);

    const full = appFor({ store: circleStore({ join: vi.fn(async () => ({ ok: false as const, error: "circle_full" as const })) }) });
    const fullResponse = await post(full.app, "/api/circles/join", JOIN_INPUT);
    expect(fullResponse.status).toBe(409);
    expect(fullResponse.body).toEqual({ error: REFERRAL_CIRCLE_CAPACITY_ERROR, code: "circle_full" });

    const hidden = appFor({ store: circleStore({ join: vi.fn(async () => ({ ok: false as const, error: "not_available" as const })) }) });
    const hiddenResponse = await post(hidden.app, "/api/circles/join", JOIN_INPUT);
    expect(hiddenResponse.status).toBe(404);
    expect(hiddenResponse.body).toEqual({ error: REFERRAL_CIRCLE_ERROR_MESSAGES.not_available, code: "not_available" });

    const invalid = appFor();
    for (const body of [{ inviteCode: "short", idempotencyKey: IDEMPOTENCY }, { inviteCode: INVITE_CODE, idempotencyKey: "bad" }, { ...JOIN_INPUT, userId: 7 }]) {
      expect((await post(invalid.app, "/api/circles/join", body)).status).toBe(400);
    }
    expect(invalid.store.join).not.toHaveBeenCalled();
  });

  it("rotates the invite only for the owner and validates the path id against the body", async () => {
    const rotated = appFor();
    const response = await post(rotated.app, "/api/circles/12/invite/revoke", REVOKE_INPUT);
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ circleId: 12, invitePath: INVITE_PATH });
    expect(rotated.store.revokeInvite).toHaveBeenCalledWith({ userId: 101, input: REVOKE_INPUT, now: NOW });

    const disabled = appFor({ store: circleStore({ revokeInvite: vi.fn(async () => ({ ok: true as const, circleId: 12, invitePath: null })) }) });
    expect((await post(disabled.app, "/api/circles/12/invite/revoke", REVOKE_INPUT)).body).toEqual({ circleId: 12, invitePath: null });

    const stranger = appFor({ store: circleStore({ revokeInvite: vi.fn(async () => ({ ok: false as const, error: "owner_required" as const })) }) });
    const refused = await post(stranger.app, "/api/circles/12/invite/revoke", REVOKE_INPUT);
    expect(refused.status).toBe(403);
    expect(refused.body).toEqual({ error: REFERRAL_CIRCLE_ERROR_MESSAGES.owner_required, code: "owner_required" });

    const mismatched = await post(appFor().app, "/api/circles/12/invite/revoke", { ...REVOKE_INPUT, circleId: 13 });
    expect(mismatched.status).toBe(400);
    const badId = await post(appFor().app, "/api/circles/abc/invite/revoke", REVOKE_INPUT);
    expect(badId.status).toBe(400);
  });

  it("lets a member leave, refuses the owner with a plain message and answers idempotently", async () => {
    const left = appFor();
    const response = await post(left.app, "/api/circles/12/leave", LEAVE_INPUT);
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ circleId: 12, left: true });
    expect(left.store.leave).toHaveBeenCalledWith({ userId: 101, input: LEAVE_INPUT, now: NOW });

    const owner = appFor({ store: circleStore({ leave: vi.fn(async () => ({ ok: false as const, error: "owner_cannot_leave" as const })) }) });
    const ownerResponse = await post(owner.app, "/api/circles/12/leave", LEAVE_INPUT);
    expect(ownerResponse.status).toBe(409);
    expect(ownerResponse.body).toEqual({ error: REFERRAL_CIRCLE_ERROR_MESSAGES.owner_cannot_leave, code: "owner_cannot_leave" });

    expect((await post(appFor().app, "/api/circles/12/leave", { ...LEAVE_INPUT, circleId: 13 })).status).toBe(400);
    expect((await post(appFor().app, "/api/circles/12/leave", { ...LEAVE_INPUT, extra: true })).status).toBe(400);
  });

  it("returns aggregate-only summaries and refuses a payload carrying individual member data", async () => {
    const { app, store } = appFor();
    const response = await request(app).get("/api/circles");
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ circles: [SUMMARY] });
    expect(response.headers["cache-control"]).toBe("private, no-store");
    expect(store.summaries).toHaveBeenCalledWith({ userId: 101 });

    const leaked = appFor({ store: circleStore({ summaries: vi.fn(async () => ({ ok: true as const, circles: [{ ...SUMMARY, members: [{ userId: 1 }] }] as never })) }) });
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const refused = await request(leaked.app).get("/api/circles");
      expect(refused.status).toBe(503);
      expect(refused.body).toEqual({ error: REFERRAL_CIRCLE_ERROR_MESSAGES.temporarily_unavailable, code: "temporarily_unavailable" });
      expect(JSON.stringify(refused.body)).not.toContain("members");
      expect(captureServerError).toHaveBeenCalled();
    } finally { errors.mockRestore(); }
  });

  it("scrubs store failures to 503 without leaking the caught error and rate-limits per route", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const failing = circleStore({
        create: vi.fn(async () => { throw new Error(CANARY); }),
        join: vi.fn(async () => { throw new Error(CANARY); }),
        revokeInvite: vi.fn(async () => { throw new Error(CANARY); }),
        leave: vi.fn(async () => { throw new Error(CANARY); }),
        summaries: vi.fn(async () => { throw new Error(CANARY); }),
      });
      const app = appFor({ store: failing }).app;
      for (const response of [
        await post(app, "/api/circles", CREATE_INPUT),
        await post(app, "/api/circles/join", JOIN_INPUT),
        await post(app, "/api/circles/12/invite/revoke", REVOKE_INPUT),
        await post(app, "/api/circles/12/leave", LEAVE_INPUT),
        await request(app).get("/api/circles"),
      ]) {
        expect(response.status).toBe(503);
        expect(response.body).toEqual({ error: REFERRAL_CIRCLE_ERROR_MESSAGES.temporarily_unavailable, code: "temporarily_unavailable" });
        expect(JSON.stringify(response.body)).not.toContain(CANARY);
      }
      expect(errors.mock.calls.flat().join(" ")).not.toContain(CANARY);
    } finally { errors.mockRestore(); }

    const limited = appFor({ rateLimitMax: 1 });
    expect((await post(limited.app, "/api/circles", CREATE_INPUT)).status).toBe(201);
    const second = await post(limited.app, "/api/circles", CREATE_INPUT);
    expect(second.status).toBe(429);
    expect(second.body).toEqual({ error: REFERRAL_CIRCLE_ERROR_MESSAGES.rate_limited, code: "rate_limited" });
    expect(second.headers["retry-after"]).toBe("60");
    expect(limited.store.create).toHaveBeenCalledTimes(1);
  });
});

describe("referral circles early feature gate and server wiring", () => {
  it("answers 404 only on the circle paths while off and never touches other routes", async () => {
    const app = express();
    app.use(createReferralCirclesFeatureGate(() => false));
    app.use((_req, res) => { res.json({ reached: true }); });
    for (const path of ["/api/circles", "/api/circles/join", "/api/circles/12/invite/revoke", "/api/circles/12/leave"]) {
      const response = await request(app).post(path);
      expect(response.status, path).toBe(404);
      expect(response.body).toEqual({ error: "Not found", code: "not_found" });
      expect(response.headers["cache-control"], path).toBe("private, no-store");
    }
    expect((await request(app).post("/api/drives")).body).toEqual({ reached: true });
    expect((await request(app).get("/api/circles-other")).body).toEqual({ reached: true });
  });

  it("installs the feature gate before body parsing and registers the routes in production", () => {
    const gate = INDEX_SOURCE.indexOf("app.use(referralCirclesFeatureGateMiddleware)");
    expect(gate).toBeGreaterThan(0);
    expect(gate).toBeLessThan(INDEX_SOURCE.indexOf("const smallJson = express.json"));
    expect(INDEX_SOURCE).toMatch(/registerReferralCirclesRoutes\(app, \{ resolveIdentity \}\)/);
    expect(typeof referralCirclesFeatureGateMiddleware).toBe("function");
  });
});
