import { beforeEach, describe, expect, it, vi } from "vitest";
import { canonicalPeople, profiles, referralRequests, referralTransitionEvents, tokenBalances, users } from "../drizzle/schema";
import { createContinuityFixture } from "./referrerContinuityStore.testkit";
import { readPrivateReferrerHistory } from "./referrerHistory";

const mocked = vi.hoisted(() => ({ database: vi.fn() }));
vi.mock("./db", () => ({ getDb: mocked.database }));
const epoch = new Date("2026-12-01T00:00:00.000Z");
let fixture = createContinuityFixture();
const event = (requestId: number, resultingRevision: number, actorUserId: number, action: string, fromStatus: string, resultingStatus: string) => ({ referralRequestId: requestId, resultingRevision, actorUserId, action, fromStatus, resultingStatus });
beforeEach(() => {
  fixture = createContinuityFixture();
  mocked.database.mockResolvedValue(fixture.db);
  fixture.seed(canonicalPeople, [{ id: 11, suspended: false, reviewReason: null, sessionsValidAfter: epoch }]);
  fixture.seed(users, [{ id: 21, canonicalPersonId: 11, suspended: false, sessionsValidAfter: epoch }]);
  fixture.seed(referralRequests, [{ id: 1, jobSeekerId: 101 }, { id: 2, jobSeekerId: 102 }, { id: 3, jobSeekerId: 103 }]);
  fixture.failReads(tokenBalances);
  fixture.failReads(profiles);
});
describe("private same-user referral history", () => {
  it("keeps accepted/referred counts after a gap or step-back without reading a profile or wallet", async () => {
    fixture.seed(referralTransitionEvents, [event(1, 1, 21, "approve", "pending", "approved"), event(1, 2, 21, "progress", "approved", "intro_made"),
      event(1, 3, 21, "step_back", "intro_made", "pending"), event(2, 1, 21, "review", "pending", "approved"),
      event(2, 2, 102, "seeker_confirmed_referred", "approved", "intro_made"), event(3, 1, 22, "approve", "pending", "approved")]);
    expect(await readPrivateReferrerHistory(21)).toEqual({ acceptedCount: 2, referredCount: 2 });
  });
  it("does not attribute another referrer's later seeker confirmation to the former acceptor", async () => {
    fixture.seed(referralTransitionEvents, [event(1, 1, 21, "approve", "pending", "approved"), event(1, 2, 21, "referred_lapse", "approved", "pending"),
      event(1, 3, 22, "approve", "pending", "approved"), event(1, 4, 101, "seeker_confirmed_referred", "approved", "intro_made"),
      event(2, 1, 21, "approve", "pending", "approved"), event(2, 2, 999, "seeker_confirmed_referred", "approved", "intro_made")]);
    expect(await readPrivateReferrerHistory(21)).toEqual({ acceptedCount: 2, referredCount: 0 });
  });
  it("never combines two canonical accounts, including apparently empty siblings", async () => {
    fixture.seed(users, [{ id: 21, canonicalPersonId: 11, suspended: false, sessionsValidAfter: epoch }, { id: 22, canonicalPersonId: 11 }]);
    await expect(readPrivateReferrerHistory(21)).rejects.toMatchObject({ code: "identity_review_required" });
  });
  it("fails visibly instead of fabricating zero counts when history or storage is unavailable", async () => {
    fixture.failReads(referralTransitionEvents);
    await expect(readPrivateReferrerHistory(21)).rejects.toThrow("read unavailable");
    mocked.database.mockResolvedValue(null);
    await expect(readPrivateReferrerHistory(21)).rejects.toMatchObject({ code: "provider_unavailable" });
  });
  it("refuses another canonical person's missing account and malformed immutable evidence", async () => {
    await expect(readPrivateReferrerHistory(22)).rejects.toMatchObject({ code: "identity_review_required" });
    fixture.seed(referralTransitionEvents, [event(1, 1, 21, "approve", "pending", "approved"), event(1, -1, 21, "progress", "approved", "intro_made")]);
    await expect(readPrivateReferrerHistory(21)).rejects.toThrow();
  });
});
