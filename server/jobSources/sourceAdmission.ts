// D-524 (Dec 16 2026): every new job source interface starts NO until a scoped
// decision records its exact-interface proof (terms for indexed fields versus
// summaries, robots and redirects, public/keyless scope, D-424 (3) employer
// chain, complete pagination and hourly viability). This registry is the single
// runtime source of truth: an unadmitted provider is denied BEFORE any provider
// I/O — no robots.txt read, no page, no feed, no retry.
//
// Existing supported providers and conditional own-domain JobPosting reads stay
// unchanged (D-524 (5)); the 17 D-524 disposition groups join only after a new
// scoped decision admits them and updates this file in the same change.
//
// The D-452 (4) review of 19 Dec 2026 cleared Sweden's JobTech JobSearch API
// only (JOBS-engine.md section 3.17; D-609). That one admitted feed sits beside
// the 17 NO groups, and the public_sector_feeds group still carries every other
// public-sector source as not cleared.

export type SourceAdmissionStatus = "admitted" | "permanent_no" | "not_cleared";

export type SourceAdmission = {
  /** Provider key (lowercase, also matched from URL host detection). */
  id: string;
  status: SourceAdmissionStatus;
  /** Scoped reason from the D-524 disposition table; required for every NO. */
  reason?: string;
  /** Governing decision for this disposition. */
  decision: string;
};

/** Supported providers before D-524: read under the existing switches and proofs. */
export const EXISTING_SUPPORTED_SOURCES = [
  "greenhouse",
  "ashby",
  "lever",
  "workable",
  "personio",
  "teamtailor",
  "recruitee",
  "schema",
] as const;
export type ExistingSupportedSource = typeof EXISTING_SUPPORTED_SOURCES[number];

/** The 17 D-524 source groups: every one NO (PERMANENT NO or NOT CLEARED) as of 2026-12-16. */
export const D524_DISPOSITIONS: readonly SourceAdmission[] = [
  { id: "icims", status: "permanent_no", decision: "D-524", reason: "api.icims.com wildcard robots refusal and scoped Website scraping restriction; employer-career feed NOT CLEARED (terms, public route, employer chain)" },
  { id: "oracle_taleo", status: "permanent_no", decision: "D-524", reason: "internal-use Oracle Recruiting Cloud CE resources; Taleo RSS/public routes NOT CLEARED (terms, robots, employer proof, ten-job RSS parity)" },
  { id: "successfactors", status: "permanent_no", decision: "D-524", reason: "checked career5.successfactors.eu career paths under wildcard refusal; other tenants NOT CLEARED; SAP marketing terms exclude cloud solutions" },
  { id: "jobvite", status: "permanent_no", decision: "D-524", reason: "exact capitalized /API/, /Careers/, /Jobs/ paths on api.jobvite.com; other customer feeds NOT CLEARED" },
  { id: "jazzhr", status: "permanent_no", decision: "D-524", reason: "authenticated Resumator API in keyless scope; advertised XML feeds NOT CLEARED" },
  { id: "breezy", status: "permanent_no", decision: "D-524", reason: "terms §5(ix) forbid access other than publicly supported interfaces and /json is not documented (D-452 (4) review, D-609); publicly supported feed NOT CLEARED" },
  { id: "pinpoint", status: "not_cleared", decision: "D-524", reason: "keyless /postings.json is documented, but no governing terms are published (acceptable-use and sales agreements are robots-disallowed), so description display, employer chain and refresh limit remain unproved (D-452 (4) review, D-609)" },
  { id: "comeet", status: "not_cleared", decision: "D-524", reason: "public company token differs from secret Recruiting credentials; dedicated partner feed needs entitlement, employer-selected publication, applicable terms, robots/redirects and employer proof" },
  { id: "freshteam", status: "permanent_no", decision: "D-524", reason: "OAuth API in keyless scope; public careers/embed route NOT CLEARED" },
  { id: "zoho_recruit", status: "not_cleared", decision: "D-524", reason: "sanctioned requested-feed route is employer opt-in only and last-30-days/four-hour fails complete/hourly parity; search-index carveout and field reuse unproved" },
  { id: "darwinbox", status: "not_cleared", decision: "D-524", reason: "public grant/keyless interface, same-origin robots and employer mapping missing" },
  { id: "keka", status: "permanent_no", decision: "D-524", reason: "authenticated /api/v1/hire/jobs including non-public records; public careers/embed route NOT CLEARED" },
  { id: "eightfold", status: "permanent_no", decision: "D-524", reason: "secret-authorized core positions API; public careers route NOT CLEARED" },
  { id: "phenom", status: "not_cleared", decision: "D-524", reason: "customer platform outside the scoped marketing Website restriction; keyless feed, tenant reuse terms and employer chain unproved" },
  { id: "avature", status: "not_cleared", decision: "D-524", reason: "exact robots/TLS access, documented public feed, applicable terms and employer proof unproved; TLS failure is not a ban" },
  { id: "public_sector_feeds", status: "not_cleared", decision: "D-524", reason: "per-feed proof: Sweden's JobTech JobSearch API cleared separately (D-452 (4) review, D-609); UK catalogue discontinued, France route disallowed, NYC terms keyless/agency proof missing, USAJOBS refusals stand, India's NCS has no permitted feed, EU EURES has no permitted feed; no worldwide ban inferred" },
  { id: "common_crawl_jobposting", status: "permanent_no", decision: "D-524", reason: "archive-as-permission or WARC/content bypass; URL metadata can suggest candidates only; each new employer source NOT CLEARED" },
];

/**
 * D-1033 (owner, 21 Dec 2026): SuccessFactors is admitted **per tenant**, not as a provider. D-524 keeps the
 * provider `permanent_no` and says "other tenants NOT CLEARED", which asks for a per-tenant proof rather than a ban
 * on every tenant, so a host is admitted here on its own evidence and no tenant inherits another's clearance.
 *
 * southasiacareers.deloitte.com, measured 21 Dec 2026: robots.txt disallows /applybutton/, /talentcommunity/,
 * /emailsubscribe/, /preapply/, /unsubscribe/, /reset/ and similar, and allows /search/ and /job/; the listing is
 * public and unauthenticated. The read is limited to listing and posting pages - no apply, no talent community, no
 * subscribe, nothing behind a login, no form submission. If a host's robots or terms change, its admission is
 * withdrawn rather than grandfathered.
 */
export const ADMITTED_SUCCESS_FACTORS_HOSTS = ["southasiacareers.deloitte.com"] as const;

/**
 * Workday is admitted per career site, never as a provider (same rule as SuccessFactors, D-1033). A Workday token is
 * the host plus one path segment, because one tenant hosts several career sites.
 *
 * accenture.wd103.myworkdayjobs.com/AccentureCareers, measured 22 Dec 2026: robots.txt lists the four career sites on
 * the host and allows each by path (`Allow: /AccentureCareers/`), disallowing only `/refreshFacet/`; the search endpoint
 * and the posting pages answer unauthenticated. The read is limited to the search endpoint and posting pages - no
 * apply, no account, no form submission, nothing behind a login. If a site's robots change, its admission is withdrawn.
 */
// Measured 22 Dec 2026, and the reason the list is empty rather than one entry: the Accenture career site serves a
// Cloudflare managed challenge to our HTTP client. From one egress, the same POST and body answered 200 in 2.4s to
// curl with our own user-agent and `total: 2000` of real postings, and answered 429 `cf-mitigated: challenge` ("Security
// Check Enable JavaScript and cookies to continue") to the Node client the API runtime uses, with our user-agent and
// with a browser one. So the URL, the body and the parse are right and the client is refused. Reading it would mean
// defeating someone else's bot protection, which we do not do (owner, 22 Dec 2026). A permanently failing source is
// worse than an honest absence, so no tenant is admitted until one answers our client. The reader, its guard and its
// tests stay on main; admitting a target is a one-line change plus the live read that proves it.
export const ADMITTED_WORKDAY_TARGETS = [] as const;

/**
 * JOBS-sitemap (owner, 22 Dec 2026): admitted per host, exactly like SuccessFactors and Workday, because the
 * permission is per site and no host inherits another's clearance.
 *
 * careers.wipro.com and careers.hcltech.com, measured 22 Dec 2026: both are SuccessFactors Career Site Builder sites
 * whose search page renders from /services/recruiting/v1/jobs, and both robots.txt files (identical, 252 bytes)
 * disallow /services/ outright - so the JSON endpoint their own page calls is NOT read, and the reader does not
 * request it. Neither file disallows /sitemap.xml, /job/ or /search-results:
 *   careers.hcltech.com/sitemap.xml 200, 2.4 MB, 13,518 /job/ URLs, 0 of them carrying an India token
 *   careers.wipro.com/sitemap.xml   200, 1.1 MB,  6,216 /job/ URLs, 5,108 carrying an India city or IND
 * The read is limited to the sitemap and the posting pages - no apply, no account, no form, nothing behind a login.
 * If either host's robots changes to disallow a path this reader uses, that host's admission is withdrawn.
 *
 * careers.capgemini.com, measured 22 Dec 2026: robots.txt is the same SuccessFactors shape - it allows /job/ and
 * disallows /services/ - and its sitemap lists 6,331 posting URLs. A posting page answers 200 and carries the role in
 * its own title ("Senior Data Engineer (AWS) Job Details | Capgemini"), which is exactly what this reader parses.
 * Cognizant and ServiceNow were checked the same way and are NOT admitted: their job pages answer a Cloudflare
 * managed challenge ("Just a moment..."), the same refusal the five Workday tenants get, so nothing is read there.
 */
export const ADMITTED_SITEMAP_HOSTS = ["careers.wipro.com", "careers.hcltech.com", "careers.capgemini.com"] as const;

/**
 * JOBS-radancy (owner, 22 Dec 2026): admitted per host, the same rule as every other tenant-based provider.
 *
 * www.careers.ford.com, measured 22 Dec 2026: robots.txt allows the site and names its sitemap; the search page
 * /en/search-jobs is server-rendered and reports 810 results over 54 pages, about 15 postings a page, with title, city
 * and posting URL in the list itself; a posting page answers 200 with a schema.org JobPosting block and no challenge.
 * India roles are among them (Chennai, India). The read is limited to the search pages and, when a date is wanted,
 * the posting pages - no apply, no account, no form. If Ford's robots changes to disallow the search path, the
 * admission is withdrawn rather than grandfathered.
 */
//
// jobs.intuit.com, measured 22 Dec 2026 23:02-23:40 IST: Radancy's other template. /search-jobs answers 200 and
// server-renders its list - data-total-results="599", data-total-pages="40", rows carrying the posting path
// (/job/mountain-view/sr-staff-software-engineer/27595/102181804480), the title and a job-location element. No
// challenge, no login, no form; the read is the search pages only. Intuit's live board is the same family as Ford's
// with a different markup shape, which the reader now names per host instead of hardcoding one template.
export const ADMITTED_RADANCY_HOSTS = ["www.careers.ford.com", "jobs.intuit.com"] as const;
export type AdmittedRadancyHost = (typeof ADMITTED_RADANCY_HOSTS)[number];

/** A host is admitted only if it is on the list, exactly: no suffix match, no wildcard, no port, no scheme. */
export function radancyHostAdmitted(host: string): boolean {
  return (ADMITTED_RADANCY_HOSTS as readonly string[]).includes(host);
}
export type AdmittedSitemapHost = (typeof ADMITTED_SITEMAP_HOSTS)[number];

/** A host is admitted only if it is on the list, exactly: no suffix match, no wildcard, no port, no scheme. */
export function sitemapHostAdmitted(host: string): boolean {
  return (ADMITTED_SITEMAP_HOSTS as readonly string[]).includes(host);
}
export type AdmittedWorkdayTarget = (typeof ADMITTED_WORKDAY_TARGETS)[number];

let admittedWorkdayTargets: readonly string[] = ADMITTED_WORKDAY_TARGETS;

/**
 * Test seam only: the reader's own tests exercise a target that production does not admit, because no Workday tenant
 * answers our client today. Pass null to go back to the production list. Nothing in the server calls this.
 */
export function setAdmittedWorkdayTargetsForTests(targets: readonly string[] | null): void {
  admittedWorkdayTargets = targets ?? ADMITTED_WORKDAY_TARGETS;
}

/** Admitted only on an exact host+site match: no suffix match, no wildcard, no bare host, no extra segment. */
export function workdayTargetAdmitted(target: { host: string; site: string | null }): boolean {
  if (!target.site) return false;
  const wanted = `${target.host}/${target.site}`.toLowerCase();
  return admittedWorkdayTargets.some(entry => entry.toLowerCase() === wanted);
}
export type AdmittedSuccessFactorsHost = (typeof ADMITTED_SUCCESS_FACTORS_HOSTS)[number];

/** A host is admitted only if it is on the list, exactly: no suffix match, no wildcard, no port, no scheme. */
export function successFactorsHostAdmitted(host: string): boolean {
  return (ADMITTED_SUCCESS_FACTORS_HOSTS as readonly string[]).includes(host);
}

/**
 * Public-sector feeds a scoped D-452 (4) review cleared (D-609). The 17 D-524
 * groups above stay NO; only this entry adds an admitted public-sector reader
 * (Sweden's JobTech JobSearch API, reviewed 19 Dec 2026 in JOBS-engine §3.17).
 */
export const D452_CLEARED_SOURCES: readonly SourceAdmission[] = [
  {
    id: "jobtech",
    status: "admitted",
    decision: "D-452 (4)",
    reason: "Sweden's JobTech JobSearch API cleared 19 Dec 2026: CC0, documented public API, no robots.txt (404); USAJOBS, India's NCS and EU EURES stay not cleared",
  },
];

const ADMITTED = new Set<string>(EXISTING_SUPPORTED_SOURCES);
const DISPOSITION_BY_ID = new Map([...D524_DISPOSITIONS, ...D452_CLEARED_SOURCES].map(item => [item.id, item]));

const keyOf = (provider: string): string => provider.trim().toLowerCase();

/** One disposition for a provider key, if D-524 names it. */
export function dispositionOf(provider: string): SourceAdmission | undefined {
  return DISPOSITION_BY_ID.get(keyOf(provider));
}

/**
 * True only for the sources supported before D-524 (and a source a later scoped
 * decision has added). Unknown keys and every NO disposition answer false, so
 * callers must deny before any provider I/O.
 */
export function isSourceAdmitted(provider: string, host?: string): boolean {
  const key = keyOf(provider);
  // JOBS-careers-page (owner, 22 Dec 2026): the same own-domain interface the discovered-jobs pipeline already
  // reads under the "schema" admission, so it adds no permission of its own - only a provider an administrator
  // can name. The read is still the careers-site probe under robots.txt and the terms rules.
  if (key === "careers_page") return true;
  // JOBS-smartrecruiters (D-1095, owner, 22 Dec 2026): a public, keyless postings API, admitted with its own
  // decision and proof (Freshworks, 114 postings) rather than as part of an older group.
  if (key === "smartrecruiters") return true;
  // D-1033: the provider name carries no blanket permission; only an admitted tenant does.
  if (key === "successfactors") return typeof host === "string" && successFactorsHostAdmitted(host);
  // D-1033 applied to Workday: the provider name carries no permission, only an admitted host/site does.
  if (key === "workday") return typeof host === "string" && admittedWorkdayTargets.some(entry => entry.toLowerCase() === host.toLowerCase());
  // JOBS-sitemap: the same per-host rule, asked about the host the sitemap lives on.
  if (key === "sitemap") return typeof host === "string" && sitemapHostAdmitted(host.toLowerCase());
  // JOBS-radancy: the same per-host rule again.
  if (key === "radancy") return typeof host === "string" && radancyHostAdmitted(host.toLowerCase());
  if (ADMITTED.has(key)) return true;
  const disposition = DISPOSITION_BY_ID.get(key);
  return disposition?.status === "admitted";
}

/** The admission answer for any provider key, with a stable reason for a denial. */
export function sourceAdmission(provider: string): { admitted: boolean; status: SourceAdmissionStatus | "unknown"; reason?: string; decision?: string } {
  const key = keyOf(provider);
  if (ADMITTED.has(key)) return { admitted: true, status: "admitted" };
  const disposition = DISPOSITION_BY_ID.get(key);
  if (disposition) return { admitted: disposition.status === "admitted", status: disposition.status, ...(disposition.reason ? { reason: disposition.reason } : {}), decision: disposition.decision };
  return { admitted: false, status: "unknown", reason: "source is not on the admitted list (D-524: deny before provider I/O)" };
}
