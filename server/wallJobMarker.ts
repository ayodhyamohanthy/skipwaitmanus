// WALL-job-marker (D-568): the public batch marker read.
//
// GET /api/wall/job-markers?url=<posting link>&url=... answers which of the sent job posting links have
// a live verified-employee post (D-022/D-517). A catalog job row matches a post by its posting link
// (shared/wallJobMarker sameJobApplyUrl), so the company page, universal search and /jobs can show
// "A verified employee refers for this role" and route the ask through that post without trusting any
// client-sent id. Closed or expired posts never mark a job. Public, cached, read-only: no identity and
// no private field leaves here.
import type { Express, Request, Response as ExpressResponse } from "express";
import { and, desc, eq, isNotNull } from "drizzle-orm";
import { companyOpportunities } from "../drizzle/schema";
import {
  WALL_JOB_MARKER_MAX_URLS,
  wallJobMarkersFor,
  wallJobMarkersResponseSchema,
  type WallJobMarkerPost,
} from "../shared/wallJobMarker";
import { getDb } from "./db";
import { captureServerError } from "./sentry";

export type WallJobMarkerDeps = {
  /** Every active post that carries a posting link. Expiry is judged by the shared D-022 rule. */
  listMarkerPosts: () => Promise<readonly WallJobMarkerPost[]>;
  now?: () => number;
};

/** Active posts with a posting link, newest first; the shared rule decides which are live now. */
export async function listMarkerPostsFromDb(): Promise<WallJobMarkerPost[]> {
  const db = await getDb();
  if (!db) return [];
  return db
    .select({
      id: companyOpportunities.id,
      targetRoleUrl: companyOpportunities.targetRoleUrl,
      isActive: companyOpportunities.isActive,
      expiresAt: companyOpportunities.expiresAt,
      createdAt: companyOpportunities.createdAt,
    })
    .from(companyOpportunities)
    .where(and(eq(companyOpportunities.isActive, true), isNotNull(companyOpportunities.targetRoleUrl)))
    .orderBy(desc(companyOpportunities.createdAt), desc(companyOpportunities.id));
}

/** The posting links a request asks about: repeated or single `url`, trimmed, bounded and capped. */
export function readMarkerUrls(query: unknown): string[] {
  const raw = (query as { url?: unknown } | undefined)?.url;
  const list = Array.isArray(raw) ? raw : typeof raw === "string" ? [raw] : [];
  const urls: string[] = [];
  for (const item of list) {
    if (typeof item !== "string") continue;
    const value = item.trim();
    if (!value || value.length > 2048) continue;
    urls.push(value);
    if (urls.length >= WALL_JOB_MARKER_MAX_URLS) break;
  }
  return urls;
}

export function registerWallJobMarkerRoutes(app: Express, deps: WallJobMarkerDeps = { listMarkerPosts: listMarkerPostsFromDb }) {
  const now = deps.now ?? (() => Date.now());
  app.get("/api/wall/job-markers", async (req: Request, res: ExpressResponse) => {
    const urls = readMarkerUrls(req.query);
    res.set("Cache-Control", "public, max-age=30");
    if (!urls.length) return res.json({ markers: [] });
    try {
      const posts = await deps.listMarkerPosts();
      return res.json(wallJobMarkersResponseSchema.parse({ markers: wallJobMarkersFor(urls, posts, now()) }));
    } catch (error) {
      captureServerError(error instanceof Error ? error : new Error("wall job markers failed"), { area: "wall_job_marker" });
      return res.status(500).json({ error: "We could not load referral markers right now" });
    }
  });
}
