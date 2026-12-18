import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
// D-174-no-expiry-release: this suite pins the legacy ask clocks so expiry can be exercised, like the sibling
// held-ask suites; production keeps ASK_NO_EXPIRY_ENABLED on (D-174/D-411).
vi.mock("../shared/askNoExpiry", async importOriginal => ({
  ...await importOriginal<typeof import("../shared/askNoExpiry")>(),
  ASK_NO_EXPIRY_ENABLED: false,
}));
import {
  claimCompanyReferralRequest, confirmReferredBySeekerForUser, expireStalePendingReferralRequest, lapseReferredTx, oneClickReviewReferralRequest,
  reviewReferralRequest, stepBackFromReferralForUser, updateReferralProgress, withdrawCompanyReferralRequest,
} from "./db";
import { DAY_MS, LINK_OWNER, NOW, REQUEST_ID, SEEKER, askById, eventActions, noticesFor, reversalsOf, seedHeldAsks, store, walletOf } from "./heldAsk.testkit";

/*
 * FIRSTVISIT-credit-refund-bugs (packet §2.21; D-034, D-147, D-038, D-076, D-411): the ledger rules behind the
 * owner's round-3 report. Real server/db.ts calls over the in-memory database and the held-ask fixture:
 * - a completed referral that was marked Referred (or confirmed by the seeker) stays charged; it cannot be
 *   withdrawn or expired and no refund row is written;
 * - an employee decline keeps the charge spent (D-147): a later withdrawal or expiry frees the open slot and
 *   writes no refund;
 * - an accepted employee who steps back reopens the ask with the charge released (D-038/D-066/D-076), so the
 *   seeker's withdrawal returns it once.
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
afterEach(() => { vi.unstubAllEnvs(); vi.useRealTimers(); vi.restoreAllMocks(); });

const withdraw = () => withdrawCompanyReferralRequest(SEEKER, REQUEST_ID);
const lastNotice = () => String(noticesFor(SEEKER).at(-1)?.body ?? "");
const decline = () => oneClickReviewReferralRequest(LINK_OWNER, { requestId: REQUEST_ID, decision: "declined", declineReason: "timing", passReason: "at_capacity" });
const approve = async () => {
  await claimCompanyReferralRequest(LINK_OWNER, REQUEST_ID);
  await reviewReferralRequest(LINK_OWNER, { requestId: REQUEST_ID, decision: "approved", vouchBasis: "known_work" });
};

describe("FIRSTVISIT-credit-refund-bugs: the ledger follows D-034, D-147 and D-038", () => {
  it("a completed referral (marked Referred) keeps its charge spent: withdrawal is refused and expiry writes no refund", async () => {
    await approve();
    expect(await updateReferralProgress(LINK_OWNER, { requestId: REQUEST_ID, status: "intro_made" })).toMatchObject({ status: "intro_made", changed: true });
    expect(askById()).toMatchObject({ status: "intro_made", referrerId: LINK_OWNER });

    await expect(withdraw()).rejects.toThrow(/can no longer be withdrawn/);
    expect(await lapseReferredTx(store.db as never, REQUEST_ID, NOW + 30 * DAY_MS)).toEqual({ lapsed: false });
    expect(await expireStalePendingReferralRequest(SEEKER, REQUEST_ID, NOW + 30 * DAY_MS)).toMatchObject({ expired: false, status: "intro_made" });
    expect(askById()).toMatchObject({ status: "intro_made", referrerId: LINK_OWNER });
    expect(walletOf()?.monthlyCreditsRemaining).toBe(2);
    expect(reversalsOf()).toEqual([]);
  });

  it("a seeker-confirmed completed referral also keeps its charge spent", async () => {
    await approve();
    expect(await confirmReferredBySeekerForUser(SEEKER, REQUEST_ID, NOW)).toEqual({ confirmed: true });
    expect(askById()).toMatchObject({ status: "intro_made", referrerId: LINK_OWNER });

    await expect(withdraw()).rejects.toThrow(/can no longer be withdrawn/);
    expect(await expireStalePendingReferralRequest(SEEKER, REQUEST_ID, NOW + 30 * DAY_MS)).toMatchObject({ expired: false, status: "intro_made" });
    expect(walletOf()?.monthlyCreditsRemaining).toBe(2);
    expect(reversalsOf()).toEqual([]);
  });

  it("an employee decline keeps the charge spent: passed-then-withdrawn writes no refund", async () => {
    expect(await decline()).toMatchObject({ status: "passed" });
    expect(askById()).toMatchObject({ status: "pending", referrerId: null });
    expect(eventActions()).toEqual(["pass"]);
    expect(reversalsOf()).toEqual([]);

    expect(await withdraw()).toMatchObject({ withdrawn: true, status: "withdrawn", creditRefunded: false });
    expect(askById()).toMatchObject({ status: "withdrawn", referrerId: null });
    expect(walletOf()?.monthlyCreditsRemaining).toBe(2);
    expect(reversalsOf()).toEqual([]);
    expect(lastNotice()).toContain("stays charged");

    // Replay adds nothing and moves no credit.
    expect(await withdraw()).toMatchObject({ withdrawn: true, creditRefunded: false });
    expect(reversalsOf()).toEqual([]);
  });

  it("an employee decline keeps the charge spent: passed-then-expired closes the slot with no refund", async () => {
    await decline();
    expect(await expireStalePendingReferralRequest(SEEKER, REQUEST_ID, NOW + 8 * DAY_MS)).toMatchObject({ expired: true, status: "closed" });
    expect(walletOf()?.monthlyCreditsRemaining).toBe(2);
    expect(reversalsOf()).toEqual([]);
    expect(lastNotice()).toContain("stays charged");
  });

  it("accepted-then-stepped-back releases the charge: withdrawal returns it once (D-038, D-066, D-076)", async () => {
    await approve();
    expect(askById()?.status).toBe("approved");
    expect(await stepBackFromReferralForUser(LINK_OWNER, REQUEST_ID, NOW)).toEqual({ lapsed: true, reason: "stepped_back" });
    expect(askById()).toMatchObject({ status: "pending", referrerId: null });
    expect(eventActions()).toEqual(["claim", "review", "step_back"]);
    expect(reversalsOf()).toEqual([]);
    expect(walletOf()?.monthlyCreditsRemaining).toBe(2);

    expect(await withdraw()).toMatchObject({ withdrawn: true, status: "withdrawn", creditRefunded: true });
    expect(reversalsOf()).toEqual([expect.objectContaining({ kind: "withdrawal_refund", tokenCount: 1 })]);
    expect(walletOf()?.monthlyCreditsRemaining).toBe(3);
    expect(await withdraw()).toMatchObject({ withdrawn: true, creditRefunded: false });
    expect(reversalsOf()).toHaveLength(1);
  });

  it("accepted without a claim then stepped back also refunds once on withdrawal", async () => {
    await oneClickReviewReferralRequest(LINK_OWNER, { requestId: REQUEST_ID, decision: "approved", vouchBasis: "known_work" });
    expect(askById()).toMatchObject({ status: "approved", referrerId: LINK_OWNER });
    expect(await stepBackFromReferralForUser(LINK_OWNER, REQUEST_ID, NOW)).toEqual({ lapsed: true, reason: "stepped_back" });
    expect(reversalsOf()).toEqual([]);
    expect(await withdraw()).toMatchObject({ withdrawn: true, status: "withdrawn", creditRefunded: true });
    expect(reversalsOf()).toEqual([expect.objectContaining({ kind: "withdrawal_refund", tokenCount: 1 })]);
    expect(walletOf()?.monthlyCreditsRemaining).toBe(3);
  });
});
