import type * as ReferralTitleModule from "./referralTitle";
import { eq, getTableColumns } from "drizzle-orm";
import type { MySqlTable } from "drizzle-orm/mysql-core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { jobs, notifications, planCreditGrants, profiles, referralAttachments, referralRequests, tokenBalances, tokenTransactions, users } from "../drizzle/schema";
import { SANDBOX_REFERRER_EMAIL, SANDBOX_SEEKER_EMAIL } from "../shared/sandboxRequests";
import { currentMonthlyCycleKey } from "../shared/subscriptionPlans";
import { createCompanyReferralRequest, getCreditLedgerAudit, getFullCreditLedgerAudit, withdrawCompanyReferralRequest } from "./db";
import { createInMemoryDrizzle, type Row } from "./inMemoryDrizzle.testkit";
import { SECOND_REQUEST_NEEDS_CARD } from "../shared/moneyCopy";

vi.mock("./referralTitle", async original => ({
  ...await original<typeof ReferralTitleModule>(),
  resolveReferralRoleTitle: vi.fn(async () => null),
}));
const mocks = vi.hoisted(() => ({ drizzle: vi.fn(), createPool: vi.fn() }));
vi.mock("drizzle-orm/mysql2", () => ({ drizzle: mocks.drizzle }));
vi.mock("mysql2/promise", () => ({ createPool: mocks.createPool }));

const store = createInMemoryDrizzle();
const NOW = new Date("2026-12-04T00:00:00.000Z");
const CYCLE = currentMonthlyCycleKey(NOW);
const SEEKER = 7;
const REFERRER = 8;
const DOMAIN = "fictional.example";
const full = (table: MySqlTable, values: Row): Row => ({ ...Object.fromEntries(Object.keys(getTableColumns(table)).map(key => [key, null])), ...values });
const ledgerRow = (values: Row) => full(tokenTransactions, { userId: SEEKER, role: "job_seeker", source: "monthly_allowance", sourceCycleKey: CYCLE, createdAt: NOW, ...values });
const send = (key = "sandbox-request-0001", attachmentId = 77) => createCompanyReferralRequest(SEEKER, {
  selectedCompany: { name: "Fictional Company", domains: [DOMAIN] },
  targetRoleUrl: `https://careers.${DOMAIN}/jobs/platform-engineer`,
  personalPitch: "I build reliable systems and would like to join your engineering team.",
  attachmentIds: [attachmentId], idempotencyKey: key,
});
const topUps = () => store.rows(tokenTransactions).filter(row => row.referenceType === "sandbox_topup");
const wallet = () => store.rows(tokenBalances)[0];

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  vi.stubEnv("DATABASE_URL", "mysql://fixture:fixture@localhost/fixture");
  for (const flag of ["BANDED_SALES_ENABLED", "ASK_LEVEL_COST", "PROMO_GRANTS_ENABLED", "FREE_CREDITS_REQUIRE_CARD_VALIDATION"]) vi.stubEnv(flag, "false");
  mocks.createPool.mockResolvedValue({});
  mocks.drizzle.mockReturnValue(store.db);
  store.reset([
    [users, [full(users, { id: SEEKER, email: SANDBOX_SEEKER_EMAIL, suspended: false }), full(users, { id: REFERRER, email: SANDBOX_REFERRER_EMAIL, suspended: false })]],
    [profiles, [full(profiles, { id: 1, userId: REFERRER, accountType: "referrer", workEmailDomain: DOMAIN, workEmailVerifiedAt: NOW, referralCapacity: 3, paused: false, notifyNewAsk: true })]],
    [tokenBalances, [full(tokenBalances, { id: 1, userId: SEEKER, role: "job_seeker", plan: "free", balance: 5, monthlyAllowance: 3, monthlyCreditsRemaining: 1, monthlyCycleKey: CYCLE })]],
    [tokenTransactions, [
      ledgerRow({ id: 1, tokenCount: 3, kind: "plan_grant", referenceType: "plan_cycle", referenceId: CYCLE, idempotencyKey: "fixture-cycle" }),
      ledgerRow({ id: 2, tokenCount: -2, kind: "credit_spend", referenceType: "tool_run", referenceId: "fixture-prior", idempotencyKey: "fixture-prior" }),
      ledgerRow({ id: 3, tokenCount: 5, kind: "purchase", source: "purchased_balance", referenceType: "payment_fulfillment", referenceId: "fixture-payment", idempotencyKey: "fixture-payment" }),
    ]],
    [referralAttachments, [77, 78, 79].map(id => full(referralAttachments, { id, ownerId: SEEKER, referralRequestId: null, fileName: "fictional-resume.pdf", fileKey: `fictional/resume-${id}`, mimeType: "application/pdf", fileSize: 20 }))],
  ]);
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); vi.useRealTimers(); });

describe("the daily money check leaves the reviewer demo accounts out (D-707)", () => {
  it("skips the sandbox seeker's cycle drift, still reports a real wallet that drifts, and keeps the admin page showing both", async () => {
    const REAL = 9;
    store.reset([
      [users, [
        full(users, { id: SEEKER, email: SANDBOX_SEEKER_EMAIL, suspended: false }),
        full(users, { id: REFERRER, email: SANDBOX_REFERRER_EMAIL, suspended: false }),
        full(users, { id: REAL, email: "real@fictional.example", suspended: false }),
      ]],
      [tokenBalances, [
        // The sandbox seeker: 3 left in the bucket while the cycle's rows net -3 (the top-up drift).
        full(tokenBalances, { id: 1, userId: SEEKER, role: "job_seeker", plan: "free", balance: 0, monthlyAllowance: 3, monthlyCreditsRemaining: 3, monthlyCycleKey: CYCLE }),
        // A real seeker with the same shape of drift: the check must still catch it.
        full(tokenBalances, { id: 2, userId: REAL, role: "job_seeker", plan: "free", balance: 0, monthlyAllowance: 3, monthlyCreditsRemaining: 3, monthlyCycleKey: CYCLE }),
      ]],
      [tokenTransactions, [
        ledgerRow({ id: 1, tokenCount: 3, kind: "plan_grant", referenceType: "plan_cycle", referenceId: CYCLE, idempotencyKey: "fixture-cycle" }),
        ledgerRow({ id: 2, tokenCount: -6, kind: "credit_spend", referenceType: "tool_run", referenceId: "fixture-sandbox-spends", idempotencyKey: "fixture-sandbox-spends" }),
        ledgerRow({ id: 3, userId: REAL, tokenCount: 3, kind: "plan_grant", referenceType: "plan_cycle", referenceId: CYCLE, idempotencyKey: "fixture-cycle-real" }),
        ledgerRow({ id: 4, userId: REAL, tokenCount: -6, kind: "credit_spend", referenceType: "tool_run", referenceId: "fixture-real-spends", idempotencyKey: "fixture-real-spends" }),
      ]],
    ]);
    const audit = await getFullCreditLedgerAudit();
    expect(audit.mismatches.map(row => row.userId)).toEqual([REAL]);
    expect(audit.mismatches[0]).toMatchObject({ bucket: "cycle", expected: -3, actual: 3 });
    expect(audit.checkedWallets).toBe(1);
    expect(audit.skippedSandboxWallets).toBe(1);
    // The admin ledger page keeps showing every wallet, demo accounts included.
    expect((await getCreditLedgerAudit()).checkedWallets).toBe(2);
  });
});

describe("sandbox request top-ups reconcile with the unchanged money audit", () => {
  it("records only the added cycle units, keeps one opening grant and does not spend purchased allowance", async () => {
    const created = await send();
    expect(created).toMatchObject({ coverageStatus: "covered", notifiedEmployees: 1, remainingTokens: 7, sandbox: true });
    expect(wallet()).toMatchObject({ monthlyCreditsRemaining: 2, monthlyAllowance: 3, balance: 5 });
    expect(topUps()).toEqual([expect.objectContaining({ tokenCount: 2, kind: "admin_adjustment", source: "monthly_allowance", sourceCycleKey: CYCLE, referenceId: String(created.requestId), idempotencyKey: `sandbox-topup:${created.requestId}`, monthlyCreditsAfter: 3, balanceAfter: 5 })]);
    expect(store.rows(tokenTransactions).filter(row => row.kind === "plan_grant")).toHaveLength(1);
    expect(await getCreditLedgerAudit()).toMatchObject({ checkedWallets: 1, mismatches: [], integrity: [] });
  });

  it("replays without another top-up or debit, then keeps the open request's refundable credit covered without refilling over it", async () => {
    const first = await send();
    const beforeReplay = store.rows(tokenTransactions);
    expect(await send()).toMatchObject({ requestId: first.requestId, replayed: true, sandbox: true });
    expect(store.rows(tokenTransactions)).toEqual(beforeReplay);
    const second = await send("sandbox-request-0002", 78);
    // The first pending request still holds one withdrawable cycle credit, so the second send leaves that room:
    // 2 credits are already there (one for this send, one for the first refund), not a refill to 3 that would
    // leave the free bucket full and cap that refund at 0.
    expect(topUps().map(row => [row.referenceId, row.tokenCount])).toEqual([[String(first.requestId), 2]]);
    expect(wallet()).toMatchObject({ monthlyCreditsRemaining: 1, balance: 5 });
    expect(await getCreditLedgerAudit()).toMatchObject({ mismatches: [], integrity: [] });
  });

  it("returns both open sandbox requests' credits whole when the second is withdrawn before the first", async () => {
    const first = await send("sandbox-request-0001", 77);
    const second = await send("sandbox-request-0002", 78);
    // MySQL's revision column defaults to 0; the in-memory stand-in stores the row without applying column defaults.
    await store.db.update(referralRequests).set({ revision: 0 }).where(eq(referralRequests.jobSeekerId, SEEKER));
    const secondWithdrawn = await withdrawCompanyReferralRequest(SEEKER, second.requestId);
    const firstWithdrawn = await withdrawCompanyReferralRequest(SEEKER, first.requestId);
    expect([secondWithdrawn.creditRefunded, firstWithdrawn.creditRefunded]).toEqual([true, true]);
    const refunds = store.rows(tokenTransactions).filter(row => row.kind === "withdrawal_refund");
    expect(refunds.map(row => [row.referenceId, row.tokenCount])).toEqual([
      [`${second.requestId}#refund#1`, 1],
      [`${first.requestId}#refund#1`, 1],
    ]);
    expect(wallet()).toMatchObject({ monthlyCreditsRemaining: 3, monthlyAllowance: 3 });
    expect(await getCreditLedgerAudit()).toMatchObject({ mismatches: [], integrity: [] });
  });

  it("does not grant anything when the sandbox cycle is already full", async () => {
    await store.db.update(tokenBalances).set({ monthlyCreditsRemaining: 3 }).where(eq(tokenBalances.userId, SEEKER));
    await store.db.delete(tokenTransactions).where(eq(tokenTransactions.id, 2));
    await send();
    expect(topUps()).toEqual([]);
    expect(wallet().monthlyCreditsRemaining).toBe(2);
    expect(await getCreditLedgerAudit()).toMatchObject({ mismatches: [], integrity: [] });
  });

  it("never tops up an ordinary seeker and still enforces insufficient allowance", async () => {
    await store.db.update(users).set({ email: "fictional-seeker@example.invalid" }).where(eq(users.id, SEEKER));
    // D-393 isolation: a real request never reaches the demo referrer, so this ordinary-seeker test needs a real employee.
    await store.db.update(users).set({ email: "fictional-referrer@fictional.example" }).where(eq(users.id, REFERRER));
    await send();
    expect(wallet()).toMatchObject({ monthlyCreditsRemaining: 0, balance: 5 });
    expect(topUps()).toEqual([]);
    expect(await getCreditLedgerAudit()).toMatchObject({ mismatches: [], integrity: [] });
    await store.db.update(tokenBalances).set({ balance: 0 }).where(eq(tokenBalances.userId, SEEKER));
    const before = store.rows(tokenTransactions);
    // FIRST-REQUEST-FREE: a cardless account's second request is refused for the card, not for a balance. The refusal
    // changes, the behaviour under test does not - nothing is topped up and the ledger does not move.
    await expect(send("ordinary-request-0002", 78)).rejects.toThrow(SECOND_REQUEST_NEEDS_CARD);
    expect(store.rows(tokenTransactions)).toEqual(before);
    expect(store.rows(referralRequests)).toHaveLength(1);
  });

  it("never offers an ordinary seeker's request to the demo referrer, even at a matching domain (D-393)", async () => {
    await store.db.update(users).set({ email: "fictional-seeker@example.invalid" }).where(eq(users.id, SEEKER));
    const created = await send();
    expect(created).toMatchObject({ sandbox: false, coverageStatus: "waiting_for_company_coverage", notifiedEmployees: 0 });
    expect(wallet().monthlyCreditsRemaining).toBe(1);
    expect(topUps()).toEqual([]);
  });

  it("keeps ordinary carryover spend and its ledger separate from the cycle top-up", async () => {
    await store.db.update(tokenBalances).set({ plan: "start", subscriptionId: "fixture-subscription", subscriptionStatus: "active", subscriptionCurrentTermStart: new Date("2026-12-01T00:00:00.000Z"), subscriptionCurrentTermEnd: new Date("2026-12-31T00:00:00.000Z") }).where(eq(tokenBalances.userId, SEEKER));
    await store.db.insert(planCreditGrants).values(full(planCreditGrants, { id: 1, userId: SEEKER, role: "job_seeker", source: "carryover", subscriptionId: "fixture-subscription", grantKey: "fixture-carryover", tokenCount: 1, creditsRemaining: 1, status: "active", expiresAt: new Date(NOW.getTime() + 86_400_000), grantedAt: NOW }));
    await store.db.insert(tokenTransactions).values(ledgerRow({ id: 4, tokenCount: 1, kind: "plan_credit_carryover", source: "carryover_grant", creditGrantId: 1, idempotencyKey: "fixture-carryover" }));
    await send();
    expect(wallet()).toMatchObject({ monthlyCreditsRemaining: 3, balance: 5 });
    expect(store.rows(planCreditGrants)[0]).toMatchObject({ creditsRemaining: 0, status: "exhausted" });
    expect(topUps()[0]?.tokenCount).toBe(2);
    expect(await getCreditLedgerAudit()).toMatchObject({ mismatches: [], integrity: [] });
  });

  it("rolls back the top-up, spend, request and attachment together on a later failure; a retry records each once", async () => {
    const tables = [tokenBalances, tokenTransactions, referralRequests, jobs, referralAttachments];
    const before = tables.map(table => store.rows(table));
    const transaction = store.db.transaction;
    const failure = vi.spyOn(store.db, "transaction").mockImplementation(run => transaction(tx => run({
      ...tx, insert: table => {
        if (table === notifications) throw new Error("fixture notification failure");
        return tx.insert(table);
      },
    })));
    await expect(send()).rejects.toThrow("fixture notification failure");
    expect(tables.map(table => store.rows(table))).toEqual(before);
    failure.mockRestore();
    await send();
    expect(topUps()).toHaveLength(1);
    expect(await getCreditLedgerAudit()).toMatchObject({ mismatches: [], integrity: [] });
  });

  it("still distinguishes a legacy debit's existing numeric request from a real orphan", async () => {
    const created = await send();
    await store.db.insert(tokenTransactions).values(ledgerRow({ id: 10, tokenCount: 0, kind: "direct_request", referenceId: String(created.requestId), idempotencyKey: "fixture-linked-debit" }));
    expect((await getCreditLedgerAudit()).integrity).toEqual([]);
    await store.db.insert(tokenTransactions).values(ledgerRow({ id: 11, tokenCount: 0, kind: "direct_request", referenceId: "999", idempotencyKey: "fixture-orphan-debit" }));
    expect((await getCreditLedgerAudit()).integrity).toEqual([{ type: "debit_without_request", id: 11, referenceId: "999", userId: SEEKER }]);
  });

  it("does not hide or absorb an existing unexplained cycle difference", async () => {
    await store.db.update(tokenTransactions).set({ tokenCount: -4 }).where(eq(tokenTransactions.id, 2));
    expect((await getCreditLedgerAudit()).mismatches).toEqual([expect.objectContaining({ bucket: "cycle", delta: 2 })]);
    await send();
    expect((await getCreditLedgerAudit()).mismatches).toEqual([expect.objectContaining({ bucket: "cycle", delta: 2 })]);
  });
});
