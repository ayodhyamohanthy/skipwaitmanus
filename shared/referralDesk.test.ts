import { describe, expect, it } from "vitest";
import { REFERRAL_DESK_PITCH, REFERRAL_DESK_PITCH_LINES } from "./referralDesk";

describe("referral desk pitch (D-553, REFERRER-desk-pitch)", () => {
  it("exports the desk sentence once and splits it for a two-line heading", () => {
    expect(REFERRAL_DESK_PITCH).toBe("Getting referral requests in your DMs? Send them your SkipWait link.");
    expect(REFERRAL_DESK_PITCH_LINES).toEqual([
      "Getting referral requests in your DMs?",
      "Send them your SkipWait link.",
    ]);
    expect(REFERRAL_DESK_PITCH_LINES.join(" ")).toBe(REFERRAL_DESK_PITCH);
  });

  it("keeps D-323 and D-153 wording: no payout, no employer endorsement, no outcome promise", () => {
    expect(REFERRAL_DESK_PITCH).not.toMatch(/paid|payout|bonus|reward|guarantee|guaranteed|interview|job offer|approved|endorsed|compliant|allowed at|referral marketplace/i);
    expect(REFERRAL_DESK_PITCH).not.toMatch(/\bcredits?\b/i);
    expect(REFERRAL_DESK_PITCH).not.toMatch(/\basks?\b/i);
  });
});
