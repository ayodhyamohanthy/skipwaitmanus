// WALL-job-marker (D-568): pins the job marker contract and the posting-link matching rules. No network.
import { describe, expect, it } from "vitest";
import { parseOpportunityAskSearch } from "./companyOpportunities";
import {
  WALL_JOB_MARKER_MAX_URLS,
  WALL_JOB_MARKER_TEXT,
  isLiveWallMarkerPost,
  matchWallJobPost,
  wallJobAskHref,
  wallJobMarkerSchema,
  wallJobMarkersFor,
  wallJobMarkersResponseSchema,
} from "./wallJobMarker";

const NOW = Date.parse("2026-12-18T10:00:00.000Z");
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

const post = (over: Record<string, unknown> = {}) => ({
  id: 31,
  targetRoleUrl: "https://careers.example.com/jobs/platform-engineer",
  isActive: true,
  expiresAt: new Date(NOW + 5 * DAY),
  createdAt: new Date(NOW - DAY),
  ...over,
});

describe("the marker text", () => {
  it("is exactly the phrase D-568 gives, plain text only", () => {
    expect(WALL_JOB_MARKER_TEXT).toBe("A verified employee refers for this role");
  });
});

describe("isLiveWallMarkerPost", () => {
  it("is live while active and before its expiry", () => {
    expect(isLiveWallMarkerPost(post(), NOW)).toBe(true);
    expect(isLiveWallMarkerPost(post({ expiresAt: new Date(NOW + 1) }), NOW)).toBe(true);
  });

  it("is not live when closed, at the expiry instant or past it", () => {
    expect(isLiveWallMarkerPost(post({ isActive: false }), NOW)).toBe(false);
    expect(isLiveWallMarkerPost(post({ expiresAt: new Date(NOW) }), NOW)).toBe(false);
    expect(isLiveWallMarkerPost(post({ expiresAt: new Date(NOW - 1) }), NOW)).toBe(false);
  });

  it("D-022: a missing expiry on a legacy row falls back to createdAt + 30 days, never a guess", () => {
    expect(isLiveWallMarkerPost(post({ expiresAt: null, createdAt: new Date(NOW - 29 * DAY) }), NOW)).toBe(true);
    expect(isLiveWallMarkerPost(post({ expiresAt: null, createdAt: new Date(NOW - 31 * DAY) }), NOW)).toBe(false);
    expect(isLiveWallMarkerPost(post({ expiresAt: null, createdAt: null }), NOW)).toBe(true);
  });

  it("treats an unparsable expiry as unknown, not expired", () => {
    expect(isLiveWallMarkerPost(post({ expiresAt: "not-a-date" }), NOW)).toBe(true);
    expect(isLiveWallMarkerPost(post({ expiresAt: "2026-12-01T00:00:00.000Z" }), NOW)).toBe(false);
  });
});

describe("matchWallJobPost", () => {
  it("matches the post by its posting link, including www, trailing slash and host case", () => {
    const posts = [post({ targetRoleUrl: "https://www.Careers.Example.com/jobs/platform-engineer/" })];
    expect(matchWallJobPost(posts, "https://careers.example.com/jobs/platform-engineer", NOW)?.id).toBe(31);
    expect(matchWallJobPost([post()], "https://CAREERS.example.com/jobs/platform-engineer/#apply", NOW)?.id).toBe(31);
  });

  it("matches an Ashby or Lever posting page with its application form (sameJobApplyUrl)", () => {
    const ashby = post({ id: 32, targetRoleUrl: "https://jobs.ashbyhq.com/acme/abc-123" });
    expect(matchWallJobPost([ashby], "https://jobs.ashbyhq.com/acme/abc-123/application", NOW)?.id).toBe(32);
    const leverForm = post({ id: 33, targetRoleUrl: "https://jobs.lever.co/acme/abc-123/apply" });
    expect(matchWallJobPost([leverForm], "https://jobs.lever.co/acme/abc-123", NOW)?.id).toBe(33);
  });

  it("never matches another job, a walk-in without a posting link or a non-URL", () => {
    expect(matchWallJobPost([post()], "https://careers.example.com/jobs/other-role", NOW)).toBeNull();
    expect(matchWallJobPost([post({ targetRoleUrl: null })], "https://careers.example.com/jobs/platform-engineer", NOW)).toBeNull();
    expect(matchWallJobPost([post({ targetRoleUrl: "not a url" })], "https://careers.example.com/jobs/platform-engineer", NOW)).toBeNull();
    expect(matchWallJobPost([], "https://careers.example.com/jobs/platform-engineer", NOW)).toBeNull();
  });

  it("never matches a closed or expired post", () => {
    expect(matchWallJobPost([post({ isActive: false })], "https://careers.example.com/jobs/platform-engineer", NOW)).toBeNull();
    expect(matchWallJobPost([post({ expiresAt: new Date(NOW - DAY) })], "https://careers.example.com/jobs/platform-engineer", NOW)).toBeNull();
  });

  it("picks the newest live post when several referrers posted the same role, then the higher id", () => {
    const older = post({ id: 1, createdAt: new Date(NOW - 5 * DAY), expiresAt: new Date(NOW + DAY) });
    const newer = post({ id: 2, createdAt: new Date(NOW - DAY), expiresAt: new Date(NOW + DAY) });
    const closedNewest = post({ id: 3, isActive: false, createdAt: new Date(NOW), expiresAt: new Date(NOW + DAY) });
    expect(matchWallJobPost([older, closedNewest, newer], "https://careers.example.com/jobs/platform-engineer", NOW)?.id).toBe(2);
    const tieA = post({ id: 4, createdAt: new Date(NOW - DAY) });
    const tieB = post({ id: 5, createdAt: new Date(NOW - DAY) });
    expect(matchWallJobPost([tieA, tieB], "https://careers.example.com/jobs/platform-engineer", NOW)?.id).toBe(5);
  });
});

describe("wallJobMarkersFor", () => {
  it("echoes each matched input link once with its live post id, skipping unmatched and duplicate links", () => {
    const posts = [post()];
    const url = "https://careers.example.com/jobs/platform-engineer";
    expect(wallJobMarkersFor([url, "https://careers.example.com/jobs/other", url], posts, NOW)).toEqual([{ url, opportunityId: 31 }]);
  });

  it("drops empty and oversized links and never exceeds the batch cap", () => {
    const posts = [post()];
    expect(wallJobMarkersFor(["", "   ", `https://x.test/${"a".repeat(2048)}`], posts, NOW)).toEqual([]);
    const many = Array.from({ length: WALL_JOB_MARKER_MAX_URLS + 5 }, () => post());
    const urls = many.map((item, index) => `https://careers.example.com/jobs/${index}`);
    const markerPosts = urls.map((url, index) => post({ id: index + 1, targetRoleUrl: url }));
    expect(wallJobMarkersFor(urls, markerPosts, NOW)).toHaveLength(WALL_JOB_MARKER_MAX_URLS);
  });

  it("parses as the strict response contract", () => {
    const response = wallJobMarkersResponseSchema.parse({
      markers: wallJobMarkersFor(["https://careers.example.com/jobs/platform-engineer"], [post()], NOW),
    });
    expect(response.markers).toEqual([{ url: "https://careers.example.com/jobs/platform-engineer", opportunityId: 31 }]);
    expect(wallJobMarkerSchema.parse({ opportunityId: 31 })).toEqual({ opportunityId: 31 });
    expect(wallJobMarkersResponseSchema.safeParse({ markers: [{ url: "x", opportunityId: 31, extra: true }] }).success).toBe(false);
    expect(wallJobMarkersResponseSchema.safeParse({ markers: [{ url: "x", opportunityId: 0 }] }).success).toBe(false);
    expect(wallJobMarkersResponseSchema.safeParse({ markers: [], extra: 1 }).success).toBe(false);
  });
});

describe("wallJobAskHref", () => {
  it("is the post card's own ask link: /ask?post=<id>&job=<link>, read back by parseOpportunityAskSearch", () => {
    const url = "https://jobs.ashbyhq.com/acme/abc-123";
    const href = wallJobAskHref(31, url);
    expect(href).toBe(`/ask?post=31&job=${encodeURIComponent(url)}`);
    expect(parseOpportunityAskSearch(href.slice("/ask".length))).toEqual({ opportunityId: 31, jobUrl: url });
  });
});
