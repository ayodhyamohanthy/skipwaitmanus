import { describe, expect, it } from "vitest";
import { decideReferrerRequestEmail, referrerRequestEmailMessage } from "./referrerRequestEmail";

const ready = {
  status: "open", waitingForThisReferrer: true, withdrawn: false, closed: false,
  alreadySent: false, paused: false, notifyNewAsk: true, suspended: false, erased: false, hasEmail: true,
};

describe("the referrer request email", () => {
  it("promises only what the product already says", () => {
    const message = referrerRequestEmailMessage({ origin: "https://skipwait.me", role: "Backend Engineer", company: "Razorpay" });
    expect(message.subject).toBe("A referral request is waiting for you");
    expect(message.text).toContain("Backend Engineer at Razorpay");
    expect(message.text).toContain("only if you accept");
    expect(message.text).toContain("nobody pays you");
    expect(message.text).toContain("https://skipwait.me/referrer");
    // Nothing about the candidate, no name, no resume, no deadline and no token.
    expect(message.text).not.toMatch(/deadline|expires|urgent|token=/i);
  });

  it("still reads properly when the request names no role", () => {
    const message = referrerRequestEmailMessage({ origin: "https://skipwait.me", role: null, company: "Razorpay" });
    expect(message.text).toContain("asked for a referral at Razorpay");
  });

  it("sends once for a request that is waiting for this referrer", () => {
    expect(decideReferrerRequestEmail(ready)).toEqual({ action: "send" });
  });

  it("never sends a second nudge, and never sends for a request that is no longer theirs to answer", () => {
    expect(decideReferrerRequestEmail({ ...ready, alreadySent: true })).toEqual({ action: "skip", reason: "already_sent" });
    expect(decideReferrerRequestEmail({ ...ready, waitingForThisReferrer: false })).toEqual({ action: "skip", reason: "no_longer_the_referrer" });
    expect(decideReferrerRequestEmail({ ...ready, withdrawn: true })).toEqual({ action: "skip", reason: "withdrawn" });
    expect(decideReferrerRequestEmail({ ...ready, closed: true })).toEqual({ action: "skip", reason: "closed" });
    expect(decideReferrerRequestEmail({ ...ready, paused: true })).toEqual({ action: "skip", reason: "paused" });
    expect(decideReferrerRequestEmail({ ...ready, notifyNewAsk: false })).toEqual({ action: "skip", reason: "notify_new_ask_off" });
    expect(decideReferrerRequestEmail({ ...ready, suspended: true })).toEqual({ action: "skip", reason: "suspended" });
    expect(decideReferrerRequestEmail({ ...ready, erased: true })).toEqual({ action: "skip", reason: "erased" });
    expect(decideReferrerRequestEmail({ ...ready, hasEmail: false })).toEqual({ action: "skip", reason: "no_email" });
  });
});
