import { getDomain } from "tldts";
import { forbiddenJobHostEmployerToken, isForbiddenJobLinkHost } from "../shared/jobLinkHosts";
import { HOSTED_JOB_PLATFORMS as hostedJobPlatforms, reviewedEmployerFromTargetRoleUrl } from "../shared/referralUrl";
import { jobCatalogProviderSchema, type JobCatalogProvider } from "../shared/jobCatalog";
import { boardOf } from "./careersSiteDetect";

export type EmployerDomainResolution = {
  domain: string;
  evidence: "verified-job-source" | "direct-domain" | "reviewed-listing" | "legacy";
  companyName?: string;
};
export type EmployerResolutionOptions = { withEvidence: true };
export type EmployerDomainResolver = (url: string, options?: EmployerResolutionOptions) => Promise<string | EmployerDomainResolution | undefined>;
export type HostedJobBoardIdentity = { provider: JobCatalogProvider; boardToken: string };

/** The existing catalog's provider/token identity, without inferring a tenant from a custom domain. */
export function hostedJobBoardIdentityFromTargetUrl(targetRoleUrl: string): HostedJobBoardIdentity | undefined {
  try {
    const url = new URL(targetRoleUrl);
    if (!["https:", "http:"].includes(url.protocol) || url.username || url.password || url.port) return undefined;
    const rawPath = /^https?:\/\/[^/?#]+(\/[^?#]*)?/i.exec(targetRoleUrl)?.[1] ?? "/";
    // URL parsing erases traversal and backslashes; neither is board evidence. Preserve normal escaping in job IDs.
    if (rawPath.includes("\\") || rawPath.includes("//") || rawPath.split("/").some(segment => {
      const decoded = decodeURIComponent(segment);
      return decoded === "." || decoded === "..";
    })) return undefined;
    const pathTokenOf = (value: string | null | undefined) => value && /^[a-z0-9][a-z0-9.-]{0,119}$/i.test(value) ? value : null;
    const board = boardOf(url, url.href, pathTokenOf);
    if (!board?.slug) return undefined;
    const provider = jobCatalogProviderSchema.safeParse(board.provider);
    if (!provider.success) return undefined;
    if (provider.data !== "ashby" && provider.data !== "lever" && !/^[a-z0-9][a-z0-9-]{0,119}$/i.test(board.slug)) return undefined;
    if (url.pathname.startsWith("/embed/") && (url.searchParams.getAll("for").length !== 1 || /(?:^|&)for=[^&]*%/i.test(url.search.slice(1)))) return undefined;
    return { provider: provider.data, boardToken: board.slug };
  } catch {
    return undefined;
  }
}

const legalSuffixes = /\b(incorporated|inc|llc|ltd|limited|corp|corporation|company|co|plc|gmbh|pte|private)\b/gi;

function normalizedHost(value: string) { return value.trim().toLowerCase().replace(/^www\./, ""); }
function isHostOrSubdomain(hostname: string, domain: string) { return hostname === domain || hostname.endsWith(`.${domain}`); }

export function normalizedEmployerKey(value: string) {
  return value.toLowerCase().replace(/&/g, " and ").replace(legalSuffixes, " ").replace(/[^a-z0-9]/g, "").trim();
}

/**
 * A token copied from a job link and the token stored on a verified source name the same
 * board when they differ only in ASCII case. Ashby keeps org slugs lower-case in the source
 * row while the copied link keeps the org's display capitalisation, so
 * `jobs.ashbyhq.com/ElevenLabs/...` must reach the `elevenlabs` board row. The comparison
 * stays exact: only case is ignored, so no other token can match.
 */
export function boardTokenMatches(storedToken: string, urlToken: string) {
  return storedToken.trim().toLowerCase() === urlToken.trim().toLowerCase();
}

export function isHostedJobPlatform(hostname: string) {
  const host = normalizedHost(hostname);
  return hostedJobPlatforms.some(platform => isHostOrSubdomain(host, platform));
}

export function directEmployerDomainFromTargetUrl(targetRoleUrl: string): string | undefined {
  try {
    const url = new URL(targetRoleUrl);
    if (url.protocol !== "http:" && url.protocol !== "https:") return undefined;
    const hostname = normalizedHost(url.hostname);
    if (!hostname || hostname === "localhost" || isHostedJobPlatform(hostname)) return undefined;
    return getDomain(hostname, { allowPrivateDomains: false, detectIp: true }) || undefined;
  } catch {
    return undefined;
  }
}

export function verifiedEmployerDomainFromProtectedHostedListing(targetRoleUrl: string) {
  return reviewedEmployerFromTargetRoleUrl(targetRoleUrl)?.domain;
}

function cleanHandle(value: string | undefined) {
  const decoded = value ? decodeURIComponent(value).trim() : "";
  return decoded && /^[a-z0-9][a-z0-9._-]{1,100}$/i.test(decoded) ? decoded : undefined;
}

export function hostedEmployerCandidatesFromTargetUrl(targetRoleUrl: string) {
  try {
    const url = new URL(targetRoleUrl);
    const host = normalizedHost(url.hostname);
    const segments = url.pathname.split("/").filter(Boolean);
    const first = cleanHandle(segments[0]);
    const subdomain = host.split(".")[0];
    const candidates: string[] = [];

    if (isHostOrSubdomain(host, "lever.co") || isHostOrSubdomain(host, "greenhouse.io") || isHostOrSubdomain(host, "ashbyhq.com") || isHostOrSubdomain(host, "workable.com") || isHostOrSubdomain(host, "smartrecruiters.com") || isHostOrSubdomain(host, "jobvite.com") || isHostOrSubdomain(host, "recruitee.com") || isHostOrSubdomain(host, "breezy.hr")) {
      if (first) candidates.push(first);
    }
    if (["teamtailor.com", "bamboohr.com", "myworkdayjobs.com", "myworkdaysite.com", "keka.com", "darwinbox.in", "darwinbox.com", "zohorecruit.com", "zohorecruit.in", "zohorecruit.eu", "taleo.net", "freshteam.com"].some(platform => isHostOrSubdomain(host, platform) && host !== platform)) {
      if (subdomain && !["jobs", "www", "careers", "wd1", "wd3", "wd5"].includes(subdomain)) candidates.push(subdomain);
    }
    if (isHostOrSubdomain(host, "icims.com") && first && first !== "jobs") candidates.push(first);
    return Array.from(new Set(candidates.map(normalizedEmployerKey).filter(Boolean)));
  } catch {
    return [];
  }
}

function entityDecode(value: string) {
  return value.replace(/&amp;/gi, "&").replace(/&quot;/gi, '"').replace(/&#39;/g, "'").replace(/&nbsp;/gi, " ");
}

function valuesFromHtmlPattern(html: string, pattern: RegExp) {
  return Array.from(html.matchAll(pattern)).map(match => entityDecode(match[1] ?? "").replace(/\\u0026/g, "&").trim()).filter(value => value.length > 1 && value.length < 160);
}

function employerCandidatesFromPageTitle(title: string) {
  const atMatch = title.match(/\bat\s+([^|–-]{2,120})/i)?.[1];
  if (atMatch) return [atMatch];
  const parts = title.split(/[|–-]/).map(part => part.trim()).filter(Boolean);
  return parts.length >= 3 ? [parts[1]] : [];
}

type EmployerEvidence = { candidates: string[]; officialDomains: string[] };

function structuredHiringOrganizations(value: unknown, organizations: Array<Record<string, unknown>>) {
  if (Array.isArray(value)) {
    value.forEach(item => structuredHiringOrganizations(item, organizations));
    return;
  }
  if (!value || typeof value !== "object") return;
  const record = value as Record<string, unknown>;
  const hiringOrganization = record.hiringOrganization;
  if (hiringOrganization && typeof hiringOrganization === "object" && !Array.isArray(hiringOrganization)) organizations.push(hiringOrganization as Record<string, unknown>);
  Object.values(record).forEach(item => structuredHiringOrganizations(item, organizations));
}

function employerEvidenceFromStructuredData(html: string): EmployerEvidence {
  const organizations: Array<Record<string, unknown>> = [];
  const structuredScripts = Array.from(html.matchAll(/<script[^>]+type=["']application\/ld\+json[^"']*["'][^>]*>([\s\S]*?)<\/script>/gi))
    .map(match => entityDecode(match[1] ?? "").trim())
    .filter(raw => raw.length > 1 && raw.length <= 256_000);
  for (const raw of structuredScripts) {
    try { structuredHiringOrganizations(JSON.parse(raw), organizations); } catch { /* Ignore malformed third-party structured data. */ }
  }
  const candidates: string[] = [];
  const officialDomains: string[] = [];
  for (const organization of organizations) {
    const name = typeof organization.name === "string" ? organization.name : undefined;
    const candidate = name ? normalizedEmployerKey(name) : undefined;
    if (!candidate) continue;
    candidates.push(candidate);
    const urls = [organization.sameAs, organization.url].flatMap(value => Array.isArray(value) ? value : [value]);
    for (const officialUrl of urls) {
      if (typeof officialUrl !== "string") continue;
      const domain = directEmployerDomainFromTargetUrl(officialUrl);
      const domainKey = domain ? normalizedEmployerKey(domain.split(".")[0] ?? "") : undefined;
      if (domain && domainKey === candidate) officialDomains.push(domain);
    }
  }
  return { candidates: Array.from(new Set(candidates)), officialDomains: Array.from(new Set(officialDomains)) };
}

export function employerCandidatesFromJobPageHtml(html: string) {
  const structuredEvidence = employerEvidenceFromStructuredData(html);
  const candidates = [
    ...structuredEvidence.candidates,
    // LinkedIn guest pages link the hiring company's logo/name to
    // linkedin.com/company/<handle>. The handle usually matches the employer's
    // email domain (e.g. ethoslife -> ethoslife.com), so include it alongside
    // the display name (which may be a shortened brand like "Ethos").
    ...valuesFromHtmlPattern(html, /linkedin\.com\/company\/([a-zA-Z0-9][a-zA-Z0-9_-]+)/gi),
    ...valuesFromHtmlPattern(html, /"hiringOrganization"\s*:\s*\{[^}]*?"name"\s*:\s*"([^"\\]+(?:\\.[^"\\]*)*)"/gi),
    ...valuesFromHtmlPattern(html, /"(?:companyName|employerName|company_name)"\s*:\s*"([^"\\]+(?:\\.[^"\\]*)*)"/gi),
    ...valuesFromHtmlPattern(html, /class=["'][^"']*topcard__org-name-link[^"']*["'][^>]*>\s*([^<]{2,160})</gi),
    ...valuesFromHtmlPattern(html, /<title[^>]*>\s*([^<]{2,200})\s*<\/title>/gi).flatMap(employerCandidatesFromPageTitle),
    ...valuesFromHtmlPattern(html, /(?:data-test|data-testid)=["'][^"']*(?:company|employer)[^"']*["'][^>]*>\s*([^<]{2,160})</gi),
    ...valuesFromHtmlPattern(html, /<meta[^>]+(?:property|name)=["'](?:og:title|twitter:title)["'][^>]+content=["']([^"']+)["'][^>]*>/gi).flatMap(employerCandidatesFromPageTitle),
    ...valuesFromHtmlPattern(html, /<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["'](?:og:title|twitter:title)["'][^>]*>/gi).flatMap(employerCandidatesFromPageTitle),
  ];
  return Array.from(new Set(candidates.map(normalizedEmployerKey).filter(value => value.length > 1)));
}

export function officialEmployerDomainsFromJobPageHtml(html: string) {
  return employerEvidenceFromStructuredData(html).officialDomains;
}

export function verifiedRedirectEmployerDomain(targetRoleUrl: string, canonicalUrl: string) {
  const candidates = hostedEmployerCandidatesFromTargetUrl(targetRoleUrl);
  const domain = directEmployerDomainFromTargetUrl(canonicalUrl);
  return domain && verifiedEmployerDomainFromCandidates(candidates, [domain]) === domain ? domain : undefined;
}

/** One normalized employer handle from a forbidden host's own link text; a fetch is never made (JOBS-url-any). */
export function forbiddenHostEmployerCandidatesFromTargetUrl(targetRoleUrl: string) {
  const token = forbiddenJobHostEmployerToken(targetRoleUrl);
  const key = token ? normalizedEmployerKey(token) : "";
  return key ? [key] : [];
}

export function publicEmployerPageUrls(targetRoleUrl: string) {
  try {
    const url = new URL(targetRoleUrl);
    // A host we may not read is never fetched to "check" (D-452 (4), JOBS-url-any).
    if (isForbiddenJobLinkHost(normalizedHost(url.hostname))) return [];
    return [url.toString()];
  } catch {
    return [];
  }
}

export function verifiedEmployerDomainFromCandidates(candidates: string[], verifiedDomains: Array<string | null | undefined>) {
  const matches = new Set<string>();
  for (const domain of verifiedDomains) {
    if (!domain) continue;
    const normalized = normalizedHost(domain);
    const domainKey = normalizedEmployerKey(normalized.split(".")[0] ?? "");
    if (domainKey && candidates.includes(domainKey)) matches.add(normalized);
  }
  return matches.size === 1 ? Array.from(matches)[0] : undefined;
}
