// Phenom People career-site adapter (owner, 23 Dec 2026: "the phenom reader ... build it against those two as the
// test"). Reads the career site's own widget endpoint, POST https://<careers host>/widgets, with the same
// refineSearch body its own search page sends. No key, no session, no cookie: measured 23 Dec on the live sites.
//
// D-1126: a new interface starts NO until a scoped decision records its proof. That decision is
// docs/decisions/D-1126.md: the endpoint is public and keyless, its payload is the posting list the site already
// shows every visitor, it carries no candidate or personal data, pagination is complete (`from`/`size` against the
// payload's own `totalHits`), and three live boards answered when the decision was written: Adobe 275, Cisco 1,304,
// Mastercard 486.
import { z } from "zod";
import { fetchGuardedPhenomWidgets } from "./fetch";
import { parseGreenhouseLocation, type NormalizedCatalogJob, type FetchJobBoardResult } from "./greenhouse";
import type { fetch as undiciFetch } from "undici";

/** The site asks for 100 at a time and answers 100; the cap is a refusal, never a truncation. */
export const PHENOM_PAGE_SIZE = 100;
/** 40 pages is 4,000 postings: above every phenom board measured on 23 Dec (Cisco's 1,304 is the largest). */
export const PHENOM_MAX_PAGES = 40;

/** The token is the employer's own career-site host, exactly as its pages and its sitemap spell it. */
const hostTokenSchema = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i;

const jobSchema = z.object({
  jobId: z.string().min(1).max(120),
  title: z.string().min(1).max(400),
  cityState: z.string().max(300).nullable().optional(),
  city: z.string().max(200).nullable().optional(),
  country: z.string().max(200).nullable().optional(),
  category: z.string().max(200).nullable().optional(),
  type: z.string().max(120).nullable().optional(),
  postedDate: z.string().max(64).nullable().optional(),
  applyUrl: z.string().url().max(2_000),
  descriptionTeaser: z.string().max(4_000).nullable().optional(),
});
const pageSchema = z.object({
  refineSearch: z.object({
    totalHits: z.number().int().nonnegative(),
    data: z.object({ jobs: z.array(jobSchema) }).nullable().optional(),
  }),
});

/** The search body the site's own results page sends; only `from` and `size` move. */
export function phenomWidgetsBody(from: number, size: number): string {
  return JSON.stringify({
    lang: "en_us", deviceType: "desktop", country: "us", pageName: "search-results", ddoKey: "refineSearch",
    sortBy: "", subsearch: "", from, jobs: true, counts: false,
    all_fields: ["category", "country", "state", "city", "type"], size, clearAll: false, jdsource: "facets",
    isSliderEnable: false, pageId: "page12", siteType: "external", keywords: "", global: true,
    selected_fields: {}, locationData: {},
  });
}

/** The board root a person opens: the site host itself. */
export function phenomBoardUrl(host: string): string {
  return `https://${host}/`;
}

/**
 * What a payload that failed the schema actually was (JOBS-phenom-evidence, owner, 24 Dec 2026): the first issue with
 * the field it names, the envelope's own keys, and the counts it carried, so a challenge or an error document can be
 * told apart from a posting list with one bad field. Never includes posting text.
 */
export function phenomPayloadDetail(error: unknown, payload: unknown, from: number): string {
  const issue = error instanceof z.ZodError ? error.issues[0] : undefined;
  const where = issue
    ? `${issue.path.join(".") || "(root)"}: ${issue.message}`
    : error instanceof Error ? error.message : "the payload did not match the posting-list schema";
  const object = payload && typeof payload === "object" && !Array.isArray(payload) ? payload as Record<string, unknown> : null;
  const envelope = object ? Object.keys(object).slice(0, 8).join(", ") : Array.isArray(payload) ? "array" : typeof payload;
  const refine = object && object.refineSearch && typeof object.refineSearch === "object"
    ? object.refineSearch as { totalHits?: unknown; hits?: unknown; data?: { jobs?: unknown } | null }
    : null;
  const counts = refine
    ? ` totalHits ${String(refine.totalHits)} hits ${String(refine.hits)} jobs ${Array.isArray(refine.data?.jobs) ? refine.data.jobs.length : refine.data === null ? "null" : typeof refine.data}`
    : "";
  return `from ${from}: ${where}; envelope ${envelope}${counts}`;
}

export function parsePhenomJobs(payload: unknown): NormalizedCatalogJob[] {
  const page = pageSchema.parse(payload);
  const jobs = page.refineSearch.data?.jobs ?? [];
  return jobs.map((job) => {
    const joined = [job.cityState, job.country].filter((part): part is string => Boolean(part && part.trim())).join(", ");
    const rawLocation = joined || [job.city, job.country].filter((part): part is string => Boolean(part && part.trim())).join(", ") || null;
    const parsed = parseGreenhouseLocation(rawLocation);
    const remote = /\bremote\b/i.test(rawLocation ?? "") || /\bremote\b/i.test(job.title);
    const workMode = remote ? "remote" : parsed.workMode;
    const locations = parsed.locations.length ? parsed.locations : remote ? ["Remote"] : [];
    const posted = job.postedDate ? new Date(job.postedDate) : null;
    return {
      externalId: job.jobId,
      title: job.title,
      rawLocation,
      locations,
      workMode,
      department: job.category?.trim() || null,
      // The site's own apply target, never a constructed one: every phenom board measured answers with it.
      applyUrl: job.applyUrl,
      snippet: job.descriptionTeaser?.trim() ?? "",
      publishedAt: posted && !Number.isNaN(posted.getTime()) ? posted.toISOString() : null,
    } satisfies NormalizedCatalogJob;
  });
}

export async function fetchPhenomJobBoard(
  source: { provider: string; boardToken: string },
  opts: { fetchImpl?: typeof undiciFetch } = {},
): Promise<FetchJobBoardResult> {
  if (source.provider !== "phenom") return { ok: false, reason: "invalid_input" };
  if (!hostTokenSchema.test(source.boardToken)) return { ok: false, reason: "invalid_input" };
  const host = source.boardToken.toLowerCase();
  const jobs: NormalizedCatalogJob[] = [];
  let bytes = 0;
  let total = 0;
  for (let page = 0; page < PHENOM_MAX_PAGES; page += 1) {
    const result = await fetchGuardedPhenomWidgets(
      `https://${host}/widgets`,
      phenomWidgetsBody(page * PHENOM_PAGE_SIZE, PHENOM_PAGE_SIZE),
      { allowedHost: host, ...(opts.fetchImpl ? { fetchImpl: opts.fetchImpl } : {}) },
    );
    if (!result.ok) return result;
    if (result.notModified) return { ok: false, reason: "invalid_payload", detail: "the board answered 304 to a read that sends no validator" };
    bytes += result.bytes;
    let parsed: z.infer<typeof pageSchema>;
    let pageJobs: NormalizedCatalogJob[];
    try {
      parsed = pageSchema.parse(result.payload);
      pageJobs = parsePhenomJobs(result.payload);
    } catch (error) {
      // JOBS-phenom-evidence (owner, 24 Dec 2026): "invalid_payload" alone was all an admin got while the same board
      // answered a valid 277-posting list to every other client, so the refusal now names the field that failed and
      // the shape that arrived.
      return { ok: false, reason: "invalid_payload", detail: phenomPayloadDetail(error, result.payload, page * PHENOM_PAGE_SIZE) };
    }
    total = parsed.refineSearch.totalHits;
    jobs.push(...pageJobs);
    if (jobs.length >= total || pageJobs.length === 0) break;
  }
  // A read that stopped short of the board's own total is refused, never published as the whole board.
  if (jobs.length < total) return { ok: false, reason: "budget_exhausted", detail: `read ${jobs.length} of the board's ${total} postings within ${PHENOM_MAX_PAGES} pages` };
  // A board that repeats an id would silently hide a real opening behind another one.
  const distinct = new Set(jobs.map((job) => job.externalId)).size;
  if (distinct !== jobs.length) return { ok: false, reason: "invalid_payload", detail: `${jobs.length - distinct} repeated posting id(s) across ${jobs.length} postings` };
  // These endpoints have no conditional-read contract: complete 200 results only, never a synthetic 304.
  return { ok: true, notModified: false, jobs, bytes, etag: null };
}
