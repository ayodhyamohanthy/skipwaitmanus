import type * as ReferralTitleModule from "./referralTitle";
vi.mock("./referralTitle", async original => ({ ...await original<typeof ReferralTitleModule>(), resolveReferralRoleTitle: vi.fn(async () => null) }));
import express from "express";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SQL as SQLQuery } from "drizzle-orm";
import { MySqlDialect, type MySqlTable } from "drizzle-orm/mysql-core";
import { profiles, referralAttachments, tokenBalances } from "../drizzle/schema";
import { currentMonthlyCycleKey } from "../shared/subscriptionPlans";
import { createCompanyReferralRequest } from "./db";
import { registerPrivateReferralRoutes, type PrivateReferralRouteDeps } from "./privateReferralRoutes";

/*
 * Drift-retired-plan-copy (D-027/D-046): an ask sent with no credit left is refused
 * with copy that names only what is on sale (credit packs and the plans), never the
 * retired Pro/Max, and the ask route answers it as the seeker's own 400, not a 500.
 */

const mocks = vi.hoisted(() => ({ drizzle: vi.fn(), createPool: vi.fn() }));
vi.mock("drizzle-orm/mysql2", () => ({ drizzle: mocks.drizzle }));
vi.mock("mysql2/promise", () => ({ createPool: mocks.createPool }));

const OUT_OF_CREDITS = "You have no referral credits left. Add a credit pack or choose a plan in Plans & credits to send this ask now, or wait for your included credits to renew.";
const SEEKER = 7;
const ROLE_URL = "https://careers.acme.com/jobs/design-1";

type Row = Readonly<Record<string, string | number | boolean | Date | null>>;
let rowsByTable: Map<MySqlTable, readonly Row[]>;

const dialect = new MySqlDialect();
/** PRIVACY-own-employer-guard reads the seeker's own profiles by `userId in (...)`; every other read keeps the table's rows. */
function ownRowsOnly(table: MySqlTable | undefined, condition: SQLQuery | undefined, rows: readonly Row[]): readonly Row[] {
  if (table !== profiles || !condition) return rows;
  const { sql, params } = dialect.sqlToQuery(condition);
  return sql.includes("`profiles`.`userId` in (") ? rows.filter(row => params.includes(row.userId)) : rows;
}

/** The askNoteProjection.test.ts fake: selects return the table's rows, writes succeed. */
function fixtureDatabase() {
  const select = () => {
    let table: MySqlTable | undefined;
    let condition: SQLQuery | undefined;
    const result = () => structuredClone(ownRowsOnly(table, condition, table ? rowsByTable.get(table) ?? [] : []));
    const query = {
      from: (next: MySqlTable) => { table = next; return query; },
      innerJoin: () => query, leftJoin: () => query, groupBy: () => query, orderBy: () => query, limit: () => query, where: (next: SQLQuery) => { condition = next; return query; },
      for: async () => result(),
      then: <T>(resolve: (rows: Row[]) => T, reject?: (error: Error) => T) => Promise.resolve(result()).then(resolve, reject),
    };
    return query;
  };
  let insertId = 900;
  const insert = () => ({
    values: () => Object.assign(Promise.resolve([{ insertId: ++insertId, affectedRows: 1 }]), { onDuplicateKeyUpdate: async () => [{ insertId: 0, affectedRows: 1 }] }),
  });
  const update = () => ({ set: () => ({ where: async () => [{ affectedRows: 1 }] }) });
  const api = { select, insert, update };
  return { ...api, transaction: async <T>(run: (tx: typeof api) => Promise<T>): Promise<T> => run(api) };
}

beforeEach(() => {
  vi.stubEnv("DATABASE_URL", "mysql://fixture:fixture@localhost/fixture");
  vi.stubEnv("PROMO_GRANTS_ENABLED", "false");
  rowsByTable = new Map();
  mocks.createPool.mockResolvedValue({});
  mocks.drizzle.mockReturnValue(fixtureDatabase());
});
afterEach(() => { vi.unstubAllEnvs(); });

describe("an ask sent with no credit left", () => {
  it("is refused with copy that points to credit packs and plans, never to retired Pro/Max", async () => {
    // A Free wallet in the current cycle with every monthly credit used and nothing bought.
    rowsByTable.set(tokenBalances, [{ id: 1, userId: SEEKER, role: "job_seeker", balance: 0, monthlyCreditsRemaining: 0, monthlyAllowance: 3, monthlyCycleKey: currentMonthlyCycleKey(), plan: "free", subscriptionId: null, subscriptionStatus: null, subscriptionCurrency: null, subscriptionCurrentTermStart: null, subscriptionCurrentTermEnd: null, subscriptionResourceVersion: null, updatedAt: new Date() }]);
    // One available acme.com employee: the ask is covered, so it must pay its credit now (D-034).
    rowsByTable.set(profiles, [{ id: 91, userId: 501, accountType: "referrer", workEmailDomain: "acme.com", workEmailVerifiedAt: new Date(), paused: false, referralCapacity: 3 }]);
    rowsByTable.set(referralAttachments, [{ id: 77 }]);
    const refusal = await createCompanyReferralRequest(SEEKER, { targetRoleUrl: ROLE_URL, personalPitch: "I led the approvals redesign this role describes.", attachmentIds: [77], idempotencyKey: "ask-out-of-credits-0001" }).then(
      () => { throw new Error("the ask was accepted without a credit"); },
      (error: Error) => error,
    );
    expect(refusal.message).toBe(OUT_OF_CREDITS);
    expect(refusal.message).not.toMatch(/\bPro\b|\bMax\b/);
  });

  it("accepts a waiting ask with no credit and spends nothing: the credit is due only at first visibility (D-034/D-047)", async () => {
    rowsByTable.set(tokenBalances, [{ id: 1, userId: SEEKER, role: "job_seeker", balance: 0, monthlyCreditsRemaining: 0, monthlyAllowance: 3, monthlyCycleKey: currentMonthlyCycleKey(), plan: "free", subscriptionId: null, subscriptionStatus: null, subscriptionCurrency: null, subscriptionCurrentTermStart: null, subscriptionCurrentTermEnd: null, subscriptionResourceVersion: null, updatedAt: new Date() }]);
    rowsByTable.set(referralAttachments, [{ id: 77 }]);
    // No verified acme.com referrer rows: the ask waits for free instead of being refused.
    const result = await createCompanyReferralRequest(SEEKER, { targetRoleUrl: ROLE_URL, personalPitch: "I led the approvals redesign this role describes.", attachmentIds: [77], idempotencyKey: "ask-waiting-0001" });
    expect(result).toMatchObject({ coverageStatus: "waiting_for_company_coverage", notifiedEmployees: 0 });
    expect(rowsByTable.get(tokenBalances)?.[0]).toMatchObject({ monthlyCreditsRemaining: 0, balance: 0 });
  });

  it("answers the refusal as the seeker's 400 with the same copy", async () => {
    const app = express();
    app.use(express.json());
    const deps = {
      resolveIdentity: async (req: express.Request) => (req.header("x-test-user") ? { account: { id: Number(req.header("x-test-user")), openId: "workos-test" } } : undefined),
      createCompanyReferralRequest: async () => { throw new Error(OUT_OF_CREDITS); },
      recordActivity: async () => undefined,
    };
    registerPrivateReferralRoutes(app, deps as unknown as PrivateReferralRouteDeps);
    const response = await request(app).post("/api/company-referrals").set("x-test-user", String(SEEKER)).set("Idempotency-Key", "ask-key-0123456789abcdef").send({ targetRoleUrl: "https://careers.wipro.com/job/product-designer-123", attachmentIds: [5], candidateMessage: "A specific note about the role." });
    expect(response.status).toBe(400);
    expect(response.body).toEqual({ error: OUT_OF_CREDITS });
  });
});
