// WALL-job-marker (D-568): a catalog job with a live referrer post shows one plain sentence and its
// "Ask for a referral" goes through that post (D-220 first look, D-517 rules). The job is matched to the
// post by its posting link. Text only: no badge, no rank, no sort change (D-176, D-006).
import { z } from "zod";
import { OPPORTUNITY_TTL_MS, isOpportunityExpired } from "./companyOpportunities";
import { sameJobApplyUrl } from "./jobLinkHosts";

/** The exact sentence a marked job row shows. Plain text only; never a badge or claim of an outcome. */
export const WALL_JOB_MARKER_TEXT = "A verified employee refers for this role";

/** The most posting links one batch marker read accepts. */
export const WALL_JOB_MARKER_MAX_URLS = 40;

/** The fields of a post the marker needs (a public post row or a live-post projection). */
export type WallJobMarkerPost = {
  id: number;
  targetRoleUrl: string | null;
  isActive?: boolean;
  expiresAt?: string | Date | null;
  createdAt?: string | Date | null;
};

/** One job's marker: the live post its posting link matched. The client never sends this id back as trust. */
export const wallJobMarkerSchema = z.object({ opportunityId: z.number().int().positive() }).strict();
export type WallJobMarker = z.infer<typeof wallJobMarkerSchema>;

/** One matched input link and its live post id. */
export const wallJobMarkerEntrySchema = z
  .object({ url: z.string().min(1).max(2048), opportunityId: z.number().int().positive() })
  .strict();

/** GET /api/wall/job-markers response: every input link with a live post, matched by posting link. */
export const wallJobMarkersResponseSchema = z
  .object({ markers: z.array(wallJobMarkerEntrySchema).max(WALL_JOB_MARKER_MAX_URLS) })
  .strict();
export type WallJobMarkersResponse = z.infer<typeof wallJobMarkersResponseSchema>;

const timeOf = (value: string | Date | null | undefined): number | null => {
  if (value instanceof Date) return Number.isFinite(value.getTime()) ? value.getTime() : null;
  if (typeof value === "string") {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
};

/**
 * The post's own expiry: `expiresAt`, or `createdAt + 30 days` when a legacy row omits it (D-022, the
 * same fallback the wall route uses); null when neither is known, so a drifted row is never hidden by age.
 */
export function wallMarkerPostExpiresAt(post: WallJobMarkerPost): string | Date | null {
  if (post.expiresAt instanceof Date || typeof post.expiresAt === "string") return post.expiresAt;
  const created = timeOf(post.createdAt);
  return created === null ? null : new Date(created + OPPORTUNITY_TTL_MS);
}

/** Live = not closed and not past its 30-day window. A missing expiry is never a hidden post (D-022). */
export function isLiveWallMarkerPost(post: WallJobMarkerPost, nowMs: number): boolean {
  if (!post || typeof post.id !== "number") return false;
  if (post.isActive === false) return false;
  return !isOpportunityExpired(wallMarkerPostExpiresAt(post), nowMs);
}

/**
 * The live post whose posting link matches one job's apply link (canonical link or its Ashby/Lever
 * application form, shared/jobLinkHosts sameJobApplyUrl). When several referrers posted the same role the
 * newest live post is chosen (createdAt, then higher id) so the marker is deterministic.
 */
export function matchWallJobPost<T extends WallJobMarkerPost>(posts: readonly T[], applyUrl: string, nowMs: number): T | null {
  if (typeof applyUrl !== "string" || !applyUrl.trim()) return null;
  let best: T | null = null;
  let bestAt = -Infinity;
  for (const post of posts || []) {
    if (!post || typeof post.id !== "number" || !post.targetRoleUrl) continue;
    if (!isLiveWallMarkerPost(post, nowMs)) continue;
    if (!sameJobApplyUrl(post.targetRoleUrl, applyUrl)) continue;
    const at = timeOf(post.createdAt) ?? -Infinity;
    if (!best || at > bestAt || (at === bestAt && post.id > best.id)) {
      best = post;
      bestAt = at;
    }
  }
  return best;
}

/**
 * Batch markers for a list of posting links: each distinct valid input link with a live post, echoed
 * exactly as sent, in input order, capped at WALL_JOB_MARKER_MAX_URLS.
 */
export function wallJobMarkersFor(
  urls: readonly string[],
  posts: readonly WallJobMarkerPost[],
  nowMs: number,
): WallJobMarkersResponse["markers"] {
  const markers: WallJobMarkersResponse["markers"] = [];
  const seen = new Set<string>();
  for (const url of urls || []) {
    if (typeof url !== "string") continue;
    const value = url.trim();
    if (!value || value.length > 2048 || seen.has(value)) continue;
    seen.add(value);
    const post = matchWallJobPost(posts, value, nowMs);
    if (post) markers.push({ url: value, opportunityId: post.id });
    if (markers.length >= WALL_JOB_MARKER_MAX_URLS) break;
  }
  return markers;
}

/**
 * The post card's own ask link (D-022, D-517): "/ask?post=<id>&job=<link>". Opening it selects the post
 * so the request carries the post id (the poster's first look, or the poster alone when the post has
 * rules) and the composer reads that post's rules and the unchanged cost before any spend.
 */
export function wallJobAskHref(opportunityId: number, jobUrl: string): string {
  return `/ask?${new URLSearchParams({ post: String(opportunityId), job: jobUrl }).toString()}`;
}
