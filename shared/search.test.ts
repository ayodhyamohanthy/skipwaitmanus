// SEARCH-remote-in-place-query (D-813): the one search answer carries the additive remote-in-place split
// (`splitWorkMode: "remote"` and `splitLocation`) on the same strict schema every client parses.
import { describe, expect, it } from "vitest";
import { searchResponseSchema } from "./search";

const base = {
  kind: "job-title" as const,
  query: "remote in india",
  companies: [],
  discovered: [],
  jobLink: null,
  jobs: [],
  catalogState: "ok" as const,
};

describe("searchResponseSchema splitWorkMode and splitLocation (D-813)", () => {
  it("accepts the additive remote-in-place split and trims the place", () => {
    const parsed = searchResponseSchema.parse({ ...base, splitWorkMode: "remote", splitLocation: "  india  " });
    expect(parsed.splitWorkMode).toBe("remote");
    expect(parsed.splitLocation).toBe("india");
  });

  it("leaves both fields absent when no split was read", () => {
    const parsed = searchResponseSchema.parse(base);
    expect(parsed).not.toHaveProperty("splitWorkMode");
    expect(parsed).not.toHaveProperty("splitLocation");
  });

  it("accepts the remote, hybrid and onsite work modes and refuses any other", () => {
    for (const splitWorkMode of ["remote", "hybrid", "onsite"]) {
      expect(searchResponseSchema.safeParse({ ...base, splitWorkMode }).success, splitWorkMode).toBe(true);
    }
    for (const splitWorkMode of ["place", "REMOTE", ""]) {
      expect(searchResponseSchema.safeParse({ ...base, splitWorkMode, splitLocation: "india" }).success, splitWorkMode).toBe(false);
    }
  });

  it("refuses an empty, over-long or non-string place", () => {
    expect(searchResponseSchema.safeParse({ ...base, splitWorkMode: "remote", splitLocation: "" }).success).toBe(false);
    expect(searchResponseSchema.safeParse({ ...base, splitWorkMode: "remote", splitLocation: "   " }).success).toBe(false);
    expect(searchResponseSchema.safeParse({ ...base, splitWorkMode: "remote", splitLocation: "x".repeat(161) }).success).toBe(false);
    expect(searchResponseSchema.safeParse({ ...base, splitWorkMode: "remote", splitLocation: 42 }).success).toBe(false);
    expect(searchResponseSchema.safeParse({ ...base, splitWorkMode: "remote", splitLocation: "x".repeat(160) }).success).toBe(true);
  });

  it("stays strict and keeps the existing split refinements", () => {
    expect(searchResponseSchema.safeParse({ ...base, splitWorkMode: "remote", splitLocation: "india", extra: 1 }).success).toBe(false);
    expect(searchResponseSchema.safeParse({ ...base, splitPlaceOnly: true, splitQuery: "jobs" }).success).toBe(false);
    expect(searchResponseSchema.safeParse({ ...base, splitPlaceOnly: true, splitLocation: "bengaluru" }).success).toBe(true);
    expect(searchResponseSchema.safeParse({ ...base, total: 0, jobs: [{ id: 1, companySlug: "acme", companyName: "Acme", title: "Engineer", locations: ["India"], applyUrl: "https://acme.com/1", publishedAt: null, level: 5, referrerPresence: "none" }] }).success).toBe(false);
  });
});
