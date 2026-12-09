import { describe, expect, it } from "vitest";
import {
  buildJobTitleTermGroups,
  classifyTextSearchKind,
  rankJobTitleWithSynonyms,
} from "./jobTitleTerms";

describe("shared/jobTitleTerms (P0-title-search, D-500)", () => {
  it("folds hyphens and spaces across compound terms", () => {
    const groups = buildJobTitleTermGroups("front-end developer");
    expect(groups).toHaveLength(2);
    expect(groups[0]).toEqual(expect.arrayContaining(["frontend", "front end", "front-end"]));
    expect(groups[1]).toEqual(expect.arrayContaining(["developer", "engineer", "dev"]));

    expect(rankJobTitleWithSynonyms("Frontend Engineer", ["Remote"], "front-end developer")).toBe(3);
    expect(rankJobTitleWithSynonyms("Front-End Developer", ["Remote"], "frontend engineer")).toBe(3);
    expect(rankJobTitleWithSynonyms("Full Stack Engineer", ["Remote"], "fullstack dev")).toBe(3);
  });

  it.each([
    ["frontend developer", "Frontend Engineer"],
    ["sde 2", "Software Engineer II"],
    ["sde 2", "Software Development Engineer 2"],
    ["sr product manager", "Senior Product Manager"],
    ["sr pm", "Senior Product Manager"],
    ["jr qa engineer", "Junior Quality Assurance Developer"],
    ["ml engineer", "Machine Learning Engineer"],
    ["ai researcher", "Artificial Intelligence Researcher"],
    ["ux", "Product Designer"],
    ["ba", "Business Analyst"],
    ["hr mgr", "People Manager"],
  ])("matches reviewed synonyms: %j -> %j", (query, title) => {
    expect(rankJobTitleWithSynonyms(title, ["Remote"], query)).toBeDefined();
  });

  it("ranks whole-phrase matches ahead of all-words-in-order and all-words-anywhere", () => {
    const exact = rankJobTitleWithSynonyms("Frontend Developer", ["Remote"], "frontend developer");
    const contains = rankJobTitleWithSynonyms("Senior Frontend Developer", ["Remote"], "frontend developer");
    const inOrder = rankJobTitleWithSynonyms("Senior Frontend Engineer", ["Remote"], "frontend developer");
    const reversed = rankJobTitleWithSynonyms("Engineer, Web Frontend", ["Remote"], "frontend developer");

    expect(exact).toBe(0);
    expect(contains).toBe(2);
    expect(inOrder).toBe(3);
    expect(reversed).toBe(4);
  });

  it("keeps 'software engineer' (SOFEL) and 'sales' (Salesforce) as job-title while keeping 'Stripe' and 'Zeta' as company-name", () => {
    expect(
      classifyTextSearchKind("software engineer", 0, [{ name: "SOFEL" }]),
    ).toBe("job-title");
    expect(
      classifyTextSearchKind("sales", 0, [{ name: "Salesforce" }]),
    ).toBe("job-title");
    expect(
      classifyTextSearchKind("Stripe", 1, []),
    ).toBe("company-name");
    expect(
      classifyTextSearchKind("zeta", 0, [{ name: "Zeta" }]),
    ).toBe("company-name");
    expect(
      classifyTextSearchKind("razorp", 0, [{ name: "Razorpay" }]),
    ).toBe("company-name");
  });
});
