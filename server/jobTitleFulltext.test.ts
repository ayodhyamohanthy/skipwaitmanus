import { describe, expect, it } from "vitest";
import {
  buildTitleFulltext, INNODB_FULLTEXT_MIN_TOKEN_SIZE, INNODB_FULLTEXT_STOPWORDS,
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
      booleanQuery: '(+software* +(engineer* developer* dev devops* "dev ops")) (+(sde "software development engineer" "software engineer"))',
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
