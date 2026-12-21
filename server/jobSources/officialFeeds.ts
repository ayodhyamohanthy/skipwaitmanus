// JOBS-sources-official-feeds (D-609, D-524, packet docs/plans/JOBS-engine.md §3.17): official public-sector
// job feeds. Every job is listed under the employing employer the feed names as its company. The D-452 (4)
// review of December 19 2026 cleared Sweden's JobTech JobSearch API (its API host answers no robots.txt, the
// API is the documented public one and its data is CC0); USAJOBS, India's National Career Service and EU EURES
// stay denied before any provider I/O (sourceAdmission.ts, D-524). A read uses the jobs guard: one allowlisted
// host, no redirects, the timeout and byte cap, one request a second, and no partial list ever returned.
import { z } from "zod";
import type { fetch as undiciFetch } from "undici";
import { fetchGuardedJson } from "./fetch";
import type { FetchJobBoardResult, NormalizedCatalogJob } from "./greenhouse";

/** The official feeds D-452 (4) has cleared so far, as the review of December 19 2026 found. */
export const OFFICIAL_FEED_PROVIDERS = ["jobtech"] as const;
export type OfficialFeedProvider = (typeof OFFICIAL_FEED_PROVIDERS)[number];

export const JOBTECH_API_HOST = "jobsearch.api.jobtechdev.se";
export const JOBTECH_SEARCH_URL = `https://${JOBTECH_API_HOST}/search`;
/** The API's largest page and the most pages one read takes: past this, the list is not yet complete. */
export const JOBTECH_PAGE_SIZE = 100;
export const JOBTECH_MAX_PAGES = 5;
/** The least gap between two reads of the API, which asks for at most one request a second. */
export const JOBTECH_REQUEST_GAP_MS = 1000;

/** An employer's name as the feed names it: one line, 2-120 characters. */
export const jobTechEmployerSchema = z.string().trim().min(2).max(120)
  .refine(value => !/[\u0000-\u001f]/.test(value), "Use the employer's name");

/** The API's employer= filter is a text search; compare the employer it names with the requested one. */
const employerKey = (value: string): string => value.normalize("NFC").replace(/\s+/g, " ").trim().toLowerCase();

const jobTechLabelSchema = z.object({ label: z.string().nullable().optional() }).passthrough();
/** One JobSearch hit: the fields the catalog reads; every other field the API sends is left unread. */
export const jobTechHitSchema = z.object({
  id: z.string().min(1).max(190),
  headline: z.string().min(1),
  webpage_url: z.string().url(),
  employer: z.object({
    name: z.string().nullable().optional(),
    organization_number: z.string().nullable().optional(),
  }).nullable().optional(),
  workplace_address: z.object({
    city: z.string().nullable().optional(),
    municipality: z.string().nullable().optional(),
    region: z.string().nullable().optional(),
    country: z.string().nullable().optional(),
  }).nullable().optional(),
  publication_date: z.string().nullable().optional(),
  description: z.object({ text: z.string().nullable().optional() }).nullable().optional(),
  working_hours_type: jobTechLabelSchema.nullable().optional(),
  scope_of_work: z.object({ min: z.number().nullable().optional(), max: z.number().nullable().optional() }).nullable().optional(),
  removed: z.boolean().optional(),
}).passthrough();
export type JobTechHit = z.infer<typeof jobTechHitSchema>;

/** One page of the JobSearch API: its total, and no more hits than the API's own largest page. */
export const jobTechPageSchema = z.object({
  total: z.object({ value: z.number().int().min(0) }),
  hits: z.array(jobTechHitSchema).max(JOBTECH_PAGE_SIZE),
});

/** The hit's own place: city (or municipality), region and country, one line, never guessed. */
function jobTechPlaces(address: NonNullable<JobTechHit["workplace_address"]>): string[] {
  const one = (value: string | null | undefined) => (value ?? "").replace(/\s+/g, " ").trim();
  const places = [one(address.city) || one(address.municipality), one(address.region), one(address.country)].filter(Boolean);
  return places.length > 0 ? [places.join(", ").slice(0, 300)] : [];
}

/** One hit as a catalog job, or null when it names no employer (the company it is listed under). */
export function jobTechCatalogJob(hit: JobTechHit): NormalizedCatalogJob | null {
  const employer = (hit.employer?.name ?? "").replace(/\s+/g, " ").trim();
  if (!employer) return null;
  const locations = hit.workplace_address ? jobTechPlaces(hit.workplace_address) : [];
  const posted = hit.publication_date ? new Date(hit.publication_date) : null;
  return {
    externalId: hit.id,
    title: hit.headline.replace(/\s+/g, " ").trim(),
    rawLocation: locations[0] ?? null,
    locations,
    workMode: "unknown",
    department: null,
    applyUrl: hit.webpage_url,
    snippet: (hit.description?.text ?? "").replace(/\s+/g, " ").trim().slice(0, 400),
    publishedAt: posted && !Number.isNaN(posted.getTime()) ? posted.toISOString() : null,
  };
}

let lastJobTechRequestAt = 0;
/** Tests start from a clean pacing state. */
export function resetJobTechPacing(): void {
  lastJobTechRequestAt = 0;
}
const pause = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));
/** Keeps the API's one-second gap between two requests, as the JobTech API asks a client to. */
export async function waitJobTechGap(now: () => number = Date.now, sleep: (ms: number) => Promise<void> = pause): Promise<void> {
  const at = now();
  const elapsed = at - lastJobTechRequestAt;
  if (lastJobTechRequestAt > 0 && elapsed >= 0 && elapsed < JOBTECH_REQUEST_GAP_MS) await sleep(JOBTECH_REQUEST_GAP_MS - elapsed);
  lastJobTechRequestAt = at;
}

/**
 * One employer's open jobs from Sweden's JobTech JobSearch API, every page read in order until the list is
 * complete. The API's employer= filter is a text search, so only hits naming exactly this employer (ignoring
 * case and repeated spaces) are returned: a fuzzy match such as "Hänvisning till Arbetsförmedlingen" or
 * "Kriminalvården" must not be written under the requested company. A read that cannot finish (a page that
 * fails, or more pages than one read takes) returns no jobs at all, so a partial list never replaces a good
 * one; a hit that names no employer is dropped.
 */
export async function fetchJobTechJobs(
  employer: string,
  opts: { fetchImpl?: typeof undiciFetch; now?: () => number; sleep?: (ms: number) => Promise<void> } = {},
): Promise<FetchJobBoardResult> {
  const name = jobTechEmployerSchema.safeParse(employer);
  if (!name.success) return { ok: false, reason: "invalid_input" };
  const requestedEmployer = employerKey(name.data);
  const jobs: NormalizedCatalogJob[] = [];
  let bytes = 0;
  for (let page = 0; page < JOBTECH_MAX_PAGES; page += 1) {
    const url = new URL(JOBTECH_SEARCH_URL);
    url.searchParams.set("employer", name.data);
    url.searchParams.set("limit", String(JOBTECH_PAGE_SIZE));
    url.searchParams.set("offset", String(page * JOBTECH_PAGE_SIZE));
    await waitJobTechGap(opts.now, opts.sleep);
    const res = await fetchGuardedJson(url.toString(), { allowedHost: JOBTECH_API_HOST, fetchImpl: opts.fetchImpl });
    if (!res.ok) return res;
    bytes += res.bytes;
    const parsed = jobTechPageSchema.safeParse(res.payload);
    if (!parsed.success) return { ok: false, reason: "invalid_payload" };
    for (const hit of parsed.data.hits) {
      if (hit.removed === true) continue;
      if (employerKey(hit.employer?.name ?? "") !== requestedEmployer) continue;
      const job = jobTechCatalogJob(hit);
      if (job) jobs.push(job);
    }
    const read = (page + 1) * JOBTECH_PAGE_SIZE;
    if (parsed.data.hits.length < JOBTECH_PAGE_SIZE || read >= parsed.data.total.value) {
      return { ok: true, notModified: false, jobs, bytes, etag: null };
    }
  }
  // More pages than one read takes: the list is not complete, so nothing is returned.
  return { ok: false, reason: "over_cap" };
}
