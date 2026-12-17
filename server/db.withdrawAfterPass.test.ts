import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  claimCompanyReferralRequest, lapseReferredTx, oneClickReviewReferralRequest, stepBackFromReferralForUser,
  withdrawCompanyReferralRequest,
} from "./db";
import {
  DAY_MS, LINK_OWNER, NOW, REQUEST_ID, SEEKER, askById, eventActions, noticesFor, reversalsOf,
  seedHeldAsks, store, walletOf,
} from "./heldAsk.testkit";
import { REFERRAL_TIMERS_SINCE } from "../shared/referral";

/*
 * FIRSTVISIT-money-truth (packet 2.9): the ledger truth behind the sent screen's money copy.
 *
 * D-034 + D-411 (owner-approved, Nov 27): a charge is refunded once if the seeker withdraws before
 * any verified employee picks it up, and the same holds after an employee who never picked it up
 * passed; a pickup keeps it spent, even when that employee later passes (D-147, D-021).
 * D-038 + D-066 (2): after an accepted employee steps back, or misses the Referred deadline, the
 * request reopens to other employees and its credit is released when it is withdrawn.
 */
const mocks = vi.hoisted(() => ({ drizzle: vi.fn(), createPool: vi.fn() }));
vi.mock("drizzle-orm/mysql2", () => ({ drizzle: mocks.drizzle }));
vi.mock("mysql2/promise", () => ({ createPool: mocks.createPool }));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  vi.stubEnv("DATABASE_URL", "mysql://fixture:fixture@localhost/fixture");
  mocks.createPool.mockResolvedValue({});
  mocks.drizzle.mockReturnValue(store.db);
  seedHeldAsks();
});
afterEach(() => { vi.unstubAllEnvs(); vi.useRealTimers(); });

const withdraw = () => withdrawCompanyReferralRequest(SEEKER, REQUEST_ID);
const pass = () => oneClickReviewReferralRequest(LINK_OWNER, { requestId: REQUEST_ID, decision: "declined", declineReason: "timing", passReason: "at_capacity" });
const accept = () => oneClickReviewReferralRequest(LINK_OWNER, { requestId: REQUEST_ID, decision: "approved", vouchBasis: "known_work" });
const lastSeekerNotice = () => String(noticesFor(SEEKER).at(-1)?.body ?? "");

describe("withdrawing after a pass (D-147, D-034, D-411)", () => {
  it("an employee who never picked the ask up passes: the charge stays spent at the pass and returns once when the seeker withdraws", async () => {
    await pass();
    expect(askById()).toMatchObject({ status: "pending", referrerId: null });
    // D-147: a decline releases nothing at the pass itself.
    expect(reversalsOf()).toEqual([]);
    expect(walletOf()?.monthlyCreditsRemaining).toBe(2);

    expect(await withdraw()).toMatchObject({ withdrawn: true, status: "withdrawn", creditRefunded: true });
    expect(askById()).toMatchObject({ status: "withdrawn", referrerId: null });
    expect(reversalsOf()).toEqual([expect.objectContaining({ kind: "withdrawal_refund", tokenCount: 1, reversesTransactionId: 61 })]);
    expect(walletOf()?.monthlyCreditsRemaining).toBe(3);
    expect(eventActions()).toEqual(["pass", "withdraw"]);
    // One refund only: a replay moves nothing.
    expect(await withdraw()).toMatchObject({ withdrawn: true, creditRefunded: false });
    expect(reversalsOf()).toHaveLength(1);
    expect(walletOf()?.monthlyCreditsRemaining).toBe(3);
  });

  it("a picked-up ask its employee declines keeps the charge spent on withdrawal (D-021, D-147)", async () => {
    await claimCompanyReferralRequest(LINK_OWNER, REQUEST_ID);
    await oneClickReviewReferralRequest(LINK_OWNER, { requestId: REQUEST_ID, decision: "declined", declineReason: "timing" });
    expect(askById()).toMatchObject({ status: "pending", referrerId: null });
    expect(reversalsOf()).toEqual([]);

    expect(await withdraw()).toMatchObject({ withdrawn: true, status: "withdrawn", creditRefunded: false });
    expect(walletOf()?.monthlyCreditsRemaining).toBe(2);
    expect(reversalsOf()).toEqual([]);
    expect(lastSeekerNotice()).toContain("stays charged");
    expect(eventActions()).toEqual(["claim", "pass", "withdraw"]);
  });
});

describe("withdrawing after an accepted employee reopens the ask (D-038, D-066 (2))", () => {
  it("the employee steps back and the request reopens: the notice names the withdrawal refund, and withdrawing returns the charge once", async () => {
    await claimCompanyReferralRequest(LINK_OWNER, REQUEST_ID);
    await accept();
    expect(await stepBackFromReferralForUser(LINK_OWNER, REQUEST_ID, NOW)).toEqual({ lapsed: true, reason: "stepped_back" });
    expect(askById()).toMatchObject({ status: "pending", referrerId: null });
    // The step-back itself writes no money movement; the reopened ask is unclaimed again.
    expect(reversalsOf()).toEqual([]);
    expect(walletOf()?.monthlyCreditsRemaining).toBe(2);
    expect(lastSeekerNotice()).toContain("you can withdraw it and the charge is refunded");

    expect(await withdraw()).toMatchObject({ withdrawn: true, status: "withdrawn", creditRefunded: true });
    expect(reversalsOf()).toEqual([expect.objectContaining({ kind: "withdrawal_refund", tokenCount: 1 })]);
    expect(walletOf()?.monthlyCreditsRemaining).toBe(3);
    expect(await withdraw()).toMatchObject({ withdrawn: true, creditRefunded: false });
  });

  it("the employee misses the Referred deadline and the request reopens: withdrawing returns the charge once", async () => {
    await claimCompanyReferralRequest(LINK_OWNER, REQUEST_ID);
    await accept();
    // Past the five-day Referred deadline (never before REFERRAL_TIMERS_SINCE): the accepted employee is released and the ask reopens.
    expect(await lapseReferredTx(store.db as never, REQUEST_ID, REFERRAL_TIMERS_SINCE + 5 * DAY_MS + 1)).toEqual({ lapsed: true, reason: "lapsed_referred" });
    expect(askById()).toMatchObject({ status: "pending", referrerId: null });
    expect(reversalsOf()).toEqual([]);

    expect(await withdraw()).toMatchObject({ withdrawn: true, status: "withdrawn", creditRefunded: true });
    expect(reversalsOf()).toEqual([expect.objectContaining({ kind: "withdrawal_refund", tokenCount: 1 })]);
    expect(walletOf()?.monthlyCreditsRemaining).toBe(3);
  });
});
