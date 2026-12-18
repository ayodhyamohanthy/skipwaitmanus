import { beforeEach, describe, expect, it, vi } from "vitest";
import { acceptedNotice, countConfirmedVouch, readConfirmedAcceptance, recoverAcceptance } from "./vouchAcceptance";

const track = vi.hoisted(() => vi.fn());
vi.mock("@/lib/clarity", () => ({ trackClarityEvent: track }));

beforeEach(() => track.mockReset());

describe("REFER-honest-vouch client acceptance helpers", () => {
  it("reads only a server confirmation of an acceptance with a known answer or a legacy null", () => {
    expect(readConfirmedAcceptance({ status: "approved", vouchBasis: "known_work", replayed: false })).toEqual({ vouchBasis: "known_work", replayed: false });
    expect(readConfirmedAcceptance({ status: "approved", vouchBasis: null, replayed: true })).toEqual({ vouchBasis: null, replayed: true });
    expect(readConfirmedAcceptance({ status: "passed", declineReason: "timing" })).toBeNull();
    expect(readConfirmedAcceptance({ status: "approved" })).toBeNull();
    expect(readConfirmedAcceptance({ status: "approved", vouchBasis: "best_friend", replayed: false })).toBeNull();
    expect(readConfirmedAcceptance(null)).toBeNull();
  });

  it("counts one field-free choice only for a confirmed new acceptance, never a replay, a recovery or a legacy null", () => {
    countConfirmedVouch({ vouchBasis: "known_work", replayed: false });
    countConfirmedVouch({ vouchBasis: "profile_match", replayed: false });
    countConfirmedVouch({ vouchBasis: "known_work", replayed: true });
    countConfirmedVouch({ vouchBasis: null, replayed: false });
    countConfirmedVouch(null);
    expect(track.mock.calls).toEqual([["referral_vouch_known_work"], ["referral_vouch_profile_match"]]);
  });

  it("rereads the authorized acceptance after a conflict or a lost response, as a replay that is never counted", async () => {
    const read = vi.fn(async () => ({ request: { id: 5, status: "approved", vouchBasis: "profile_match" } }));
    await expect(recoverAcceptance(5, read)).resolves.toEqual({ vouchBasis: "profile_match", replayed: true });
    expect(read).toHaveBeenCalledWith("/api/company-referrals/5");
    expect(track).not.toHaveBeenCalled();
  });

  it("reports no acceptance when the reread is pending, closed, another employee's (404), malformed or offline", async () => {
    await expect(recoverAcceptance(5, async () => ({ request: { status: "pending" } }))).resolves.toBeNull();
    await expect(recoverAcceptance(5, async () => ({ request: { status: "closed", vouchBasis: "known_work" } }))).resolves.toBeNull();
    await expect(recoverAcceptance(5, async () => { throw new Error("Referral request not found"); })).resolves.toBeNull();
    await expect(recoverAcceptance(5, async () => ({ nope: true }))).resolves.toBeNull();
    await expect(recoverAcceptance(5, async () => { throw new TypeError("Failed to fetch"); })).resolves.toBeNull();
  });

  it("legacy acceptance on reread stays unanswered, never a guessed answer", async () => {
    await expect(recoverAcceptance(5, async () => ({ request: { status: "approved" } }))).resolves.toEqual({ vouchBasis: null, replayed: true });
  });

  it("tells the referrer the answer actually saved, never the one they picked when it differs", () => {
    expect(acceptedNotice({ vouchBasis: "known_work", replayed: false }, "known_work")).toBe("Request accepted. You can now message the job seeker privately.");
    expect(acceptedNotice({ vouchBasis: "known_work", replayed: true }, "profile_match")).toBe("You accepted this request earlier with the answer “I know their work”. That answer was kept.");
    expect(acceptedNotice({ vouchBasis: null, replayed: true }, "profile_match")).toBe("You accepted this request earlier. That acceptance was kept.");
  });
});
