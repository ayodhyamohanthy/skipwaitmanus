import type * as ReferralTitleModule from "./referralTitle";
vi.mock("./referralTitle", async original => ({ ...await original<typeof ReferralTitleModule>(), resolveReferralRoleTitle: vi.fn(async () => null) }));
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getTableColumns, getTableName, SQL, type SQL as SQLQuery } from "drizzle-orm";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import {
  askWorkItems, canonicalPeople, jobs, notifications, operationalActivityLogs, planCreditGrants,
  profiles, promoCreditGrants, referralAttachments, referralDocumentAccessGrants,
  referralRequestPasses, referralRequestSaves, referralRequests, referralReviewDeliveries,
  referralTransitionEvents, referrerReviewEmailLinks, tokenBalances, tokenTransactions, users, workItems,
} from "../drizzle/schema";
import { currentMonthlyCycleKey } from "../shared/subscriptionPlans";
import { askWorkItemIdsSchema, dedupeAskWorkItemIds, MAX_ASK_WORK_ITEMS } from "../shared/askWorkItems";
import { CATALOG_PLAN_IDS } from "../shared/planCatalog";
import { planEntitlementsFor } from "../shared/planEntitlements";
import {
  companyReferralFingerprint, createCompanyReferralRequest, getUnclaimedCompanyReferralPreview,
  type CreateCompanyReferralInput,
} from "./db";
import { PlanLimitError } from "./planGates";

/*
 * Task 13 slice A (0105): the showcase pieces a seeker pins to an ask travel as
 * a copy taken at the send instant. These are real calls into server/db.ts
 * against a fixture client that implements the slice of SQL the create path and
 * the pre-acceptance preview use.
 */

const mocks = vi.hoisted(() => ({ drizzle: vi.fn(), createPool: vi.fn() }));
vi.mock("drizzle-orm/mysql2", () => ({ drizzle: mocks.drizzle }));
vi.mock("mysql2/promise", () => ({ createPool: mocks.createPool }));

const dialect = new MySqlDialect();
const NOW = Date.parse("2026-10-17T12:00:00.000Z");
const DAY = 24 * 60 * 60 * 1000;
const SEEKER = 7;
const STRANGER = 8;
const REFERRER = 9;
const URL_ = "https://careers.acme.com/jobs/123";
const PITCH = "I shipped the approvals redesign this role describes.";

type Row = Record<string, unknown>;
const TABLES = [askWorkItems, canonicalPeople, jobs, notifications, operationalActivityLogs, planCreditGrants, profiles, promoCreditGrants, referralAttachments, referralDocumentAccessGrants, referralRequestPasses, referralRequestSaves, referralRequests, referralReviewDeliveries, referralTransitionEvents, referrerReviewEmailLinks, tokenBalances, tokenTransactions, users, workItems];
const TABLE_BY_NAME = new Map(TABLES.map(table => [getTableName(table), table]));
const COLUMNS_BY_NAME = new Map(TABLES.map(table => [getTableName(table), Object.keys(getTableColumns(table))]));

let rows: Record<string, Row[]>;
let sequence: Record<string, number>;

const tableNameOf = (table: unknown) => getTableName(table as never);
const bucket = (table: unknown) => (rows[tableNameOf(table)] ??= []);

/** Every column of every joined table keyed "table.column"; a left join with no match is all null. */
function flatten(parts: Array<{ table: string; row: Row | null }>): Record<string, unknown> {
  const flat: Record<string, unknown> = {};
  for (const part of parts) for (const column of COLUMNS_BY_NAME.get(part.table) ?? []) flat[`${part.table}.${column}`] = part.row ? part.row[column] ?? null : null;
  return flat;
}

/** drizzle hands timestamp params to the driver as "YYYY-MM-DD HH:MM:SS.mmm" (UTC) strings. */
const asMs = (value: unknown) => {
  if (value instanceof Date) return value.getTime();
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(\.\d+)?$/.test(value)) return Date.parse(`${value.replace(" ", "T")}Z`);
  return value;
};

/** Splits a condition at depth 0 on a boolean operator, so nested groups keep their meaning. */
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

/** MySQL ordering: NULL sorts before every value ascending; numbers and dates compare by value. */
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

/**
 * The WHERE slice this suite exercises: =, <, <=, >, >=, <>, is (not) null, in, and/or,
 * and the open-ask count's correlated `exists (select 1 from <table> where ...)`
 * (a match against any of that table's rows, with the outer row in scope).
 */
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
    // The open-ask count asks whether a claim ever happened for this request:
    // evaluate the inner condition once per row of the subquery's table, with
    // the outer row still in scope for the correlation.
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
    return left >= bound;
  };
  return evaluate(query.sql);
}

function fixtureDatabase() {
  const select = (projection?: Record<string, unknown>) => {
    const state: {
      from?: unknown;
      joins: Array<{ table: unknown; on: unknown; kind: "inner" | "left" }>;
      where?: unknown;
      groups: unknown[];
      orders: Array<{ table: string; column: string; direction: 1 | -1 }>;
    } = { joins: [], groups: [], orders: [] };
    const project = (combo: Array<{ table: string; row: Row | null }>): Row => {
      if (!projection) return structuredClone(combo[0].row ?? {});
      const flat = flatten(combo);
      const out: Row = {};
      for (const [key, value] of Object.entries(projection)) {
        const selectedTable = [...TABLE_BY_NAME.values()].find(table => table === value);
        if (selectedTable) { out[key] = structuredClone(combo.find(part => part.table === tableNameOf(selectedTable))?.row ?? null); continue; }
        const text = sqlTextOf(value);
        if (text !== null) {
          const column = COUNT_COLUMN.exec(text);
          const cell = column ? flat[`${column[1]}.${column[2]}`] : undefined;
          out[key] = COUNT_ALL.test(text) ? 1 : column ? (cell === null || cell === undefined ? 0 : 1) : null;
          continue;
        }
        out[key] = flat[`${tableNameOf((value as { table: unknown }).table)}.${(value as { name: string }).name}`];
      }
      return out;
    };
    const run = (): Row[] => {
      let combos = bucket(state.from).map(row => [{ table: tableNameOf(state.from), row }]);
      for (const join of state.joins) {
        const name = tableNameOf(join.table);
        const next: typeof combos = [];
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
  return { ...api, transaction: async (cb: (tx: unknown) => Promise<unknown>) => cb(api) };
}

const piece = (id: number, userId: number, over: Row = {}): Row => ({ id, userId, title: `Piece ${id}`, kind: "project", source: null, url: `https://example.com/work/${id}`, pinned: false, visibleOnProfile: true, updatedAt: new Date(NOW - DAY), ...over });
const referrerProfile = (userId: number) => ({ id: userId, userId, accountType: "referrer", workEmailDomain: "acme.com", workEmailVerifiedAt: new Date(NOW - 30 * DAY), paused: false, notifyNewAsk: true, referralCapacity: null });
const wallet = (plan = "free"): Row => ({
  id: 1, userId: SEEKER, role: "job_seeker", balance: 0, monthlyCreditsRemaining: 3, monthlyAllowance: 3,
  monthlyCycleKey: currentMonthlyCycleKey(new Date(NOW)), plan, subscriptionId: plan === "free" ? null : `sub_${plan}`,
  subscriptionStatus: plan === "free" ? null : "active", subscriptionCurrency: null, subscriptionCurrentTermStart: null,
  subscriptionCurrentTermEnd: plan === "free" ? null : new Date(NOW + 20 * DAY), subscriptionResourceVersion: null,
});

function seed(plan = "momentum") {
  rows = {
    users: [{ id: SEEKER, name: "Sam Seeker", email: "sam@example.com", suspended: false, canonicalPersonId: null }, { id: STRANGER, name: "Nina Other", email: "nina@example.com", suspended: false, canonicalPersonId: null }, { id: REFERRER, name: "Maya Chen", email: "maya@acme.com", suspended: false, canonicalPersonId: null }],
    canonicalPeople: [],
    profiles: [referrerProfile(REFERRER)],
    jobs: [],
    tokenBalances: [wallet(plan)],
    tokenTransactions: [],
    planCreditGrants: [],
    promoCreditGrants: [],
    referralRequests: [],
    referralAttachments: [{ id: 41, ownerId: SEEKER, referralRequestId: null, fileName: "resume.pdf", fileKey: "private/resume", mimeType: "application/pdf", fileSize: 3 }],
    workItems: [piece(11, SEEKER, { title: "Led the approvals redesign", kind: "case_study" }), piece(12, SEEKER, { title: "Shipped the mobile PWA", kind: "code", source: "GitHub" }), piece(13, STRANGER, { title: "Someone else's piece" })],
    askWorkItems: [],
    referralTransitionEvents: [],
    referralRequestPasses: [],
    referralRequestSaves: [],
    referralDocumentAccessGrants: [],
    referrerReviewEmailLinks: [],
    referralReviewDeliveries: [],
    notifications: [],
    operationalActivityLogs: [],
  };
  sequence = {};
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  vi.stubEnv("DATABASE_URL", "mysql://fixture:fixture@localhost/fixture");
  seed();
  mocks.createPool.mockResolvedValue({});
  mocks.drizzle.mockReturnValue(fixtureDatabase());
});
afterEach(() => { vi.unstubAllEnvs(); vi.useRealTimers(); });

const ask = (over: Partial<CreateCompanyReferralInput> = {}): CreateCompanyReferralInput => ({ targetRoleUrl: URL_, personalPitch: PITCH, attachmentIds: [41], idempotencyKey: "pinned-key-0001", ...over });
const send = (over: Partial<CreateCompanyReferralInput> = {}) => createCompanyReferralRequest(SEEKER, ask(over));
const snapshots = () => rows.askWorkItems.map(row => ({ title: row.title, kind: row.kind, source: row.source, url: row.url, workItemId: row.workItemId, position: row.position }));

describe("pinned work rides along with the ask", () => {
  it("copies the seeker's chosen pieces in the order they chose", async () => {
    const result = await send({ workItemIds: [12, 11] });
    const requestId = Number(rows.referralRequests[0].id);

    expect(result).toMatchObject({ replayed: false, requestId });
    expect(snapshots()).toEqual([
      { title: "Shipped the mobile PWA", kind: "code", source: "GitHub", url: "https://example.com/work/12", workItemId: 12, position: 0 },
      { title: "Led the approvals redesign", kind: "case_study", source: null, url: "https://example.com/work/11", workItemId: 11, position: 1 },
    ]);
    expect(rows.askWorkItems.every(row => row.referralRequestId === requestId)).toBe(true);
  });

  it("folds a repeated piece instead of showing it twice", async () => {
    await send({ workItemIds: [11, 11, 12] });
    expect(snapshots().map(item => item.workItemId)).toEqual([11, 12]);
    expect(snapshots().map(item => item.position)).toEqual([0, 1]);
  });

  it("an ask with no pinned work writes no snapshot rows", async () => {
    const result = await send();
    expect(result).toMatchObject({ replayed: false });
    expect(rows.askWorkItems).toEqual([]);
    expect(rows.workItems).toHaveLength(3);
  });

  it("refuses a piece that is not the seeker's, before the ask exists", async () => {
    const error = await send({ workItemIds: [11, 13] }).catch(reason => reason);
    expect((error as Error).name).toBe("AskWorkItemNotInShowcaseError");
    expect(rows.jobs).toEqual([]);
    expect(rows.referralRequests).toEqual([]);
    expect(rows.askWorkItems).toEqual([]);
    expect(rows.tokenBalances[0].monthlyCreditsRemaining).toBe(3);
  });

  it("caps the pinned count at the plan's own pin entitlement", async () => {
    seed("free");
    const error = await send({ workItemIds: [11, 12] }).catch(reason => reason);
    expect(error).toBeInstanceOf(PlanLimitError);
    expect(error).toMatchObject({ limit: "showcase_pins", cap: 1 });
    expect(rows.referralRequests).toEqual([]);
    expect(rows.tokenBalances[0].monthlyCreditsRemaining).toBe(3);
  });

  it("a Free seeker still sends their single pinned piece", async () => {
    seed("free");
    await expect(send({ workItemIds: [11] })).resolves.toMatchObject({ replayed: false });
    expect(snapshots().map(item => item.workItemId)).toEqual([11]);
  });

  it("a later showcase edit never rewrites what the referrer was shown", async () => {
    await send({ workItemIds: [11] });
    rows.workItems.find(row => row.id === 11)!.title = "Renamed after the ask";
    const preview = await getUnclaimedCompanyReferralPreview(REFERRER, Number(rows.referralRequests[0].id));
    expect(preview?.workItems.map((item: { title: string }) => item.title)).toEqual(["Led the approvals redesign"]);
  });
});

describe("the referrer preview carries the pinned work", () => {
  it("shows the snapshot in the seeker's order, with no ids and no seeker identity", async () => {
    await send({ workItemIds: [12, 11] });
    const preview = await getUnclaimedCompanyReferralPreview(REFERRER, Number(rows.referralRequests[0].id));

    expect(preview?.workItems).toEqual([
      { title: "Shipped the mobile PWA", kind: "code", source: "GitHub", url: "https://example.com/work/12" },
      { title: "Led the approvals redesign", kind: "case_study", source: null, url: "https://example.com/work/11" },
    ]);
    expect(JSON.stringify(preview)).not.toContain("Sam Seeker");
    expect(JSON.stringify(preview)).not.toContain("workItemId");
  });

  it("an ask with no pinned work previews an empty list", async () => {
    await send();
    const preview = await getUnclaimedCompanyReferralPreview(REFERRER, Number(rows.referralRequests[0].id));
    expect(preview?.workItems).toEqual([]);
  });
});

describe("pinned work and the idempotency fingerprint", () => {
  it("replays an exact retry without adding a second snapshot", async () => {
    const first = await send({ workItemIds: [11, 12] });
    const replay = await send({ workItemIds: [11, 12] });

    expect(replay).toMatchObject({ replayed: true, requestId: first.requestId });
    expect(snapshots()).toHaveLength(2);
    expect(rows.tokenBalances[0].monthlyCreditsRemaining).toBe(2);
  });

  it("refuses a retry that changed the pinned work instead of silently reusing the ask", async () => {
    await send({ workItemIds: [11] });
    await expect(send({ workItemIds: [12] })).rejects.toThrow(/submission key was already used/);
    expect(snapshots().map(item => item.workItemId)).toEqual([11]);
  });

  it("keeps every pre-0105 fingerprint: no pins, empty pins and a repeated id all match", () => {
    expect(companyReferralFingerprint(ask(), "acme.com"))
      .toBe(companyReferralFingerprint(ask({ workItemIds: [] }), "acme.com"));
    expect(companyReferralFingerprint(ask({ workItemIds: [11, 12] }), "acme.com"))
      .toBe(companyReferralFingerprint(ask({ workItemIds: [11, 11, 12] }), "acme.com"));
    expect(companyReferralFingerprint(ask({ workItemIds: [11, 12] }), "acme.com"))
      .not.toBe(companyReferralFingerprint(ask({ workItemIds: [12, 11] }), "acme.com"));
  });
});

describe("the pinned-work contract", () => {
  const pinsOfEveryCatalogPlan = () => CATALOG_PLAN_IDS.map(id => planEntitlementsFor(id).showcase.pins);

  it("carries exactly what the largest plan pins", () => {
    expect(MAX_ASK_WORK_ITEMS).toBe(Math.max(...pinsOfEveryCatalogPlan()));
    expect(askWorkItemIdsSchema.safeParse(Array.from({ length: MAX_ASK_WORK_ITEMS }, (_, index) => index + 1)).success).toBe(true);
    expect(askWorkItemIdsSchema.safeParse(Array.from({ length: MAX_ASK_WORK_ITEMS + 1 }, (_, index) => index + 1)).success).toBe(false);
  });

  it("refuses ids that are not positive whole numbers, and folds duplicates in order", () => {
    for (const bad of [[0], [-3], [1.5], ["11"], [{}], null, { 0: 1 }]) expect(askWorkItemIdsSchema.safeParse(bad).success).toBe(false);
    expect(dedupeAskWorkItemIds([12, 11, 12, 11, 13])).toEqual([12, 11, 13]);
    expect(dedupeAskWorkItemIds([])).toEqual([]);
  });
});
