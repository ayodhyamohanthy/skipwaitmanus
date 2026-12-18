import { describe, expect, it } from "vitest";
import {
  WALL_CAREERS_PICKS_PATH,
  WALL_MAX_OPEN_POSTS,
  wallCareersJobSchema,
  wallCareersPicksQuerySchema,
  wallCareersPicksResponseSchema,
  wallCareersPicksTickRequestSchema,
  wallCareersPicksTickResponseSchema,
  wallCareersPicksUntickResponseSchema,
  wallCareersPicksTickPath,
  wallCareersPicksUntickPath,
} from "./wallCareersPicks";

const iso = "2026-12-18T10:00:00.000Z";
const post = {
  id: 41,
  companyDomain: "acme.com",
  kind: "hiring_now" as const,
  roleTitle: "Senior Platform Engineer",
  targetRoleUrl: "https://boards.greenhouse.io/acme/jobs/101",
  location: "Bengaluru",
  compensation: null,
  walkInAt: null,
  walkInEndsAt: null,
  postedAt: iso,
  expiresAt: "2027-01-17T10:00:00.000Z",
  poster: { kind: "anonymous" as const },
};
const job = {
  id: 101,
  title: "Senior Platform Engineer",
  rawLocation: "Bengaluru",
  locations: ["Bengaluru"],
  workMode: "hybrid" as const,
  department: "Engineering",
  jobFunction: "Engineering",
  level: 6,
  applyUrl: post.targetRoleUrl,
  snippet: "Build reliable systems.",
  publishedAt: iso,
  picked: true,
  opportunityId: 41,
  postExpiresAt: "2027-01-17T10:00:00.000Z",
};

describe("wall career picks contracts (D-568)", () => {
  it("fixes the 25-post wall cap and exact route paths", () => {
    expect(WALL_MAX_OPEN_POSTS).toBe(25);
    expect(WALL_CAREERS_PICKS_PATH).toBe("/api/wall/careers-jobs");
    expect(wallCareersPicksTickPath(101)).toBe("/api/wall/careers-jobs/101/tick");
    expect(wallCareersPicksUntickPath(101)).toBe("/api/wall/careers-jobs/101/untick");
  });

  it("accepts a strict job and list response with search and location filters", () => {
    expect(wallCareersJobSchema.parse(job)).toEqual(job);
    const response = {
      company: { slug: "acme", name: "Acme", domain: "acme.com" },
      jobs: [job],
      totalOpenJobs: 3,
      openPostCount: 1,
      maxOpenPosts: 25,
      facets: { locations: { Bengaluru: 2, Remote: 1 } },
    } as const;
    expect(wallCareersPicksResponseSchema.parse(response)).toEqual(response);
    expect(wallCareersPicksQuerySchema.parse({ q: "platform", location: "Bengaluru" })).toEqual({ q: "platform", location: "Bengaluru" });
    expect(wallCareersPicksQuerySchema.parse({})).toEqual({ q: "", location: "" });
  });

  it("rejects caller-selected scope, out-of-range counts and unknown fields", () => {
    expect(wallCareersPicksQuerySchema.safeParse({ userId: 7 }).success).toBe(false);
    expect(wallCareersPicksQuerySchema.safeParse({ companyId: 7 }).success).toBe(false);
    expect(wallCareersPicksQuerySchema.safeParse({ q: "x".repeat(121) }).success).toBe(false);
    expect(wallCareersJobSchema.safeParse({ ...job, ownerId: 7 }).success).toBe(false);
    expect(wallCareersJobSchema.safeParse({ ...job, picked: false, opportunityId: null, postExpiresAt: null }).success).toBe(true);
    for (const bad of [
      { ...job, picked: false, opportunityId: 7, postExpiresAt: null },
      { ...job, picked: true, opportunityId: null, postExpiresAt: null },
      { ...job, picked: true, opportunityId: 7, postExpiresAt: null },
      { ...job, id: 0 },
      { ...job, level: 11 },
      { ...job, applyUrl: "http://example.com/job" },
    ]) expect(wallCareersJobSchema.safeParse(bad).success).toBe(false);
    expect(wallCareersPicksResponseSchema.safeParse({
      company: { slug: "acme", name: "Acme", domain: "acme.com" },
      jobs: [job], totalOpenJobs: 1, openPostCount: 1, maxOpenPosts: 24, facets: { locations: {} },
    }).success).toBe(false);
  });

  it("requires an explicit employer-policy answer on tick and keeps rules and first-name choice optional", () => {
    expect(wallCareersPicksTickRequestSchema.parse({ policyAnswer: "yes" })).toEqual({ policyAnswer: "yes" });
    expect(wallCareersPicksTickRequestSchema.parse({ policyAnswer: "unsure", showPosterFirstName: true })).toEqual({ policyAnswer: "unsure", showPosterFirstName: true });
    expect(wallCareersPicksTickRequestSchema.parse({
      policyAnswer: "yes",
      rules: [{ kind: "check", text: "Meet every must-have in the job post" }],
    }).rules).toHaveLength(1);
    for (const bad of [{}, { policyAnswer: "maybe" }, { policyAnswer: "no", ownerId: 5 }, { policyAnswer: "yes", rules: [{ kind: "check", text: "short" }] }]) {
      expect(wallCareersPicksTickRequestSchema.safeParse(bad).success).toBe(false);
    }
    expect(wallCareersPicksTickRequestSchema.safeParse({ policyAnswer: "no" }).success).toBe(true);
  });

  it("parses the tick and untick answers without exposing owner fields", () => {
    const ticked = { picked: true, created: true, reopened: false, opportunity: post, openPostCount: 1, maxOpenPosts: 25 } as const;
    expect(wallCareersPicksTickResponseSchema.parse(ticked)).toEqual(ticked);
    const unticked = { picked: false, closed: true, opportunityId: 41, openPostCount: 0, maxOpenPosts: 25 } as const;
    expect(wallCareersPicksUntickResponseSchema.parse(unticked)).toEqual(unticked);
    expect(wallCareersPicksTickResponseSchema.safeParse({ ...ticked, ownerId: 5 }).success).toBe(false);
    expect(wallCareersPicksTickResponseSchema.safeParse({ ...ticked, picked: false }).success).toBe(false);
    expect(wallCareersPicksUntickResponseSchema.safeParse({ ...unticked, picked: true }).success).toBe(false);
  });
});
