import { z } from "zod";
import { getDomain } from "tldts";
import type { DiscoveredCompanyRef } from "../../shared/discoveredJobs";
import { careerJob, careerLinkSchema, type CareerBoard } from "./careerJson";
import { plainTextSnippet } from "./plainText";

const careerMetadataLink = z.string().max(2_000).url().refine(value => {
  const url = new URL(value);
  return (url.protocol === "https:" || url.protocol === "http:") && !url.username && !url.password && !url.port;
});
const organizationSchema = z.object({ name: z.string().max(300).optional(), sameAs: careerMetadataLink.optional(), url: careerMetadataLink.optional() });
const addressSchema = z.object({ addressLocality: z.string().optional(), addressRegion: z.string().optional(), addressCountry: z.string().optional() });
const placeSchema = z.object({ address: addressSchema.optional() });
const postingSchema = z.object({
  "@type": z.union([z.literal("JobPosting"), z.array(z.string()).refine(types => types.includes("JobPosting"))]),
  title: z.string().min(1).max(300), url: z.string().max(2_000), description: z.string().optional(),
  datePosted: z.string().optional(), validThrough: z.string().optional(),
  hiringOrganization: organizationSchema, jobLocationType: z.string().optional(),
  jobLocation: z.union([placeSchema, z.array(placeSchema)]).optional(),
});
const jsonSchema = z.json();
type JsonValue = z.infer<typeof jsonSchema>;

export function pageLinks(html: string, pageUrl: string): string[] {
  const links: string[] = [];
  for (const match of Array.from(html.matchAll(/<a\b[^>]{0,4000}?\bhref\s*=\s*["']([^"']{1,2000})["'][^>]*>/gi))) {
    try {
      const url = new URL(match[1].replace(/&amp;/g, "&"), pageUrl);
      if (careerLinkSchema.safeParse(url.href).success) links.push(url.href);
    } catch { /* A malformed provider link is not a destination. */ }
  }
  return Array.from(new Set(links)).slice(0, 500);
}
export function pageName(html: string): string | undefined {
  const title = /<title\b[^>]*>([^<]{1,500})<\/title>/i.exec(html)?.[1];
  if (!title) return undefined;
  return plainTextSnippet(title, 300).replace(/^(?:Careers|Jobs|Open positions|Current openings)(?:\s+(?:at|with|for))?\s*[-|:]?\s*/i, "")
    .replace(/\s*[-|:]?\s*(?:Careers|Jobs|Job openings|Current openings)$/i, "").trim() || undefined;
}
export function parseCareerPage(html: string, pageUrl: string, nowMs: number, company?: DiscoveredCompanyRef): CareerBoard {
  const jobs: CareerBoard["jobs"] = [];
  const seen = new Set<string>();
  let name: string | undefined;
  let website: string | undefined;
  let nodes = 0;
  function visit(value: JsonValue, depth: number): void {
    if (++nodes > 20_000 || depth > 25) throw new Error("career_data_over_cap");
    if (Array.isArray(value)) { value.forEach(item => visit(item, depth + 1)); return; }
    if (!value || typeof value !== "object") return;
    const type = value["@type"];
    if (type === "Organization") {
      const organization = organizationSchema.safeParse(value);
      if (organization.success) { name ??= organization.data.name; website ??= organization.data.sameAs ?? organization.data.url; }
    }
    if (type === "JobPosting" || (Array.isArray(type) && type.includes("JobPosting"))) {
      const posting = postingSchema.parse(value);
      if (company) {
        const organization = posting.hiringOrganization;
        const website = organization.sameAs ?? organization.url;
        const domain = website ? getDomain(new URL(website).hostname) : null;
        const key = (name: string) => name.toLowerCase().replace(/[^a-z0-9]/g, "");
        if (domain !== getDomain(company.domain) && key(organization.name ?? "") !== key(company.name)) return;
      }
      if (posting.validThrough) {
        const until = Date.parse(posting.validThrough);
        if (!Number.isFinite(until)) throw new Error("invalid_career_date");
        if (until < nowMs) return;
      }
      const url = careerLinkSchema.parse(new URL(posting.url, pageUrl).href);
      const places = posting.jobLocation ? Array.isArray(posting.jobLocation) ? posting.jobLocation : [posting.jobLocation] : [];
      if (!seen.has(url)) {
        jobs.push(careerJob({ id: url, title: posting.title, url, mode: posting.jobLocationType === "TELECOMMUTE" ? "remote" : undefined,
          locations: places.map(place => [place.address?.addressLocality, place.address?.addressRegion, place.address?.addressCountry].filter(Boolean).join(", ")).filter(Boolean),
          description: posting.description, date: posting.datePosted,
        }));
        seen.add(url);
      }
      name ??= posting.hiringOrganization.name;
      website ??= posting.hiringOrganization.sameAs ?? posting.hiringOrganization.url;
      return;
    }
    for (const child of Object.values(value)) visit(child, depth + 1);
  }
  for (const script of Array.from(html.matchAll(/<script\b([^>]{0,2000})>([\s\S]*?)<\/script\b[^>]*>/gi))) {
    if (!/\btype\s*=\s*["']application\/ld\+json["']/i.test(script[1])) continue;
    visit(jsonSchema.parse(JSON.parse(script[2])), 0);
  }
  return { name: name ?? pageName(html), website, jobs };
}
