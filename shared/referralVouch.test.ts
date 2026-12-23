import { describe, expect, it } from "vitest";
import { REFERRAL_VOUCH_BASES, VOUCH_REQUIRED_ERROR, parseVouchBasis, readStoredVouchBasis, vouchBasisSchema, vouchChoiceCountEvent, vouchFormAnswer, vouchLabel } from "./referralVouch";

describe("REFER-honest-vouch contract (D-511)", () => {
  it("tells a page from before the question (cached or mid-deploy) how to get it, instead of leaving a dead end", () => {
    expect(VOUCH_REQUIRED_ERROR).toBe("Choose how you know this person before accepting. If you don’t see that question, reload the page.");
  });

  it("admits exactly the two honest answers, in this order", () => {
    expect(REFERRAL_VOUCH_BASES).toEqual(["known_work", "profile_match"]);
    expect(vouchBasisSchema.parse("known_work")).toBe("known_work");
    expect(vouchBasisSchema.parse("profile_match")).toBe("profile_match");
  });

  it("refuses a missing, empty, cased, padded or invented answer on a new acceptance", () => {
    for (const value of [undefined, null, "", "KNOWN_WORK", " known_work", "known_work ", "friend", 1, true, {}, ["known_work"]]) {
      expect(parseVouchBasis(value)).toBeNull();
    }
  });

  it("reads a stored answer without guessing: legacy null and unknown stored text stay unanswered", () => {
    expect(readStoredVouchBasis(null)).toBeNull();
    expect(readStoredVouchBasis(undefined)).toBeNull();
    expect(readStoredVouchBasis("something_else")).toBeNull();
    expect(readStoredVouchBasis("profile_match")).toBe("profile_match");
  });

  it("labels each choice in the words the referrer picks, and the form answer in the same honest words", () => {
    expect(vouchLabel("known_work")).toBe("I know their work");
    expect(vouchLabel("profile_match")).toBe("Profile match: I haven’t worked with them");
    expect(vouchFormAnswer("known_work")).toBe("I know their work.");
    expect(vouchFormAnswer("profile_match")).toBe("Profile match: I haven’t worked with them.");
  });

  it("names a field-free count event per choice", () => {
    expect(vouchChoiceCountEvent("known_work")).toBe("referral_vouch_known_work");
    expect(vouchChoiceCountEvent("profile_match")).toBe("referral_vouch_profile_match");
  });
});
