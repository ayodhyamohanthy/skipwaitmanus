import { describe, expect, it } from "vitest";
import { deriveReferrerReward } from "./referrerReward";

const counts = (changes: Partial<{ reviewed: number; approved: number; introductions: number; interviews: number; offers: number }> = {}) => ({
  reviewed: 0, approved: 0, introductions: 0, interviews: 0, offers: 0, ...changes,
});

describe("deriveReferrerReward: the badge names only what the server recorded", () => {
  it("starts at New referrer with no reviews", () => {
    expect(deriveReferrerReward(counts())).toEqual({ level: "none", badge: "New referrer", status: "No referral requests reviewed yet.", next: "Reviewing your first request starts your record." });
  });

  it("moves one step at a time: reviewed, approved, introduction, interview, offer", () => {
    expect(deriveReferrerReward(counts({ reviewed: 3 }))?.level).toBe("reviewing");
    expect(deriveReferrerReward(counts({ reviewed: 3, approved: 1 }))?.level).toBe("helping");
    expect(deriveReferrerReward(counts({ reviewed: 3, approved: 1, introductions: 1 }))?.level).toBe("introduced");
    expect(deriveReferrerReward(counts({ reviewed: 3, approved: 1, introductions: 1, interviews: 1 }))?.level).toBe("interviewed");
    expect(deriveReferrerReward(counts({ reviewed: 3, approved: 1, introductions: 1, interviews: 1, offers: 1 }))?.level).toBe("placed");
  });

  it("names the number it shows, in the singular and the plural", () => {
    expect(deriveReferrerReward(counts({ reviewed: 1 }))?.status).toBe("1 request reviewed.");
    expect(deriveReferrerReward(counts({ reviewed: 2 }))?.status).toBe("2 requests reviewed.");
    expect(deriveReferrerReward(counts({ reviewed: 2, approved: 1 }))?.status).toBe("1 request approved.");
    expect(deriveReferrerReward(counts({ reviewed: 2, approved: 2 }))?.status).toBe("2 requests approved.");
    expect(deriveReferrerReward(counts({ reviewed: 2, approved: 2, introductions: 1 }))?.status).toBe("1 introduction delivered.");
    expect(deriveReferrerReward(counts({ reviewed: 2, approved: 2, introductions: 2 }))?.status).toBe("2 introductions delivered.");
    expect(deriveReferrerReward(counts({ reviewed: 2, approved: 2, introductions: 2, interviews: 1 }))?.status).toBe("1 interview from your referrals.");
    expect(deriveReferrerReward(counts({ reviewed: 2, approved: 2, introductions: 2, interviews: 2, offers: 1 }))?.status).toBe("1 offer from referrals you made.");
  });

  it("never lets a later stage claim an earlier count the server did not report", () => {
    const placed = deriveReferrerReward(counts({ offers: 2 }));
    expect(placed?.level).toBe("placed");
    expect(placed?.status).toBe("2 offers from referrals you made.");
    expect(placed?.next).toBeNull();
  });

  it("shows nothing rather than a guess when the summary is missing or malformed", () => {
    expect(deriveReferrerReward(null)).toBeNull();
    expect(deriveReferrerReward(undefined)).toBeNull();
    expect(deriveReferrerReward({ reviewed: -1, approved: 0, introductions: 0, interviews: 0, offers: 0 })).toBeNull();
    expect(deriveReferrerReward({ reviewed: 1.5, approved: 0, introductions: 0, interviews: 0, offers: 0 })).toBeNull();
    expect(deriveReferrerReward({ reviewed: 0, approved: 0, introductions: 0, interviews: 0, offers: Number.NaN })).toBeNull();
    expect(deriveReferrerReward({ reviewed: 0, approved: 0, introductions: 0, interviews: 0 } as never)).toBeNull();
  });
});
