// REFER-claimed-review-passed-state (D-4250): after a private pass the claimed review must answer
// this account's own passed state (and whether the request is still open), scoped to the account
// that passed; the claimed detail itself stays unavailable. Real server/db.ts calls over the
// in-memory database.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ drizzle: vi.fn(), createPool: vi.fn() }));
vi.mock("drizzle-orm/mysql2", () => ({ drizzle: mocks.drizzle }));
vi.mock("mysql2/promise", () => ({ createPool: mocks.createPool }));

import { COLLEAGUE, LINK_OWNER, REQUEST_ID, SEEKER, seedHeldAsks, store } from "./heldAsk.testkit";
import { getClaimedCompanyReferralDetail, getReferrerPassedRequestState, reviewReferralRequest, withdrawCompanyReferralRequest } from "./db";

const NOW = Date.parse("2026-10-18T12:00:00.000Z");

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  vi.stubEnv("DATABASE_URL", "mysql://fixture:fixture@localhost/fixture");
  mocks.createPool.mockResolvedValue({});
  mocks.drizzle.mockReturnValue(store.db);
  seedHeldAsks();
});
afterEach(() => { vi.unstubAllEnvs(); vi.useRealTimers(); vi.restoreAllMocks(); });

describe("REFER-claimed-review-passed-state (D-4250): the caller's own pass on a request", () => {
  it("after a private pass, the pass read answers only the account that passed and the claimed detail stays gone", async () => {
    await reviewReferralRequest(LINK_OWNER, { requestId: REQUEST_ID, decision: "declined" });
    expect(await getClaimedCompanyReferralDetail(LINK_OWNER, REQUEST_ID)).toBeUndefined();
    expect(await getReferrerPassedRequestState(LINK_OWNER, REQUEST_ID)).toEqual({ stillOpen: true });
    expect(await getReferrerPassedRequestState(COLLEAGUE, REQUEST_ID)).toBeUndefined();
    expect(await getReferrerPassedRequestState(LINK_OWNER, 999)).toBeUndefined();
  });

  it("reports that the request is no longer open once the seeker withdraws it", async () => {
    await reviewReferralRequest(LINK_OWNER, { requestId: REQUEST_ID, decision: "declined" });
    await withdrawCompanyReferralRequest(SEEKER, REQUEST_ID);
    expect(await getReferrerPassedRequestState(LINK_OWNER, REQUEST_ID)).toEqual({ stillOpen: false });
  });
});
