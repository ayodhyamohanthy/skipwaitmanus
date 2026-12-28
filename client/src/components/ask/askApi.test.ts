import { describe, expect, it } from "vitest";
import { ASK_NETWORK_ERROR, askErrorMessage, confirmedDomainFor, parseInsufficientCredits, parseSentAsk, parseSlotCapReached } from "./askApi";

const slots = { plan: "free", planLabel: "Free", open: 3, cap: 3, full: true, nextPlan: { id: "momentum", label: "Momentum", openRequests: 15 } } as const;

describe("ask send boundary", () => {
  it("accepts a created or replayed ask and normalizes optional fields", () => {
    expect(parseSentAsk({ requestId: 9, companyDomain: "wipro.com", coverageStatus: "covered", slots, extra: true })).toEqual({ requestId: 9, companyDomain: "wipro.com", waitingForCoverage: false, fastTrack: false, firstLook: false, sandbox: false, slots });
    expect(parseSentAsk({ requestId: 12, companyDomain: " ", coverageStatus: "waiting_for_company_coverage" })).toEqual({ requestId: 12, companyDomain: null, waitingForCoverage: true, fastTrack: false, firstLook: false, sandbox: false, slots: null });
    // A malformed slot count hides the line; it never blocks confirming a created ask.
    expect(parseSentAsk({ requestId: 3, companyDomain: null, slots: { open: "3" } })).toEqual({ requestId: 3, companyDomain: null, waitingForCoverage: false, fastTrack: false, firstLook: false, sandbox: false, slots: null });
    // A personal-link ask (D-017) is flagged so the sent screen names who will see it; anything but true reads as false.
    expect(parseSentAsk({ requestId: 14, companyDomain: "tcs.com", coverageStatus: "covered", fastTrack: true })).toEqual({ requestId: 14, companyDomain: "tcs.com", waitingForCoverage: false, fastTrack: true, firstLook: false, sandbox: false, slots: null });
    expect(parseSentAsk({ requestId: 15, companyDomain: "tcs.com", fastTrack: "yes" })).toEqual({ requestId: 15, companyDomain: "tcs.com", waitingForCoverage: false, fastTrack: false, firstLook: false, sandbox: false, slots: null });
    // A post-bound ask (D-022/D-174) is flagged so the sent screen can say the poster sees it first; anything but true reads as an ordinary pool ask.
    expect(parseSentAsk({ requestId: 16, companyDomain: "tcs.com", coverageStatus: "covered", firstLook: true })).toEqual({ requestId: 16, companyDomain: "tcs.com", waitingForCoverage: false, fastTrack: false, firstLook: true, sandbox: false, slots: null });
    expect(parseSentAsk({ requestId: 17, companyDomain: "tcs.com", firstLook: "yes" })).toEqual({ requestId: 17, companyDomain: "tcs.com", waitingForCoverage: false, fastTrack: false, firstLook: false, sandbox: false, slots: null });
    // A sandbox request (D-393) is flagged so the sent screen says only the demo referrer sees it; anything but true reads as an ordinary request.
    expect(parseSentAsk({ requestId: 18, companyDomain: "stripe.com", coverageStatus: "covered", sandbox: true })).toEqual({ requestId: 18, companyDomain: "stripe.com", waitingForCoverage: false, fastTrack: false, firstLook: false, sandbox: true, slots: null });
    expect(parseSentAsk({ requestId: 19, companyDomain: "stripe.com", sandbox: "yes" })).toEqual({ requestId: 19, companyDomain: "stripe.com", waitingForCoverage: false, fastTrack: false, firstLook: false, sandbox: false, slots: null });
  });

  it("rejects payloads that do not prove an ask was created", () => {
    for (const payload of [{}, { requestId: "9" }, { requestId: 0 }, { requestId: 1.5 }, { error: "nope" }]) expect(parseSentAsk(payload)).toBeNull();
  });

  it("keeps a waiting response's trimmed coverageInviteCode and drops blank or absent codes", () => {
    // D-1450: a waiting request's company-coverage invitation code reaches both sent screens.
    expect(parseSentAsk({ requestId: 20, companyDomain: "wipro.com", coverageStatus: "waiting_for_company_coverage", coverageInviteCode: "  cov code/20  " })).toEqual({ requestId: 20, companyDomain: "wipro.com", waitingForCoverage: true, fastTrack: false, firstLook: false, sandbox: false, slots: null, coverageInviteCode: "cov code/20" });
    for (const coverageInviteCode of [undefined, null, "", "   ", 123]) {
      const parsed = parseSentAsk({ requestId: 21, companyDomain: "wipro.com", coverageStatus: "waiting_for_company_coverage", coverageInviteCode });
      expect(parsed).toEqual({ requestId: 21, companyDomain: "wipro.com", waitingForCoverage: true, fastTrack: false, firstLook: false, sandbox: false, slots: null });
      expect(parsed?.coverageInviteCode).toBeUndefined();
    }
  });

  it("carries no coverageInviteCode on a covered response", () => {
    const covered = parseSentAsk({ requestId: 22, companyDomain: "wipro.com", coverageStatus: "covered", fastTrack: false });
    expect(covered).toEqual({ requestId: 22, companyDomain: "wipro.com", waitingForCoverage: false, fastTrack: false, firstLook: false, sandbox: false, slots: null });
    expect(covered?.coverageInviteCode).toBeUndefined();
  });

  it("recognizes only the typed 409 slot-cap refusal", () => {
    const body = { error: "All 3 slots are in use. Wait for an answer, withdraw an ask, or get more slots with Momentum (15).", code: "slot_cap_reached", slots };
    expect(parseSlotCapReached(409, body)).toEqual(body);
    expect(parseSlotCapReached(400, body)).toBeNull();
    expect(parseSlotCapReached(409, { error: "This submission key was already used for a different referral request" })).toBeNull();
    expect(parseSlotCapReached(409, { ...body, slots: { ...slots, cap: "3" } })).toBeNull();
  });

  it("recognizes only the typed 402 insufficient-credits refusal", () => {
    const error = "Your balance has no referral requests available at this level. Review Plans before sending.";
    expect(parseInsufficientCredits(402, { code: "insufficient_credits", error })).toEqual({ error });
    expect(parseInsufficientCredits(400, { code: "insufficient_credits", error })).toBeNull();
    expect(parseInsufficientCredits(402, { code: "other", error })).toBeNull();
    expect(parseInsufficientCredits(402, { code: "insufficient_credits" })).toBeNull();
    expect(parseInsufficientCredits(402, { code: "insufficient_credits", error: "  " })).toBeNull();
  });

  it("forwards a confirmed domain only for the exact confirmed link", () => {
    const stored = JSON.stringify({ canonicalUrl: "https://careers.example.com/job/42", confirmedDomain: "tcs.com" });
    expect(confirmedDomainFor("https://careers.example.com/job/42", stored)).toBe("tcs.com");
    expect(confirmedDomainFor("https://careers.example.com/job/43", stored)).toBeUndefined();
    expect(confirmedDomainFor("https://careers.example.com/job/42", null)).toBeUndefined();
    expect(confirmedDomainFor("https://careers.example.com/job/42", "{not json")).toBeUndefined();
    expect(confirmedDomainFor("https://careers.example.com/job/42", JSON.stringify({ canonicalUrl: "https://careers.example.com/job/42", confirmedDomain: "" }))).toBeUndefined();
  });

  it("maps transport failures to plain copy and keeps server messages", () => {
    expect(askErrorMessage(new TypeError("Failed to fetch"), "fallback")).toBe(ASK_NETWORK_ERROR);
    expect(askErrorMessage(new Error("You have used this month's included credits."), "fallback")).toBe("You have used this month's included credits.");
    expect(askErrorMessage("boom", "fallback")).toBe("fallback");
  });
});
