// SCORECARD-ask-unlisted (owner, 21 Dec 2026: "run the same worldwide search the Explore field runs, and
// when it returns a verified official domain, set discoveredCompany from it and send"). The ask composer
// cannot derive a company from a pasted link on its own: a job-board URL carries the board's host, and the
// server refuses a name/domain pair it cannot verify against the company's official site
// (server/discoveredCompanyAdd.ts). What it can do is ask the same worldwide search the Explore box asks
// (GET /api/search) for the name the link implies, and accept only a candidate the search already
// verified. This module is that pure step: what to ask, and which answer may be trusted.
import { completeTargetRoleUrl, HOSTED_JOB_PLATFORMS, isValidTargetRoleUrl } from "@shared/referralUrl";
import type { DiscoveredCompanyRequest } from "@shared/companies";

const GENERIC = new Set(["jobs", "job", "careers", "career", "view", "apply", "positions", "position", "openings", "opening", "detail", "details", "en", "us", "in", "www", "about", "company", "companies"]);

const hostOf = (value: string): string | null => {
  try { return new URL(completeTargetRoleUrl(value).trim()).hostname.toLowerCase().replace(/^www\./, ""); } catch { return null; }
};

/**
 * ASK-own-job-page-link: SkipWait's own host is never an employer. A link to our job page names a
 * catalog posting, and the employer behind it is read from the catalog (server: D-866), never from
 * the address bar - the directory even holds skipwait.me as a company of its own.
 */
const OWN_SITE_HOSTS = ["skipwait.me"];
const isOwnSiteHost = (host: string): boolean => OWN_SITE_HOSTS.some(own => host === own || host.endsWith(`.${own}`));

const onJobBoard = (host: string) => HOSTED_JOB_PLATFORMS.some(domain => host === domain || host.endsWith(`.${domain}`));

/**
 * The company name a pasted link implies, as a search query. A job-board link carries the employer as a
 * path segment (jobs.smartrecruiters.com/swiggy/6000..., boards.greenhouse.io/wipro/jobs/42); the company's
 * own careers site carries it in the host (careers.swiggy.in, swiggy.com). Null when the link says nothing
 * usable, so the caller keeps the honest copy instead of searching for a guess.
 */
export function companyQueryFromLink(url: string): string | null {
  if (!isValidTargetRoleUrl(url)) return null;
  const host = hostOf(url);
  if (!host) return null;
  // ASK-own-job-page-link: "skipwait" is not the employer of a posting on our own job page.
  if (isOwnSiteHost(host)) return null;
  if (onJobBoard(host)) {
    let segments: string[];
    try { segments = new URL(completeTargetRoleUrl(url).trim()).pathname.split("/").map(segment => decodeURIComponent(segment)).filter(Boolean); } catch { return null; }
    const named = segments.find(segment => /^[a-z][a-z0-9-]{1,40}$/i.test(segment) && !GENERIC.has(segment.toLowerCase()) && !/^\d+$/.test(segment));
    return named ? named.replace(/[-_]+/g, " ").trim() : null;
  }
  const labels = host.split(".").filter(label => !["www", "careers", "jobs", "job", "apply", "talent", "hire", "recruiting", "work"].includes(label));
  const label = labels.length > 1 ? labels[labels.length - 2] : labels[0];
  return label && label.length > 1 ? label.replace(/[-_]+/g, " ") : null;
}

const normalize = (value: string) => value.toLowerCase().replace(/[^a-z0-9]+/g, "");

/**
 * The one candidate worth sending: a worldwide result whose verified name matches what the link implied and
 * whose verified official domain is not the job board itself. Anything else is left alone, because the send
 * would be refused and the person would hit a second dead end.
 */
export function pickVerifiedDiscovered(
  query: string | null,
  discovered: ReadonlyArray<Pick<DiscoveredCompanyRequest, "name" | "domain">> | undefined,
  linkUrl?: string,
): DiscoveredCompanyRequest | null {
  if (!query || !discovered?.length) return null;
  const wanted = normalize(query);
  if (!wanted) return null;
  // BUG-ask-link-wrong-company (21 Dec 2026): a link on the company's own site must agree with the
  // candidate's verified domain. Without this, a link on careers.acme.example asked for "acme", the search
  // offered a different verified company whose name also starts with acme (acmetreni.it), the composer took
  // it as this request's company, and the pasted link then failed the "is this link from that company"
  // check - so Send silently did nothing. A job-board host says nothing about the employer, so its links
  // keep the name-only rule below.
  const host = linkUrl ? hostOf(linkUrl) : null;
  const ownSite = host && !onJobBoard(host) ? host : null;
  for (const candidate of discovered) {
    if (!candidate.name?.trim() || !candidate.domain?.trim()) continue;
    // The candidate's verified domain is never a job board: a board's address says nothing about the
    // employer, and the send would be refused. A candidate whose domain IS the link's own host is the
    // most certain match there is (a link on swiggy.com/careers for Swiggy), so it is accepted rather
    // than skipped - the reviewer caught this being skipped by mistake in the first cut.
    const domain = candidate.domain.toLowerCase().replace(/^www\./, "");
    if (onJobBoard(domain)) continue;
    // ASK-own-job-page-link: our own site is never the employer behind a link.
    if (isOwnSiteHost(domain)) continue;
    if (ownSite && !(ownSite === domain || ownSite.endsWith(`.${domain}`) || domain.endsWith(`.${ownSite}`))) continue;
    const name = normalize(candidate.name);
    if (name === wanted || name.startsWith(wanted) || wanted.startsWith(name)) return { name: candidate.name.trim(), domain };
  }
  return null;
}
