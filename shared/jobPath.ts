// SEARCH-job-pages-pages (D-545, D-503): the one path contract for a catalog job page.
// The numeric catalog id comes first, so a retitled role keeps its id and an old slug redirects
// to the current canonical path. Pure and shared by the Pages Function, sitemap builders and app.
import { z } from "zod";

export const JOB_PATH_PREFIX = "/jobs";
export const JOB_TITLE_SLUG_MAX = 80;

export type JobPathTarget = { id: number; title: string };

/** Lowercase ASCII slug from the posting's own title; never empty, never a URL separator. */
export function jobTitleSlug(title: string): string {
  const folded = title.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const slug = folded.replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, JOB_TITLE_SLUG_MAX).replace(/-+$/g, "");
  return slug || "role";
}

export function jobPathSegment(job: JobPathTarget): string {
  const id = jobPathTargetSchema.shape.id.parse(job.id);
  const title = jobPathTargetSchema.shape.title.parse(job.title);
  return `${id}-${jobTitleSlug(title)}`;
}

/** Canonical server-rendered path: `/jobs/<id>-<title-slug>`. */
export function jobPath(job: JobPathTarget): string {
  return `${JOB_PATH_PREFIX}/${jobPathSegment(job)}`;
}

export type ParsedJobPathSegment = { id: number; slug: string | null };

const SEGMENT = /^([1-9]\d{0,15})(?:-([a-z0-9]+(?:-[a-z0-9]+)*))?$/;
const ID = /^[1-9]\d{0,15}$/;

/** Parse the one path segment under /jobs: the id is authoritative; a stale or absent slug still resolves. */
export function parseJobPathSegment(value: string): ParsedJobPathSegment | null {
  if (typeof value !== "string") return null;
  const match = SEGMENT.exec(value);
  if (!match) return null;
  const id = Number(match[1]);
  if (!Number.isSafeInteger(id) || id <= 0) return null;
  return { id, slug: match[2] ?? null };
}

/** Hosts that serve SkipWait's own server-rendered job pages (D-866). */
const OWN_JOB_PAGE_HOSTS = new Set(["skipwait.me", "www.skipwait.me"]);

/**
 * SEARCH-own-job-page-link (D-866): the catalog job id when `value` is a SkipWait job page URL
 * (`https://skipwait.me/jobs/<id>-<slug>` or `https://www.skipwait.me/jobs/<id>`), else null.
 * Only the canonical https origin and the `/jobs/<segment>` path count; query strings and fragments
 * are ignored, and any other host, scheme, port or path is not a SkipWait job page.
 */
export function ownJobPageId(value: string): number | null {
  if (typeof value !== "string" || !value.trim()) return null;
  let url: URL;
  try { url = new URL(value.trim()); } catch { return null; }
  if (url.protocol !== "https:") return null;
  if (url.username || url.password || url.port) return null;
  if (!OWN_JOB_PAGE_HOSTS.has(url.hostname.toLowerCase())) return null;
  const segments = url.pathname.split("/").filter(Boolean);
  if (segments.length !== 2 || segments[0] !== JOB_PATH_PREFIX.slice(1)) return null;
  return parseJobPathSegment(segments[1])?.id ?? null;
}

/** Parse the legacy `/jobs?job=<id>` selection; only a canonical positive decimal id counts. */
export function parseJobQueryId(value: string | null): number | null {
  if (typeof value !== "string" || !ID.test(value)) return null;
  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

export function isCanonicalJobPathSegment(segment: string, job: JobPathTarget): boolean {
  return segment === jobPathSegment(job);
}

/** The minimal job record a redirect or path check needs; extra API fields are stripped. */
export const jobPathTargetSchema = z.object({
  id: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  title: z.string().min(1).max(300),
});

export const jobPathResponseSchema = z.object({ job: jobPathTargetSchema });
