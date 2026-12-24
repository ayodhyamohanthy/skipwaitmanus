// WALL-job-marker (D-568): the public batch marker read. Live posts are matched to job posting links;
// closed and expired posts never mark a job. No database or network.
import express from "express";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import type { WallJobMarkerPost } from "../shared/wallJobMarker";
import { WALL_JOB_MARKER_MAX_URLS, wallJobMarkersResponseSchema } from "../shared/wallJobMarker";
import { readMarkerUrls, registerWallJobMarkerRoutes } from "./wallJobMarker";

vi.mock("./sentry", () => ({ captureServerError: vi.fn() }));

const NOW = Date.parse("2026-12-18T10:00:00.000Z");
const DAY = 86_400_000;
const JOB_URL = "https://careers.example.com/jobs/platform-engineer";
const OTHER_URL = "https://careers.example.com/jobs/other-role";

const post = (over: Partial<WallJobMarkerPost> & { id: number }): WallJobMarkerPost => ({
  targetRoleUrl: JOB_URL,
  isActive: true,
  expiresAt: new Date(NOW + 5 * DAY),
  createdAt: new Date(NOW - DAY),
  ...over,
});

function appWith(posts: readonly WallJobMarkerPost[], now = NOW, fail = false) {
  const app = express();
  const listMarkerPosts = vi.fn(async () => {
    if (fail) throw new Error("database unavailable");
    return posts;
  });
  registerWallJobMarkerRoutes(app, { listMarkerPosts, now: () => now });
  return { app, listMarkerPosts };
}

describe("readMarkerUrls", () => {
  it("reads one url or a repeated url list, trimmed, bounded and capped", () => {
    expect(readMarkerUrls({ url: ` ${JOB_URL} ` })).toEqual([JOB_URL]);
    expect(readMarkerUrls({ url: [JOB_URL, OTHER_URL] })).toEqual([JOB_URL, OTHER_URL]);
    expect(readMarkerUrls({})).toEqual([]);
    expect(readMarkerUrls({ url: [42, null, "", "   ", `https://x.test/${"a".repeat(2048)}`] })).toEqual([]);
    const many = Array.from({ length: WALL_JOB_MARKER_MAX_URLS + 3 }, (_, index) => `https://careers.example.com/jobs/${index}`);
    expect(readMarkerUrls({ url: many })).toHaveLength(WALL_JOB_MARKER_MAX_URLS);
  });
});

describe("GET /api/wall/job-markers", () => {
  it("answers an empty marker list without reading posts when no link was sent", async () => {
    const { app, listMarkerPosts } = appWith([post({ id: 31 })]);
    const res = await request(app).get("/api/wall/job-markers");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ markers: [] });
    expect(res.headers["cache-control"]).toBe("public, max-age=30");
    expect(listMarkerPosts).not.toHaveBeenCalled();
  });

  it("marks a job whose posting link matches a live post and omits unmatched or closed or expired ones", async () => {
    const { app } = appWith([
      post({ id: 31 }),
      post({ id: 32, targetRoleUrl: OTHER_URL, isActive: false }),
      post({ id: 33, targetRoleUrl: OTHER_URL, expiresAt: new Date(NOW - 1) }),
    ]);
    const res = await request(app).get("/api/wall/job-markers").query({ url: [JOB_URL, OTHER_URL] });
    expect(res.status).toBe(200);
    expect(wallJobMarkersResponseSchema.parse(res.body)).toEqual({ markers: [{ url: JOB_URL, opportunityId: 31 }] });
  });

  it("matches the job by canonical posting link and Ashby/Lever application form", async () => {
    const ashby = "https://jobs.ashbyhq.com/acme/abc-123/application";
    const { app } = appWith([post({ id: 34, targetRoleUrl: "https://www.careers.example.com/jobs/platform-engineer/" }), post({ id: 35, targetRoleUrl: "https://jobs.ashbyhq.com/acme/abc-123" })]);
    const res = await request(app).get("/api/wall/job-markers").query({ url: [`${JOB_URL}#apply`, ashby] });
    expect(res.status).toBe(200);
    expect(res.body.markers).toEqual([
      { url: `${JOB_URL}#apply`, opportunityId: 34 },
      { url: ashby, opportunityId: 35 },
    ]);
  });

  it("marks the newest live post when two referrers posted the same role", async () => {
    const { app } = appWith([
      post({ id: 10, createdAt: new Date(NOW - 4 * DAY) }),
      post({ id: 11, createdAt: new Date(NOW - DAY) }),
    ]);
    const res = await request(app).get("/api/wall/job-markers").query({ url: JOB_URL });
    expect(res.body.markers).toEqual([{ url: JOB_URL, opportunityId: 11 }]);
  });

  it("answers a store failure as 500 with a plain error, never a partial or invented marker", async () => {
    const { app } = appWith([], NOW, true);
    const res = await request(app).get("/api/wall/job-markers").query({ url: JOB_URL });
    expect(res.status).toBe(500);
    expect(res.body).toEqual({ error: "We could not load referral markers right now" });
  });

  it("ignores extra query parameters and never trusts a caller-supplied id", async () => {
    const { app } = appWith([post({ id: 31 })]);
    const res = await request(app).get("/api/wall/job-markers").query({ url: JOB_URL, opportunityId: "999", id: "999" });
    expect(res.body.markers).toEqual([{ url: JOB_URL, opportunityId: 31 }]);
  });
});
