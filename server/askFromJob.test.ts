import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getTableColumns, getTableName, SQL, type SQL as SQLQuery } from "drizzle-orm";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import {
  askCosts, askWorkItems, bandedReferralBalances, canonicalPeople, catalogJobs,
  companies, companyDomains, companyJobSources, companyOpportunities,
  jobs, notifications, operationalActivityLogs, planCreditGrants,
  profiles, promoCreditGrants, referralAttachments, referralDocumentAccessGrants,
  referralRequestPasses, referralRequestSaves, referralRequests, referralReviewDeliveries,
  referralTransitionEvents, referrerReviewEmailLinks, savedRoles, tokenBalances, tokenTransactions,
  users, workItems,
} from "../drizzle/schema";
import { currentMonthlyCycleKey } from "../shared/subscriptionPlans";
import { sameAcceptedAskCost } from "../shared/acceptedAskCost";
import {
  createCompanyReferralRequest, createReferralRequest, listJobs, listSavedRoles, previewBandedAskCost, resolveEmployerDomainFromTargetUrl, setSavedRole,
  type CreateCompanyReferralInput,
} from "./db";
import type * as ReferralTitleModule from "./referralTitle";

const mocks = vi.hoisted(() => ({ drizzle: vi.fn(), createPool: vi.fn(), resolveTitle: vi.fn<() => Promise<string | null>>(), fetchPage: vi.fn<(url: string) => Promise<{ canonicalUrl: string; body: string }>>() }));
vi.mock("drizzle-orm/mysql2", () => ({ drizzle: mocks.drizzle }));
vi.mock("mysql2/promise", () => ({ createPool: mocks.createPool }));
vi.mock("./jobLinkPreview", async original => ({
  ...await original<typeof import("./jobLinkPreview")>(),
  fetchPublicJobLink: mocks.fetchPage,
}));
vi.mock("./referralTitle", async original => ({
  ...await original<typeof ReferralTitleModule>(),
  resolveReferralRoleTitle: mocks.resolveTitle,
}));

const dialect = new MySqlDialect();
const NOW = Date.parse("2026-10-17T12:00:00.000Z");
const DAY = 24 * 60 * 60 * 1000;
const SEEKER = 7;
const REFERRER = 9;
const OPENAI_URL = "https://jobs.ashbyhq.com/openai/7200090e-a3fe-49f4-8e02-f2df58d46d1a/application";

type Row = Record<string, unknown>;
const TABLES = [
  bandedReferralBalances, askCosts, askWorkItems, canonicalPeople, catalogJobs,
  companies, companyDomains, companyJobSources, companyOpportunities,
  jobs, notifications, operationalActivityLogs, planCreditGrants, profiles,
  promoCreditGrants, referralAttachments, referralDocumentAccessGrants,
  referralRequestPasses, referralRequestSaves, referralRequests,
  referralReviewDeliveries, referralTransitionEvents, referrerReviewEmailLinks,
  tokenBalances, tokenTransactions, users, workItems, savedRoles,
];
const COLUMNS_BY_NAME = new Map(TABLES.map(table => [getTableName(table), Object.keys(getTableColumns(table))]));

let rows: Record<string, Row[]>;
let sequence: Record<string, number>;

const tableNameOf = (table: unknown) => getTableName(table as never);
const bucket = (table: unknown) => (rows[tableNameOf(table)] ??= []);

function flatten(parts: Array<{ table: string; row: Row | null }>): Record<string, unknown> {
  const flat: Record<string, unknown> = {};
  for (const part of parts) for (const column of COLUMNS_BY_NAME.get(part.table) ?? []) flat[`${part.table}.${column}`] = part.row ? part.row[column] ?? null : null;
  return flat;
}

const asMs = (value: unknown) => {
  if (value instanceof Date) return value.getTime();
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(\.\d+)?$/.test(value)) return Date.parse(`${value.replace(" ", "T")}Z`);
  return value;
};

function splitTopLevel(sql: string, operator: string): string[] {
  const parts: string[] = [];
  let depth = 0; let start = 0; let i = 0;
  while (i < sql.length) {
    if (sql[i] === "(") depth++;
    else if (sql[i] === ")") depth--;
    else if (depth === 0 && sql.startsWith(operator, i)) { parts.push(sql.slice(start, i)); i += operator.length; start = i; continue; }
    i++;
  }
  parts.push(sql.slice(start));
  return parts;
}

const ATOM = /^`([^`]+)`\.`([^`]+)`\s*(?:(is not null|is null)|(<>|<=|>=|=|<|>)\s*(?:(`([^`]+)`\.`([^`]+)`)|\?))$/i;
const COUNT_ALL = /^count\(\*\)$/i;
const COUNT_COLUMN = /^count\(`([^`]+)`\.`([^`]+)`\)$/i;
const sqlTextOf = (value: unknown): string | null => (value instanceof SQL ? dialect.sqlToQuery(value).sql.trim() : null);

function compareValues(a: unknown, b: unknown): number {
  const av = asMs(a); const bv = asMs(b);
  const aNull = av === null || av === undefined; const bNull = bv === null || bv === undefined;
  if (aNull && bNull) return 0;
  if (aNull) return -1;
  if (bNull) return 1;
  if (typeof av === "number" && typeof bv === "number") return av === bv ? 0 : av < bv ? -1 : 1;
  const as = String(av); const bs = String(bv);
  return as === bs ? 0 : as < bs ? -1 : 1;
}

function matches(condition: unknown, flat: Record<string, unknown>): boolean {
  const query = dialect.sqlToQuery(condition as SQLQuery);
  const cursor = { index: 0 };
  let scope = flat;
  const unwrap = (sql: string): string => {
    let text = sql.trim();
    while (text.startsWith("(")) {
      let depth = 0; let closesAt = -1;
      for (let i = 0; i < text.length; i++) {
        if (text[i] === "(") depth++;
        else if (text[i] === ")") { depth--; if (depth === 0) { closesAt = i; break; } }
      }
      if (closesAt !== text.length - 1) break;
      text = text.slice(1, -1).trim();
    }
    return text;
  };
  const evaluate = (sql: string): boolean => {
    const trimmed = unwrap(sql);
    if (!trimmed) return true;
    const orParts = splitTopLevel(trimmed, " or ");
    if (orParts.length > 1) return orParts.map(evaluate).some(Boolean);
    const andParts = splitTopLevel(trimmed, " and ");
    if (andParts.length > 1) return andParts.map(evaluate).every(Boolean);
    const inMatch = /^`([^`]+)`\.`([^`]+)` in \((.+)\)$/.exec(trimmed);
    if (inMatch) {
      const size = (inMatch[3].match(/\?/g) ?? []).length;
      const values = query.params.slice(cursor.index, cursor.index + size);
      cursor.index += size;
      return values.includes(scope[`${inMatch[1]}.${inMatch[2]}`]);
    }
    const existsMatch = /^exists \(select 1 from `([^`]+)` where (.+)\)$/.exec(trimmed);
    if (existsMatch) {
      const [, table, inner] = existsMatch;
      const start = cursor.index; const outer = scope;
      let found = false;
      for (const row of rows[table] ?? []) {
        cursor.index = start;
        scope = { ...outer, ...flatten([{ table, row }]) };
        if (evaluate(inner)) found = true;
      }
      scope = outer;
      cursor.index = start + (inner.match(/\?/g) ?? []).length;
      return found;
    }
    const match = ATOM.exec(trimmed);
    if (!match) throw new Error(`fixture cannot evaluate: ${trimmed}`);
    const value = scope[`${match[1]}.${match[2]}`];
    const [, , , nullOp, compareOp, rightColumn, rightTable, rightName] = match;
    if (nullOp) return /is not null/i.test(nullOp) ? value !== null && value !== undefined : value === null || value === undefined;
    const right = rightColumn ? scope[`${rightTable}.${rightName}`] : query.params[cursor.index++];
    if (compareOp === "=") return asMs(value) === asMs(right);
    if (compareOp === "<>") return asMs(value) !== asMs(right);
    const left = asMs(value); const bound = asMs(right);
    if (typeof left !== "number" || typeof bound !== "number") return false;
    if (compareOp === "<") return left < bound;
    if (compareOp === "<=") return left <= bound;
    if (compareOp === ">") return left > bound;
    if (compareOp === ">=") return left >= bound;
    return false;
  };
  return evaluate(query.sql);
}

function fixtureDatabase() {
  const select = (projection?: Record<string, unknown>) => {
    const state = { from: null as unknown, joins: [] as Array<{ table: unknown; on: unknown; kind: "inner" | "left" }>, where: null as unknown, groups: [] as unknown[], orders: [] as Array<{ table: string; column: string; direction: number }> };
    const project = (combo: Array<{ table: string; row: Row | null }>): Row => {
      if (!projection) return Object.assign({}, ...combo.map(part => (part.row ? structuredClone(part.row) : {})));
      const flat = flatten(combo);
      const out: Row = {};
      for (const [key, value] of Object.entries(projection)) {
        if (value instanceof SQL) {
          const text = sqlTextOf(value);
          const col = text ? /^`([^`]+)`\.`([^`]+)`$/.exec(text) : null;
          out[key] = col ? flat[`${col[1]}.${col[2]}`] ?? null : null;
        } else {
          out[key] = flat[`${tableNameOf((value as { table: unknown }).table)}.${(value as { name: string }).name}`] ?? null;
        }
      }
      return out;
    };
    const run = (): Row[] => {
      const fromName = tableNameOf(state.from);
      let combos: Array<Array<{ table: string; row: Row | null }>> = (bucket(state.from) ?? []).map(row => [{ table: fromName, row }]);
      for (const join of state.joins) {
        const name = tableNameOf(join.table);
        const next: Array<Array<{ table: string; row: Row | null }>> = [];
        for (const combo of combos) {
          const matched = bucket(join.table).filter(candidate => matches(join.on, flatten([...combo, { table: name, row: candidate }])));
          for (const candidate of matched) next.push([...combo, { table: name, row: candidate }]);
          if (join.kind === "left" && matched.length === 0) next.push([...combo, { table: name, row: null }]);
        }
        combos = next;
      }
      if (state.where) combos = combos.filter(combo => matches(state.where, flatten(combo)));
      if (state.orders.length) combos = [...combos].sort((a, b) => {
        const fa = flatten(a); const fb = flatten(b);
        for (const order of state.orders) {
          const result = compareValues(fa[`${order.table}.${order.column}`], fb[`${order.table}.${order.column}`]);
          if (result !== 0) return result * order.direction;
        }
        return 0;
      });
      const entries = projection ? Object.entries(projection) : [];
      const onlyCounts = entries.length > 0 && entries.every(([, value]) => { const text = sqlTextOf(value); return text !== null && (COUNT_ALL.test(text) || COUNT_COLUMN.test(text)); });
      if (onlyCounts && state.groups.length === 0) {
        return [Object.fromEntries(entries.map(([key, value]) => {
          const column = COUNT_COLUMN.exec(sqlTextOf(value)!);
          return [key, column
            ? combos.filter(combo => { const cell = flatten(combo)[`${column[1]}.${column[2]}`]; return cell !== null && cell !== undefined; }).length
            : combos.length];
        }))];
      }
      return combos.map(project);
    };
    const slice = (n: number) => run().slice(0, n);
    const chain = {
      from: (table: unknown) => { state.from = table; return chain; },
      innerJoin: (table: unknown, on: unknown) => { state.joins.push({ table, on, kind: "inner" }); return chain; },
      leftJoin: (table: unknown, on: unknown) => { state.joins.push({ table, on, kind: "left" }); return chain; },
      where: (condition: unknown) => { state.where = condition; return chain; },
      groupBy: (...group: unknown[]) => { state.groups = group; return chain; },
      orderBy: (...order: unknown[]) => {
        for (const term of order) {
          const match = /^`([^`]+)`\.`([^`]+)`\s+(asc|desc)$/i.exec(sqlTextOf(term) ?? "");
          if (match) state.orders.push({ table: match[1], column: match[2], direction: match[3].toLowerCase() === "desc" ? -1 : 1 });
        }
        return chain;
      },
      limit: (n: number) => ({ for: async (_mode: string) => slice(n), then: (resolve: (v: unknown) => unknown, reject?: (e: unknown) => unknown) => Promise.resolve(slice(n)).then(resolve, reject) }),
      for: async (_mode: string) => run(),
      then: (resolve: (v: unknown) => unknown, reject?: (e: unknown) => unknown) => Promise.resolve(run()).then(resolve, reject),
    };
    return chain;
  };
  const update = (table: unknown) => ({
    set: (patch: Row) => ({
      where: async (condition: unknown) => {
        const matched = bucket(table).filter(row => matches(condition, flatten([{ table: tableNameOf(table), row }])));
        for (const row of matched) for (const [key, value] of Object.entries(patch)) row[key] = structuredClone(value);
        return [{ affectedRows: matched.length }];
      },
    }),
  });
  const insert = (table: unknown) => ({
    values: (input: Row | Row[]) => {
      const name = tableNameOf(table);
      const insertedIds: number[] = [];
      for (const item of Array.isArray(input) ? input : [input]) {
        const id = (sequence[name] = (sequence[name] ?? 0) + 1);
        insertedIds.push(id);
        bucket(table).push({ id, ...structuredClone(item) });
      }
      return Object.assign(Promise.resolve([{ affectedRows: 1, insertId: insertedIds[0] }]), { onDuplicateKeyUpdate: async () => [{ affectedRows: 1 }] });
    },
  });
  const api = { select, update, insert };
  return { ...api, transaction: async (cb: (tx: unknown) => Promise<unknown>) => {
    const before = structuredClone({ rows, sequence });
    try { return await cb(api); }
    catch (error) { rows = before.rows; sequence = before.sequence; throw error; }
  } };
}

const referrerProfile = (userId: number, domain = "acme.com") => ({
  id: userId, userId, accountType: "referrer", workEmailDomain: domain,
  workEmailVerifiedAt: new Date(NOW - 30 * DAY), paused: false, notifyNewAsk: true, referralCapacity: null,
});

const wallet = (plan = "momentum"): Row => ({
  id: 1, userId: SEEKER, role: "job_seeker", balance: 0, monthlyCreditsRemaining: 3, monthlyAllowance: 3,
  monthlyCycleKey: currentMonthlyCycleKey(new Date(NOW)), plan, subscriptionId: `sub_${plan}`,
  subscriptionStatus: "active", subscriptionCurrency: null, subscriptionCurrentTermStart: null,
  subscriptionCurrentTermEnd: new Date(NOW + 20 * DAY), subscriptionResourceVersion: null,
});

function seed() {
  rows = {
    users: [
      { id: SEEKER, name: "Sam Seeker", email: "sam@example.com", suspended: false, canonicalPersonId: null },
      { id: REFERRER, name: "Maya Chen", email: "maya@acme.com", suspended: false, canonicalPersonId: null },
    ],
    canonicalPeople: [],
    companyCoverageInvitations: [],
    profiles: [referrerProfile(REFERRER, "acme.com")],
    jobs: [],
    tokenBalances: [wallet("momentum")],
    bandedReferralBalances: [
      { id: 1, userId: SEEKER, plan: "momentum", includedCycleKey: currentMonthlyCycleKey(new Date(NOW)), includedRemaining: 2, purchasedRemaining: 0, updatedAt: new Date(NOW) },
    ],
    tokenTransactions: [],
    planCreditGrants: [],
    promoCreditGrants: [],
    referralRequests: [],
    referralAttachments: [
      { id: 41, ownerId: SEEKER, referralRequestId: null, fileName: "resume.pdf", fileKey: "private/resume", mimeType: "application/pdf", fileSize: 3 },
      { id: 42, ownerId: SEEKER, referralRequestId: null, fileName: "resume2.pdf", fileKey: "private/resume2", mimeType: "application/pdf", fileSize: 3 },
    ],
    workItems: [],
    askCosts: [],
    askWorkItems: [],
    notifications: [],
    referrerReviewEmailLinks: [],
    referralReviewDeliveries: [],
    companies: [
      { id: 1, slug: "stripe", name: "Stripe", initials: "S", industry: "Fintech", location: "SF", functions: "[]", blurb: "Payments", status: "listed", sortOrder: 0 },
      { id: 2, slug: "airbnb", name: "Airbnb", initials: "A", industry: "Travel", location: "SF", functions: "[]", blurb: "Travel", status: "listed", sortOrder: 1 },
      { id: 3, slug: "acme", name: "Acme", initials: "A", industry: "Tech", location: "Global", functions: "[]", blurb: "Tech", status: "listed", sortOrder: 2 },
      { id: 4, slug: "openai", name: "OpenAI", initials: "O", industry: "Tech", location: "Global", functions: "[]", blurb: "AI", status: "listed", sortOrder: 3 } satisfies typeof companies.$inferInsert,
    ],
    companyDomains: [
      { id: 1, companyId: 1, domain: "stripe.com", isPrimary: true },
      { id: 2, companyId: 2, domain: "airbnb.com", isPrimary: true },
      { id: 3, companyId: 3, domain: "acme.com", isPrimary: true },
      { id: 4, companyId: 4, domain: "openai.org", isPrimary: false } satisfies typeof companyDomains.$inferInsert,
      { id: 5, companyId: 4, domain: "openai.com", isPrimary: true } satisfies typeof companyDomains.$inferInsert,
    ],
    companyJobSources: [
      { id: 1, companyId: 1, provider: "greenhouse", boardToken: "stripe", evidenceUrl: "https://stripe.com/jobs", status: "verified" },
      { id: 2, companyId: 2, provider: "greenhouse", boardToken: "airbnb", evidenceUrl: "https://airbnb.com/jobs", status: "verified" },
      { id: 3, companyId: 3, provider: "greenhouse", boardToken: "acme", evidenceUrl: "https://acme.com/jobs", status: "verified" },
      { id: 4, companyId: 4, provider: "ashby", boardToken: "openai", evidenceUrl: "https://openai.com/careers", status: "verified" } satisfies typeof companyJobSources.$inferInsert,
    ],
    catalogJobs: [
      {
        id: 101,
        companyId: 1, // Stripe (no referrers)
        sourceId: 1,
        externalId: "ext-101",
        title: "Senior Backend Engineer",
        rawLocation: "San Francisco, CA",
        locations: '["San Francisco, CA"]',
        workMode: "hybrid",
        department: "Engineering",
        jobFunction: "Engineering",
        level: 4,
        applyUrl: "https://boards.greenhouse.io/stripe/jobs/101",
        snippet: "Build resilient payment infrastructure and global API services.",
        publishedAt: new Date(NOW - DAY),
        closedAt: null,
      },
      {
        id: 102,
        companyId: 2, // Airbnb
        sourceId: 2,
        externalId: "ext-102",
        title: "Staff Product Designer",
        rawLocation: "Remote",
        locations: '["Remote"]',
        workMode: "remote",
        department: "Design",
        jobFunction: "Design",
        level: 5,
        applyUrl: "https://boards.greenhouse.io/airbnb/jobs/102",
        snippet: "Lead design across host experience and search interfaces.",
        publishedAt: new Date(NOW - DAY),
        closedAt: null,
      },
      {
        id: 103, // Closed catalog job
        companyId: 1,
        sourceId: 1,
        externalId: "ext-103",
        title: "Staff Data Scientist",
        rawLocation: "Seattle, WA",
        locations: '["Seattle, WA"]',
        workMode: "onsite",
        department: "Data",
        jobFunction: "Data",
        level: 5,
        applyUrl: "https://boards.greenhouse.io/stripe/jobs/103",
        snippet: "Lead data modeling and transaction scoring pipelines.",
        publishedAt: new Date(NOW - 10 * DAY),
        closedAt: new Date(NOW - DAY), // closed
      },
      {
        id: 104, // Acme catalog job (has referrer at acme.com)
        companyId: 3,
        sourceId: 3,
        externalId: "ext-104",
        title: "Principal Infrastructure Engineer",
        rawLocation: "New York, NY",
        locations: '["New York, NY"]',
        workMode: "onsite",
        department: "Infrastructure",
        jobFunction: "Engineering",
        level: 6,
        applyUrl: "https://boards.greenhouse.io/acme/jobs/104",
        snippet: "Scale platform infrastructure and distributed cloud systems.",
        publishedAt: new Date(NOW - DAY),
        closedAt: null,
      },
    ],
    companyOpportunities: [
      {
        id: 201,
        ownerId: REFERRER,
        companyDomain: "acme.com",
        kind: "hiring_now",
        roleTitle: "Staff Systems Engineer",
        targetRoleUrl: "https://careers.acme.com/jobs/staff-systems",
        location: "New York, NY",
        compensation: "$200,000 - $250,000",
        isActive: true,
        expiresAt: new Date(NOW + 10 * DAY),
      },
    ],
  };
  sequence = Object.fromEntries(TABLES.map(table => [tableNameOf(table), bucket(table).length]));
  mocks.drizzle.mockReturnValue(fixtureDatabase());
}

describe("D-174-ask-from-job (D-193 §5.8)", () => {
  beforeEach(() => {
    vi.stubEnv("DATABASE_URL", "mysql://fixture:fixture@localhost/fixture");
    mocks.createPool.mockResolvedValue({});
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    mocks.resolveTitle.mockReset().mockResolvedValue(null);
    mocks.fetchPage.mockReset().mockRejectedValue(new Error("page unavailable"));
    vi.useFakeTimers({ now: NOW });
    seed();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  it("resolves an OpenAI Ashby link without OpenAI referrers and creates a hidden waiting request at zero cost", async () => {
    vi.stubEnv("BANDED_SALES_ENABLED", "true");
    expect(rows.profiles.every(profile => profile.workEmailDomain !== "openai.com")).toBe(true);
    expect(await resolveEmployerDomainFromTargetUrl(OPENAI_URL)).toBe("openai.com");
    const balances = structuredClone({ token: rows.tokenBalances, banded: rows.bandedReferralBalances });
    const quote = await previewBandedAskCost(SEEKER, { targetRoleUrl: OPENAI_URL });
    expect(quote).toMatchObject({ coverageStatus: "waiting_for_company_coverage", cost: 0, acceptedCost: { units: 0, source: [] } });
    const result = await createCompanyReferralRequest(SEEKER, {
      targetRoleUrl: OPENAI_URL, attachmentIds: [41], idempotencyKey: "known-ashby-waiting", personalPitch: "A relevant engineering reason.", expectedCost: quote.acceptedCost,
    });
    expect(result).toMatchObject({ companyDomain: "openai.com", coverageStatus: "waiting_for_company_coverage", notifiedEmployees: 0 });
    expect(result.chargedCost).toBeUndefined();
    expect(rows.referralRequests).toMatchObject([{ status: "pending", waitingForCoverage: true, coverageVisibleAt: null, referrerId: null }]);
    expect(rows.jobs).toMatchObject([{ company: "openai.com", targetRoleUrl: OPENAI_URL, isPrivateReferral: true }]);
    expect(rows.tokenTransactions).toEqual([]);
    expect(rows.tokenBalances).toEqual(balances.token);
    expect(rows.bandedReferralBalances).toEqual(balances.banded);
    expect(rows.referralReviewDeliveries).toEqual([]);
    expect(rows.notifications).toEqual([]);
    expect(mocks.fetchPage).not.toHaveBeenCalled();
  });

  it("offers opt-in source evidence while keeping the one-argument resolver a domain string", async () => {
    expect(await resolveEmployerDomainFromTargetUrl(OPENAI_URL, { withEvidence: true })).toEqual({ domain: "openai.com", evidence: "verified-job-source", companyName: "OpenAI" });
    expect(await resolveEmployerDomainFromTargetUrl("https://careers.openai.com/jobs/1", { withEvidence: true })).toEqual({ domain: "openai.com", evidence: "direct-domain" });
    expect(await resolveEmployerDomainFromTargetUrl("https://linkedin.com/jobs/view/4446365088", { withEvidence: true })).toMatchObject({ domain: "ethos.com", evidence: "reviewed-listing" });
    expect(await resolveEmployerDomainFromTargetUrl(OPENAI_URL)).toBe("openai.com");
    expect(mocks.fetchPage).not.toHaveBeenCalled();
  });

  it("SEARCH-own-job-page-link (D-866): resolves a SkipWait job page URL to the catalog job's real employer, never skipwait.me", async () => {
    const ownJobUrl = "https://skipwait.me/jobs/101-senior-backend-engineer";
    expect(await resolveEmployerDomainFromTargetUrl(ownJobUrl, { withEvidence: true })).toEqual({ domain: "stripe.com", evidence: "verified-job-source", companyName: "Stripe" });
    expect(await resolveEmployerDomainFromTargetUrl(ownJobUrl)).toBe("stripe.com");
    expect(await resolveEmployerDomainFromTargetUrl("https://skipwait.me/jobs/999-missing-role")).toBeUndefined();
    const result = await createCompanyReferralRequest(SEEKER, {
      targetRoleUrl: ownJobUrl,
      selectedCompany: { name: "Stripe", domains: ["stripe.com"] },
      attachmentIds: [41],
      idempotencyKey: "own-job-page-001",
      personalPitch: "Excited about Stripe payments platform.",
    });
    expect(result.companyDomain).toBe("stripe.com");
    expect(result.coverageStatus).toBe("waiting_for_company_coverage");
  });

  it("uses the first directory domain when a verified source's company has no primary", async () => {
    for (const domain of rows.companyDomains) if (domain.companyId === 4) domain.isPrimary = false;
    expect(await resolveEmployerDomainFromTargetUrl(OPENAI_URL)).toBe("openai.org");
  });

  it.each([
    "https://jobs.ashbyhq.com/unknown-board/1",
    "https://jobs.lever.co/openai/1",
    "https://job-boards.greenhouse.io/openai/jobs/1",
    "https://jobs.ashbyhq.com/openaix/1",
    "https://job-boards.greenhouse.io/stripe/jobs/1",
  ])("refuses an unknown, wrong-provider or foreign board before request/job/ledger writes: %s", async targetRoleUrl => {
    await expect(createCompanyReferralRequest(SEEKER, {
      targetRoleUrl, selectedCompany: { name: "OpenAI", domains: ["openai.com"] }, attachmentIds: [41], idempotencyKey: "board-mismatch", personalPitch: "A reason.",
    })).rejects.toThrow("This job link is not from OpenAI");
    expect(rows.jobs).toEqual([]);
    expect(rows.referralRequests).toEqual([]);
    expect(rows.tokenTransactions).toEqual([]);
    expect(mocks.resolveTitle).not.toHaveBeenCalled();
  });

  it.each(["unverified", "failing", "hidden", "missing-company", "missing-domain"])("does not trust a %s catalog mapping", async state => {
    if (state === "unverified" || state === "failing") rows.companyJobSources[3].status = state;
    if (state === "hidden") rows.companies[3].status = "hidden";
    if (state === "missing-company") rows.companies = rows.companies.filter(company => company.id !== 4);
    if (state === "missing-domain") rows.companyDomains = rows.companyDomains.filter(domain => domain.companyId !== 4);
    expect(await resolveEmployerDomainFromTargetUrl(OPENAI_URL, { withEvidence: true })).toBeUndefined();
    await expect(createCompanyReferralRequest(SEEKER, {
      targetRoleUrl: OPENAI_URL, attachmentIds: [41], idempotencyKey: "untrusted-mapping", personalPitch: "A reason.",
    })).rejects.toThrow("could not safely identify");
    expect(rows.jobs).toEqual([]);
    expect(rows.referralRequests).toEqual([]);
    expect(rows.tokenTransactions).toEqual([]);
  });

  it.each(["openai.com", "openai.org"])("preserves selected-company direct careers-domain acceptance for %s", async domain => {
    const result = await createCompanyReferralRequest(SEEKER, {
      targetRoleUrl: `https://careers.${domain}/jobs/1`, selectedCompany: { name: "OpenAI", domains: ["openai.com", "openai.org"] },
      attachmentIds: [41], idempotencyKey: "selected-direct-domain", personalPitch: "A reason.",
    });
    expect(result).toMatchObject({ companyDomain: domain, coverageStatus: "waiting_for_company_coverage" });
    expect(rows.tokenTransactions).toEqual([]);
  });

  it("keeps a confirmed domain from relabeling another company's proven board", async () => {
    await expect(createCompanyReferralRequest(SEEKER, {
      targetRoleUrl: OPENAI_URL, confirmedCompanyDomain: "stripe.com", attachmentIds: [41], idempotencyKey: "confirmed-board-mismatch", personalPitch: "A reason.",
    })).rejects.toThrow("The confirmed company domain does not match this job link");
    expect(rows.jobs).toEqual([]);
    expect(rows.referralRequests).toEqual([]);
    expect(rows.tokenTransactions).toEqual([]);
  });

  it("preserves legacy work-email and page-evidence fallback", async () => {
    expect(await resolveEmployerDomainFromTargetUrl("https://jobs.lever.co/acme/legacy")).toBe("acme.com");
    mocks.fetchPage.mockResolvedValue({ canonicalUrl: "https://job-boards.greenhouse.io/pageco/jobs/1", body: '<script type="application/ld+json">{"@type":"JobPosting","hiringOrganization":{"name":"Pageco","url":"https://pageco.com"}}</script>' });
    expect(await resolveEmployerDomainFromTargetUrl("https://job-boards.greenhouse.io/pageco/jobs/1", { withEvidence: true })).toMatchObject({ domain: "pageco.com", evidence: "legacy" });
  });

  it("a catalog job at a company with no available referrer creates a waiting request bound to that company", async () => {
    const result = await createCompanyReferralRequest(SEEKER, {
      catalogJobId: 101,
      attachmentIds: [41],
      idempotencyKey: "ask-catalog-waiting-001",
      personalPitch: "Excited about Stripe payments platform.",
    });

    expect(result.coverageStatus).toBe("waiting_for_company_coverage");
    expect(result.companyDomain).toBe("stripe.com");

    const createdJob = rows.jobs[rows.jobs.length - 1];
    expect(createdJob).toMatchObject({
      company: "stripe.com",
      title: "Senior Backend Engineer",
      location: "San Francisco, CA",
      description: "Build resilient payment infrastructure and global API services.",
      targetRoleUrl: "https://boards.greenhouse.io/stripe/jobs/101",
      referralRoleTitle: "Senior Backend Engineer",
      isPrivateReferral: true,
    });
  });

  it("a catalogJobId from another company is refused", async () => {
    await expect(
      createCompanyReferralRequest(SEEKER, {
        catalogJobId: 102, // Airbnb job
        selectedCompany: { name: "Stripe", domains: ["stripe.com"] },
        attachmentIds: [41],
        idempotencyKey: "ask-catalog-mismatch-002",
        personalPitch: "Pitch",
      })
    ).rejects.toThrow("Stripe");
  });

  it("a closed catalog job is refused with a plain message", async () => {
    await expect(
      createCompanyReferralRequest(SEEKER, {
        catalogJobId: 103, // closed
        attachmentIds: [41],
        idempotencyKey: "ask-catalog-closed-003",
        personalPitch: "Pitch",
      })
    ).rejects.toThrow(/closed|no longer available/i);
  });

  it("with BANDED_SALES_ENABLED on, quote acceptedCost for catalogJobId equals charged cost (sameAcceptedAskCost), and holds for opportunityId", async () => {
    vi.stubEnv("BANDED_SALES_ENABLED", "true");

    // Catalog job 104 is at Acme, where REFERRER exists and SEEKER has balance
    const catalogQuote = await previewBandedAskCost(SEEKER, { catalogJobId: 104 });
    expect(catalogQuote.coverageStatus).toBe("covered");
    expect(catalogQuote.acceptedCost.units).toBe(1);

    const catalogCreated = await createCompanyReferralRequest(SEEKER, {
      catalogJobId: 104,
      attachmentIds: [41],
      idempotencyKey: "ask-quote-match-catalog-004",
      personalPitch: "Pitch for catalog job",
      expectedCost: catalogQuote.acceptedCost,
    });
    expect(catalogCreated.chargedCost).toBeDefined();
    expect(sameAcceptedAskCost(catalogQuote.acceptedCost, catalogCreated.chargedCost!)).toBe(true);

    // And the same holds for opportunityId (opportunity 201 at Acme)
    const oppQuote = await previewBandedAskCost(SEEKER, { opportunityId: 201 });
    expect(oppQuote.coverageStatus).toBe("covered");
    expect(oppQuote.acceptedCost.units).toBe(1);

    const oppCreated = await createCompanyReferralRequest(SEEKER, {
      opportunityId: 201,
      attachmentIds: [42],
      idempotencyKey: "ask-quote-match-opp-005",
      personalPitch: "Pitch for opportunity",
      expectedCost: oppQuote.acceptedCost,
    });
    expect(oppCreated.chargedCost).toBeDefined();
    expect(sameAcceptedAskCost(oppQuote.acceptedCost, oppCreated.chargedCost!)).toBe(true);
    expect(rows.jobs.map(job => job.referralRoleTitle)).toEqual(["Principal Infrastructure Engineer", "Staff Systems Engineer"]);
    expect(rows.jobs.every(job => job.isPrivateReferral === true)).toBe(true);
    expect(mocks.resolveTitle).not.toHaveBeenCalled();
  });

  it("does not let an executive display title alter the URL request's accepted band, stored cost or debit", async () => {
    vi.stubEnv("BANDED_SALES_ENABLED", "true");
    const targetRoleUrl = "https://careers.acme.com/jobs/design";
    const quote = await previewBandedAskCost(SEEKER, { targetRoleUrl });
    mocks.resolveTitle.mockResolvedValue("Chief Executive Officer");
    const created = await createCompanyReferralRequest(SEEKER, { targetRoleUrl, attachmentIds: [41], idempotencyKey: "title-cannot-reprice", personalPitch: "A useful design reason.", expectedCost: quote.acceptedCost });
    expect(created.chargedCost).toEqual(quote.acceptedCost);
    expect(rows.jobs[0]).toMatchObject({ title: "Role from shared job link", referralRoleTitle: "Chief Executive Officer" });
    expect(rows.askCosts).toMatchObject([{ jobLevel: quote.level, creditCost: 1 }]);
    expect(rows.tokenTransactions.filter(row => row.kind === "credit_spend")).toMatchObject([{ tokenCount: -1 }]);
  });

  it("stores a preview snapshot separately from unchanged pricing fields and replays it without re-enrichment", async () => {
    rows.profiles = [];
    mocks.resolveTitle.mockResolvedValue("Principal Infrastructure Engineer");
    const input = { targetRoleUrl: "https://careers.acme.com/jobs/design", attachmentIds: [41], idempotencyKey: "title-preview-snapshot", personalPitch: "I design reliable software." };
    const created = await createCompanyReferralRequest(SEEKER, input);
    const originalJob = structuredClone(rows.jobs[0]);
    expect(originalJob).toMatchObject({ title: "Role from shared job link", description: "Private referral request routed from a Target Role URL.", referralRoleTitle: "Principal Infrastructure Engineer", isPrivateReferral: true });
    mocks.resolveTitle.mockResolvedValue("Changed source title");
    expect(await createCompanyReferralRequest(SEEKER, input)).toMatchObject({ requestId: created.requestId, replayed: true });
    expect(mocks.resolveTitle).toHaveBeenCalledTimes(1);
    expect(rows.jobs).toEqual([originalJob]);
    expect(rows.referralRequests).toHaveLength(1);
    expect(rows.tokenTransactions).toEqual([]);
    expect(rows.notifications).toEqual([]);
    await expect(createCompanyReferralRequest(SEEKER, { ...input, personalPitch: "Different request" })).rejects.toThrow(/submission key/);
  });

  it("keeps unknown and linkless titles honest and skips enrichment for quote, catalog and opportunity sources", async () => {
    rows.profiles = [];
    await createCompanyReferralRequest(SEEKER, { targetRoleUrl: "https://careers.acme.com/jobs/unknown", attachmentIds: [41], idempotencyKey: "title-unknown", personalPitch: "A useful reason." });
    expect(rows.jobs[0]).toMatchObject({ title: "Role from shared job link", referralRoleTitle: null, isPrivateReferral: true });
    mocks.resolveTitle.mockClear();
    await createCompanyReferralRequest(SEEKER, { openCompanyRequest: true, selectedCompany: { name: "Acme", domains: ["acme.com"] }, attachmentIds: [42], idempotencyKey: "title-linkless", personalPitch: "An open request." });
    expect(rows.jobs[1]).toMatchObject({ title: "Open referral request", referralRoleTitle: "Open referral request", isPrivateReferral: true });
    vi.stubEnv("BANDED_SALES_ENABLED", "true");
    await previewBandedAskCost(SEEKER, { targetRoleUrl: "https://careers.acme.com/jobs/unknown" });
    expect(mocks.resolveTitle).not.toHaveBeenCalled();
  });

  it("excludes a real catalog-created private clone from public and saved roles while an existing public job stays public", async () => {
    await createCompanyReferralRequest(SEEKER, { catalogJobId: 101, attachmentIds: [41], idempotencyKey: "private-catalog-clone", personalPitch: "A useful reason." });
    const privateJob = rows.jobs[0];
    const publicJob = { ...privateJob, id: 900, title: "Public engineering role", referralRoleTitle: null, isPrivateReferral: false };
    rows.jobs.push(publicJob);
    rows.savedRoles = [{ id: 1, jobSeekerId: SEEKER, jobId: privateJob.id }, { id: 2, jobSeekerId: SEEKER, jobId: 900 }];
    const listed = await listJobs({});
    expect(listed.map(job => job.id)).toEqual([900]);
    expect(listed[0]).not.toHaveProperty("referralRoleTitle");
    expect(listed[0]).not.toHaveProperty("isPrivateReferral");
    expect((await listSavedRoles(SEEKER)).map(job => job.jobId)).toEqual([900]);
    await expect(setSavedRole(SEEKER, Number(privateJob.id), true)).rejects.toThrow("unavailable");
    expect(await setSavedRole(SEEKER, 900, true)).toEqual({ saved: true });
    await createReferralRequest(SEEKER, { jobId: 900, referrerId: REFERRER, personalPitch: "A normal published-job referral." });
    expect((await listJobs({ query: "Public engineering" })).map(job => job.id)).toEqual([900]);
    expect(publicJob.isPrivateReferral).toBe(false);
  });
});
