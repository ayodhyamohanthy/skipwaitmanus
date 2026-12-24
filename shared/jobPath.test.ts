import { describe, expect, it } from "vitest";
import {
  isCanonicalJobPathSegment, jobPath, jobPathSegment, jobTitleSlug, ownJobPageId, parseJobPathSegment, parseJobQueryId,
} from "./jobPath";

describe("job page path contract (D-545)", () => {
  it("builds /jobs/<id>-<slug> with the numeric catalog id first", () => {
    expect(jobPath({ id: 421, title: "Senior Software Engineer" })).toBe("/jobs/421-senior-software-engineer");
    expect(jobPathSegment({ id: 7, title: "  C++ / Rust Developer  " })).toBe("7-c-rust-developer");
    expect(jobPathSegment({ id: 9, title: "Développeuse Backend" })).toBe("9-developpeuse-backend");
  });

  it("keeps the id when a role is retitled, so only the slug changes", () => {
    const first = jobPath({ id: 88, title: "Data Analyst" });
    const retitled = jobPath({ id: 88, title: "Senior Data Analyst" });
    expect(first).toBe("/jobs/88-data-analyst");
    expect(retitled).toBe("/jobs/88-senior-data-analyst");
    expect(isCanonicalJobPathSegment("88-data-analyst", { id: 88, title: "Senior Data Analyst" })).toBe(false);
    expect(isCanonicalJobPathSegment("88-senior-data-analyst", { id: 88, title: "Senior Data Analyst" })).toBe(true);
  });

  it("bounds the slug and still yields a path for titles with no ASCII letters or digits", () => {
    expect(jobTitleSlug("A".repeat(200))).toHaveLength(80);
    expect(jobTitleSlug("工程师")).toBe("role");
    expect(jobPath({ id: 3, title: "!!!" })).toBe("/jobs/3-role");
  });

  it("reads a stale, missing or canonical slug and rejects non-catalog segments", () => {
    expect(parseJobPathSegment("421-senior-software-engineer")).toEqual({ id: 421, slug: "senior-software-engineer" });
    expect(parseJobPathSegment("421-old-title")).toEqual({ id: 421, slug: "old-title" });
    expect(parseJobPathSegment("421")).toEqual({ id: 421, slug: null });
    expect(jobPathSegment({ id: 421, title: "Senior Software Engineer" })).toBe("421-senior-software-engineer");
    for (const value of ["", "0-role", "-5-role", "1.5-role", "abc-role", "1-", "1-Role", "1-role/extra", "01-role", "9007199254740992-role", "1-test.js"]) {
      expect(parseJobPathSegment(value), value).toBeNull();
    }
  });

  it("parses only a canonical positive id from the legacy job query", () => {
    expect(parseJobQueryId("421")).toBe(421);
    for (const value of [null, "", "0", "-3", "1.5", "abc", "01", " 421", "421 ", "9007199254740992"]) {
      expect(parseJobQueryId(value), String(value)).toBeNull();
    }
  });
});

describe("ownJobPageId (SEARCH-own-job-page-link, D-866)", () => {
  it("reads the catalog job id from a SkipWait job page URL", () => {
    expect(ownJobPageId("https://skipwait.me/jobs/491182-head-of-specialist-solutions-architecture-revenue-suite-billing")).toBe(491182);
    expect(ownJobPageId("https://skipwait.me/jobs/491182")).toBe(491182);
    expect(ownJobPageId("https://skipwait.me/jobs/491182-old-title")).toBe(491182);
    expect(ownJobPageId("https://www.skipwait.me/jobs/491182-head-of-specialist-solutions-architecture-revenue-suite-billing")).toBe(491182);
    expect(ownJobPageId("https://skipwait.me/jobs/491182?utm_source=x#top")).toBe(491182);
    expect(ownJobPageId("https://skipwait.me/jobs/491182/")).toBe(491182);
  });

  it("rejects other hosts, schemes, ports and paths", () => {
    for (const value of [
      "https://stripe.com/jobs/491182-head-of-specialist-solutions-architecture-revenue-suite-billing",
      "http://skipwait.me/jobs/491182",
      "https://skipwait.me:8443/jobs/491182",
      "https://user:pass@skipwait.me/jobs/491182",
      "https://skipwait.me/jobs",
      "https://skipwait.me/jobs/491182/extra",
      "https://skipwait.me/explore/stripe",
      "https://skipwait.me/jobs/0-role",
      "https://skipwait.me/jobs/abc-role",
      "https://skipwait.me/jobs?job=491182",
      "https://skipwait.me.evil.test/jobs/491182",
      "https://notskipwait.me/jobs/491182",
      "not a url",
      "",
    ]) expect(ownJobPageId(value), value).toBeNull();
  });
});
