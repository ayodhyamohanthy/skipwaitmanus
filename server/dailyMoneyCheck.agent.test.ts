// MONEY-check-agent-paid-spend (D-30000000000, D-065): the daily money check reconciles the live
// agent paid-spend slice - each grant's lifetime paidReferralsSpent counter against its own
// agentReferralSpends rows, the counter against the grant's maxReferralsPerGrant cap, and every
// executed spend against the referral request it paid for - without writing anything.
import { getTableColumns } from "drizzle-orm";
import type { MySqlTable } from "drizzle-orm/mysql-core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { agentReferralSpends, referralRequests, seekerAgentGrants } from "../drizzle/schema";
import { createInMemoryDrizzle, type Row } from "./inMemoryDrizzle.testkit";
import { createDailyMoneyCheck, defaultMoneyCheckDeps, FINDINGS_PREVIEW_LIMIT, listAgentPaidSpendFindings, MONEY_CHECK_BATCH, type DailyMoneyCheckDeps } from "./dailyMoneyCheck";

const mocks = vi.hoisted(() => ({ drizzle: vi.fn(), createPool: vi.fn(), sendEmail: vi.fn(), recordActivity: vi.fn() }));
vi.mock("drizzle-orm/mysql2", () => ({ drizzle: mocks.drizzle }));
vi.mock("mysql2/promise", () => ({ createPool: mocks.createPool }));
vi.mock("./emailDelivery", () => ({ sendTransactionalEmail: mocks.sendEmail }));
vi.mock("./db", async importOriginal => ({
  ...await importOriginal<typeof import("./db")>(),
  getFullCreditLedgerAudit: vi.fn(async () => ({ checkedWallets: 0, mismatches: [], integrity: [] })),
  recordOperationalActivity: mocks.recordActivity,
}));

const store = createInMemoryDrizzle();
const full = (table: MySqlTable, values: Row): Row => ({
  ...Object.fromEntries(Object.keys(getTableColumns(table)).map(key => [key, null])), ...values,
});
const NOW = Date.parse("2026-12-31T12:00:00.000Z");
const MINUTE_MS = 60_000;

type SpendSeed = { id: number; grantId: number; units: 0 | 1; status: "admitted" | "executed" | "failed"; requestId: number | null; at?: number };

function grant(id: number, spent: number, cap: number, over: Row = {}): Row {
  return full(seekerAgentGrants, {
    id, userId: 7, name: `agent ${id}`, keyHash: `${String(id).padStart(4, "0")}${"a".repeat(60)}`, scopes: [], canDraft: true,
    canSend: true, autoSend: false, maxCreditsPerAsk: 1, maxCreditsPerDay: 1, maxCreditsPerWeek: 1, maxAsksPerDay: 1,
    expiresAt: new Date(NOW + 30 * 24 * 60 * MINUTE_MS), revokedAt: null, allowPaidBalanceSpend: true,
    paymentScopes: ["spend:referrals"], allowedBands: ["mid"], maxReferralsPerGrant: cap, paidReferralsSpent: spent,
    createdAt: new Date(NOW - 60 * MINUTE_MS), updatedAt: new Date(NOW - (1000 - id) * MINUTE_MS), ...over,
  });
}

function spend(seed: SpendSeed): Row {
  const at = new Date(seed.at ?? NOW - (10_000 - seed.id) * MINUTE_MS);
  return full(agentReferralSpends, {
    id: seed.id, userId: 7, grantId: seed.grantId, draftId: seed.id, idempotencyKey: `k-${String(seed.id).padStart(34, "0")}`,
    bodyHash: "b".repeat(64), acceptedCost: { units: seed.units }, band: "mid", units: seed.units, status: seed.status,
    approvalId: null, requestId: seed.requestId, failureReason: seed.status === "failed" ? "send failed" : null,
    createdAt: at, updatedAt: at,
  });
}

const request = (id: number): Row => full(referralRequests, { id, jobSeekerId: 7, status: "pending", createdAt: new Date(NOW) });

/** A clean slice: every counter equals its counted spends, every executed spend has its request. */
function cleanSeed(): Array<[MySqlTable, Row[]]> {
  return [
    [seekerAgentGrants, [grant(1, 2, 5), grant(2, 0, 3)]],
    [agentReferralSpends, [
      spend({ id: 1, grantId: 1, units: 1, status: "executed", requestId: 10 }), // upfront paid send, request created
      spend({ id: 2, grantId: 1, units: 1, status: "admitted", requestId: null }), // upfront paid send still in flight
      spend({ id: 3, grantId: 1, units: 0, status: "admitted", requestId: 11 }), // deferred: waits for coverage, not charged yet
      spend({ id: 4, grantId: 1, units: 1, status: "failed", requestId: null }), // failed send released its unit
      spend({ id: 5, grantId: 2, units: 0, status: "failed", requestId: null }),
    ]],
    [referralRequests, [request(10), request(11)]],
  ];
}

const snapshot = () => JSON.stringify([store.rows(seekerAgentGrants), store.rows(agentReferralSpends), store.rows(referralRequests)]);

beforeEach(() => {
  vi.stubEnv("DATABASE_URL", "mysql://fixture:fixture@localhost/fixture");
  mocks.createPool.mockResolvedValue({});
  mocks.drizzle.mockReturnValue(store.db);
  store.reset(cleanSeed());
});
afterEach(() => { vi.unstubAllEnvs(); });

describe("listAgentPaidSpendFindings (MONEY-check-agent-paid-spend)", () => {
  it("returns no finding on a clean slice, including a deferred units-0 spend and a released failed spend", async () => {
    expect(await listAgentPaidSpendFindings(NOW, 50)).toEqual([]);
  });

  it("flags a lifetime counter one above the spends it counts", async () => {
    store.reset([[seekerAgentGrants, [grant(1, 3, 5), grant(2, 0, 3)]], ...cleanSeed().slice(1)]);
    expect(await listAgentPaidSpendFindings(NOW, 50)).toEqual([
      "agent_spend_counter_mismatch: grant #1 has paidReferralsSpent 3 but its spend rows count 2 (executed, plus admitted with 1 unit)",
    ]);
  });

  it("flags a counter above the grant's own cap, and nothing else when the spends agree", async () => {
    const spends = Array.from({ length: 4 }, (_, index) => spend({ id: 20 + index, grantId: 2, units: 1, status: "executed", requestId: 10 }));
    store.reset([[seekerAgentGrants, [grant(1, 2, 5), grant(2, 4, 3)]], [agentReferralSpends, [...store.rows(agentReferralSpends), ...spends]], [referralRequests, store.rows(referralRequests)]]);
    expect(await listAgentPaidSpendFindings(NOW, 50)).toEqual([
      "agent_grant_over_cap: grant #2 has paidReferralsSpent 4 above its maxReferralsPerGrant 3",
    ]);
  });

  it("does not flag the legal paid-spending-off state, where the cap is 0 and the lifetime counter keeps its count", async () => {
    const off = grant(2, 2, 0, { allowPaidBalanceSpend: false, paymentScopes: null, allowedBands: null });
    const spends = Array.from({ length: 2 }, (_, index) => spend({ id: 30 + index, grantId: 2, units: 1, status: "executed", requestId: 10 }));
    store.reset([[seekerAgentGrants, [off]], [agentReferralSpends, spends], [referralRequests, [request(10)]]]);
    expect(await listAgentPaidSpendFindings(NOW, 50)).toEqual([]);
  });

  it("still reconciles a paid-spending-off grant whose counter and spends disagree", async () => {
    const off = grant(2, 3, 0, { allowPaidBalanceSpend: false, paymentScopes: null, allowedBands: null });
    const spends = Array.from({ length: 2 }, (_, index) => spend({ id: 40 + index, grantId: 2, units: 1, status: "executed", requestId: 10 }));
    store.reset([[seekerAgentGrants, [off]], [agentReferralSpends, spends], [referralRequests, [request(10)]]]);
    expect(await listAgentPaidSpendFindings(NOW, 50)).toEqual([
      "agent_spend_counter_mismatch: grant #2 has paidReferralsSpent 3 but its spend rows count 2 (executed, plus admitted with 1 unit)",
    ]);
  });

  it("flags an executed spend with no request id and one whose request row does not exist", async () => {
    store.reset([
      [seekerAgentGrants, [grant(1, 4, 5), grant(2, 0, 3)]],
      [agentReferralSpends, [
        ...store.rows(agentReferralSpends),
        spend({ id: 6, grantId: 1, units: 1, status: "executed", requestId: null }),
        spend({ id: 7, grantId: 1, units: 1, status: "executed", requestId: 99 }),
      ]],
      [referralRequests, store.rows(referralRequests)],
    ]);
    expect(await listAgentPaidSpendFindings(NOW, 50)).toEqual([
      "agent_spend_executed_without_request: spend #6 (grant #1) is executed with no request id",
      "agent_spend_executed_without_request: spend #7 (grant #1) is executed for request #99, which has no referral request row",
    ]);
  });

  it("reconciles a grant whose spends run past one batch", async () => {
    const count = MONEY_CHECK_BATCH + 5;
    const spends = Array.from({ length: count }, (_, index) => spend({ id: 100 + index, grantId: 2, units: 1, status: "executed", requestId: 10 }));
    store.reset([[seekerAgentGrants, [grant(1, 2, 5), grant(2, count - 1, 1000)]], [agentReferralSpends, [...store.rows(agentReferralSpends), ...spends]], [referralRequests, store.rows(referralRequests)]]);
    expect(await listAgentPaidSpendFindings(NOW, 50)).toEqual([
      `agent_spend_counter_mismatch: grant #2 has paidReferralsSpent ${count - 1} but its spend rows count ${count} (executed, plus admitted with 1 unit)`,
    ]);
  });

  it("reconciles grants past one batch of grants", async () => {
    const grants = Array.from({ length: MONEY_CHECK_BATCH + 1 }, (_, index) => grant(index + 1, 0, 3));
    const last = MONEY_CHECK_BATCH + 1;
    grants[last - 1] = grant(last, 1, 3);
    store.reset([[seekerAgentGrants, grants], [agentReferralSpends, []], [referralRequests, []]]);
    expect(await listAgentPaidSpendFindings(NOW, 50)).toEqual([
      `agent_spend_counter_mismatch: grant #${last} has paidReferralsSpent 1 but its spend rows count 0 (executed, plus admitted with 1 unit)`,
    ]);
  });

  it("keeps the newest findings when there are more than the limit", async () => {
    store.reset([[seekerAgentGrants, [grant(1, 1, 5), grant(2, 1, 5), grant(3, 1, 5)]], [agentReferralSpends, []], [referralRequests, []]]);
    const findings = await listAgentPaidSpendFindings(NOW, 2);
    expect(findings.map(line => line.match(/grant #(\d+)/)?.[1])).toEqual(["2", "3"]);
    expect(await listAgentPaidSpendFindings(NOW, 0)).toEqual([]);
  });

  it("writes nothing: every seeded row is byte-identical after a run with findings", async () => {
    store.reset([[seekerAgentGrants, [grant(1, 9, 5), grant(2, 0, 3)]], [agentReferralSpends, [...store.rows(agentReferralSpends), spend({ id: 6, grantId: 1, units: 1, status: "executed", requestId: null })]], [referralRequests, store.rows(referralRequests)]]);
    const before = snapshot();
    expect((await listAgentPaidSpendFindings(NOW, 50)).length).toBeGreaterThan(0);
    expect(snapshot()).toBe(before);
  });
});

describe("the daily money check carries the agent paid-spend findings", () => {
  function deps(overrides: Partial<DailyMoneyCheckDeps> = {}) {
    const sent: Array<{ subject: string; text: string }> = [];
    const value: DailyMoneyCheckDeps = {
      auditWallets: vi.fn(async () => ({ checkedWallets: 1, mismatches: [], integrity: [] })),
      listCreditedPayments: vi.fn(async () => []),
      countPaymentCreditRows: vi.fn(async () => []),
      listParkedPayments: vi.fn(async () => []),
      listUnmatchedRefunds: vi.fn(async () => []),
      listStaleCheckouts: vi.fn(async () => []),
      summarizeStaleCheckouts: vi.fn(async () => ({ total: 0, users: 0, oldest: null, newest: null })),
      listAllocatedAsks: vi.fn(async () => []),
      listLegacyPlanWallets: vi.fn(async () => []),
      listAskDeliverySpendsWhileWaiting: vi.fn(async () => []),
      listDoublyReversedSpends: vi.fn(async () => []),
      listAskCostMismatches: vi.fn(async () => []),
      listRefundsAfterPickup: vi.fn(async () => []),
      listReferredPastDeadline: vi.fn(async () => []),
      sendEmail: vi.fn(async (input: { subject: string; text: string }) => { sent.push(input); return true; }),
      recordActivity: vi.fn(async () => undefined),
      ...overrides,
    };
    return { deps: value, sent };
  }

  it("is wired into the default dependencies the scheduled job runs with", () => {
    expect(defaultMoneyCheckDeps.listAgentPaidSpendFindings).toBe(listAgentPaidSpendFindings);
  });

  it("asks for at most FINDINGS_PREVIEW_LIMIT lines and sends them in the owner's one daily message", async () => {
    store.reset([[seekerAgentGrants, [grant(1, 3, 2)]], [agentReferralSpends, []], [referralRequests, []]]);
    const slice = vi.fn(listAgentPaidSpendFindings);
    const { deps: value, sent } = deps({ listAgentPaidSpendFindings: slice });
    await createDailyMoneyCheck(value)({ nowMs: NOW, windowKey: "2026-12-31T12:00Z" });
    expect(slice).toHaveBeenCalledWith(NOW, FINDINGS_PREVIEW_LIMIT);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.text).toContain("agent_spend_counter_mismatch: grant #1 has paidReferralsSpent 3 but its spend rows count 0");
    expect(sent[0]!.text).toContain("agent_grant_over_cap: grant #1 has paidReferralsSpent 3 above its maxReferralsPerGrant 2");
  });

  it("sends nothing when the agent slice is clean", async () => {
    const { deps: value, sent } = deps({ listAgentPaidSpendFindings });
    await createDailyMoneyCheck(value)({ nowMs: NOW, windowKey: "2026-12-31T12:00Z" });
    expect(sent).toEqual([]);
  });
});
