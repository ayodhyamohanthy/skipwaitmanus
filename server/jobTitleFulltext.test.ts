import { describe, expect, it } from "vitest";
import {
  buildTitleFallbackTerms, buildTitleFulltext, INNODB_FULLTEXT_MIN_TOKEN_SIZE, INNODB_FULLTEXT_STOPWORDS,
  isFulltextIndexedToken, titleQueryFallsBackToLike,
} from "./jobTitleFulltext";

describe("full-text title query (JOBS-search-scale, D-501 section 4.4)", () => {
  it("reads the InnoDB minimum token size and stopword list it mirrors", () => {
    expect(INNODB_FULLTEXT_MIN_TOKEN_SIZE).toBe(3);
    expect(INNODB_FULLTEXT_STOPWORDS.has("the")).toBe(true);
    expect(isFulltextIndexedToken("engineer")).toBe(true);
    expect(isFulltextIndexedToken("sde")).toBe(true);
    expect(isFulltextIndexedToken("pm")).toBe(false);
    expect(isFulltextIndexedToken("sr")).toBe(false);
    expect(isFulltextIndexedToken("the")).toBe(false);
  });

  it("builds a boolean-mode MATCH query over every-word groups, compounds and reviewed synonyms", () => {
    expect(buildTitleFulltext("frontend developer")).toEqual({
      mode: "fulltext",
      booleanQuery: '+(frontend* "front end") +(developer* engineer* dev devops* "dev ops")',
      phraseQuery: '"frontend developer"',
    });
    expect(buildTitleFulltext("software engineer")).toEqual({
      mode: "fulltext",
      booleanQuery: '(+software* +(engineer* developer* dev devops* "dev ops")) (+(sde "software development engineer" "software engineer" swe))',
      phraseQuery: '"software engineer"',
    });
    expect(buildTitleFulltext("product manager")).toEqual({
      mode: "fulltext",
      booleanQuery: '(+product* +(manager* mgr)) (+"product manager")',
      phraseQuery: '"product manager"',
    });
  });

  it("issue #3397: short role words match the role word itself, never Development, Device or Designated", () => {
    expect(buildTitleFulltext("dev")).toEqual({
      mode: "fulltext",
      booleanQuery: '+(dev devops* "dev ops" developer* engineer*)',
      phraseQuery: '"dev"',
    });
    expect(buildTitleFulltext("developer")).toEqual({
      mode: "fulltext",
      booleanQuery: '+(developer* engineer* dev devops* "dev ops")',
      phraseQuery: '"developer"',
    });
    expect(buildTitleFulltext("design")).toEqual({
      mode: "fulltext",
      booleanQuery: '+(design designer*)',
      phraseQuery: '"design"',
    });
    // BUG-7438: intern and interns end where a word ends ("Internal", "International" are not interns).
    expect(buildTitleFulltext("intern")).toEqual({
      mode: "fulltext",
      booleanQuery: "+(intern interns internship*)",
      phraseQuery: '"intern"',
    });
    expect(buildTitleFulltext("internship")).toEqual({
      mode: "fulltext",
      booleanQuery: "+(internship* intern interns)",
      phraseQuery: '"internship"',
    });
    // BUG-7477: mechanic, office, care and bar end where a word ends (not Mechanical, Officer, Career, Barcelona).
    for (const [query, prefix] of [["mechanic", "mechanic*"], ["office", "office*"], ["care", "care*"], ["bar", "bar*"]] as const) {
      const plan = buildTitleFulltext(query);
      expect(plan.mode === "fulltext" ? plan.booleanQuery.split(/[\s()+]+/) : [], query).not.toContain(prefix);
    }
    expect(buildTitleFulltext("mechanic")).toEqual({ mode: "fulltext", booleanQuery: "+(mechanic mechanics*)", phraseQuery: '"mechanic"' });
    expect(buildTitleFulltext("office")).toEqual({ mode: "fulltext", booleanQuery: "+(office offices*)", phraseQuery: '"office"' });
    // BUG-7490: car, art, pet, law, fire, web and tax end where a word ends (not Care, Artificial, Petaling, Lawrence, Firefly, Webex, Taxonomy).
    for (const [query, prefix] of [["car", "car*"], ["art", "art*"], ["pet", "pet*"], ["law", "law*"], ["fire", "fire*"], ["web", "web*"], ["tax", "tax*"], ["swe", "swe*"]] as const) {
      const plan = buildTitleFulltext(query);
      expect(plan.mode === "fulltext" ? plan.booleanQuery.split(/[\s()+]+/) : [], query).not.toContain(prefix);
    }
    // SEARCH-swe-prefix-match (D-600000000001): "swe" is a software-engineer synonym read as its own word,
    // never the start of Swedish or Sweden.
    expect(buildTitleFulltext("swe")).toEqual({
      mode: "fulltext",
      booleanQuery: '+(swe sde "software development engineer" "software engineer")',
      phraseQuery: '"swe"',
    });
    expect(buildTitleFulltext("car")).toEqual({ mode: "fulltext", booleanQuery: "+(car cars*)", phraseQuery: '"car"' });
    expect(buildTitleFulltext("art")).toEqual({ mode: "fulltext", booleanQuery: "+(art arts* artist*)", phraseQuery: '"art"' });
    expect(buildTitleFulltext("pet")).toEqual({ mode: "fulltext", booleanQuery: "+(pet pets*)", phraseQuery: '"pet"' });
    expect(buildTitleFulltext("law")).toEqual({ mode: "fulltext", booleanQuery: "+(law lawyer*)", phraseQuery: '"law"' });
    expect(buildTitleFulltext("fire")).toEqual({ mode: "fulltext", booleanQuery: "+(fire firefighter*)", phraseQuery: '"fire"' });
    expect(buildTitleFulltext("web")).toEqual({ mode: "fulltext", booleanQuery: "+(web website*)", phraseQuery: '"web"' });
    expect(buildTitleFulltext("tax")).toEqual({ mode: "fulltext", booleanQuery: "+(tax taxation*)", phraseQuery: '"tax"' });
    expect(buildTitleFulltext("product design")).toEqual({
      mode: "fulltext",
      booleanQuery: '+product* +(design designer*)',
      phraseQuery: '"product design"',
    });
    // dev and design are whole words in the index: no "dev*" / "design*" prefix reaches Development, Device or Designated.
    for (const query of ["dev", "developer", "design"]) {
      const plan = buildTitleFulltext(query);
      if (plan.mode !== "fulltext") throw new Error("expected a full-text plan");
      expect(plan.booleanQuery, query).not.toMatch(/(?<![a-z])(dev|design)\*/);
    }
  });

  it("falls back to LIKE when a typed word is a stopword the full-text index drops", () => {
    for (const query of ["manager with people", "director for engineering", "head about data"]) {
      expect(titleQueryFallsBackToLike(query), query).toBe(true);
      expect(buildTitleFulltext(query), query).toEqual({ mode: "like" });
    }
  });

  it("falls back to LIKE for queries with a word shorter than the minimum token size", () => {
    for (const query of ["pm", "sr product manager", "ai engineer", "qa engineer", "sde 2", "ux designer", "hr manager", "ml", "ba"]) {
      expect(titleQueryFallsBackToLike(query), query).toBe(true);
      expect(buildTitleFulltext(query), query).toEqual({ mode: "like" });
    }
    expect(buildTitleFulltext("   ")).toEqual({ mode: "like" });
    expect(buildTitleFulltext("---")).toEqual({ mode: "like" });
  });

  it("never puts typed text into the boolean string as operators or quoting syntax", () => {
    for (const query of ["frontend developer", 'destroy "quoted" + - * ( ) ~ < > @', "C++ developer", "R&D analyst", "50%_engineer"]) {
      const plan = buildTitleFulltext(query);
      if (plan.mode !== "fulltext") continue;
      expect(plan.booleanQuery).not.toMatch(/[%@]/);
      for (const token of plan.booleanQuery.match(/[\w-]+/g) ?? []) {
        expect(token).toMatch(/^[a-z0-9]+$/);
      }
      // The only operators are the builder's own +, *, parentheses, quotes and spaces.
      expect(plan.booleanQuery.replace(/\+|\(|\)|"|\*/g, "").split(/\s+/).join(" ").trim()).toMatch(/^[a-z0-9 -]+$/);
    }
    expect(buildTitleFulltext('--- " " + ( ) -')).toEqual({ mode: "like" });
  });

  it("bounds the query like the tokenizer bounds the groups", () => {
    const plan = buildTitleFulltext(Array.from({ length: 30 }, (_, index) => `engineer${index}x`).join(" "));
    expect(plan.mode).toBe("fulltext");
    if (plan.mode === "fulltext") expect(plan.booleanQuery.match(/\+/g)).toHaveLength(8);
  });
});

describe("SEARCH-tech-skill-queries (D-775): technical skill terms use the bounded title-only LIKE reading", () => {
  it.each([
    "C++", "CPP", "cplusplus", "C#", "CSharp", ".NET", "DotNet", "ASP.NET", "ASPNet",
    "Node.js", "NodeJS", "Node JS", "Next.js", "NextJS", "Next JS", "React.js", "ReactJS",
    "React JS", "Vue.js", "VueJS", "Vue JS", "C++ developer", "C# developer", ".NET developer",
    "Node.js developer", "nodejs",
  ])("never plans a full-text query for %s", query => {
    expect(titleQueryFallsBackToLike(query)).toBe(true);
    expect(buildTitleFulltext(query)).toEqual({ mode: "like" });
  });

  it("never emits a bare c or net* term for any technical skill", () => {
    for (const query of ["C++", "C#", ".NET", "Node.js", "Next.js", "React.js", "Vue.js", "C++ developer", "C# developer", ".NET developer"]) {
      const plan = buildTitleFulltext(query);
      expect(plan.mode, query).toBe("like");
      if (plan.mode === "fulltext") {
        expect(plan.booleanQuery, query).not.toMatch(/(?<![a-z])net\*/);
        expect(plan.booleanQuery, query).not.toMatch(/\+\(?c(?:\s|\)|\*|$)/);
      }
    }
  });

  it("leaves plain role words and full-text titles unchanged", () => {
    expect(buildTitleFulltext("react developer")).toEqual({
      mode: "fulltext",
      booleanQuery: '+react* +(developer* engineer* dev devops* "dev ops")',
      phraseQuery: '"react developer"',
    });
    expect(buildTitleFulltext("node engineer").mode).toBe("fulltext");
  });
});

describe("JOBS-short-role-word-substring (D-961): short role queries keep the whole-word title fallback plan", () => {
  it.each(["hr", "it", "ai", "ui", "ux", "qa", "ml", "pm", "bi", "pr"])("%s falls back to LIKE with its reviewed term groups", query => {
    expect(buildTitleFulltext(query)).toEqual({ mode: "like" });
    const plans = buildTitleFallbackTerms(query);
    expect(plans).toHaveLength(1);
    expect(plans[0]!.map(group => group.typed)).toEqual([[query]]);
  });

  it("reads it as information technology in the fallback plan and leaves full-text queries with no fallback plan", () => {
    expect(buildTitleFallbackTerms("it")[0]?.[0]?.alternatives).toEqual(expect.arrayContaining(["it", "information technology"]));
    expect(buildTitleFallbackTerms("quality assurance engineer")).toEqual([]);
    expect(buildTitleFulltext("quality assurance engineer").mode).toBe("fulltext");
  });
});
