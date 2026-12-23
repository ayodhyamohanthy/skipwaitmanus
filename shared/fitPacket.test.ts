// FIT-packet (D-553, packet docs/plans/DESK-strategy.md): the referrer's 30-second review facts.
// Pure contract and deterministic copy only: no score, no ranking, no invented fact.
import { describe, expect, it } from "vitest";
import {
  FIT_PACKET_NO_SCORE_NOTE,
  FIT_PACKET_VOUCH_NOTE,
  fitClaimedFacts,
  fitFieldMatch,
  fitPacketPath,
  fitPacketResponseSchema,
  fitVerifiedFacts,
} from "./fitPacket";

const packet = (over: Record<string, unknown> = {}) => ({
  requestId: 9,
  roleTitle: "Senior Backend Engineer",
  companyDomain: "acme.com",
  verified: [{ key: "email", label: "Account email verified" }],
  claimed: [{ key: "note", label: "The note is the seeker's own words" }],
  match: { state: "same", roleFunction: "Engineering", profileFunctions: ["Engineering"], label: "Same field: Engineering", detail: "The role and the seeker's stated profile are both Engineering. This compares the field only, not seniority or skills." },
  noScoreNote: FIT_PACKET_NO_SCORE_NOTE,
  ...over,
});

describe("fit packet contract", () => {
  it("pins the path and the two honest notes", () => {
    expect(fitPacketPath(9)).toBe("/api/company-referrals/9/fit-packet");
    expect(FIT_PACKET_NO_SCORE_NOTE).toBe("No score, no ranking. SkipWait shows only what it checked and what the seeker stated.");
    expect(FIT_PACKET_VOUCH_NOTE).toBe("Your honest vouch answer is recorded with your decision.");
  });

  it("compares only the role's field with the seeker's stated profile field", () => {
    const same = fitFieldMatch({ roleFunction: "Engineering", profileFunctions: ["Engineering"] });
    expect(same).toMatchObject({ state: "same", roleFunction: "Engineering", profileFunctions: ["Engineering"], label: "Same field: Engineering" });
    expect(same.detail).toMatch(/field only, not seniority or skills/);
    const different = fitFieldMatch({ roleFunction: "Sales", profileFunctions: ["Engineering"] });
    expect(different).toMatchObject({ state: "different", roleFunction: "Sales", profileFunctions: ["Engineering"], label: "Different field" });
    expect(different.detail).toContain("Sales");
    expect(different.detail).toContain("Engineering");
    expect(fitFieldMatch({ roleFunction: "Engineering", profileFunctions: ["Engineering", "Data"] }).state).toBe("same");
    expect(fitFieldMatch({ roleFunction: "Engineering", profileFunctions: ["Engineering", "Engineering"] }).profileFunctions).toEqual(["Engineering"]);
  });

  it("never guesses when the role or the profile does not name a field", () => {
    for (const input of [
      { roleFunction: null, profileFunctions: ["Engineering"] },
      { roleFunction: "Engineering", profileFunctions: [] },
      { roleFunction: "Other", profileFunctions: ["Engineering"] },
      { roleFunction: "Other", profileFunctions: ["Other"] },
      { roleFunction: "unknown", profileFunctions: ["Engineering"] },
    ]) {
      const match = fitFieldMatch(input);
      expect(match.state).toBe("unknown");
      expect(match.label).toBe("Not enough information to compare the field");
      expect(match.detail).toMatch(/does not guess/);
    }
  });

  it("lists what SkipWait checked without a file name or email address", () => {
    const facts = fitVerifiedFacts({ emailPresent: true, officialLink: true, resume: { mimeType: "application/pdf", fileSize: 245_760 }, noteWords: 42 });
    expect(facts.map(fact => fact.key)).toEqual(["email", "official_link", "resume_file", "note"]);
    expect(facts.find(fact => fact.key === "resume_file")?.label).toBe("Resume attached (PDF, 240 KB)");
    expect(facts.find(fact => fact.key === "note")?.label).toBe("Request note included (42 words)");
    expect(JSON.stringify(facts)).not.toMatch(/@|\.pdf|resume\./i);
    expect(fitVerifiedFacts({ emailPresent: false, officialLink: false, resume: null, noteWords: 0 })).toEqual([]);
  });

  it("lists what the seeker stated as claimed, never as verified", () => {
    const facts = fitClaimedFacts({ notePresent: true, resumePresent: true, profileFunctions: ["Engineering"] });
    expect(facts.map(fact => fact.key)).toEqual(["note", "resume", "profile"]);
    expect(facts.find(fact => fact.key === "resume")?.label).toBe("What the resume says is the seeker's claim; SkipWait does not verify it");
    expect(facts.find(fact => fact.key === "profile")?.label).toBe("Stated profile field: Engineering (self-reported)");
    expect(fitClaimedFacts({ notePresent: false, resumePresent: false, profileFunctions: [] })).toEqual([{ key: "profile", label: "Stated profile field: not given" }]);
  });

  it("accepts a complete packet and rejects extra fields, bad states and bad ids", () => {
    expect(fitPacketResponseSchema.parse(packet())).toEqual(packet());
    expect(fitPacketResponseSchema.safeParse({ ...packet(), extra: true }).success).toBe(false);
    expect(fitPacketResponseSchema.safeParse(packet({ requestId: 0 })).success).toBe(false);
    expect(fitPacketResponseSchema.safeParse(packet({ match: { ...packet().match, state: "strong" } })).success).toBe(false);
    expect(fitPacketResponseSchema.safeParse(packet({ verified: [{ key: "score", label: "Strong fit" }] })).success).toBe(false);
  });
});
