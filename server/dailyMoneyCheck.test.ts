// D-065 daily money check: the job reconciles, reports, and never writes.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bandedCheckoutIntents, employerPaymentFulfillments, giftSubscriptionFulfillments, operationalActivityLogs, paymentFulfillments, referralAvailabilitySlots, referralRequests, subscriptionEvents, tokenBalances, tokenTransactions, users } from "../drizzle/schema";
import { ASK_TTL_MS, COVERAGE_WAIT_MS, REFERRAL_TIMERS_SINCE } from "../shared/referral";
import { listRecentPayments, PROVIDER_RECON_MAX_PAGES, type ProviderPayment } from "./chargebeeAccountApi";
import { currentChargebeeSite } from "./chargebeeApi";
import { bandedRuntime, type BandedCheckoutDeps } from "./bandedCheckout";
import { runMoneyCheckNow, readMoneyCheckFindings, createDailyMoneyCheck, compareProviderPayments, PROVIDER_RECON_ENABLED, RECEIPT_RECON_BATCH, FINDINGS_EMAIL_LINE_LIMIT, FINDINGS_PREVIEW_LIMIT, MONEY_CHECK_BATCH, listAllocatedPendingAsks, listAskDeliverySpendsWhileWaiting, listDemoTestLedgerRows, listDoublyReversedSpends, listLegacyPlanWallets, listParkedPayments, listRefundsAfterPickup, listReferredPastDeadline, listStaleCheckouts, listUnmatchedRefunds, type AllocatedAskRow, type DailyMoneyCheckDeps } from "./dailyMoneyCheck";
import { DEMO_TEST_BILLING_EMAIL } from "./demoTestBilling";
import { DAY_MS, LINK_OWNER, NOW as KIT_NOW, allocatedSlot, askRow, claimEvent, daysAgo, seedHeldAsks, spendRow, store } from "./heldAsk.testkit";

const mocks = vi.hoisted(() => ({ drizzle: vi.fn(), createPool: vi.fn(), sendEmail: vi.fn(), recordActivity: vi.fn() }));
vi.mock("drizzle-orm/mysql2", () => ({ drizzle: mocks.drizzle }));
vi.mock("mysql2/promise", () => ({ createPool: mocks.createPool }));
// D-174/D-385: off for every existing case; the no-expiry case flips it.
const noExpiryFlags = vi.hoisted(() => ({ noExpiry: false }));
vi.mock("../shared/askNoExpiry", async importOriginal => ({
  ...await importOriginal<typeof import("../shared/askNoExpiry")>(),
  get ASK_NO_EXPIRY_ENABLED() { return noExpiryFlags.noExpiry; },
}));
vi.mock("./emailDelivery", () => ({ sendTransactionalEmail: mocks.sendEmail }));
vi.mock("./db", async importOriginal => ({
  ...await importOriginal<typeof import("./db")>(),
  getFullCreditLedgerAudit: vi.fn(async () => ({ checkedWallets: 0, mismatches: [], integrity: [] })),
  recordOperationalActivity: mocks.recordActivity,
}));

const NOW = new Date("2026-10-19T02:00:00Z");
const DAY = 24 * 60 * 60_000;

type Sent = { subject: string; text: string };

function makeDeps(overrides: Partial<DailyMoneyCheckDeps> = {}) {
  const sent: Sent[] = [];
  const activity: Array<{ action: string; outcome: string }> = [];
  const deps: DailyMoneyCheckDeps = {
    auditWallets: vi.fn(async () => ({ checkedWallets: 3, mismatches: [], integrity: [] })),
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
    sendEmail: vi.fn(async (input: Sent) => { sent.push(input); return true; }),
    recordActivity: vi.fn(async (row: { action: string }) => { activity.push(row as { action: string; outcome: string }); }),
    ...overrides,
  };
  return { deps, sent, activity };
}

const runJob = (deps: DailyMoneyCheckDeps) => createDailyMoneyCheck(deps)({ nowMs: NOW.getTime(), windowKey: "2026-10-19T02:00Z" });

describe("daily-money-check (D-065)", () => {
  it("a clean ledger sends no email and writes no activity row", async () => {
    const { deps, sent, activity } = makeDeps();
    const output = await runJob(deps);
    expect(output).toEqual({ processed: 3, failed: 0 });
    expect(sent).toEqual([]);
    expect(activity).toEqual([]);
  });

  it("flags a TEST-marked ledger row on a non-demo account as an incident (D-393 (4))", async () => {
    const { deps, sent } = makeDeps({
      listDemoTestLedgerRows: vi.fn(async () => [
        { id: 42, userId: 77, kind: "purchase", referenceId: "demo-test:inv_1:early", email: "real@example.com" },
      ]),
    });
    await runJob(deps);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.subject).toBe("skipwait.me daily money check · 1 finding");
    expect(sent[0]!.text).toContain("demo_test_ledger_on_non_demo_account: ledger row #42 (user #77, purchase)");
  });

  it("keeps the demo seeker's own TEST-marked ledger rows out of real findings (D-393 (4))", async () => {
    const { deps, sent } = makeDeps({
      listDemoTestLedgerRows: vi.fn(async () => [
        { id: 43, userId: 9, kind: "plan_grant", referenceId: "demo-test:sub_test:early:1", email: "  SEEKER@reviewer.skipwait.me " },
      ]),
    });
    await runJob(deps);
    expect(sent).toEqual([]);
  });

  it("wallet mismatches and integrity faults reach the owner email with their detail", async () => {
    const { deps, sent } = makeDeps({
      auditWallets: vi.fn(async () => ({
        checkedWallets: 2,
        mismatches: [{ userId: 7, role: "job_seeker", bucket: "purchased_balance", expected: 3, actual: 2, delta: -1 }],
        integrity: [{ type: "negative_bucket", userId: 9, role: "job_seeker" }],
      })),
    });
    const output = await runJob(deps);
    expect(output.failed).toBe(0);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.subject).toBe("skipwait.me daily money check · 2 findings");
    expect(sent[0]!.text).toContain('"bucket":"purchased_balance"');
    expect(sent[0]!.text).toContain('"type":"negative_bucket"');
    expect(sent[0]!.text).toContain("Wallets checked: 2.");
    expect(sent[0]!.text).not.toContain("@"); // no personal data, ids and amounts only
  });

  it("flags a credited payment with no purchase row, a duplicate row, and a short credit", async () => {
    const { deps, sent } = makeDeps({
      listCreditedPayments: vi.fn(async (afterId: number) =>
        afterId === 0 ? [
          { id: 11, userId: 1, role: "job_seeker", tokenCount: 4 },
          { id: 12, userId: 2, role: "job_seeker", tokenCount: 4 },
          { id: 13, userId: 3, role: "job_seeker", tokenCount: 4 },
          { id: 14, userId: 4, role: "job_seeker", tokenCount: 4 },
        ] : []),
      countPaymentCreditRows: vi.fn(async () => [
        { paymentId: 12, creditRows: 2, creditedTokens: 8 },
        { paymentId: 13, creditRows: 1, creditedTokens: 2 },
        { paymentId: 14, creditRows: 1, creditedTokens: 4 },
      ]),
    });
    const output = await runJob(deps);
    expect(output.processed).toBe(3 + 4);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.subject).toBe("skipwait.me daily money check · 3 findings");
    expect(sent[0]!.text).toContain("payment #11 expects one purchase row for 4 credits, found 0 row(s)");
    expect(sent[0]!.text).toContain("payment #12 expects one purchase row for 4 credits, found 2 row(s)");
    expect(sent[0]!.text).toContain("payment #13 expects one purchase row for 4 credits, found 1 row(s) totaling 2");
    expect(sent[0]!.text).not.toContain("payment #14");
  });

  it("pages credited payments until a short batch", async () => {
    const first = Array.from({ length: 200 }, (_, i) => ({ id: i + 1, userId: 1, role: "job_seeker", tokenCount: 1 }));
    const calls: number[] = [];
    const { deps, sent } = makeDeps({
      listCreditedPayments: vi.fn(async (afterId: number) => { calls.push(afterId); return afterId === 0 ? first : afterId === 200 ? [{ id: 201, userId: 1, role: "job_seeker", tokenCount: 1 }] : []; }),
      countPaymentCreditRows: vi.fn(async (ids: number[]) => ids.map(id => ({ paymentId: id, creditRows: 1, creditedTokens: 1 }))),
    });
    const output = await runJob(deps);
    expect(calls).toEqual([0, 200]); // the short second batch is the last page
    expect(output.processed).toBe(3 + 201);
    expect(sent).toEqual([]);
  });

  it("lists parked payments, unmatched refunds and day-old checkouts, but not fresh pending ones", async () => {
    const staleSeen: Date[] = [];
    const { deps, sent } = makeDeps({
      listParkedPayments: vi.fn(async () => [{ id: 21, amount: 9900, currency: "INR", reconciliationReason: "checkout_amount_mismatch", createdAt: new Date("2026-10-17T10:00:00Z") }]),
      listUnmatchedRefunds: vi.fn(async () => [{ logId: 31, resourceId: "inv_123", createdAt: new Date("2026-10-18T11:00:00Z") }]),
      listStaleCheckouts: vi.fn(async () => [{ id: 41, amount: 9900, currency: "INR", createdAt: new Date("2026-10-17T01:00:00Z") }]),
      summarizeStaleCheckouts: vi.fn(async (olderThan: Date) => { staleSeen.push(olderThan); return { total: 1221, users: 3, oldest: new Date("2026-09-23T03:02:28Z"), newest: new Date("2026-10-17T01:00:00Z") }; }),
    });
    await runJob(deps);
    expect(staleSeen[0]!.getTime()).toBe(NOW.getTime() - DAY);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.text).toContain("parked payment: #21 9900 INR (checkout_amount_mismatch");
    expect(sent[0]!.text).toContain("unmatched refund: log #31 (inv_123");
    expect(sent[0]!.text).toContain("stale checkouts: 1221 unpaid checkout page(s) from 3 account(s) still pending after a day, oldest 2026-09-23T03:02:28.000Z");
    expect(sent[0]!.text).toContain("none credited, no money moved (oldest ids: #41)");
    expect(sent[0]!.text).not.toContain("stale checkout: payment");
  });

  it("names only in-window checkouts in the sample, never an aged-out one", async () => {
    // The mock answers like the query: it keeps rows inside the window it is given. A missing
    // lower bound therefore leaks the aged-out row into the sample, which is the finding.
    const seen: Array<{ older: number; newer: number | null }> = [];
    const { deps, sent } = makeDeps({
      summarizeStaleCheckouts: vi.fn(async () => ({ total: 1, users: 1, oldest: new Date(NOW.getTime() - 2 * DAY), newest: new Date(NOW.getTime() - 2 * DAY) })),
      listStaleCheckouts: vi.fn(async (older: Date, limit: number, newer?: Date) => {
        seen.push({ older: older.getTime(), newer: newer ? newer.getTime() : null });
        const all = [
          { id: 41, amount: 9900, currency: "INR", createdAt: new Date(NOW.getTime() - 2 * DAY) },
          { id: 42, amount: 9900, currency: "INR", createdAt: new Date(NOW.getTime() - 9 * DAY) },
        ];
        return all.filter(row => row.createdAt < older && (!newer || row.createdAt >= newer)).slice(0, limit);
      }),
    });
    await runJob(deps);
    expect(seen[0]).toEqual({ older: NOW.getTime() - DAY, newer: NOW.getTime() - 7 * DAY });
    expect(sent[0]!.text).toContain("oldest ids: #41");
    expect(sent[0]!.text).not.toContain("#42");
  });

  it("lists checkouts older than the reconcile window as their own unverified finding, never as never paid", async () => {
    const calls: Array<{ older: number; newer: number | null }> = [];
    const { deps, sent } = makeDeps({
      summarizeStaleCheckouts: vi.fn(async (older: Date, newer?: Date) => { calls.push({ older: older.getTime(), newer: newer ? newer.getTime() : null }); return newer ? { total: 0, users: 0, oldest: null, newest: null } : { total: 1246, users: 5, oldest: new Date("2026-09-23T03:02:28Z"), newest: new Date("2026-10-14T01:00:00Z") }; }),
    });
    await runJob(deps);
    expect(calls[0]).toEqual({ older: NOW.getTime() - DAY, newer: NOW.getTime() - 7 * DAY });
    expect(calls[1]).toEqual({ older: NOW.getTime() - 7 * DAY, newer: null });
    expect(sent).toHaveLength(1);
    expect(sent[0]!.text).toContain("aged-out checkouts: 1246 checkout page(s) from 5 account(s) are older than 7 days, aged out of reconciliation");
    expect(sent[0]!.text).toContain("payment status at the provider is unverified");
    expect(sent[0]!.text).not.toMatch(/never paid|abandoned/i);
    expect(sent[0]!.text).not.toContain("stale checkouts:");
  });

  it("stays quiet about aged-out checkouts when there are none", async () => {
    const { deps, sent } = makeDeps({});
    await runJob(deps);
    expect(sent.join(" ")).not.toContain("aged-out checkouts");
  });

  it("caps the email lines while the subject keeps the full count", async () => {
    const many = Array.from({ length: FINDINGS_EMAIL_LINE_LIMIT + 5 }, (_, i) => ({ userId: i + 1, role: "job_seeker", bucket: "purchased_balance", expected: 1, actual: 0, delta: -1 }));
    const { deps, sent } = makeDeps({
      auditWallets: vi.fn(async () => ({ checkedWallets: many.length, mismatches: many, integrity: [] })),
    });
    await runJob(deps);
    expect(sent[0]!.subject).toBe(`skipwait.me daily money check · ${FINDINGS_EMAIL_LINE_LIMIT + 5} findings`);
    expect(sent[0]!.text).toContain("...and 5 more finding(s) not shown here.");
  });

  it("flags a wallet still marked pro or max with an active term: a missed D-067 normalization", async () => {
    const listLegacyPlanWallets = vi.fn(async () => [{ id: 5, role: "job_seeker", plan: "max", termEnd: new Date(NOW.getTime() + 10 * DAY) }]);
    const { deps, sent } = makeDeps({ listLegacyPlanWallets });
    const output = await runJob(deps);
    expect(listLegacyPlanWallets).toHaveBeenCalledWith(NOW, expect.any(Number));
    expect(output.failed).toBe(0);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.text).toContain("legacy plan wallet: wallet #5 (job_seeker, max) still holds an active term until 2026-10-29T02:00:00.000Z");
  });

  it("fails the window when findings exist but the owner email cannot be sent", async () => {
    const { deps, sent, activity } = makeDeps({
      auditWallets: vi.fn(async () => ({ checkedWallets: 1, mismatches: [{ userId: 7, bucket: "purchased_balance" }], integrity: [] })),
      sendEmail: vi.fn(async (input: Sent) => { sent.push(input); return false; }),
    });
    const output = await runJob(deps);
    expect(output.failed).toBe(1);
    expect(String(output.firstError)).toContain("1 finding(s)");
    expect(activity).toEqual([expect.objectContaining({ action: "billing.daily_money_check_alert", outcome: "failure" })]);
  });
});

/*
 * D-065-B (D-065: one check per money-rule slice): the D-034/D-047 delivery spend must flip its ask to visible in
 * the same transaction, so a credit_spend keyed ask-delivery:<id> whose ask still waits for coverage is a fault;
 * the unique index on reversesTransactionId should keep one reversal per spend, so two rows reversing one
 * transaction is a fault too. Each line carries ids and counts only.
 */
describe("D-065-B slice checks", () => {
  it("flags a delivery spend whose ask still waits for coverage, and stays quiet on a clean ledger", async () => {
    const clean = makeDeps();
    await runJob(clean.deps);
    expect(clean.sent).toEqual([]);

    const { deps, sent } = makeDeps({
      listAskDeliverySpendsWhileWaiting: vi.fn(async () => [{ transactionId: 901, requestId: 601 }]),
    });
    await runJob(deps);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.subject).toBe("skipwait.me daily money check · 1 finding");
    expect(sent[0]!.text).toContain("ask_spent_while_waiting: ask #601 still waits for coverage, but ledger row #901 spent a credit for it");
    expect(sent[0]!.text).not.toContain("@");
  });

  it("flags a spend reversed by two rows, never a single reversal", async () => {
    const single = makeDeps();
    await runJob(single.deps);
    expect(single.sent).toEqual([]);

    const { deps, sent } = makeDeps({
      listDoublyReversedSpends: vi.fn(async () => [{ reversesTransactionId: 700, reversalRows: 2, ledgerRowIds: [701, 702] }]),
    });
    await runJob(deps);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.text).toContain("spend_reversed_twice: transaction #700 is reversed by 2 rows (ledger rows #701, #702)");
    expect(sent[0]!.text).not.toContain("@");
  });
});

/*
 * P0-allocated-ask-stuck (D-065: one check per money-rule slice): a pending ask that still holds an allocated
 * availability slot, with no claim since its latest release, more than 24 hours past its shelf life
 * (getAskShelfLifeEndsAtMs, on the app clock) is one the hourly ask-expiry sweep should have closed with its
 * credit back. The email names the ask id only.
 */
describe("allocated_ask_past_window", () => {
  const unclaimed = (id: number, over: Partial<AllocatedAskRow> = {}): AllocatedAskRow => ({ id, createdAt: new Date(NOW.getTime() - 20 * DAY), coverageVisibleAt: new Date(NOW.getTime() - 9 * DAY), waitingForCoverage: false, latestClaimAt: null, latestReleaseAt: null, ...over });

  it("pages allocated asks until a short batch, so claimed asks never hide a stuck one, with cutoffs a day past each window", async () => {
    const calls: Array<{ afterId: number; visibleBefore: number; waitingBefore: number }> = [];
    const claimed = Array.from({ length: MONEY_CHECK_BATCH }, (_, i) => unclaimed(i + 1, { latestClaimAt: new Date(NOW.getTime() - 8 * DAY) }));
    const { deps, sent } = makeDeps({
      listAllocatedAsks: vi.fn(async (windows: { visibleBefore: Date; waitingBefore: Date }, afterId: number) => {
        calls.push({ afterId, visibleBefore: windows.visibleBefore.getTime(), waitingBefore: windows.waitingBefore.getTime() });
        return afterId === 0 ? claimed : afterId === MONEY_CHECK_BATCH ? [unclaimed(MONEY_CHECK_BATCH + 7)] : [];
      }),
    });
    await runJob(deps);
    expect(calls.map(call => call.afterId)).toEqual([0, MONEY_CHECK_BATCH]);
    expect(calls[0]).toMatchObject({ visibleBefore: NOW.getTime() - ASK_TTL_MS - DAY, waitingBefore: NOW.getTime() - COVERAGE_WAIT_MS - DAY });
    expect(sent).toHaveLength(1);
    expect(sent[0]!.subject).toBe("skipwait.me daily money check · 1 finding");
    expect(sent[0]!.text).toContain(`allocated_ask_past_window: ask #${MONEY_CHECK_BATCH + 7}`);
    expect(sent[0]!.text).not.toContain("ask #1 ");
  });

  it("flags only an unclaimed allocation a day past its window; within the grace, claimed, waiting and pre-cut-off asks stay quiet", async () => {
    const { deps, sent } = makeDeps({
      listAllocatedAsks: vi.fn(async (_windows: unknown, afterId: number) => afterId === 0 ? [
        unclaimed(11),
        unclaimed(12, { coverageVisibleAt: new Date(NOW.getTime() - ASK_TTL_MS - 12 * 60 * 60_000) }),
        unclaimed(13, { latestClaimAt: new Date(NOW.getTime() - 8 * DAY) }),
        unclaimed(14, { waitingForCoverage: true, coverageVisibleAt: null, createdAt: new Date(NOW.getTime() - 30 * DAY) }),
        unclaimed(15, { coverageVisibleAt: null, createdAt: new Date(NOW.getTime() - 9 * DAY) }),
        // Created before the 2026-09-21 cut-off: an assigned ask then keeps today's rules (never expires), so
        // the sweep never closes it by design and the daily email must not repeat it forever.
        unclaimed(16, { coverageVisibleAt: null, createdAt: new Date("2026-09-10T00:00:00Z") }),
      ] : []),
    });
    await runJob(deps);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.subject).toBe("skipwait.me daily money check · 2 findings");
    expect(sent[0]!.text).toContain("allocated_ask_past_window: ask #11 ");
    expect(sent[0]!.text).toContain("allocated_ask_past_window: ask #15 ");
    for (const id of [12, 13, 14, 16]) expect(sent[0]!.text).not.toContain(`ask #${id} `);
  });

  // D-174/D-385: with the clocks off an old unclaimed allocation is expected, not a finding.
  it("switch on: an old unclaimed allocation is not a finding", async () => {
    noExpiryFlags.noExpiry = true;
    try {
      const { deps, sent } = makeDeps({ listAllocatedAsks: vi.fn(async (_windows: unknown, afterId: number) => afterId === 0 ? [unclaimed(21)] : []) });
      await runJob(deps);
      expect(sent).toHaveLength(0);
    } finally {
      noExpiryFlags.noExpiry = false;
    }
  });
});

describe("allocated_ask_past_window over the in-memory database", () => {
  beforeEach(() => {
    vi.stubEnv("DATABASE_URL", "mysql://fixture:fixture@localhost/fixture");
    mocks.createPool.mockResolvedValue({});
    mocks.drizzle.mockReturnValue(store.db);
  });
  afterEach(() => { vi.unstubAllEnvs(); });

  it("flags a stuck delivered ask and a stuck older allocation, never a claimed, released, waiting, fresh or accepted one, and writes nothing", async () => {
    const released = (requestId: number, id: number, releasedDaysAgo: number) => ({ ...allocatedSlot(requestId, id), status: "released", activeRequestKey: null, releasedAt: daysAgo(releasedDaysAgo) });
    const claimAt = (requestId: number, id: number, atDaysAgo: number) => ({ ...claimEvent(requestId, id), createdAt: daysAgo(atDaysAgo) });
    seedHeldAsks({
      asks: [
        // A D-034 delivery nobody claimed: visible 9 days ago, so its window ended 2 days ago.
        askRow({ id: 601, createdAt: daysAgo(20), coverageVisibleAt: daysAgo(9) }),
        // An older "Open referral capacity" allocation (no coverageVisibleAt): the creation clock.
        askRow({ id: 602, createdAt: daysAgo(9) }),
        // Its window ended 12 hours ago: the sweep still has time.
        askRow({ id: 603, createdAt: daysAgo(20), coverageVisibleAt: new Date(KIT_NOW - ASK_TTL_MS - DAY_MS / 2) }),
        // Claimed after delivery: a pickup keeps the credit spent and the ask never expires (D-021).
        askRow({ id: 604, revision: 1, createdAt: daysAgo(20), coverageVisibleAt: daysAgo(10) }),
        // Its slot was released (a pass reopened it): the sweep's unassigned path owns it.
        askRow({ id: 605, referrerId: null, createdAt: daysAgo(20), coverageVisibleAt: daysAgo(10) }),
        // Waiting for coverage: the 90-day window, even with a stray allocated slot row.
        askRow({ id: 606, referrerId: null, waitingForCoverage: true, createdAt: daysAgo(30) }),
        // Claimed once, released, then allocated again: today's release rule is "no claim ever" (packet 4.1), so the
        // sweep and withdraw never act on it and the check must not flag it daily. D-038 slice A moves both to
        // "no claim since the latest release" together (D-076 (1)).
        askRow({ id: 607, revision: 1, createdAt: daysAgo(20), coverageVisibleAt: daysAgo(12) }),
        // Released, allocated again and claimed after that release.
        askRow({ id: 608, revision: 1, createdAt: daysAgo(20), coverageVisibleAt: daysAgo(12) }),
        // Accepted: no longer pending.
        askRow({ id: 609, status: "approved", createdAt: daysAgo(20), coverageVisibleAt: daysAgo(10) }),
      ],
      events: [claimAt(604, 41, 9), claimAt(607, 42, 11), claimAt(608, 43, 9)],
      slots: [
        allocatedSlot(601, 91), allocatedSlot(602, 92), allocatedSlot(603, 93), allocatedSlot(604, 94),
        released(605, 95, 9), allocatedSlot(606, 96),
        released(607, 97, 10), allocatedSlot(607, 98),
        released(608, 99, 10), allocatedSlot(608, 100),
        allocatedSlot(609, 101),
      ],
    });
    const before = { requests: structuredClone(store.rows(referralRequests)), slots: structuredClone(store.rows(referralAvailabilitySlots)), ledger: structuredClone(store.rows(tokenTransactions)) };
    const { deps, sent } = makeDeps({ listAllocatedAsks: listAllocatedPendingAsks });
    await createDailyMoneyCheck(deps)({ nowMs: KIT_NOW, windowKey: "2026-10-18T12:00Z" });

    expect(sent).toHaveLength(1);
    expect(sent[0]!.subject).toBe("skipwait.me daily money check · 2 findings");
    for (const id of [601, 602]) expect(sent[0]!.text).toContain(`allocated_ask_past_window: ask #${id} `);
    expect(sent[0]!.text).not.toContain("ask #607 ");
    for (const id of [603, 604, 605, 606, 608, 609]) expect(sent[0]!.text).not.toContain(`#${id} `);
    expect(sent[0]!.text).not.toContain("@");
    // Read-only: no ask, slot or ledger row moved.
    expect(store.rows(referralRequests)).toEqual(before.requests);
    expect(store.rows(referralAvailabilitySlots)).toEqual(before.slots);
    expect(store.rows(tokenTransactions)).toEqual(before.ledger);
  });
});

describe("D-065-B slice checks over the in-memory database", () => {
  beforeEach(() => {
    vi.stubEnv("DATABASE_URL", "mysql://fixture:fixture@localhost/fixture");
    mocks.createPool.mockResolvedValue({});
    mocks.drizzle.mockReturnValue(store.db);
  });
  afterEach(() => { vi.unstubAllEnvs(); });

  it("finds a delivery spend on an ask still waiting and a spend reversed twice, never a legacy create charge or a single reversal, and writes nothing", async () => {
    // The real shape: spendCreditsTx writes `${referenceId}#${n}` and keys the row
    // `${idempotencyKey}#${n}`, so a delivery spend is "601#1" / "ask-delivery:601#1".
    // The old fixture wrote the bare id, a shape production never writes (D-065-C).
    const deliverySpend = (id: number, requestId: number) => spendRow({ id, referenceId: `${requestId}#1`, idempotencyKey: `ask-delivery:${requestId}#1`, tokenCount: -1 });
    const reversal = (id: number, spendId: number, kind: string) => spendRow({ id, tokenCount: 1, kind, reversesTransactionId: spendId, idempotencyKey: `reversal-${id}` });
    seedHeldAsks({
      asks: [
        // A D-034 delivery spend exists while the ask still waits: the flip did not reach the row (the fault).
        askRow({ id: 601, referrerId: null, waitingForCoverage: true, debitTransactionId: null }),
        // A pre-0095 waiting ask charged at create: its spend is not an ask-delivery key, so it is no fault.
        askRow({ id: 602, referrerId: null, waitingForCoverage: true, debitTransactionId: 61 }),
        // Delivered: waitingForCoverage=false is exactly what the delivery spend requires.
        askRow({ id: 603, debitTransactionId: 63 }),
      ],
      spends: [
        spendRow({ id: 61, referenceId: "602#1", idempotencyKey: "k602#1", tokenCount: -1 }),
        deliverySpend(62, 601),
        deliverySpend(63, 603),
        reversal(64, 63, "expiry_refund"),
        reversal(65, 63, "withdrawal_refund"),
        reversal(66, 61, "withdrawal_refund"),
      ],
    });
    const before = { requests: structuredClone(store.rows(referralRequests)), ledger: structuredClone(store.rows(tokenTransactions)) };
    const { deps, sent } = makeDeps({ listAllocatedAsks: listAllocatedPendingAsks, listAskDeliverySpendsWhileWaiting, listDoublyReversedSpends });
    const output = await createDailyMoneyCheck(deps)({ nowMs: KIT_NOW, windowKey: "2026-10-18T12:00Z" });

    expect(output.failed).toBe(0);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.subject).toBe("skipwait.me daily money check · 2 findings");
    expect(sent[0]!.text).toContain("ask_spent_while_waiting: ask #601 still waits for coverage, but ledger row #62 spent a credit for it");
    expect(sent[0]!.text).toContain("spend_reversed_twice: transaction #63 is reversed by 2 rows (ledger rows #64, #65)");
    for (const id of [602, 603]) expect(sent[0]!.text).not.toContain(`ask #${id}`);
    expect(sent[0]!.text).not.toContain("transaction #61 ");
    expect(sent[0]!.text).not.toContain("@");
    // Read-only: no ask or ledger row moved.
    expect(store.rows(referralRequests)).toEqual(before.requests);
    expect(store.rows(tokenTransactions)).toEqual(before.ledger);
  });

  it("finds a promo-bucket delivery spend too, and reports one finding per ask across bucket rows", async () => {
    seedHeldAsks({
      asks: [
        // Delivery drawn from the promo bucket: kind promo_spend (spendCreditsTx).
        askRow({ id: 604, referrerId: null, waitingForCoverage: true, debitTransactionId: null }),
        // A level-priced ask drew from two buckets: two rows, one ask, one finding.
        askRow({ id: 605, referrerId: null, waitingForCoverage: true, debitTransactionId: null }),
      ],
      spends: [
        spendRow({ id: 71, kind: "promo_spend", source: "promo_grant", referenceId: "604#1", idempotencyKey: "ask-delivery:604#1", tokenCount: -1 }),
        spendRow({ id: 72, referenceId: "605#1", idempotencyKey: "ask-delivery:605#1", tokenCount: -2 }),
        spendRow({ id: 73, kind: "promo_spend", source: "promo_grant", referenceId: "605#2", idempotencyKey: "ask-delivery:605#2", tokenCount: -1 }),
      ],
    });
    const before = { requests: structuredClone(store.rows(referralRequests)), ledger: structuredClone(store.rows(tokenTransactions)) };
    const { deps, sent } = makeDeps({ listAllocatedAsks: listAllocatedPendingAsks, listAskDeliverySpendsWhileWaiting });
    const output = await createDailyMoneyCheck(deps)({ nowMs: KIT_NOW, windowKey: "2026-10-18T12:00Z" });
    expect(output.failed).toBe(0);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.subject).toBe("skipwait.me daily money check · 2 findings");
    expect(sent[0]!.text).toContain("ask_spent_while_waiting: ask #604 still waits for coverage, but ledger row #71 spent a credit for it");
    expect(sent[0]!.text).toContain("ask_spent_while_waiting: ask #605 still waits for coverage");
    expect(sent[0]!.text.match(/ask_spent_while_waiting/g)).toHaveLength(2);
    expect(sent[0]!.text).not.toContain("#73 ");
    expect(store.rows(referralRequests)).toEqual(before.requests);
    expect(store.rows(tokenTransactions)).toEqual(before.ledger);
  });
});

describe("referred_deadline_stuck over the in-memory database", () => {
  beforeEach(() => {
    vi.stubEnv("DATABASE_URL", "mysql://fixture:fixture@localhost/fixture");
    mocks.createPool.mockResolvedValue({});
    mocks.drizzle.mockReturnValue(store.db);
  });
  afterEach(() => { vi.unstubAllEnvs(); });

  // D-038-B: an accepted ask the referral-timers job should have reopened a day ago. The clock is
  // measured from the acceptance, clamped to REFERRAL_TIMERS_SINCE, so the job runs nine days later.
  it("flags an approved ask more than a day past its referred deadline, and only that one", async () => {
    const later = REFERRAL_TIMERS_SINCE + 9 * DAY_MS;
    const acceptance = (id: number, requestId: number, atMs: number) => ({ ...claimEvent(requestId, id), action: "approve", operationKey: `one-click:2:approved`, resultingStatus: "approved", createdAt: new Date(atMs) });
    seedHeldAsks({
      asks: [
        // Accepted a day after the cut-off: due on day 6, so nine days in it is three days overdue.
        askRow({ id: 701, status: "approved", referrerId: LINK_OWNER }),
        // Accepted seven days after the cut-off: due on day 12, so it is not due yet.
        askRow({ id: 702, status: "approved", referrerId: LINK_OWNER }),
      ],
      events: [acceptance(80, 701, REFERRAL_TIMERS_SINCE + DAY_MS), acceptance(81, 702, REFERRAL_TIMERS_SINCE + 7 * DAY_MS)],
    });

    const { deps, sent } = makeDeps({ listReferredPastDeadline });
    const output = await createDailyMoneyCheck(deps)({ nowMs: later, windowKey: "2026-10-29T02:00Z" });

    expect(output.failed).toBe(0);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.text).toContain("referred_deadline_stuck: ask #701");
    expect(sent[0]!.text).not.toContain("ask #702");
  });

  // D-038-reconcile B-1: the first acceptance's extension must not excuse the second acceptance.
  // Accepted seven days before the check: its own 5-day deadline is two days overdue, while reading
  // any extension on the ask would put it at day 8 — a day in the future — and hide the stuck ask.
  it("does not let a first acceptance's extension hide a second acceptance's missed deadline", async () => {
    const later = REFERRAL_TIMERS_SINCE + 10 * DAY_MS;
    const event = (id: number, action: string, operationKey: string, atMs: number, resultingStatus: string) => ({ ...claimEvent(703, id), action, operationKey, resultingStatus, createdAt: new Date(atMs) });
    seedHeldAsks({
      asks: [askRow({ id: 703, status: "approved", referrerId: LINK_OWNER })],
      events: [
        event(90, "approve", "one-click:2:approved", REFERRAL_TIMERS_SINCE + DAY_MS, "approved"),
        event(91, "referred_extension", "referred-extension:90", REFERRAL_TIMERS_SINCE + 2 * DAY_MS, "approved"),
        event(92, "referred_lapse", "referred-lapse:90", REFERRAL_TIMERS_SINCE + 2 * DAY_MS + 60 * 60_000, "pending"),
        event(93, "approve", "one-click:4:approved", later - 7 * DAY_MS, "approved"),
      ],
    });

    const rows = await listReferredPastDeadline(later, 50);
    expect(rows.map(row => row.id)).toContain(703);
  });

  it("still reports a stuck approved ask past the first page of approved asks (D-1255)", async () => {
    const later = REFERRAL_TIMERS_SINCE + 9 * DAY_MS;
    const asks = Array.from({ length: 200 }, (_, i) => askRow({ id: 800 + i, status: "approved", referrerId: LINK_OWNER }));
    asks.push(askRow({ id: 1000, status: "approved", referrerId: LINK_OWNER }));
    seedHeldAsks({
      asks,
      events: [{ ...claimEvent(1000, 90), action: "approve", operationKey: "one-click:2:approved", resultingStatus: "approved", createdAt: new Date(REFERRAL_TIMERS_SINCE + DAY_MS) }],
    });

    const rows = await listReferredPastDeadline(later, 50);
    expect(rows.map(row => row.id)).toContain(1000);
    expect(rows.map(row => row.id)).not.toContain(800);
  });
});

/*
 * D-038-A (F4): `refund_after_pickup`. Once a referrer claimed the ask the credit stays spent
 * (D-034, D-076 (1)), so a withdrawal or expiry refund whose latest pickup-or-release event before
 * it was a claim is a money leak. Every refund row is read in keyset pages, and the event read has no
 * time window, so an old claim cannot hide behind newer rows. The paging, ordering and limits are
 * proven against enforced SQL in dailyMoneyCheck.pickup.test.ts (MONEY-check-pickup-scan).
 */
describe("refund_after_pickup over the in-memory database", () => {
  beforeEach(() => {
    vi.stubEnv("DATABASE_URL", "mysql://fixture:fixture@localhost/fixture");
    mocks.createPool.mockResolvedValue({});
    mocks.drizzle.mockReturnValue(store.db);
  });
  afterEach(() => { vi.unstubAllEnvs(); });

  const at = (msAgo: number) => new Date(NOW.getTime() - msAgo);
  const HOUR = 60 * 60_000;
  const event = (id: number, action: string, createdAt: Date, requestId = 501) => ({ ...claimEvent(requestId, id), action, operationKey: `${action}:${id}`, createdAt });
  const refund = (id: number, kind: string, createdAt: Date, requestId = 501): Record<string, unknown> =>
    spendRow({ id, kind, tokenCount: 1, createdAt, referenceId: `${requestId}#refund#1`, reversesTransactionId: 600 + id });

  it("flags a withdrawal refund and an expiry refund after a claim", async () => {
    seedHeldAsks({
      asks: [askRow()],
      events: [event(39, "claim", at(3 * DAY))],
      spends: [refund(61, "withdrawal_refund", at(DAY)), refund(62, "expiry_refund", at(12 * HOUR))],
    });

    const rows = await listRefundsAfterPickup(10);
    expect(rows.map(row => row.transactionId).sort((a, b) => a - b)).toEqual([61, 62]);
    expect(rows.map(row => row.requestId)).toEqual([501, 501]);
  });

  it("does not flag a refund after a lapse or a step-back released the ask", async () => {
    seedHeldAsks({
      asks: [askRow(), askRow({ id: 502 })],
      events: [
        event(39, "claim", at(4 * DAY)),
        event(40, "claim_lapse", at(3 * DAY)),
        event(41, "claim", at(3 * DAY), 502),
        event(42, "step_back", at(2 * DAY), 502),
      ],
      spends: [refund(63, "expiry_refund", at(DAY)), refund(64, "withdrawal_refund", at(HOUR), 502)],
    });

    expect(await listRefundsAfterPickup(10)).toEqual([]);
  });

  it("finds an old claim behind more than limit x 4 newer rows for other asks", async () => {
    // The event read has no time window, so a ten-day-old claim still convicts a recent refund
    // among 30 newer rows for other asks. (The kit ignores ORDER BY, so this pins the unbounded
    // event lookup, not the ordering; dailyMoneyCheck.pickup.test.ts proves the ordering.)
    const newerRefunds = Array.from({ length: 30 }, (_, i) => refund(700 + i, "withdrawal_refund", at(2 * DAY), 900 + i));
    seedHeldAsks({
      asks: [askRow()],
      events: [event(39, "claim", at(10 * DAY))],
      // The leak's id is the highest (newest under ORDER BY id DESC).
      spends: [refund(800, "withdrawal_refund", at(HOUR)), ...newerRefunds],
    });

    expect((await listRefundsAfterPickup(5)).map(row => row.transactionId)).toEqual([800]);
  });

  it("returns at most limit findings, so the owner email stays bounded", async () => {
    seedHeldAsks({
      asks: [askRow()],
      events: [event(39, "claim", at(3 * DAY))],
      spends: [refund(61, "withdrawal_refund", at(2 * DAY)), refund(62, "expiry_refund", at(DAY))],
    });

    // Two leaks, one slot: the scan stops at `limit` findings, which bounds what the email can carry.
    // Which row survives is the SQL's ORDER BY id DESC, which the in-memory kit ignores by design
    // (dailyMoneyCheck.pickup.test.ts proves newest-first truncation against enforced ordering).
    expect(await listRefundsAfterPickup(1)).toHaveLength(1);
  });

  it("reaches the owner email as one finding line per leak", async () => {
    seedHeldAsks({
      asks: [askRow()],
      events: [event(39, "claim", at(3 * DAY))],
      spends: [refund(61, "withdrawal_refund", at(DAY))],
    });

    const { deps, sent } = makeDeps({ listRefundsAfterPickup });
    await createDailyMoneyCheck(deps)({ nowMs: NOW.getTime(), windowKey: "2026-10-19T02:00Z" });

    expect(sent).toHaveLength(1);
    expect(sent[0]!.text).toContain("refund_after_pickup: ledger row #61 returned a credit for ask #501 (withdrawal_refund) although the ask's latest pickup was a claim");
    expect(sent[0]!.text).not.toContain("@");
  });
});

/*
 * P2 (#506): `listStaleCheckouts` query lower bound.
 * Proves the real query's WHERE clause enforces the 7-day lower bound (`gte(paymentFulfillments.createdAt, newerThan)`)
 * against drizzle so an aged-out row (>7 days old) is never included in the sample.
 */
describe("listStaleCheckouts over the in-memory database", () => {
  beforeEach(() => {
    vi.stubEnv("DATABASE_URL", "mysql://fixture:fixture@localhost/fixture");
    mocks.createPool.mockResolvedValue({});
    mocks.drizzle.mockReturnValue(store.db);
  });
  afterEach(() => { vi.unstubAllEnvs(); });

  const staleCheckout = (id: number, createdAt: Date, over: Record<string, unknown> = {}) => ({
    id,
    provider: "chargebee",
    providerEventId: `evt_${id}`,
    providerInvoiceId: null,
    providerHostedPageId: null,
    checkoutIntentId: null,
    userId: 1,
    role: "job_seeker",
    tokenCount: 1,
    amount: 9900,
    currency: "INR",
    status: "pending",
    reconciliationReason: null,
    lastCheckedAt: null,
    creditedAt: null,
    createdAt,
    ...over,
  });

  it("names only in-window checkouts in the sample, filtering out aged-out ones via the real query lower bound", async () => {
    const staleCutoff = new Date(NOW.getTime() - DAY);
    const agedOutCutoff = new Date(NOW.getTime() - 7 * DAY);

    store.reset([
      [paymentFulfillments, [
        staleCheckout(41, new Date(NOW.getTime() - 2 * DAY)),
        staleCheckout(42, new Date(NOW.getTime() - 9 * DAY)),
      ]],
    ]);

    // The real query with lower bound filters out #42 (9 days old fails gte lower bound)
    const sampled = await listStaleCheckouts(staleCutoff, 3, agedOutCutoff);
    expect(sampled.map(row => row.id)).toEqual([41]);

    // Without lower bound, #42 leaks into the sample
    const allOlder = await listStaleCheckouts(staleCutoff, 3);
    expect(allOlder.map(row => row.id)).toEqual([41, 42]);
  });

  it("integrates with createDailyMoneyCheck to include only in-window ids in the alert", async () => {
    store.reset([
      [paymentFulfillments, [
        staleCheckout(41, new Date(NOW.getTime() - 2 * DAY)),
        staleCheckout(42, new Date(NOW.getTime() - 9 * DAY)),
      ]],
    ]);

    const { deps, sent } = makeDeps({
      summarizeStaleCheckouts: vi.fn(async (_older: Date, newer?: Date) => {
        return newer
          ? { total: 1, users: 1, oldest: new Date(NOW.getTime() - 2 * DAY), newest: new Date(NOW.getTime() - 2 * DAY) }
          : { total: 1, users: 1, oldest: new Date(NOW.getTime() - 9 * DAY), newest: new Date(NOW.getTime() - 9 * DAY) };
      }),
      listStaleCheckouts, // Real query function against in-memory drizzle!
    });

    await createDailyMoneyCheck(deps)({ nowMs: NOW.getTime(), windowKey: "2026-10-19T02:00Z" });
    expect(sent).toHaveLength(1);
    expect(sent[0]!.text).toContain("oldest ids: #41");
    expect(sent[0]!.text).not.toContain("#42");
  });
});

describe("runMoneyCheckNow (on-demand admin run)", () => {
  it("returns the exact owner-email text and reports delivery", async () => {
    const { deps, sent } = makeDeps({ listParkedPayments: vi.fn(async () => [{ id: 7, amount: 99, currency: "INR", reconciliationReason: "unmatched", createdAt: NOW } as never]) });
    const result = await runMoneyCheckNow(NOW.getTime(), deps);
    expect(result.findingsEmailed).toBe(true);
    expect(result.emailSent).toBe(true);
    expect(result.text).toContain("parked payment: #7");
    expect(result.text).toBe(sent[0].text);
  });

  it("still returns the findings when email delivery fails, so they are never silent", async () => {
    const { deps } = makeDeps({ listParkedPayments: vi.fn(async () => [{ id: 8, amount: 1, currency: "USD", reconciliationReason: null, createdAt: NOW } as never]), sendEmail: vi.fn(async () => false) });
    const result = await runMoneyCheckNow(NOW.getTime(), deps);
    expect(result.emailSent).toBe(false);
    expect(result.findingsEmailed).toBe(true);
    expect(result.text).toContain("parked payment: #8");
  });

  it("a clean ledger sends nothing and returns no findings", async () => {
    const { deps, sent } = makeDeps();
    const result = await runMoneyCheckNow(NOW.getTime(), deps);
    expect(result).toEqual({ emailSent: false, findingsEmailed: false, subject: null, text: null });
    expect(sent).toEqual([]);
  });
});

// MONEY-check-skippie-readonly-write (D-11400000): the admin Skippie `money_check` tool is documented as
// read-only ("no email is sent"; "Nothing here writes"), so the read-only findings call must never send an
// email or write the billing.daily_money_check_alert row the admin money-check panel reads.
describe("readMoneyCheckFindings (read-only admin Skippie money check)", () => {
  it("returns the findings without sending an email or writing an alert-status row", async () => {
    const { deps, sent, activity } = makeDeps({
      listParkedPayments: vi.fn(async () => [{ id: 7, amount: 99, currency: "INR", reconciliationReason: "unmatched", createdAt: NOW } as never]),
    });
    const result = await readMoneyCheckFindings(NOW.getTime(), deps);
    expect(result.findingsFound).toBe(true);
    expect(result.subject).toBe("skipwait.me daily money check · 1 finding");
    expect(result.text).toContain("parked payment: #7");
    expect(sent).toEqual([]);
    expect(activity).toEqual([]);
  });

  it("a clean ledger returns no findings and calls neither email nor activity", async () => {
    const { deps, sent, activity } = makeDeps();
    const result = await readMoneyCheckFindings(NOW.getTime(), deps);
    expect(result).toEqual({ findingsFound: false, subject: null, text: null });
    expect(sent).toEqual([]);
    expect(activity).toEqual([]);
  });
});

// D-100.provider-recon: the daily check compares Chargebee's payment transactions with our
// receipts. Read-only: it never writes a payment, receipt, wallet or ledger row.
// Contract source (F1, PR #1171 review): Chargebee has no /payments list endpoint. Payments
// are transactions - GET /api/v2/transactions?type[is]=payment - each linking the invoices it
// paid through linked_invoices[].invoice_id + applied_amount, paged by the opaque next_offset.
describe("provider payment reconciliation (D-100.provider-recon)", () => {
  const providerPayment = (overrides: Record<string, unknown> = {}) => ({
    id: "pm_1", amount: 9900, currency: "INR", status: "success", date: new Date(NOW.getTime() - 10 * 3_600_000),
    applications: [{ invoiceId: "inv_1", amount: 9900 }], ...overrides,
  });
  const receipt = (overrides: Record<string, unknown> = {}) => ({
    providerInvoiceId: "inv_1", amount: 9900, currency: "INR", status: "paid", paidAt: new Date(NOW.getTime() - 10 * 3_600_000), ...overrides,
  });
  const HOUR = 3_600_000;

  it("R1: with providerReconEnabled false the job never asks Chargebee and reports nothing (rollback)", async () => {
    const listProviderPaymentsSince = vi.fn(async () => [providerPayment()]);
    const listReceiptsPaidSince = vi.fn(async () => []);
    const { deps, sent } = makeDeps({ listProviderPaymentsSince, listReceiptsPaidSince });
    await createDailyMoneyCheck(deps, { providerReconEnabled: false })({ nowMs: NOW.getTime(), windowKey: "2026-10-19T02:00Z" });
    expect(PROVIDER_RECON_ENABLED).toBe(true);
    expect(listProviderPaymentsSince).not.toHaveBeenCalled();
    expect(listReceiptsPaidSince).not.toHaveBeenCalled();
    expect(sent).toEqual([]);
  });

  it("R2: with the switch enabled a matching payment and receipt report nothing, and the edges are excluded (F3)", async () => {
    const listProviderPaymentsSince = vi.fn(async () => [providerPayment()]);
    const listReceiptsPaidSince = vi.fn(async () => [receipt()]);
    const { deps, sent } = makeDeps({ listProviderPaymentsSince, listReceiptsPaidSince });
    await createDailyMoneyCheck(deps, { providerReconEnabled: true })({ nowMs: NOW.getTime(), windowKey: "2026-10-19T02:00Z" });
    expect(listProviderPaymentsSince).toHaveBeenCalledTimes(1);
    expect(listReceiptsPaidSince).toHaveBeenCalledTimes(1);
    // F3: provider payments from 48h to 1h ago; receipts over a wider 72h.
    expect(listProviderPaymentsSince.mock.calls[0]![0]).toEqual(new Date(NOW.getTime() - 48 * HOUR));
    expect(listProviderPaymentsSince.mock.calls[0]![1]).toEqual(new Date(NOW.getTime() - HOUR));
    expect(listReceiptsPaidSince.mock.calls[0]![0]).toEqual(new Date(NOW.getTime() - 72 * HOUR));
    expect(sent).toEqual([]);
  });

  it("R2b: a payment 30 seconds inside the window whose receipt is stamped 30 seconds outside it is not a finding (F3)", async () => {
    const { deps, sent } = makeDeps({
      listProviderPaymentsSince: vi.fn(async () => [providerPayment({ date: new Date(NOW.getTime() - 48 * HOUR + 30_000) })]),
      listReceiptsPaidSince: vi.fn(async () => [receipt({ paidAt: new Date(NOW.getTime() - 48 * HOUR - 30_000) })]),
    });
    await createDailyMoneyCheck(deps, { providerReconEnabled: true })({ nowMs: NOW.getTime(), windowKey: "w" });
    expect(sent).toEqual([]);
  });

  it("D-707: a clean coverage read is a note, not a finding, so the day's check does not email on its own", async () => {
    const listProviderPaymentsSince = vi.fn(async () => [providerPayment()]);
    const readProviderReceiptsSince = vi.fn(async () => ({ receipts: [receipt()], packInvoiceIds: ["inv_1"], unusableInvoiceIds: [], unverifiablePacks: 0, employerRows: 0, giftRows: 0, subscriptionPaidEvents: 0 }));
    const { deps, sent } = makeDeps({ listProviderPaymentsSince, readProviderReceiptsSince });
    const output = await createDailyMoneyCheck(deps, { providerReconEnabled: true })({ nowMs: NOW.getTime(), windowKey: "w" });
    expect(readProviderReceiptsSince).toHaveBeenCalledTimes(1);
    expect(sent).toEqual([]);
    expect(output.failed).toBe(0);
    expect(output.notes?.some(line => line.startsWith("provider_recon_coverage:"))).toBe(true);
  });

  it("D-707: a real coverage gap stays a finding and the email names the coverage line with its counts", async () => {
    const listProviderPaymentsSince = vi.fn(async () => [providerPayment()]);
    const readProviderReceiptsSince = vi.fn(async () => ({ receipts: [receipt()], packInvoiceIds: ["inv_1"], unusableInvoiceIds: [], unverifiablePacks: 2, employerRows: 0, giftRows: 0, subscriptionPaidEvents: 0 }));
    const { deps, sent } = makeDeps({ listProviderPaymentsSince, readProviderReceiptsSince });
    const output = await createDailyMoneyCheck(deps, { providerReconEnabled: true })({ nowMs: NOW.getTime(), windowKey: "w" });
    expect(output.failed).toBe(0);
    expect(output.notes ?? []).toEqual([]);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.subject).toBe("skipwait.me daily money check · 1 finding");
    expect(sent[0]!.text).toContain("provider_recon_coverage:");
    expect(sent[0]!.text).toContain("2 pack row(s) lack usable paid evidence");
  });

  it("D-707: a clean coverage line is listed as informational beside a real finding, never counted", async () => {
    const listProviderPaymentsSince = vi.fn(async () => [providerPayment()]);
    const readProviderReceiptsSince = vi.fn(async () => ({ receipts: [receipt()], packInvoiceIds: ["inv_1"], unusableInvoiceIds: [], unverifiablePacks: 0, employerRows: 0, giftRows: 0, subscriptionPaidEvents: 0 }));
    const { deps, sent } = makeDeps({ listProviderPaymentsSince, readProviderReceiptsSince, listParkedPayments: vi.fn(async () => [{ id: 77, amount: 99, currency: "INR", reconciliationReason: "unmatched", createdAt: NOW } as never]) });
    await createDailyMoneyCheck(deps, { providerReconEnabled: true })({ nowMs: NOW.getTime(), windowKey: "w" });
    expect(sent).toHaveLength(1);
    expect(sent[0]!.subject).toBe("skipwait.me daily money check · 1 finding");
    expect(sent[0]!.text).toContain("parked payment: #77");
    expect(sent[0]!.text).toContain("Coverage (informational, not counted as findings):");
    expect(sent[0]!.text).toContain("provider_recon_coverage:");
  });

  it("R2c: a payment two minutes old whose webhook has not arrived yet is not a finding (F3)", async () => {
    const { deps, sent } = makeDeps({
      listProviderPaymentsSince: vi.fn(async () => [providerPayment({ id: "pm_fresh", applications: [{ invoiceId: "inv_fresh", amount: 499 }], currency: "USD", date: new Date(NOW.getTime() - 120_000) })]),
      listReceiptsPaidSince: vi.fn(async () => []),
    });
    await createDailyMoneyCheck(deps, { providerReconEnabled: true })({ nowMs: NOW.getTime(), windowKey: "w" });
    expect(sent).toEqual([]);
  });

  it("R3: a Chargebee payment we never recorded is one finding with ids and amounts only", async () => {
    const { deps, sent } = makeDeps({
      listProviderPaymentsSince: vi.fn(async () => [providerPayment({ id: "pm_9", applications: [{ invoiceId: "inv_9", amount: 499 }], currency: "USD" })]),
      listReceiptsPaidSince: vi.fn(async () => []),
    });
    await createDailyMoneyCheck(deps, { providerReconEnabled: true })({ nowMs: NOW.getTime(), windowKey: "w" });
    expect(sent).toHaveLength(1);
    expect(sent[0]!.text).toContain("provider_payment_unrecorded: Chargebee payment pm_9 (499 USD, invoice inv_9) has no receipt recorded by us");
    expect(sent[0]!.text).not.toContain("@");
  });

  it("R4: a receipt we recorded with no Chargebee payment behind it is one finding", async () => {
    const { deps, sent } = makeDeps({
      listProviderPaymentsSince: vi.fn(async () => []),
      listReceiptsPaidSince: vi.fn(async () => [receipt({ providerInvoiceId: "inv_7", amount: 1999, currency: "USD" })]),
    });
    await createDailyMoneyCheck(deps, { providerReconEnabled: true })({ nowMs: NOW.getTime(), windowKey: "w" });
    expect(sent[0]!.text).toContain("receipt_without_provider_payment: invoice inv_7 (1999 USD) is recorded as paid, but Chargebee lists no successful payment for it in the window");
  });

  it("R4b: a receipt older than the provider window is not compared in the reverse direction (F3)", async () => {
    const { deps, sent } = makeDeps({
      listProviderPaymentsSince: vi.fn(async () => []),
      listReceiptsPaidSince: vi.fn(async () => [receipt({ providerInvoiceId: "inv_old", paidAt: new Date(NOW.getTime() - 60 * HOUR) })]),
    });
    await createDailyMoneyCheck(deps, { providerReconEnabled: true })({ nowMs: NOW.getTime(), windowKey: "w" });
    expect(sent).toEqual([]);
  });

  it("R4c: a receipt stamped at 47h 59m ago whose payment occurred outside the 48h window is not reported as missing (G2)", async () => {
    const { deps, sent } = makeDeps({
      listProviderPaymentsSince: vi.fn(async () => []),
      listReceiptsPaidSince: vi.fn(async () => [receipt({ providerInvoiceId: "inv_edge", paidAt: new Date(NOW.getTime() - 47 * HOUR - 59 * 60_000) })]),
    });
    await createDailyMoneyCheck(deps, { providerReconEnabled: true })({ nowMs: NOW.getTime(), windowKey: "w" });
    expect(sent).toEqual([]);
  });

  it("R4d: a receipt stamped 90 minutes ago is within the 2h end margin and is not reported as missing (G2)", async () => {
    const { deps, sent } = makeDeps({
      listProviderPaymentsSince: vi.fn(async () => []),
      listReceiptsPaidSince: vi.fn(async () => [receipt({ providerInvoiceId: "inv_fresh_receipt", paidAt: new Date(NOW.getTime() - 90 * 60_000) })]),
    });
    await createDailyMoneyCheck(deps, { providerReconEnabled: true })({ nowMs: NOW.getTime(), windowKey: "w" });
    expect(sent).toEqual([]);
  });

  it("R5: an amount or currency mismatch between the receipt and Chargebee is one finding", async () => {
    const { deps, sent } = makeDeps({
      listProviderPaymentsSince: vi.fn(async () => [providerPayment({ id: "pm_3", applications: [{ invoiceId: "inv_1", amount: 499 }], currency: "USD" })]),
      listReceiptsPaidSince: vi.fn(async () => [receipt({ amount: 9900, currency: "INR" })]),
    });
    await createDailyMoneyCheck(deps, { providerReconEnabled: true })({ nowMs: NOW.getTime(), windowKey: "w" });
    expect(sent[0]!.text).toContain("provider_amount_mismatch: invoice inv_1 is recorded as 9900 INR, Chargebee payment pm_3 says 499 USD");
  });

  it("R6: statuses that moved no money are ignored in both directions", async () => {
    const { deps, sent } = makeDeps({
      listProviderPaymentsSince: vi.fn(async () => [providerPayment({ id: "pm_pending", status: "in_progress" }), providerPayment({ id: "pm_void", applications: [{ invoiceId: "inv_void", amount: 499 }], status: "voided" })]),
      listReceiptsPaidSince: vi.fn(async () => [receipt({ providerInvoiceId: "inv_due", status: "payment_due" })]),
    });
    await createDailyMoneyCheck(deps, { providerReconEnabled: true })({ nowMs: NOW.getTime(), windowKey: "w" });
    expect(sent).toEqual([]);
  });

  it("R7: a refused or unavailable Chargebee read is a visible finding, never a silent pass", async () => {
    const { deps, sent } = makeDeps({
      listProviderPaymentsSince: vi.fn(async () => { throw new Error("Chargebee request failed (401, api_not_configured)"); }),
      listReceiptsPaidSince: vi.fn(async () => []),
    });
    const output = await createDailyMoneyCheck(deps, { providerReconEnabled: true })({ nowMs: NOW.getTime(), windowKey: "w" });
    expect(output.failed).toBe(0);
    expect(sent[0]!.text).toContain("provider_recon_unavailable: Chargebee's recent payments could not be compared (Chargebee request failed (401, api_not_configured)); nothing was written");
  });

  it("R8: a successful payment transaction linked to no invoice is reported as unlinked", async () => {
    const { deps, sent } = makeDeps({
      listProviderPaymentsSince: vi.fn(async () => [providerPayment({ id: "pm_4", applications: [] })]),
      listReceiptsPaidSince: vi.fn(async () => []),
    });
    await createDailyMoneyCheck(deps, { providerReconEnabled: true })({ nowMs: NOW.getTime(), windowKey: "w" });
    expect(sent[0]!.text).toContain("provider_payment_unlinked: Chargebee payment pm_4 (9900 INR) has no invoice id, so it cannot be matched");
  });

  it("R12: one transaction that pays two invoices, both recorded correctly, is not a finding (F2)", async () => {
    const { deps, sent } = makeDeps({
      listProviderPaymentsSince: vi.fn(async () => [providerPayment({ id: "pm_split", applications: [{ invoiceId: "inv_a", amount: 6000 }, { invoiceId: "inv_b", amount: 3900 }] })]),
      listReceiptsPaidSince: vi.fn(async () => [receipt({ providerInvoiceId: "inv_a", amount: 6000 }), receipt({ providerInvoiceId: "inv_b", amount: 3900 })]),
    });
    await createDailyMoneyCheck(deps, { providerReconEnabled: true })({ nowMs: NOW.getTime(), windowKey: "w" });
    expect(sent).toEqual([]);
  });

  it("R13: two successful transactions that together pay one invoice are not a finding (F2)", async () => {
    const { deps, sent } = makeDeps({
      listProviderPaymentsSince: vi.fn(async () => [
        providerPayment({ id: "pm_first", applications: [{ invoiceId: "inv_1", amount: 4000 }] }),
        providerPayment({ id: "pm_second", applications: [{ invoiceId: "inv_1", amount: 5900 }] }),
      ]),
      listReceiptsPaidSince: vi.fn(async () => [receipt({ amount: 9900 })]),
    });
    await createDailyMoneyCheck(deps, { providerReconEnabled: true })({ nowMs: NOW.getTime(), windowKey: "w" });
    expect(sent).toEqual([]);
  });

  it("R14: the summed applied amount is compared per invoice, and a shortfall names the sum (F2)", async () => {
    const { deps, sent } = makeDeps({
      listProviderPaymentsSince: vi.fn(async () => [
        providerPayment({ id: "pm_first", applications: [{ invoiceId: "inv_1", amount: 4000 }] }),
        providerPayment({ id: "pm_second", applications: [{ invoiceId: "inv_1", amount: 1000 }] }),
      ]),
      listReceiptsPaidSince: vi.fn(async () => [receipt({ amount: 9900 })]),
    });
    await createDailyMoneyCheck(deps, { providerReconEnabled: true })({ nowMs: NOW.getTime(), windowKey: "w" });
    expect(sent[0]!.text).toContain("provider_amount_mismatch: invoice inv_1 is recorded as 9900 INR, Chargebee payments pm_first, pm_second say 5000 INR");
  });

  it("R11: a full receipt page is reported as truncated, never as a complete comparison", () => {
    const receipts = Array.from({ length: RECEIPT_RECON_BATCH }, (_, i) => receipt({ providerInvoiceId: `inv_${i}`, paidAt: new Date(NOW.getTime() - HOUR) }));
    const payments = receipts.map((row, i) => providerPayment({ id: `pm_${i}`, applications: [{ invoiceId: row.providerInvoiceId, amount: 9900 }] }));
    const findings = compareProviderPayments({ providerPayments: payments, receipts, limit: FINDINGS_PREVIEW_LIMIT, nowMs: NOW.getTime() });
    expect(findings).toHaveLength(1);
    expect(findings[0]).toContain("provider_recon_truncated: the receipt read stopped at");
  });

  it("R10: listRecentPayments reads Chargebee payment transactions by the documented contract, pages by next_offset, and drops card data (F1, G1)", async () => {
    const calls: string[] = [];
    const fetchMock = vi.fn(async (url: string) => {
      calls.push(String(url));
      const second = String(url).includes("offset=");
      return {
        ok: true,
        json: async () => ({
          next_offset: second ? undefined : "opaque-next-token",
          list: [{
            transaction: {
              id: second ? "txn_2" : "txn_1",
              amount: second ? 499 : 9900,
              currency_code: second ? "usd" : "inr",
              date: 1700000000,
              status: "success",
              subscription_id: second ? undefined : "sub_1",
              customer_id: "c_1",
              card: { last4: "4242" },
              linked_invoices: second ? [] : [{ invoice_id: "inv_1", applied_amount: 9900, applied_at: 1700000000, invoice_status: "paid" }],
            },
          }],
        }),
      } as unknown as Response;
    });
    vi.stubGlobal("fetch", fetchMock);
    try {
      const payments = await listRecentPayments({ site: "fixture-test", apiKey: "k" }, { since: new Date("2026-10-18T02:00:00Z"), until: new Date("2026-10-19T01:00:00Z") });
      expect(payments).toEqual([
        { id: "txn_1", amount: 9900, currency: "INR", status: "success", date: new Date(1700000000 * 1000), subscriptionId: "sub_1", applications: [{ invoiceId: "inv_1", amount: 9900 }] },
        { id: "txn_2", amount: 499, currency: "USD", status: "success", date: new Date(1700000000 * 1000), applications: [] },
      ]);
      expect(calls).toHaveLength(2);
      expect(calls[0]).toContain("https://fixture-test.chargebee.com/api/v2/transactions?");
      expect(calls[0]).toContain("type%5Bis%5D=payment");
      expect(calls[0]).toContain("date%5Bafter%5D=");
      expect(calls[0]).toContain("date%5Bbefore%5D=");
      expect(calls[0]).toContain("sort_by%5Bdesc%5D=date");
      expect(calls[0]).not.toContain("offset=");
      // F1: the second page passes Chargebee's opaque next_offset back verbatim.
      expect(calls[1]).toContain("offset=opaque-next-token");
      expect(JSON.stringify(payments)).not.toContain("4242");
      expect(JSON.stringify(payments)).not.toContain("c_1");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  function pagedPaymentFetch(totalPages: number) {
    let page = 0;
    return vi.fn(async () => {
      page += 1;
      return new Response(JSON.stringify({
        list: [{ transaction: {
          id: `txn_${page}`, amount: 1000, currency_code: "INR", status: "success",
          date: Math.floor((NOW.getTime() - 10 * HOUR) / 1000),
          linked_invoices: [{ invoice_id: "inv_1", applied_amount: 1000 }],
        } }],
        ...(page < totalPages ? { next_offset: `private-opaque-token-${page}` } : {}),
      }), { status: 200 });
    });
  }

  it.each([undefined, 1, 99])("R15: an unfinished provider read rejects at the bounded page cap (maxPages=%s)", async maxPages => {
    const fetchMock = pagedPaymentFetch(PROVIDER_RECON_MAX_PAGES + 1);
    vi.stubGlobal("fetch", fetchMock);
    const expectedPages = Math.min(maxPages ?? PROVIDER_RECON_MAX_PAGES, PROVIDER_RECON_MAX_PAGES);
    try {
      await expect(listRecentPayments({ site: "fixture-test", apiKey: "k" }, {
        since: new Date(NOW.getTime() - 48 * HOUR), until: new Date(NOW.getTime() - HOUR), maxPages,
      })).rejects.toThrow(`provider_recon_truncated: Chargebee's payment read stopped at ${expectedPages} page(s) with more pages remaining; the comparison is incomplete`);
      expect(fetchMock).toHaveBeenCalledTimes(expectedPages);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("R16: a complete provider read ending exactly at the cap returns all payments", async () => {
    const fetchMock = pagedPaymentFetch(PROVIDER_RECON_MAX_PAGES);
    vi.stubGlobal("fetch", fetchMock);
    try {
      const payments = await listRecentPayments({ site: "fixture-test", apiKey: "k" }, {
        since: new Date(NOW.getTime() - 48 * HOUR), until: new Date(NOW.getTime() - HOUR),
      });
      expect(payments.map(payment => payment.id)).toEqual(["txn_1", "txn_2", "txn_3", "txn_4", "txn_5"]);
      expect(fetchMock).toHaveBeenCalledTimes(PROVIDER_RECON_MAX_PAGES);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("R17: a sixth provider page makes the daily check visibly incomplete without comparing partial invoice totals", async () => {
    const fetchMock = pagedPaymentFetch(PROVIDER_RECON_MAX_PAGES + 1);
    const listReceiptsPaidSince = vi.fn(async () => [receipt({ amount: 6000 }), receipt({ providerInvoiceId: "inv_sixth_page" })]);
    const { deps, sent } = makeDeps({
      listProviderPaymentsSince: (since, until) => listRecentPayments({ site: "fixture-test", apiKey: "k" }, { since, until }),
      listReceiptsPaidSince,
    });
    vi.stubGlobal("fetch", fetchMock);
    try {
      const output = await createDailyMoneyCheck(deps, { providerReconEnabled: true })({ nowMs: NOW.getTime(), windowKey: "w" });
      expect(output.failed).toBe(0);
      expect(fetchMock).toHaveBeenCalledTimes(PROVIDER_RECON_MAX_PAGES);
      expect(listReceiptsPaidSince).not.toHaveBeenCalled();
      expect(sent).toHaveLength(1);
      expect(sent[0]?.subject).toContain("1 finding");
      expect(sent[0]?.text).toContain("provider_recon_unavailable");
      expect(sent[0]?.text).toContain("provider_recon_truncated");
      expect(sent[0]?.text).toContain("the comparison is incomplete");
      expect(sent[0]?.text).not.toMatch(/provider_amount_mismatch|receipt_without_provider_payment|private-opaque-token/);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("R10b: a Chargebee response missing the list wrapper throws a validation error (G1)", async () => {
    const fetchMock = vi.fn(async () => ({
      ok: true,
      json: async () => ({
        transaction: [{ id: "txn_old", amount: 1000, currency_code: "usd", date: 1700000000, status: "success" }],
      }),
    } as unknown as Response));
    vi.stubGlobal("fetch", fetchMock);
    try {
      await expect(listRecentPayments({ site: "fixture-test", apiKey: "k" }, { since: new Date("2026-10-18T02:00:00Z"), until: new Date("2026-10-19T01:00:00Z") })).rejects.toThrow();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("R9: compareProviderPayments is pure and caps its output at the preview limit", () => {
    const payments = Array.from({ length: FINDINGS_PREVIEW_LIMIT + 5 }, (_, i) => providerPayment({ id: `pm_${i}`, applications: [{ invoiceId: `inv_missing_${i}`, amount: 9900 }] }));
    const findings = compareProviderPayments({ providerPayments: payments, receipts: [], limit: FINDINGS_PREVIEW_LIMIT, nowMs: NOW.getTime() });
    expect(findings).toHaveLength(FINDINGS_PREVIEW_LIMIT);
    expect(findings[0]).toContain("provider_payment_unrecorded");
  });
});

describe("provider reconciliation through the default receipt source (H1)", () => {
  const HOUR = 3_600_000;
  const paidAt = new Date(NOW.getTime() - 10 * 3_600_000);
  const payment = (overrides: Partial<typeof paymentFulfillments.$inferSelect> = {}): typeof paymentFulfillments.$inferSelect => ({
    id: 71, provider: "chargebee", providerEventId: "evt_paid", providerInvoiceId: "inv_paid",
    providerHostedPageId: "hp_paid", checkoutIntentId: "intent_paid", userId: 7, role: "job_seeker",
    tokenCount: 1, amount: 9900, currency: "INR", billingSite: null, status: "requires_review",
    reconciliationReason: "provider_page_mismatch", lastCheckedAt: paidAt, creditedAt: null,
    createdAt: new Date(NOW.getTime() - 4 * DAY), ...overrides,
  });
  const paidEvidence = (overrides: Partial<typeof operationalActivityLogs.$inferSelect> = {}): typeof operationalActivityLogs.$inferSelect => ({
    id: 81, actorUserId: 7, action: "billing.payment_paid_evidence", outcome: "success",
    resourceType: "payment_fulfillment", resourceId: "71", companyDomain: null,
    metadata: JSON.stringify({ paidAmount: 10900, paidCurrency: "INR", invoiceId: "inv_paid", source: "credit_recovery" }),
    createdAt: paidAt, ...overrides,
  });

  beforeEach(() => {
    vi.stubEnv("DATABASE_URL", "mysql://fixture:fixture@localhost/fixture");
    vi.stubEnv("BILLING_ENV", "test");
    vi.stubEnv("CHARGEBEE_SITE", "fixture-test");
    vi.stubEnv("CHARGEBEE_API_KEY", "fixture-key");
    mocks.createPool.mockResolvedValue({});
    // Only unrelated stale-checkout aggregates are stubbed: all receipt/evidence
    // reads execute their real joins and WHERE predicates against persisted rows.
    vi.spyOn(store.db, "select").mockImplementation(function (fields) {
      if (fields && "users" in fields) {
        const summary = { total: 0, users: 0, oldest: null, newest: null };
        return { ...originalSelect(fields), from: () => ({ where: async () => [summary] }) };
      }
      return originalSelect(fields);
    });
    mocks.drizzle.mockReturnValue(store.db);
    mocks.sendEmail.mockReset().mockResolvedValue({ sent: true });
    mocks.recordActivity.mockReset().mockResolvedValue(undefined);
    store.reset([]);
  });
  const originalSelect = store.db.select;
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

  const providerPayment = (overrides: Partial<ProviderPayment> = {}): ProviderPayment => ({
    id: "txn_paid", amount: 10900, currency: "INR", status: "success", date: paidAt,
    applications: [{ invoiceId: "inv_paid", amount: 10900 }], ...overrides,
  });
  const bandedIntent = (overrides: Partial<typeof bandedCheckoutIntents.$inferSelect> = {}): typeof bandedCheckoutIntents.$inferSelect => ({
    id: 1, site: "test", checkoutIntentId: "bp_fixture", userId: 7, kind: "plan", planId: "early_to_mid",
    billingRoute: "IN", currency: "INR", expectedTotal: 49900, fingerprint: "f".repeat(64), cart: {},
    hostedPageId: "hp_banded", invoiceId: null, subscriptionId: "sub_banded", status: "fulfilled",
    failureReason: null, createdAt: paidAt, updatedAt: paidAt, expiresAt: new Date(paidAt.getTime() + 6 * HOUR),
    replayDeadline: new Date(paidAt.getTime() + HOUR), lastCheckedAt: paidAt, fulfilledAt: paidAt, ...overrides,
  });
  function providerFetch(payments: ProviderPayment[], expectUrl?: string) {
    return vi.fn(async (url: string, init?: RequestInit) => {
      expect(String(url)).toContain(expectUrl ?? "https://fixture-test.chargebee.com/api/v2/transactions?");
      expect(init?.method).toBe("GET");
      return Response.json({ list: payments.map(row => ({ transaction: {
        id: row.id, amount: row.amount, currency_code: row.currency, status: row.status, date: row.date.getTime() / 1000,
        ...(row.subscriptionId ? { subscription_id: row.subscriptionId } : {}),
        linked_invoices: row.applications.map(link => ({ invoice_id: link.invoiceId, applied_amount: link.amount })),
      } })) });
    });
  }
  async function runDefault(payments: ProviderPayment[] = [providerPayment()]) {
    const fetchMock = providerFetch(payments);
    vi.stubGlobal("fetch", fetchMock);
    const tables = [paymentFulfillments, operationalActivityLogs, employerPaymentFulfillments, giftSubscriptionFulfillments, subscriptionEvents, tokenTransactions, bandedCheckoutIntents];
    const before = tables.map(table => store.rows(table));
    const output = await createDailyMoneyCheck(undefined, { providerReconEnabled: true })({ nowMs: NOW.getTime(), windowKey: "h1-default" });
    expect(output.failed).toBe(0);
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(tables.map(table => store.rows(table))).toEqual(before);
    // Existing daily-check alert delivery/activity are the only permitted effects. A run with nothing
    // to report sends no owner email; its coverage line comes back as a note instead.
    const emailed = String(mocks.sendEmail.mock.calls[0]?.[0].text ?? "");
    if (emailed) {
      expect(mocks.recordActivity).toHaveBeenCalledWith(expect.objectContaining({ action: "billing.daily_money_check_alert" }));
    } else {
      expect(mocks.recordActivity).not.toHaveBeenCalled();
    }
    return [emailed, ...(output.notes ?? [])].filter(Boolean).join("\n");
  }
  const comparisonFinding = /provider_payment_unrecorded|provider_amount_mismatch|receipt_without_provider_payment|provider_recon_unavailable/;

  it("R18: a persisted held pack's actual paid evidence matches through defaultMoneyCheckDeps, without billingInvoices", async () => {
    store.reset([[paymentFulfillments, [payment()]], [operationalActivityLogs, [paidEvidence()]]]);
    const before = { payments: store.rows(paymentFulfillments), logs: store.rows(operationalActivityLogs) };
    const fetchMock = vi.fn(async () => Response.json({ list: [{ transaction: {
      id: "txn_paid", amount: 10900, currency_code: "INR", status: "success", date: paidAt.getTime() / 1000,
      linked_invoices: [{ invoice_id: "inv_paid", applied_amount: 10900 }],
    } }] }));
    vi.stubGlobal("fetch", fetchMock);

    const output = await createDailyMoneyCheck(undefined, { providerReconEnabled: true })({ nowMs: NOW.getTime(), windowKey: "h1-default" });

    expect(output.failed).toBe(0);
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(mocks.sendEmail).toHaveBeenCalled(); // The held payment still needs its existing admin review.
    const text = mocks.sendEmail.mock.calls[0]?.[0].text;
    expect(text).toContain("parked payment: #71");
    expect(text).not.toMatch(/provider_payment_unrecorded|provider_amount_mismatch|receipt_without_provider_payment|provider_recon_unavailable/);
    expect(store.rows(paymentFulfillments)).toEqual(before.payments);
    expect(store.rows(operationalActivityLogs)).toEqual(before.logs);
  });

  it.each([
    { status: "credited", reconciliationReason: null },
    { status: "refunded", reconciliationReason: "refunded_by_provider" },
    { status: "requires_review", reconciliationReason: "refund_partial" },
    { status: "rejected", reconciliationReason: "credits_revoked_no_provider_refund" },
  ] satisfies Partial<typeof paymentFulfillments.$inferSelect>[])("R19: a previously credited pack remains paid evidence after $status/$reconciliationReason", async state => {
    store.reset([[paymentFulfillments, [payment({ ...state, creditedAt: paidAt })]]]);
    const text = await runDefault([providerPayment({ amount: 9900, applications: [{ invoiceId: "inv_paid", amount: 9900 }] })]);
    expect(text).toContain("provider_recon_coverage");
    expect(text).toContain("skipped 0 provider payment(s)");
    expect(text).not.toMatch(comparisonFinding);
  });

  it.each(["requires_review", "credited", "rejected", "refunded"] as const)("R20: actual mismatch evidence overrides the checkout amount in state %s", async status => {
    store.reset([
      [paymentFulfillments, [payment({ status, reconciliationReason: "checkout_amount_mismatch", creditedAt: status === "credited" ? paidAt : null })]],
      [operationalActivityLogs, [paidEvidence({ action: "billing.payment_amount_mismatch", outcome: "failure" })]],
    ]);
    expect(await runDefault()).not.toMatch(comparisonFinding);
  });

  it.each(["pending", "requires_review", "rejected"] as const)("R21: known %s pack invoices without paid evidence are counted and still classified as missing receipts", async status => {
    store.reset([[paymentFulfillments, [payment({ status })]]]);
    const text = await runDefault();
    expect(text).toContain("1 pack row(s) lack usable paid evidence");
    expect(text).toContain("skipped 0 provider payment(s)");
    expect(text).toContain("provider_payment_unrecorded: Chargebee payment txn_paid");
    expect(text).not.toContain("provider_recon_unavailable");
  });

  it.each([
    { label: "malformed JSON", metadata: "{broken" },
    { label: "missing paid amount", metadata: JSON.stringify({ invoiceId: "inv_paid", paidCurrency: "INR" }) },
    { label: "unsafe paid amount", metadata: JSON.stringify({ invoiceId: "inv_paid", paidAmount: Number.MAX_SAFE_INTEGER + 1, paidCurrency: "INR" }) },
    { label: "nonpositive paid amount", metadata: JSON.stringify({ invoiceId: "inv_paid", paidAmount: 0, paidCurrency: "INR" }) },
    { label: "invalid currency", metadata: JSON.stringify({ invoiceId: "inv_paid", paidAmount: 10900, paidCurrency: "invalid" }) },
    { label: "conflicting invoice", metadata: JSON.stringify({ invoiceId: "inv_other", paidAmount: 10900, paidCurrency: "INR" }) },
  ])("R22: $label is visibly skipped instead of using the intent amount", async ({ metadata }) => {
    store.reset([[paymentFulfillments, [payment()]], [operationalActivityLogs, [paidEvidence({ metadata })]]]);
    const text = await runDefault();
    expect(text).toContain("skipped 1 provider payment(s) covering 1 invoice(s)");
    expect(text).toContain("1 pack row(s) lack usable paid evidence");
    expect(text).not.toMatch(comparisonFinding);
  });

  it("R23: the highest evidence id wins regardless of query row order; equal invoice evidence is deduplicated", async () => {
    store.reset([
      [paymentFulfillments, [payment(), payment({ id: 72, providerEventId: "evt_same_invoice" })]],
      [operationalActivityLogs, [
        paidEvidence({ id: 90 }),
        paidEvidence({ id: 80, metadata: JSON.stringify({ paidAmount: 9900, paidCurrency: "INR", invoiceId: "inv_paid" }) }),
        paidEvidence({ id: 91, resourceId: "72" }),
      ]],
    ]);
    expect(await runDefault()).not.toMatch(comparisonFinding);
  });

  it("R24: conflicting paid amounts for the same invoice abort comparison rather than selecting one", async () => {
    store.reset([
      [paymentFulfillments, [payment(), payment({ id: 72, providerEventId: "evt_conflict" })]],
      [operationalActivityLogs, [paidEvidence(), paidEvidence({ id: 82, resourceId: "72", metadata: JSON.stringify({ paidAmount: 9900, paidCurrency: "INR", invoiceId: "inv_paid" }) })]],
    ]);
    const text = await runDefault();
    expect(text).toContain("provider_recon_unavailable");
    expect(text).toContain("provider_recon_ambiguous");
    expect(text).not.toMatch(/provider_amount_mismatch|provider_payment_unrecorded|receipt_without_provider_payment/);
  });

  it("R25: unsupported counts use persisted records; unknown product invoices are skipped while a mixed pack link still compares", async () => {
    const old = new Date(NOW.getTime() - 4 * DAY);
    store.reset([
      [paymentFulfillments, [payment()]], [operationalActivityLogs, [paidEvidence()]],
      [employerPaymentFulfillments, [{ id: 1, provider: "razorpay", creditedAt: paidAt }, { id: 2, provider: "razorpay", creditedAt: old }]],
      [giftSubscriptionFulfillments, [{ id: 1, provider: "chargebee", updatedAt: paidAt, creditedAt: null }, { id: 2, provider: "chargebee", updatedAt: old, creditedAt: old }]],
      [subscriptionEvents, [
        { id: 1, provider: "chargebee_paid", eventType: "paid_evidence", createdAt: paidAt },
        { id: 2, provider: "chargebee_paid", eventType: "paid_evidence", createdAt: old },
        { id: 3, provider: "chargebee", eventType: "subscription_created", createdAt: paidAt },
      ]],
    ]);
    const text = await runDefault([
      providerPayment({ amount: 11100, applications: [{ invoiceId: "inv_paid", amount: 10900 }, { invoiceId: "inv_subscription", amount: 200 }] }),
      providerPayment({ id: "txn_gift", applications: [{ invoiceId: "inv_gift", amount: 10900 }] }),
    ]);
    expect(text).toContain("skipped 2 provider payment(s) covering 2 invoice(s)");
    expect(text).toContain("1 employer credited row(s), 1 gift row(s) updated, 1 subscription paid event(s)");
    expect(text).toContain("Pack records: 0 stamped test, 0 stamped live, 1 without a billing-site stamp; site isolation is unverified");
    expect(text).not.toMatch(comparisonFinding);
  });

  it("R26: non-Chargebee packs never become receipts for the configured Chargebee site", async () => {
    store.reset([[paymentFulfillments, [payment({ provider: "paypal", creditedAt: paidAt })]], [operationalActivityLogs, [paidEvidence()]]]);
    const text = await runDefault();
    expect(text).toContain("skipped 1 provider payment(s) covering 1 invoice(s)");
    expect(text).not.toMatch(comparisonFinding);
  });

  it("R27: reverse comparison uses the paid-evidence stamp instead of recent administrative credit or refund checks", async () => {
    store.reset([
      [paymentFulfillments, [payment({ status: "credited", creditedAt: paidAt, lastCheckedAt: paidAt })]],
      [operationalActivityLogs, [paidEvidence({ createdAt: new Date(NOW.getTime() - 4 * DAY) })]],
    ]);
    expect(await runDefault([])).not.toMatch(comparisonFinding);
  });

  it("R28: a recent evidence-backed receipt without a provider payment still triggers the reverse classifier", async () => {
    store.reset([[paymentFulfillments, [payment({ providerInvoiceId: null })]], [operationalActivityLogs, [paidEvidence()]]]);
    const text = await runDefault([]);
    expect(text).toContain("receipt_without_provider_payment: invoice inv_paid (10900 INR)");
    expect(text).not.toContain("provider_recon_unavailable");
  });

  it.each([48 * HOUR + 30_000, 30 * 60_000])("R29: default-source receipt stamps retain the classifier's edge margin (%s ms)", async ago => {
    store.reset([[paymentFulfillments, [payment()]], [operationalActivityLogs, [paidEvidence({ createdAt: new Date(NOW.getTime() - ago) })]]]);
    expect(await runDefault([])).not.toMatch(comparisonFinding);
  });

  it.each(["receipt rows", "recent evidence", "older evidence", "provider invoice links"] as const)("R30: overflowing %s visibly aborts without partial comparisons", async source => {
    const overflow = RECEIPT_RECON_BATCH + 1;
    const old = new Date(NOW.getTime() - 4 * DAY);
    const payments = source === "receipt rows"
      ? Array.from({ length: overflow }, (_, id) => payment({ id: id + 1, status: "refunded", reconciliationReason: null, creditedAt: paidAt, providerInvoiceId: `inv_${id}` }))
      : [payment({ status: "refunded", reconciliationReason: null, creditedAt: paidAt })];
    const evidence = source === "recent evidence" || source === "older evidence"
      ? Array.from({ length: overflow }, (_, id) => paidEvidence({ id: id + 1, createdAt: source === "older evidence" ? old : paidAt })) : [];
    store.reset([[paymentFulfillments, payments], [operationalActivityLogs, evidence]]);
    const provider = source === "provider invoice links"
      ? [providerPayment({ applications: Array.from({ length: overflow }, (_, id) => ({ invoiceId: `inv_${id}`, amount: 9900 })) })]
      : [providerPayment()];
    const text = await runDefault(provider);
    expect(text).toContain("provider_recon_unavailable");
    expect(text).toContain("provider_recon_truncated");
    expect(text).not.toMatch(/provider_amount_mismatch|provider_payment_unrecorded|receipt_without_provider_payment/);
  });

  it("R31: a missing evidence table is a visible read failure", async () => {
    store.failReads(subscriptionEvents);
    const text = await runDefault();
    expect(text).toContain("provider_recon_unavailable");
    expect(text).not.toMatch(/provider_amount_mismatch|provider_payment_unrecorded|receipt_without_provider_payment/);
  });

  it("R32: rollback disables provider and receipt reads while the release switch is on", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    store.failReads(subscriptionEvents);
    const output = await createDailyMoneyCheck(undefined, { providerReconEnabled: false })({ nowMs: NOW.getTime(), windowKey: "h1-off" });
    expect(PROVIDER_RECON_ENABLED).toBe(true);
    expect(output.failed).toBe(0);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(mocks.sendEmail).not.toHaveBeenCalled();
    expect(mocks.recordActivity).not.toHaveBeenCalled();
  });

  it("H1a: the production check reads the live site the banded checkout charges and covers plan and extra-referral invoices", async () => {
    vi.stubEnv("BILLING_ENV", "live");
    vi.stubEnv("CHARGEBEE_LIVE_SITE", "skipwait-live");
    vi.stubEnv("CHARGEBEE_LIVE_API_KEY", "live-key");
    vi.stubEnv("CHARGEBEE_LIVE_WEBHOOK_SECRET", "live-secret");
    expect(currentChargebeeSite()).toMatchObject({ environment: "live", site: "skipwait-live" });
    expect(bandedRuntime({} as BandedCheckoutDeps)).toMatchObject({ environment: "live", site: "skipwait-live" });
    const planAt = new Date(NOW.getTime() - 10 * HOUR);
    store.reset([[bandedCheckoutIntents, [
      bandedIntent({ id: 1, site: "live", checkoutIntentId: "bp_live_plan", kind: "plan", planId: "early_to_mid", subscriptionId: "sub_live_plan", expectedTotal: 49900, fulfilledAt: planAt }),
      bandedIntent({ id: 2, site: "live", checkoutIntentId: "br_live_extra", kind: "referral", planId: "early_to_mid", invoiceId: "inv_live_extra", subscriptionId: null, expectedTotal: 29900, fulfilledAt: planAt }),
    ]]]);
    const payments: ProviderPayment[] = [
      { id: "txn_live_plan", amount: 49900, currency: "INR", status: "success", date: planAt, subscriptionId: "sub_live_plan", applications: [{ invoiceId: "inv_live_plan", amount: 49900 }] },
      { id: "txn_live_extra", amount: 29900, currency: "INR", status: "success", date: planAt, applications: [{ invoiceId: "inv_live_extra", amount: 29900 }] },
    ];
    const fetchMock = providerFetch(payments, "https://skipwait-live.chargebee.com/api/v2/transactions?");
    vi.stubGlobal("fetch", fetchMock);
    const before = store.rows(bandedCheckoutIntents);
    const output = await createDailyMoneyCheck(undefined)({ nowMs: NOW.getTime(), windowKey: "h1-live" });
    expect(output.failed).toBe(0);
    expect(fetchMock).toHaveBeenCalledOnce();
    const text = [String(mocks.sendEmail.mock.calls[0]?.[0].text ?? ""), ...(output.notes ?? [])].join("\n");
    expect(text).toContain("reading Chargebee live site skipwait-live");
    expect(text).toContain("comparing Chargebee legacy packs, banded plans and extra-referral invoices");
    expect(text).toContain("1 banded plan row(s) and 1 extra-referral row(s) read");
    expect(text).toContain("0 unknown-kind invoice(s), 0 unusable evidence invoice(s)");
    expect(text).toContain("0 site mismatch(es)");
    expect(text).not.toMatch(comparisonFinding);
    expect(store.rows(bandedCheckoutIntents)).toEqual(before);
  });

  it("H1b: a banded intent stamped with another site than the check reads is a finding, never silence", async () => {
    store.reset([[bandedCheckoutIntents, [
      bandedIntent({ id: 7, site: "live", checkoutIntentId: "br_wrong_site", kind: "referral", planId: null, invoiceId: "inv_wrong_site", subscriptionId: null, expectedTotal: 29900, fulfilledAt: paidAt }),
      bandedIntent({ id: 8, site: "live", checkoutIntentId: "bp_wrong_site", kind: "plan", planId: "early_to_mid", subscriptionId: "sub_wrong_site", fulfilledAt: paidAt }),
    ]]]);
    const fetchMock = providerFetch([{ id: "txn_wrong_site", amount: 29900, currency: "INR", status: "success", date: paidAt, applications: [{ invoiceId: "inv_wrong_site", amount: 29900 }] }]);
    vi.stubGlobal("fetch", fetchMock);
    const output = await createDailyMoneyCheck(undefined)({ nowMs: NOW.getTime(), windowKey: "h1-site-mismatch" });
    expect(output.failed).toBe(0);
    const text = String(mocks.sendEmail.mock.calls[0]?.[0].text);
    expect(text).toContain("provider_recon_site_mismatch: banded referral checkout intent #7 (br_wrong_site) is stamped live, but this check reads the test site fixture-test; it was not compared");
    expect(text).toContain("provider_recon_site_mismatch: banded plan checkout intent #8 (bp_wrong_site) is stamped live");
    expect(text).toContain("2 site mismatch(es)");
    expect(text).toContain("skipped 1 provider payment(s) covering 1 invoice(s) (1 unknown-kind invoice(s), 0 unusable evidence invoice(s))");
    expect(text).not.toContain("provider_payment_unrecorded");
  });

  it("H1c: a banded plan invoice is covered through its subscription and a different paid amount is a finding", async () => {
    store.reset([[bandedCheckoutIntents, [bandedIntent({ id: 3, checkoutIntentId: "bp_plan_mismatch", subscriptionId: "sub_plan_2", expectedTotal: 49900, currency: "INR", fulfilledAt: paidAt })]]]);
    const fetchMock = providerFetch([{ id: "txn_plan_2", amount: 39900, currency: "INR", status: "success", date: paidAt, subscriptionId: "sub_plan_2", applications: [{ invoiceId: "inv_plan_2", amount: 39900 }] }]);
    vi.stubGlobal("fetch", fetchMock);
    const output = await createDailyMoneyCheck(undefined)({ nowMs: NOW.getTime(), windowKey: "h1-plan-mismatch" });
    expect(output.failed).toBe(0);
    const text = [String(mocks.sendEmail.mock.calls[0]?.[0].text ?? ""), ...(output.notes ?? [])].join("\n");
    expect(text).toContain("1 banded plan row(s) and 0 extra-referral row(s) read");
    expect(text).toContain("0 unknown-kind invoice(s), 0 unusable evidence invoice(s)");
    expect(text).toContain("provider_amount_mismatch: invoice inv_plan_2 is recorded as 49900 INR, Chargebee payment txn_plan_2 says 39900 INR");
  });

  it("H1d: a fulfilled banded plan with no successful provider payment is a missing-receipt finding", async () => {
    store.reset([[bandedCheckoutIntents, [bandedIntent({ id: 4, checkoutIntentId: "bp_plan_missing", subscriptionId: "sub_plan_missing", expectedTotal: 49900, currency: "INR", fulfilledAt: paidAt })]]]);
    const fetchMock = providerFetch([]);
    vi.stubGlobal("fetch", fetchMock);
    const output = await createDailyMoneyCheck(undefined)({ nowMs: NOW.getTime(), windowKey: "h1-plan-missing" });
    expect(output.failed).toBe(0);
    const text = [String(mocks.sendEmail.mock.calls[0]?.[0].text ?? ""), ...(output.notes ?? [])].join("\n");
    expect(text).toContain("receipt_without_provider_payment: banded plan subscription sub_plan_missing (49900 INR) is recorded as fulfilled, but Chargebee lists no successful payment for it in the window");
    expect(text).toContain("1 banded plan row(s)");
  });

  it("H1e: an extra-referral receipt with no Chargebee payment is a missing-receipt finding", async () => {
    store.reset([[bandedCheckoutIntents, [bandedIntent({ id: 5, checkoutIntentId: "br_extra_missing", kind: "referral", planId: null, invoiceId: "inv_extra_missing", subscriptionId: null, expectedTotal: 29900, currency: "INR", fulfilledAt: paidAt })]]]);
    const fetchMock = providerFetch([]);
    vi.stubGlobal("fetch", fetchMock);
    const text = await runDefault([]);
    expect(text).toContain("receipt_without_provider_payment: invoice inv_extra_missing (29900 INR) is recorded as paid, but Chargebee lists no successful payment for it in the window");
    expect(text).toContain("1 extra-referral row(s) read");
  });

  it("H1f: an invoice matching no pack or banded receipt is reported as an unknown-kind count, never silently skipped", async () => {
    const text = await runDefault([{ id: "txn_unknown", amount: 1234, currency: "INR", status: "success", date: paidAt, applications: [{ invoiceId: "inv_unknown_a", amount: 700 }, { invoiceId: "inv_unknown_b", amount: 534 }] }]);
    expect(text).toContain("skipped 1 provider payment(s) covering 2 invoice(s) (2 unknown-kind invoice(s), 0 unusable evidence invoice(s))");
    expect(text).not.toMatch(comparisonFinding);
  });

  it("H1g: a truncated banded receipt read is reported as provider_recon_unavailable", async () => {
    const overflow = RECEIPT_RECON_BATCH + 1;
    store.reset([[bandedCheckoutIntents, Array.from({ length: overflow }, (_, i) => bandedIntent({ id: i + 1, checkoutIntentId: `br_trunc_${i}`, kind: "referral", planId: null, invoiceId: `inv_trunc_${i}`, subscriptionId: null, fulfilledAt: paidAt }))]]);
    const fetchMock = providerFetch([]);
    vi.stubGlobal("fetch", fetchMock);
    const output = await createDailyMoneyCheck(undefined)({ nowMs: NOW.getTime(), windowKey: "h1-truncated" });
    expect(output.failed).toBe(0);
    const text = String(mocks.sendEmail.mock.calls[0]?.[0].text);
    expect(text).toContain("provider_recon_unavailable");
    expect(text).toContain("provider_recon_truncated");
    expect(text).not.toContain("provider_payment_unrecorded");
  });

  it("H1h: the coverage line counts stamped test, stamped live and unknown-stamp pack rows and keeps the unverified wording while unknown rows exist", async () => {
    store.reset([
      [paymentFulfillments, [
        payment({ status: "credited", reconciliationReason: null, creditedAt: paidAt, billingSite: "test" }),
        payment({ id: 72, providerEventId: "evt_unknown", providerInvoiceId: "inv_unknown", checkoutIntentId: "intent_unknown", status: "credited", reconciliationReason: null, creditedAt: paidAt, billingSite: null }),
      ]],
      [operationalActivityLogs, [
        paidEvidence(),
        paidEvidence({ id: 82, resourceId: "72", metadata: JSON.stringify({ paidAmount: 9900, paidCurrency: "INR", invoiceId: "inv_unknown" }) }),
      ]],
    ]);
    const text = await runDefault([
      providerPayment(),
      providerPayment({ id: "txn_unknown", amount: 9900, applications: [{ invoiceId: "inv_unknown", amount: 9900 }] }),
    ]);
    expect(text).toContain("Pack records: 1 stamped test, 0 stamped live, 1 without a billing-site stamp; site isolation is unverified");
    expect(text).not.toMatch(comparisonFinding);
  });

  it("H1i: with every pack row stamped, the coverage line reports the counts and may say site isolation is verified", async () => {
    store.reset([[paymentFulfillments, [payment({ status: "credited", reconciliationReason: null, creditedAt: paidAt, billingSite: "test" })]]]);
    const text = await runDefault([providerPayment({ amount: 9900, applications: [{ invoiceId: "inv_paid", amount: 9900 }] })]);
    expect(text).toContain("Pack records: 1 stamped test, 0 stamped live, 0 without a billing-site stamp; site isolation is verified");
    expect(text).not.toContain("site isolation is unverified");
    expect(text).not.toMatch(comparisonFinding);
  });

  it("H1j: a pack row stamped with another site than the check reads is a site mismatch, never compared or counted as a receipt", async () => {
    store.reset([
      [paymentFulfillments, [payment({ status: "credited", reconciliationReason: null, creditedAt: paidAt, billingSite: "live" })]],
      [operationalActivityLogs, [paidEvidence()]],
    ]);
    const text = await runDefault();
    expect(text).toContain("provider_recon_site_mismatch: pack payment #71 (intent_paid) is stamped live, but this check reads the test site fixture-test; it was not compared");
    expect(text).toContain("1 site mismatch(es)");
    expect(text).toContain("skipped 1 provider payment(s) covering 1 invoice(s)");
    expect(text).not.toContain("provider_payment_unrecorded");
  });

  // MONEY-check-test-stamped: a TEST-stamped pack row sitting in the live window is the normal
  // residue of a demo checkout, and it reappeared every morning until it aged out. It is quiet only when this check
  // can prove it never moved money; every other shape stays a finding, and no banded row is ever quiet.
  const liveSiteEnv = () => {
    vi.stubEnv("BILLING_ENV", "live");
    vi.stubEnv("CHARGEBEE_LIVE_SITE", "skipwait-live");
    vi.stubEnv("CHARGEBEE_LIVE_API_KEY", "live-key");
    vi.stubEnv("CHARGEBEE_LIVE_WEBHOOK_SECRET", "live-secret");
  };
  const liveText = async (payments: ProviderPayment[], windowKey: string) => {
    vi.stubGlobal("fetch", providerFetch(payments, "https://skipwait-live.chargebee.com/api/v2/transactions?"));
    const output = await createDailyMoneyCheck(undefined, { providerReconEnabled: true })({ nowMs: NOW.getTime(), windowKey });
    expect(output.failed).toBe(0);
    return [String(mocks.sendEmail.mock.calls[0]?.[0].text ?? ""), ...(output.notes ?? [])].filter(Boolean).join("\n");
  };
  const recent = () => new Date(NOW.getTime() - 2 * HOUR);

  it("H1k: a TEST-stamped pack row that never moved money is a coverage line, not a finding", async () => {
    liveSiteEnv();
    store.reset([
      [paymentFulfillments, [payment({ billingSite: "test", status: "pending", reconciliationReason: null, creditedAt: null, createdAt: recent() })]],
    ]);
    const text = await liveText([], "h1k");
    expect(text).toContain("provider_recon_test_stamped_skipped: 1 test-stamped pack row skipped, not compared against the live site skipwait-live; no credit, no paid evidence and no provider invoice this check sees paid, so nothing moved");
    expect(text).not.toContain("provider_recon_site_mismatch");
    expect(text).toContain("0 site mismatch(es)");
  });

  it("H1l: a TEST-stamped pack row that records a credit is a finding, and the coverage line counts it", async () => {
    liveSiteEnv();
    store.reset([
      [paymentFulfillments, [payment({ billingSite: "test", status: "credited", reconciliationReason: null, creditedAt: paidAt })]],
      [operationalActivityLogs, [paidEvidence()]],
    ]);
    const text = await liveText([providerPayment()], "h1l");
    expect(text).toContain("provider_recon_site_mismatch: pack payment #71 (intent_paid) is stamped test, but this check reads the live site skipwait-live; it was not compared and it records a payment or a credit, so a test checkout may have moved money on the live account");
    expect(text).toContain("1 site mismatch(es)");
  });

  it("H1m: a TEST-stamped pack row held for review is a finding, because money may have been captured", async () => {
    liveSiteEnv();
    store.reset([
      [paymentFulfillments, [payment({ billingSite: "test", status: "requires_review", reconciliationReason: "checkout_amount_mismatch", creditedAt: null, createdAt: recent() })]],
    ]);
    const text = await liveText([], "h1m");
    expect(text).toContain("provider_recon_site_mismatch: pack payment #71 (intent_paid) is stamped test, but this check reads the live site skipwait-live; it was not compared and it records a payment or a credit, so a test checkout may have moved money on the live account");
    expect(text).toContain("1 site mismatch(es)");
    expect(text).not.toContain("provider_recon_test_stamped_skipped");
  });

  it("H1n: a TEST-stamped banded row is a finding, with no quiet path", async () => {
    liveSiteEnv();
    store.reset([[bandedCheckoutIntents, [
      bandedIntent({ id: 9, site: "test", checkoutIntentId: "br_test_stamp", kind: "referral", planId: null, invoiceId: "inv_test_stamp", subscriptionId: null, fulfilledAt: paidAt }),
    ]]]);
    const text = await liveText([], "h1n");
    expect(text).toContain("provider_recon_site_mismatch: banded referral checkout intent #9 (br_test_stamp) is stamped test, but this check reads the live site skipwait-live; it was not compared");
    expect(text).not.toContain("records a payment or a credit, so a test checkout");
    expect(text).toContain("1 site mismatch(es)");
  });
});

describe("MONEY-check-unmatched-refund-scan: unmatched refunds over the in-memory database (D-803)", () => {
  beforeEach(() => {
    vi.stubEnv("DATABASE_URL", "mysql://fixture:fixture@localhost/fixture");
    mocks.createPool.mockResolvedValue({});
    mocks.drizzle.mockReturnValue(store.db);
  });
  afterEach(() => { vi.unstubAllEnvs(); });

  const refundLog = (id: number, over: Record<string, unknown> = {}) => ({
    id, actorUserId: null, action: "billing.refund_needs_review", outcome: "failure",
    resourceType: "chargebee_invoice", resourceId: `inv_${id}`, companyDomain: null,
    metadata: JSON.stringify({ eventId: `ev_${id}`, reason: "refund_unmatched", paymentId: null }),
    createdAt: new Date("2026-10-18T11:00:00Z"), ...over,
  });
  const parkedRefund = (id: number) => refundLog(id, {
    resourceType: "payment_fulfillment", resourceId: String(id),
    metadata: JSON.stringify({ reason: "refund_partial", eventId: `ev_${id}`, invoiceId: `inv_${id}`, refundAmount: 500, refundCurrency: "INR", amount: 9900, currency: "INR", tokenCount: 4 }),
  });

  it("reports only invoice-level rows with no positive paymentId, never a payment-level parked refund", async () => {
    store.reset([[operationalActivityLogs, [
      // A matched refund parked for review: payment-level row, metadata without paymentId (server/db.ts park()).
      parkedRefund(1),
      // The invoice-level unmatched marker: resourceType chargebee_invoice, paymentId null.
      refundLog(2),
      // An invoice-level matched row: paymentId 7.
      refundLog(3, { metadata: JSON.stringify({ eventId: "ev_3", reason: "refund_partial", paymentId: 7 }) }),
    ]]]);
    const { deps, sent } = makeDeps({ listUnmatchedRefunds });
    await createDailyMoneyCheck(deps)({ nowMs: KIT_NOW, windowKey: "2026-10-18T12:00Z" });
    expect(sent).toHaveLength(1);
    expect(sent[0]!.text).toContain("unmatched refund: log #2 (inv_2");
    expect(sent[0]!.text).not.toContain("unmatched refund: log #1");
    expect(sent[0]!.text).not.toContain("unmatched refund: log #3");
  });

  it("still reports an unmatched refund written after 500 matched rows", async () => {
    const rows = Array.from({ length: 500 }, (_, index) => parkedRefund(index + 1));
    rows.push(refundLog(501));
    store.reset([[operationalActivityLogs, rows]]);
    const { deps, sent } = makeDeps({ listUnmatchedRefunds });
    await createDailyMoneyCheck(deps)({ nowMs: KIT_NOW, windowKey: "2026-10-18T12:00Z" });
    expect(sent).toHaveLength(1);
    expect(sent[0]!.text).toContain("unmatched refund: log #501 (inv_501");
    expect(sent[0]!.text).not.toContain("unmatched refund: log #1 ");
  });
});

describe("MONEY-check-remaining-page-scans: the three remaining scans past the first 50 candidates over the in-memory database", () => {
  beforeEach(() => {
    vi.stubEnv("DATABASE_URL", "mysql://fixture:fixture@localhost/fixture");
    mocks.createPool.mockResolvedValue({});
    mocks.drizzle.mockReturnValue(store.db);
  });
  afterEach(() => { vi.unstubAllEnvs(); });

  const demoLedgerRow = (id: number, userId: number) => ({
    id, userId, role: "job_seeker", tokenCount: 1, kind: "purchase", referenceType: "chargebee_invoice",
    referenceId: `demo-test:inv_${id}`, createdAt: new Date("2026-10-18T11:00:00Z"),
  });
  const parkedRow = (id: number) => ({
    id, provider: "chargebee", providerEventId: `evt_parked_${id}`, providerInvoiceId: null, providerHostedPageId: null,
    checkoutIntentId: null, userId: 1, role: "job_seeker", tokenCount: 1, amount: 9900, currency: "INR",
    status: "requires_review", reconciliationReason: "unmatched", lastCheckedAt: null, creditedAt: null,
    createdAt: new Date("2026-10-18T11:00:00Z"),
  });
  const legacyWalletRow = (id: number, plan: "pro" | "max" = "pro") => ({
    id, userId: id + 100, role: "job_seeker", plan, subscriptionCurrentTermEnd: new Date(NOW.getTime() + 10 * DAY),
  });

  it("reports a non-demo TEST-marked ledger row after 50 expected demo-seeker rows", async () => {
    store.reset([
      [users, [
        { id: 1, email: `  ${DEMO_TEST_BILLING_EMAIL.toUpperCase()}  ` },
        { id: 2, email: "real@example.com" },
      ]],
      [tokenTransactions, [
        ...Array.from({ length: 50 }, (_, index) => demoLedgerRow(index + 1, 1)),
        demoLedgerRow(51, 2),
      ]],
    ]);
    const { deps, sent } = makeDeps({ listDemoTestLedgerRows });
    await createDailyMoneyCheck(deps)({ nowMs: KIT_NOW, windowKey: "money-check-remaining-page-scans-demo" });
    expect(sent).toHaveLength(1);
    expect(sent[0]!.text).toContain("demo_test_ledger_on_non_demo_account: ledger row #51 (user #2, purchase)");
    expect(sent[0]!.text).not.toContain("ledger row #1 ");
  });

  it("reports a parked requires_review payment after 50 older parked payments", async () => {
    store.reset([[paymentFulfillments, [
      ...Array.from({ length: 50 }, (_, index) => parkedRow(index + 1)),
      parkedRow(51),
    ]]]);
    const { deps, sent } = makeDeps({ listParkedPayments });
    await createDailyMoneyCheck(deps)({ nowMs: KIT_NOW, windowKey: "money-check-remaining-page-scans-parked" });
    expect(sent).toHaveLength(1);
    expect(sent[0]!.text).toContain("parked payment: #51 ");
    expect(sent[0]!.text.split("\n").filter(line => line.startsWith("parked payment:")).length).toBeLessThanOrEqual(FINDINGS_PREVIEW_LIMIT);
  });

  it("reports a legacy pro/max wallet with an active term after 50 older matching wallets", async () => {
    store.reset([[tokenBalances, [
      ...Array.from({ length: 50 }, (_, index) => legacyWalletRow(index + 1)),
      legacyWalletRow(51, "max"),
    ]]]);
    const { deps, sent } = makeDeps({ listLegacyPlanWallets });
    await createDailyMoneyCheck(deps)({ nowMs: NOW.getTime(), windowKey: "money-check-remaining-page-scans-legacy" });
    expect(sent).toHaveLength(1);
    expect(sent[0]!.text).toContain("legacy plan wallet: wallet #51 (job_seeker, max)");
    expect(sent[0]!.text.split("\n").filter(line => line.startsWith("legacy plan wallet:")).length).toBeLessThanOrEqual(FINDINGS_PREVIEW_LIMIT);
  });
});
