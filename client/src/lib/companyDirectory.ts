// Company directory client boundary. The server owns the directory
// (GET /api/companies, /api/companies/:slug); every payload is parsed with
// the shared Zod contract here, and screens read it through React Query.
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { companyDetailResponseSchema, companyDirectoryResponseSchema, companySlugFromDomain, type CompanyDirectoryResponse, type PublicCompany } from "@shared/companies";
import { apiFetch } from "@/lib/apiFetch";
import { readApiJson } from "@/lib/apiResponse";
import { takePrefetchedExplore } from "@/lib/explorePrefetch";

export type { PublicCompany } from "@shared/companies";

export const COMPANY_DIRECTORY_ERROR = "We could not load companies. Check your connection and try again.";
export const COMPANY_ERROR = "We could not load this company. Check your connection and try again.";

/** The slug is not a listed company: render the app's 404, never retry. */
export class CompanyNotFoundError extends Error {}

export const companyDirectoryKeys = {
  all: ["company-directory"] as const,
  one: (slug: string) => ["company-directory", "company", slug] as const,
};

async function getJson(path: string, fallback: string, prefetched?: Promise<Response | null> | null): Promise<{ status: number; payload: Record<string, unknown> }> {
  let response: Response | null = prefetched ? await prefetched : null;
  if (!response) {
    // READ-DEADLINE: the directory read is bounded, so a server that never answers lands in the
    // caller's error branch with its Try again instead of leaving the company door on a skeleton
    // for good (client/src/lib/apiFetch.ts).
    try { response = await apiFetch(path, { credentials: "same-origin" }); } catch { throw new Error(fallback); }
  }
  if (response.status === 404) return { status: 404, payload: {} };
  const payload = await readApiJson<Record<string, unknown>>(response, fallback);
  if (!response.ok) throw new Error(typeof payload.error === "string" && payload.error ? payload.error : fallback);
  return { status: response.status, payload };
}

// PERF-explore-one-search (D-1232): one directory read per page load. The early answer is taken once, so a
// second caller (the page and the lazy Ask drawer) used to open a second /api/companies read; every caller
// in the same query client (or every direct caller) now shares the read in flight. The cache clears when the
// read settles, so a retry or an explicit invalidation still asks again.
const directoryReadsByClient = new WeakMap<object, Promise<CompanyDirectoryResponse>>();
let directoryRead: Promise<CompanyDirectoryResponse> | null = null;

export function fetchCompanyDirectory(context?: { client?: object }): Promise<CompanyDirectoryResponse> {
  const client = context?.client;
  const shared = client ? directoryReadsByClient.get(client) : directoryRead;
  if (shared) return shared;
  const read = (async () => {
    const { status, payload } = await getJson("/api/companies", COMPANY_DIRECTORY_ERROR, takePrefetchedExplore("companies"));
    const parsed = companyDirectoryResponseSchema.safeParse(payload);
    if (status === 404 || !parsed.success) throw new Error(COMPANY_DIRECTORY_ERROR);
    return parsed.data;
  })();
  if (client) {
    directoryReadsByClient.set(client, read);
    const clear = () => { if (directoryReadsByClient.get(client) === read) directoryReadsByClient.delete(client); };
    read.then(clear, clear);
  } else {
    directoryRead = read;
    const clear = () => { if (directoryRead === read) directoryRead = null; };
    read.then(clear, clear);
  }
  return read;
}

export async function fetchCompany(slug: string): Promise<PublicCompany> {
  const { status, payload } = await getJson(`/api/companies/${encodeURIComponent(slug)}`, COMPANY_ERROR);
  if (status === 404) throw new CompanyNotFoundError("This door doesn't lead anywhere");
  const parsed = companyDetailResponseSchema.safeParse(payload);
  if (!parsed.success) throw new Error(COMPANY_ERROR);
  return parsed.data.company;
}

/** One retry for a transient failure; a 404 is final. */
const retryTransient = (count: number, error: Error) => !(error instanceof CompanyNotFoundError) && count < 1;

export function useCompanyDirectory(options: { enabled?: boolean } = {}) {
  return useQuery({ queryKey: companyDirectoryKeys.all, queryFn: fetchCompanyDirectory, staleTime: 60_000, retry: retryTransient, enabled: options.enabled ?? true });
}

/** Public HTML is a placeholder only: the normal detail read still confirms or rejects it. */
function companyFromHtml(slug: string): PublicCompany | undefined {
  if (typeof document === "undefined") return undefined;
  const element = document.getElementById("skipwait-company-data");
  if (element?.tagName !== "SCRIPT" || element.getAttribute("type") !== "application/json" || !element.textContent) return undefined;
  try {
    const parsed = companyDetailResponseSchema.safeParse(JSON.parse(element.textContent));
    return parsed.success && parsed.data.company.slug === slug ? parsed.data.company : undefined;
  } catch { return undefined; }
}

/** One door. Prefer the cached directory, then matching public HTML, while the detail confirms it. */
export function useCompany(slug: string, options: { enabled?: boolean } = {}) {
  const client = useQueryClient();
  return useQuery({
    queryKey: companyDirectoryKeys.one(slug),
    queryFn: () => fetchCompany(slug),
    staleTime: 60_000,
    retry: retryTransient,
    enabled: options.enabled ?? true,
    placeholderData: () => client.getQueryData<CompanyDirectoryResponse>(companyDirectoryKeys.all)?.companies.find(company => company.slug === slug) ?? companyFromHtml(slug),
  });
}

/**
 * D-536: an opening-only company page's factual shape: its name is the posting domain
 * itself and every directory-only field is empty. Listed companies keep their own name
 * and directory facts (and a listed company with missing optional facts is not misread).
 */
export function isOpeningOnlyCompany(company: Pick<PublicCompany, "name" | "domains" | "industry" | "location" | "functions" | "blurb">): boolean {
  const domain = company.domains[0]?.trim().toLowerCase() ?? "";
  return domain !== "" && company.name.trim().toLowerCase() === domain
    && company.industry.trim() === "" && company.location.trim() === "" && company.functions.length === 0 && company.blurb.trim() === "";
}

export type OpeningCompanyPageLink = { href: string } | { unavailable: string };

/**
 * D-536: the real public company page for an employee-posted role's domain.
 * A listed company's slug always wins; a listed-slug collision means no page for
 * this domain (never another company's page), so callers explain instead of linking.
 */
export function openingCompanyPageLink(companies: readonly PublicCompany[] | undefined, domain: string): OpeningCompanyPageLink {
  const wanted = domain.trim().toLowerCase();
  const slug = companySlugFromDomain(wanted);
  if (!wanted || !slug) return { unavailable: "This role appears on the Opportunity Wall only." };
  const listed = companies?.find(company => company.domains.includes(wanted));
  if (listed) return { href: `/explore/${listed.slug}` };
  const collision = companies?.find(company => company.slug === slug);
  if (collision) return { unavailable: "Another company uses this page address, so this role appears on the Opportunity Wall only." };
  return { href: `/explore/${slug}` };
}

/** The listed company that owns a work-email or job domain, if any. */
export function findCompanyByDomain(companies: readonly PublicCompany[], domain: string): PublicCompany | undefined {
  const wanted = domain.trim().toLowerCase();
  return wanted ? companies.find(company => company.domains.includes(wanted)) : undefined;
}

/** A typed name that already has a door: the kit's prefix match, case-insensitive. */
export function findListedCompanyByName(companies: readonly PublicCompany[], typed: string, mode: "prefix" | "exact"): PublicCompany | undefined {
  const needle = typed.trim().toLowerCase();
  if (needle.length < 2) return undefined;
  return companies.find(company => (mode === "exact" ? company.name.toLowerCase() === needle : company.name.toLowerCase().startsWith(needle)));
}

const WORDS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen", "twenty"] as const;

/** Number words up to twenty, numerals after ("five", "21"). */
export function numberWord(value: number): string {
  const word = Number.isInteger(value) && value >= 0 ? WORDS[value] : undefined;
  return word ?? String(value);
}

/**
 * "Request a referral at A, B, and C." from the live directory (D-176, D-180):
 * availability is backend routing, so the copy names where a seeker can ask and
 * never claims that an employee there is open to referrals.
 */
export function exploreDescription(companies: readonly PublicCompany[]): string | undefined {
  if (companies.length === 0) return undefined;
  return `Request a referral at ${new Intl.ListFormat("en-US", { type: "conjunction" }).format(companies.map(company => company.name))}.`;
}
