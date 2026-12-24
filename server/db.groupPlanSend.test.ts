// GROUP-send creator seam (§4.3, §4.5): the public creator split into a network-bound prepare before any lock
// and an in-transaction create. Guards refuse before any database read, only a handle this module prepared can
// be sent, and the creator's refusals map to plain send refusals (anything else propagates).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AcceptedAskCost } from "../shared/acceptedAskCost";
import type { LedgerTx } from "./creditLedger";
import { CreditSpendConflictError, InsufficientCreditsError } from "./creditLedger";
import {
  CompanyLinkMismatchError, ReferralIdempotencyConflictError, createPreparedCompanyReferralRequestInTx,
  prepareCompanyReferralRequestOutsideTx, type PreparedCompanyReferralRequestHandle,
} from "./db";
import { BlockedPersonalLinkError } from "./blockedPairs";
import { GroupPlanSendRefusalError } from "./groupPlanSend";
import { groupPlanSendCreatorRefusal } from "./groupPlanSendStore";
import { OwnEmployerError } from "./ownEmployerGuard";
import {
  AskPriceChangedError, CompanyCapReachedError, CoverageOpenedUpError, OpenAskSlotCapError, PlanLimitError,
  ReferralPricingUnavailableError,
} from "./planGates";

const COST: AcceptedAskCost = { units: 1, band: "mid", source: [{ bucket: "free", units: 1, cycleKey: "2026-12" }] };
const INPUT = {
  targetRoleUrl: "https://careers.example.com/jobs/1", personalPitch: "My own final note", attachmentIds: [301],
  idempotencyKey: "a".repeat(64), expectedCost: COST, selectedCompany: { name: "Example", domains: ["example.com"] },
};

/** A transaction that fails the test on any use: the guard must refuse before reading anything. */
const untouchable = new Proxy({}, { get: (_target, key) => { throw new Error(`transaction used: ${String(key)}`); } }) as LedgerTx;

describe("prepare refuses before any database read", () => {
  beforeEach(() => { vi.stubEnv("DATABASE_URL", ""); });
  afterEach(() => { vi.unstubAllEnvs(); });

  it.each([
    ["an invalid requester", 0, INPUT, "Invalid requester"],
    ["a missing accepted cost", 7, { ...INPUT, expectedCost: undefined }, "Review the referral cost and try again"],
    ["direct referrer routing", 7, { ...INPUT, directReferrerId: 9 }, "This routing is not available for this request"],
    ["open-company routing", 7, { ...INPUT, openCompanyRequest: true }, "This routing is not available for this request"],
  ])("%s", async (_label, userId, input, message) => {
    await expect(prepareCompanyReferralRequestOutsideTx(userId, input)).rejects.toThrow(message);
  });

  it("refuses a malformed accepted cost", async () => {
    await expect(prepareCompanyReferralRequestOutsideTx(7, { ...INPUT, expectedCost: { units: 1, band: "mid", source: [] } as never })).rejects.toThrow();
  });

  it("passes the guards and then needs the database", async () => {
    await expect(prepareCompanyReferralRequestOutsideTx(7, INPUT)).rejects.toThrow("Database unavailable");
  });
});

describe("create sends only a prepared handle", () => {
  it("refuses a handle this module did not prepare, before touching the transaction", async () => {
    const forged: PreparedCompanyReferralRequestHandle = { userId: 7, input: INPUT };
    await expect(createPreparedCompanyReferralRequestInTx(untouchable, forged)).rejects.toThrow("Prepare this request before sending it");
  });
});

describe("creator refusals map to send refusals", () => {
  it.each([
    [new AskPriceChangedError(COST), "quote_changed"],
    [new InsufficientCreditsError(1, 0), "insufficient_credits"],
    [new CreditSpendConflictError(), "request_conflict"],
    [new ReferralIdempotencyConflictError(), "request_conflict"],
    [new OpenAskSlotCapError({ used: 3, total: 3 } as never), "request_refused"],
    [new CompanyCapReachedError("example.com", 2), "request_refused"],
    [new CoverageOpenedUpError("example.com"), "request_refused"],
    [new PlanLimitError("open_requests" as never, 3, "Plan limit"), "request_refused"],
    [new ReferralPricingUnavailableError(), "request_refused"],
    [new OwnEmployerError("example.com", "Example"), "request_refused"],
    [new BlockedPersonalLinkError(), "request_refused"],
    [new CompanyLinkMismatchError("Example"), "request_refused"],
    [new Error("One or more resume documents are unavailable or already attached"), "invalid_attachment"],
    [new Error("One or more resume documents changed during submission"), "invalid_attachment"],
    [new Error("This job is closed. Refresh the company page and choose again."), "request_refused"],
    [new Error("We could not identify the employer behind this job."), "request_refused"],
  ])("%s", (error, code) => {
    expect(groupPlanSendCreatorRefusal(error)?.code).toBe(code);
  });

  it("keeps the current cost on a price change", () => {
    expect(groupPlanSendCreatorRefusal(new AskPriceChangedError(COST))?.currentCost).toEqual(COST);
  });

  it("passes a send refusal through and lets every other failure propagate", () => {
    const refusal = new GroupPlanSendRefusalError("not_found");
    expect(groupPlanSendCreatorRefusal(refusal)).toBe(refusal);
    expect(groupPlanSendCreatorRefusal(new Error("Database unavailable"))).toBeUndefined();
    expect(groupPlanSendCreatorRefusal("not an error")).toBeUndefined();
  });
});
