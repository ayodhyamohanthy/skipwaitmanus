import { describe, expect, it } from "vitest";
import {
  RESUME_AUTOFILL_ENABLED, resumeAutofillInputSchema, resumeAutofillResponseSchema,
} from "./resumeAutofill";

const suggestion = {
  jobFunction: "Engineering", levelBand: "senior", yearsExperience: 8,
  topSkills: ["TypeScript", "React"], suggestedHighlights: ["Reduced build time by 40%."],
};

describe("resume autofill release switch", () => {
  it("ships on (AUTOFILL-release, D-475, D-497); rollback is false", () => {
    expect(RESUME_AUTOFILL_ENABLED).toBe(true);
  });
});

describe("resume autofill boundary", () => {
  it("round-trips factual suggestions and represents uncertainty without invented defaults", () => {
    expect(resumeAutofillResponseSchema.parse(JSON.parse(JSON.stringify(suggestion)))).toEqual(suggestion);
    const empty = { jobFunction: null, levelBand: null, yearsExperience: null, topSkills: [], suggestedHighlights: [] };
    expect(resumeAutofillResponseSchema.parse(empty)).toEqual(empty);
  });

  it.each([{}, { attachmentId: 0 }, { attachmentId: -1 }, { attachmentId: 1.5 }, { attachmentId: "1" },
    { attachmentId: 2_147_483_648 }, { attachmentId: 1, userId: 2 }, { attachmentId: 1, url: "https://example.com/resume.pdf" }])(
    "refuses invalid identity or caller-controlled source input %j", input => {
      expect(resumeAutofillInputSchema.safeParse(input).success).toBe(false);
    },
  );

  it("accepts an attachment id without permitting inline text, ownership or network overrides", () => {
    expect(resumeAutofillInputSchema.parse({ attachmentId: 12 })).toEqual({ attachmentId: 12 });
    expect(resumeAutofillInputSchema.safeParse({ attachmentId: 12, text: "invented" }).success).toBe(false);
  });

  it.each([
    { ...suggestion, jobFunction: "Software" }, { ...suggestion, levelBand: "Lead+" },
    { ...suggestion, yearsExperience: -1 }, { ...suggestion, yearsExperience: 81 },
    { ...suggestion, yearsExperience: Infinity }, { ...suggestion, yearsExperience: "8" },
    { ...suggestion, topSkills: ["React", "react"] }, { ...suggestion, topSkills: [""] },
    { ...suggestion, topSkills: ["a".repeat(61)] },
    { ...suggestion, topSkills: Array.from({ length: 13 }, (_, i) => `Skill ${i}`) },
    { ...suggestion, suggestedHighlights: Array.from({ length: 4 }, (_, i) => `Built project ${i}`) },
    { ...suggestion, suggestedHighlights: ["a".repeat(241)] },
    { ...suggestion, suggestedHighlights: ["Built service", "built service"] },
    { ...suggestion, rawText: "private resume" }, { ...suggestion, email: "private@example.com" },
  ])("refuses out-of-contract suggestion output %j", output => {
    expect(resumeAutofillResponseSchema.safeParse(output).success).toBe(false);
  });
});
