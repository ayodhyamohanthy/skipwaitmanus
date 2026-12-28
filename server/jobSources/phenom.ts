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
import { phenomHostAdmitted } from "./sourceAdmission";
import { parseGreenhouseLocation, type NormalizedCatalogJob, type FetchJobBoardResult } from "./greenhouse";
import { fitCatalogText } from "./catalogText";
import type { fetch as undiciFetch } from "undici";

/**
 * JOBS-phenom-paging (owner, 24 Dec 2026: "53 repeated posting id(s) across 277 postings"). The endpoint answers a
 * 500-row ask with 500 rows and clamps a 1,000-row ask to 500 (measured 24 Dec: Adobe's 277 and Mastercard's 476 come
 * back whole in one request, Cisco's 1,275 in three). At 100 a board is 3-13 requests, and those offset windows drift
 * between requests when the read carries no session: cookie-less reads repeated 53 of Adobe's 277 rows and 182 of
 * Cisco's 1,275, which is the whole of the refusal that prompted this. A board that clamps the size is normal, so the
 * loop advances by the rows a page actually carried, never by the size it asked for.
 */
export const PHENOM_PAGE_SIZE = 500;
/**
 * JOBS-phenom-snippet-clamp (owner, 25 Dec 2026): catalogJobs.snippet is VARCHAR(400) and MySQL refuses a longer value,
 * which fails the WHOLE multi-row insert - one posting in 278 left Adobe's board with 277 good postings publishing
 * nothing, and the row could not say why until the failure column existed. Measured 25 Dec 2026 on the three live
 * boards: Adobe 10 of 278 teasers over 400 (longest 414), Cisco 72 of 1,243 (464), Mastercard 18 of 473 (435). The
 * reader never hands a column a value the column cannot hold; only the catalog's short copy is cut, and the posting's
 * own page still shows the provider's full text (D-465).
 */
export const PHENOM_SNIPPET_MAX = 400;
/** 40 pages of 500 is 20,000 postings: above every phenom board measured on 23 Dec (Cisco's 1,304 is the largest). */
export const PHENOM_MAX_PAGES = 40;
/**
 * Drifting offsets can still skip rows, so a pass can come back short even at 500. Three passes converged on every
 * board measured on 24 Dec (Cisco 1,239 -> 1,239 -> 1,275 distinct against its own totalHits of 1,275; a fourth pass
 * added none), and three is a hard ceiling: the read is bounded at PHENOM_MAX_PASSES x PHENOM_MAX_PAGES requests and
 * refuses with both numbers rather than paging on a schedule.
 */
export const PHENOM_MAX_PASSES = 3;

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
      snippet: fitCatalogText(job.descriptionTeaser?.trim() ?? "", PHENOM_SNIPPET_MAX),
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
  // JOBS-terms-withdrawal (owner, 28 Dec 2026): the guard is asked here as well as at the caller, so a refused host
  // cannot reach /widgets through any path. Admission answers false for every host now that the class is withdrawn, and
  // it answers false for a refused host whatever a future list says.
  if (!phenomHostAdmitted(host)) return { ok: false, reason: "invalid_input" };
  const byId = new Map<string, NormalizedCatalogJob>();
  let bytes = 0;
  let total = 0;
  let rowsRead = 0;
  for (let pass = 0; pass < PHENOM_MAX_PASSES; pass += 1) {
    if (pass > 0 && byId.size >= total) break;
    let from = 0;
    let passRows = 0;
    for (let page = 0; page < PHENOM_MAX_PAGES; page += 1) {
      const result = await fetchGuardedPhenomWidgets(
        `https://${host}/widgets`,
        phenomWidgetsBody(from, PHENOM_PAGE_SIZE),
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
        return { ok: false, reason: "invalid_payload", detail: phenomPayloadDetail(error, result.payload, from) };
      }
      total = parsed.refineSearch.totalHits;
      // A page that repeats an id inside itself is a broken answer, not drift: drift repeats rows across pages.
      const pageIds = new Set(pageJobs.map((job) => job.externalId));
      if (pageIds.size !== pageJobs.length) {
        return { ok: false, reason: "invalid_payload", detail: `${pageJobs.length - pageIds.size} repeated posting id(s) inside one page of ${pageJobs.length} postings at from ${from}` };
      }
      // A row repeated across pages is drift in the board's ordering, not a lost opening: keep the first and read on.
      for (const job of pageJobs) if (!byId.has(job.externalId)) byId.set(job.externalId, job);
      // Advance by the rows the page carried, not the size asked for: a board that clamps its page is normal.
      from += pageJobs.length;
      passRows += pageJobs.length;
      rowsRead += pageJobs.length;
      if (passRows >= total || pageJobs.length === 0) break;
    }
  }
  // Array.from, not a spread: the server target is below es2015, where a Map iterator cannot be spread
  // (TS2802), and this is the form its neighbours already use.
  const jobs = Array.from(byId.values());
  // A read that stopped short of the board's own total is refused, never published as the whole board.
  if (jobs.length < total) {
    return { ok: false, reason: "budget_exhausted", detail: `read ${jobs.length} of the board's ${total} postings (${rowsRead} rows over ${PHENOM_MAX_PASSES} passes)` };
  }
  // These endpoints have no conditional-read contract: complete 200 results only, never a synthetic 304.
  return { ok: true, notModified: false, jobs, bytes, etag: null };
}
