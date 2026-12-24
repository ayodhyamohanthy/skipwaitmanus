// SEARCH-careers-site-detect (D-431, D-432) step 3: where a company's careers page links no board we can
// read, read the schema.org JobPosting data on its own job pages, as Google for Jobs does
// (developers.google.com/search/docs/appearance/structured-data/job-posting). Only pages on the company's
// official domain, only where its robots.txt allows (server/jobSources/careerRead.ts), one page at a time
// under the shared per-host pacing, at most JOB_PAGES_MAX pages. A list that cannot be read in full is
// never shown as the full list: more pages than the cap, a refused page or a failed page yields no jobs.
import { z } from "zod";
import { getDomain } from "tldts";
import type { DiscoveredCompanyRef } from "../shared/discoveredJobs";
import type { BoardIo } from "./discoveredJobBoards";
import type { NormalizedCatalogJob } from "./jobSources/greenhouse";
import { careerJob, careerLinkSchema } from "./jobSources/careerJson";
import { catalogEmploymentTypeFromSource, catalogSalaryFields, type CatalogEmploymentType, type CatalogSalaryFields } from "./jobSources/greenhouse";
import { permittedCareerRead } from "./jobSources/careerRead";
import { isJobPageUrl, isOfficialUrl } from "./careersSiteDetect";

/** Job pages read for one company; a site listing more is linked, never partly listed. */
export const JOB_PAGES_MAX = 30;

export type JsonLdHarvest =
  | { status: "complete"; jobs: NormalizedCatalogJob[]; pages: number }
  | { status: "too_many"; pages: number }
  | { status: "none" }
  | { status: "incomplete"; reason: string };

/** Individual job pages on the official domain, once each, without fragments. */
export function jobPageCandidates(urls: string[], domain: string): string[] {
  const pages = new Set<string>();
  for (const raw of urls) {
    try {
      const url = new URL(raw);
      url.hash = "";
      if (isOfficialUrl(url.href, domain) && isJobPageUrl(url.href)) pages.add(url.href);
    } catch { /* not a page */ }
  }
  return Array.from(pages);
}

const text = z.string().max(20_000);
// JOBS-careers-page-per-org (D-1127, 24 Dec 2026): a posting description is not a title. Deel's pages run past
// 20,000 characters on a handful of roles, and the shared 20k cap made zod reject the whole block, which threw that
// page away and (by the harvest's own rule) refused the whole board. The long form is kept in full; nothing is
// truncated, and every other field keeps the tight cap.
const longText = z.string().max(200_000);
const link = z.string().max(2_000);
const organizationSchema = z.object({ name: text.optional(), sameAs: z.union([link, z.array(link)]).optional(), url: link.optional() });
const placeSchema = z.object({ address: z.union([z.string().max(500), z.object({ addressLocality: text.optional(), addressRegion: text.optional(), addressCountry: z.union([text, z.object({ name: text.optional() })]).optional() })]).optional() });
const postingSchema = z.object({
  title: z.string().trim().min(1).max(300), url: link.optional(), description: longText.optional(), datePosted: z.string().max(40).optional(),
  validThrough: z.string().max(40).optional(), hiringOrganization: z.union([organizationSchema, z.string().max(300)]).optional(),
  jobLocationType: z.union([z.string().max(40), z.array(z.string().max(40))]).optional(), // D-1127: a remote posting can name a place for every country it hires in. 50 was a sample-size guess, and a
  // Deel role listing 60 countries threw the whole posting away. 250 is still a cap, not an invitation.
  jobLocation: z.union([placeSchema, z.array(placeSchema).max(250)]).optional(),
  employmentType: z.unknown().optional(),
  baseSalary: z.unknown().optional(),
});
const jsonSchema = z.json();
type JsonValue = z.infer<typeof jsonSchema>;
const nameKey = (value: string) => value.normalize("NFKD").toLowerCase().replace(/[^a-z0-9]/g, "");

/** Whether a posting's hiring organisation is the company: its own domain or its own name (or unnamed, on its own page). */
function hiresForCompany(organization: z.infer<typeof postingSchema>["hiringOrganization"], company: DiscoveredCompanyRef): boolean {
  if (!organization) return true;
  if (typeof organization === "string") return nameKey(organization) === nameKey(company.name);
  const sites = [organization.url, ...(Array.isArray(organization.sameAs) ? organization.sameAs : [organization.sameAs])].filter((site): site is string => Boolean(site));
  const official = getDomain(company.domain, { allowPrivateDomains: true });
  for (const site of sites) {
    try { if (getDomain(new URL(site).hostname, { allowPrivateDomains: true }) === official) return true; } catch { /* not a site */ }
  }
  return organization.name !== undefined && nameKey(organization.name) !== "" && nameKey(organization.name) === nameKey(company.name);
}

const placeText = (place: z.infer<typeof placeSchema>): string => {
  const address = place.address;
  if (!address) return "";
  if (typeof address === "string") return address.trim();
  const country = typeof address.addressCountry === "object" ? address.addressCountry.name : address.addressCountry;
  return [address.addressLocality, address.addressRegion, country].map(part => part?.trim()).filter(Boolean).join(", ");
};

// JOBS-search-scale (section 4.4): only the posting's own structured JobPosting fields are read. A posting
// without them, or with a shape the schema.org vocabulary does not define, leaves them null (never guessed).
const baseSalaryAmountSchema = z.object({
  value: z.union([
    z.number(),
    z.object({
      value: z.number().optional(), minValue: z.number().optional(), maxValue: z.number().optional(),
      unitText: z.string().max(20).optional(),
    }).passthrough(),
  ]).optional(),
  minValue: z.number().optional(), maxValue: z.number().optional(), unitText: z.string().max(20).optional(),
  currency: z.string().max(8).optional(),
}).passthrough();

function jsonLdEmploymentType(value: unknown): CatalogEmploymentType | undefined {
  for (const item of Array.isArray(value) ? value : [value]) {
    if (typeof item !== "string") continue;
    const mapped = catalogEmploymentTypeFromSource(item);
    if (mapped) return mapped;
  }
  return undefined;
}

function jsonLdSalary(value: unknown): CatalogSalaryFields | undefined {
  for (const item of Array.isArray(value) ? value : [value]) {
    const parsed = baseSalaryAmountSchema.safeParse(item);
    if (!parsed.success) continue;
    const { value: amount, minValue, maxValue, unitText, currency } = parsed.data;
    const nested = typeof amount === "number" ? undefined : amount;
    const fields = catalogSalaryFields({
      min: nested?.minValue ?? nested?.value ?? minValue ?? (typeof amount === "number" ? amount : undefined),
      max: nested?.maxValue ?? nested?.value ?? maxValue ?? (typeof amount === "number" ? amount : undefined),
      currency,
      period: nested?.unitText ?? unitText,
    });
    if (fields.salaryMin !== null || fields.salaryMax !== null) return fields;
  }
  return undefined;
}

/** The company's open JobPostings on one of its own job pages; throws on malformed JSON-LD. */
export function parseJobPage(html: string, pageUrl: string, nowMs: number, company: DiscoveredCompanyRef): NormalizedCatalogJob[] {
  const jobs: NormalizedCatalogJob[] = [];
  let nodes = 0;
  const visit = (value: JsonValue, depth: number): void => {
    if (++nodes > 20_000 || depth > 25) throw new Error("job_page_over_cap");
    if (Array.isArray(value)) { value.forEach(item => visit(item, depth + 1)); return; }
    if (!value || typeof value !== "object") return;
    const type = value["@type"];
    if (type === "JobPosting" || (Array.isArray(type) && type.includes("JobPosting"))) {
      const posting = postingSchema.parse(value);
      if (!hiresForCompany(posting.hiringOrganization, company)) return;
      if (posting.validThrough) {
        const until = Date.parse(posting.validThrough);
        if (Number.isFinite(until) && until < nowMs) return;
      }
      const url = careerLinkSchema.safeParse(posting.url ? new URL(posting.url, pageUrl).href : pageUrl);
      const places = posting.jobLocation ? (Array.isArray(posting.jobLocation) ? posting.jobLocation : [posting.jobLocation]) : [];
      // D-1127: the first place is the posting's headline location. Without it a board that names places only in
      // jobLocation publishes every job as "Not specified" (server/db.ts:2823 reads rawLocation).
      const placeTexts = Array.from(new Set(places.map(placeText).filter(Boolean)));
      const modes = Array.isArray(posting.jobLocationType) ? posting.jobLocationType : [posting.jobLocationType ?? ""];
      const employmentType = jsonLdEmploymentType(posting.employmentType);
      const salary = jsonLdSalary(posting.baseSalary);
      jobs.push(careerJob({
        id: jobs.length ? `${pageUrl}#${jobs.length + 1}` : pageUrl, title: posting.title, url: url.success ? url.data : pageUrl,
        locations: placeTexts, location: placeTexts[0] ?? null, mode: modes.includes("TELECOMMUTE") ? "remote" : null,
        description: posting.description, date: posting.datePosted,
        ...(employmentType ? { employmentType } : {}),
        ...(salary ? { salary: { min: salary.salaryMin, max: salary.salaryMax, currency: salary.salaryCurrency, period: salary.salaryPeriod } } : {}),
      }));
      return;
    }
    for (const child of Object.values(value)) visit(child, depth + 1);
  };
  for (const script of Array.from(html.matchAll(/<script\b([^>]{0,2000})>([\s\S]*?)<\/script\b[^>]*>/gi))) {
    if (!/\btype\s*=\s*["']application\/ld\+json["']/i.test(script[1])) continue;
    const parsed = JSON.parse(script[2]);
    // D-1127: a block that is not an object or an array (a bare null or a scalar) cannot hold a posting, so it is
    // skipped rather than throwing the page away. Deel has pages with exactly that as a second block, and one bad
    // block used to discard the whole page - and with it, by the harvest's rule, the whole board. Malformed JSON
    // still throws: that is a page we cannot read honestly.
    if (parsed === null || typeof parsed !== "object") continue;
    visit(jsonSchema.parse(parsed), 0);
  }
  return jobs;
}

export type JsonLdOptions = {
  nowMs: number;
  deadlineAt: number;
  max?: number;
  /**
   * JOBS-careers-page-per-org (D-1127): the caller has already established that every page is a job page on the
   * board's own host, as a per-org sitemap does, so the /jobs/-shaped path filter is skipped. Off by default, so
   * every existing caller keeps the filter that stops a sitemap's blog pages being read as postings.
   */
  pagesAreJobPages?: boolean;
};

/** Every job page read in full, or no list at all. */
export async function readJsonLdJobs(io: BoardIo, pages: string[], company: DiscoveredCompanyRef, opts: JsonLdOptions): Promise<JsonLdHarvest> {
  const targets = opts.pagesAreJobPages ? Array.from(new Set(pages)) : jobPageCandidates(pages, company.domain);
  if (!targets.length) return { status: "none" };
  if (targets.length > (opts.max ?? JOB_PAGES_MAX)) return { status: "too_many", pages: targets.length };
  const jobs = new Map<string, NormalizedCatalogJob>();
  for (const url of targets) {
    if (Date.now() >= opts.deadlineAt) return { status: "incomplete", reason: "deadline" };
    let page;
    try { page = await permittedCareerRead(io, url, "text"); } catch { return { status: "incomplete", reason: "busy" }; }
    if (!page.ok) {
      // A closed job's page is gone; anything else means the list cannot be read in full.
      if (page.reason === "http_error" && (page.status === 404 || page.status === 410)) continue;
      return { status: "incomplete", reason: page.reason === "refused_host" ? "robots" : page.reason };
    }
    if (!("text" in page)) return { status: "incomplete", reason: "invalid_page" };
    try {
      for (const job of parseJobPage(page.text, url, opts.nowMs, company)) if (!jobs.has(job.applyUrl)) jobs.set(job.applyUrl, job);
    } catch { return { status: "incomplete", reason: "invalid_page" }; }
  }
  return { status: "complete", jobs: Array.from(jobs.values()), pages: targets.length };
}
