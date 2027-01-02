// MONEY-check-agent-checkout-proposals (D-065): the daily money check reconciles the live agent
// checkout-proposal slice without writing anything: a proposal left creating past a day, an awaiting
// proposal with no banded checkout intent, a proposal whose quote disagrees with its intent, and a
// failed proposal whose banded intent is fulfilled or requires_review.
import { readFileSync } from "node:fs";
import { getTableColumns } from "drizzle-orm";
import type { MySqlTable } from "drizzle-orm/mysql-core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { agentCheckoutProposals, bandedCheckoutIntents } from "../drizzle/schema";
import { createInMemoryDrizzle, type Row } from "./inMemoryDrizzle.testkit";
import { createDailyMoneyCheck, defaultMoneyCheckDeps, FINDINGS_PREVIEW_LIMIT, listAgentCheckoutProposalFindings, MONEY_CHECK_BATCH, type DailyMoneyCheckDeps } from "./dailyMoneyCheck";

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
const NOW = Date.parse("2027-01-02T12:00:00.000Z");
const HOUR_MS = 60 * 60_000;
const DAY_MS = 24 * HOUR_MS;

function proposal(id: number, over: Row = {}): Row {
  const at = new Date(NOW - 2 * HOUR_MS);
  return full(agentCheckoutProposals, {
    id, userId: 7, grantId: 1, idempotencyKey: `k-${String(id).padStart(34, "0")}`, bodyHash: "b".repeat(64),
    approvalId: id, site: "live", kind: "referral", planId: null, billingRoute: "INTL", currency: "USD",
    expectedTotal: 229, checkoutIntentId: `bp_${id}`, hostedPageId: null, checkoutUrl: null,
    status: "awaiting_human_checkout", failureReason: null, createdAt: at, updatedAt: at, ...over,
  });
}

function intent(id: number, checkoutIntentId: string, over: Row = {}): Row {
  const at = new Date(NOW - 2 * HOUR_MS);
  return full(bandedCheckoutIntents, {
    id, site: "live", checkoutIntentId, userId: 7, kind: "referral", planId: null, billingRoute: "INTL",
    currency: "USD", expectedTotal: 229, fingerprint: "f".repeat(64), cart: "{}", hostedPageId: null,
    invoiceId: null, subscriptionId: null, status: "pending", failureReason: null, createdAt: at,
    updatedAt: at, expiresAt: new Date(NOW + DAY_MS), replayDeadline: new Date(NOW + DAY_MS),
    lastCheckedAt: null, fulfilledAt: null, ...over,
  });
}

const snapshot = () => JSON.stringify([store.rows(agentCheckoutProposals), store.rows(bandedCheckoutIntents)]);

beforeEach(() => {
  vi.stubEnv("DATABASE_URL", "mysql://fixture:fixture@localhost/fixture");
  mocks.createPool.mockResolvedValue({});
  mocks.drizzle.mockReturnValue(store.db);
  store.reset([[agentCheckoutProposals, [proposal(1)]], [bandedCheckoutIntents, [intent(1, "bp_1")]]]);
});
afterEach(() => { vi.unstubAllEnvs(); });

describe("listAgentCheckoutProposalFindings (MONEY-check-agent-checkout-proposals)", () => {
  it("returns no finding on a clean slice: an awaiting proposal with a matching intent", async () => {
    expect(await listAgentCheckoutProposalFindings(NOW, 50)).toEqual([]);
  });

  it("flags a proposal still creating a day old or older, and not one under a day old", async () => {
    store.reset([[agentCheckoutProposals, [proposal(1, { status: "creating", updatedAt: new Date(NOW - DAY_MS) })]], [bandedCheckoutIntents, []]]);
    expect(await listAgentCheckoutProposalFindings(NOW, 50)).toEqual([
      "agent_checkout_proposal_stuck_creating: proposal #1 (live/bp_1, USD 229) is still creating with updatedAt 2027-01-01T12:00:00.000Z; replay answers 409 checkout_in_progress and its approval stays pending",
    ]);
    store.reset([[agentCheckoutProposals, [proposal(1, { status: "creating", updatedAt: new Date(NOW - DAY_MS + 1) })]], [bandedCheckoutIntents, []]]);
    expect(await listAgentCheckoutProposalFindings(NOW, 50)).toEqual([]);
  });

  it("flags an awaiting proposal whose (site, checkoutIntentId) has no banded intent, including one on the other site", async () => {
    store.reset([[agentCheckoutProposals, [proposal(1)]], [bandedCheckoutIntents, []]]);
    const expected = "agent_checkout_proposal_intent_missing: proposal #1 (live/bp_1, USD 229) is awaiting_human_checkout but has no banded checkout intent row";
    expect(await listAgentCheckoutProposalFindings(NOW, 50)).toEqual([expected]);
    store.reset([[agentCheckoutProposals, [proposal(1)]], [bandedCheckoutIntents, [intent(1, "bp_1", { site: "test" })]]]);
    expect(await listAgentCheckoutProposalFindings(NOW, 50)).toEqual([expected]);
  });

  it("flags a proposal whose expectedTotal disagrees with its intent, and separately a currency disagreement", async () => {
    store.reset([[agentCheckoutProposals, [proposal(1, { expectedTotal: 229 })]], [bandedCheckoutIntents, [intent(1, "bp_1", { expectedTotal: 899 })]]]);
    expect(await listAgentCheckoutProposalFindings(NOW, 50)).toEqual([
      "agent_checkout_proposal_quote_mismatch: proposal #1 (live/bp_1) disagrees with banded checkout intent #1: expectedTotal proposal 229 vs intent 899",
    ]);
    store.reset([[agentCheckoutProposals, [proposal(1, { currency: "USD" })]], [bandedCheckoutIntents, [intent(1, "bp_1", { currency: "INR" })]]]);
    expect(await listAgentCheckoutProposalFindings(NOW, 50)).toEqual([
      "agent_checkout_proposal_quote_mismatch: proposal #1 (live/bp_1) disagrees with banded checkout intent #1: currency proposal USD vs intent INR",
    ]);
  });

  it("flags a failed proposal whose intent is fulfilled or requires_review, and stays silent for a failed one with no intent", async () => {
    store.reset([[agentCheckoutProposals, [proposal(1, { status: "failed" })]], [bandedCheckoutIntents, [intent(1, "bp_1", { status: "fulfilled" })]]]);
    expect(await listAgentCheckoutProposalFindings(NOW, 50)).toEqual([
      "agent_checkout_proposal_failed_but_intent_settled: proposal #1 (live/bp_1, USD 229) is failed but its banded checkout intent #1 is fulfilled",
    ]);
    store.reset([[agentCheckoutProposals, [proposal(1, { status: "failed" })]], [bandedCheckoutIntents, [intent(1, "bp_1", { status: "requires_review" })]]]);
    expect(await listAgentCheckoutProposalFindings(NOW, 50)).toEqual([
      "agent_checkout_proposal_failed_but_intent_settled: proposal #1 (live/bp_1, USD 229) is failed but its banded checkout intent #1 is requires_review",
    ]);
    store.reset([[agentCheckoutProposals, [proposal(1, { status: "failed" })]], [bandedCheckoutIntents, []]]);
    expect(await listAgentCheckoutProposalFindings(NOW, 50)).toEqual([]);
  });

  it("reconciles proposals past one MONEY_CHECK_BATCH page", async () => {
    const proposals = Array.from({ length: MONEY_CHECK_BATCH }, (_, index) => proposal(index + 1, { status: "failed" }));
    const last = MONEY_CHECK_BATCH + 1;
    proposals.push(proposal(last));
    store.reset([[agentCheckoutProposals, proposals], [bandedCheckoutIntents, []]]);
    expect(await listAgentCheckoutProposalFindings(NOW, 50)).toEqual([
      `agent_checkout_proposal_intent_missing: proposal #${last} (live/bp_${last}, USD 229) is awaiting_human_checkout but has no banded checkout intent row`,
    ]);
  });

  it("keeps the newest findings when there are more than the limit", async () => {
    store.reset([
      [agentCheckoutProposals, [
        proposal(1, { status: "creating", updatedAt: new Date(NOW - 4 * DAY_MS) }),
        proposal(2, { status: "creating", updatedAt: new Date(NOW - 3 * DAY_MS) }),
        proposal(3, { status: "creating", updatedAt: new Date(NOW - 2 * DAY_MS) }),
      ]],
      [bandedCheckoutIntents, []],
    ]);
    const findings = await listAgentCheckoutProposalFindings(NOW, 2);
    expect(findings.map(line => line.match(/proposal #(\d+)/)?.[1])).toEqual(["2", "3"]);
    expect(await listAgentCheckoutProposalFindings(NOW, 0)).toEqual([]);
  });

  it("writes nothing: every seeded row is byte-identical after a run with findings", async () => {
    store.reset([
      [agentCheckoutProposals, [proposal(1, { status: "creating", updatedAt: new Date(NOW - 3 * DAY_MS) }), proposal(2, { expectedTotal: 229 })]],
      [bandedCheckoutIntents, [intent(1, "bp_1"), intent(2, "bp_2", { expectedTotal: 899 })]],
    ]);
    const before = snapshot();
    expect((await listAgentCheckoutProposalFindings(NOW, 50)).length).toBeGreaterThan(0);
    expect(snapshot()).toBe(before);
  });
});

describe("the daily money check carries the agent checkout-proposal findings", () => {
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
    expect(defaultMoneyCheckDeps.listAgentCheckoutProposalFindings).toBe(listAgentCheckoutProposalFindings);
  });

  it("asks for at most FINDINGS_PREVIEW_LIMIT lines and sends them in the owner's one daily message", async () => {
    store.reset([[agentCheckoutProposals, [proposal(1, { status: "creating", updatedAt: new Date(NOW - 3 * DAY_MS) })]], [bandedCheckoutIntents, []]]);
    const slice = vi.fn(listAgentCheckoutProposalFindings);
    const { deps: value, sent } = deps({ listAgentCheckoutProposalFindings: slice });
    await createDailyMoneyCheck(value)({ nowMs: NOW, windowKey: "2027-01-02T12:00Z" });
    expect(slice).toHaveBeenCalledWith(NOW, FINDINGS_PREVIEW_LIMIT);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.text).toContain("agent_checkout_proposal_stuck_creating: proposal #1 (live/bp_1, USD 229)");
  });

  it("sends nothing when the proposal slice is clean", async () => {
    const { deps: value, sent } = deps({ listAgentCheckoutProposalFindings });
    await createDailyMoneyCheck(value)({ nowMs: NOW, windowKey: "2027-01-02T12:00Z" });
    expect(sent).toEqual([]);
  });

  it("names the agent checkout-proposal slice in the daily check header list", () => {
    const source = readFileSync(new URL("./dailyMoneyCheck.ts", import.meta.url), "utf8");
    expect(source.slice(0, source.indexOf("import { and, asc"))).toMatch(/checkout-proposal slice/i);
  });
});
