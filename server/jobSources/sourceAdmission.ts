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
// JOBS-sf-hosts (owner, 25 Dec 2026): two more tenants whose boards are the employer's own public careers site.
// careers.hcltech.com is HCLTech's SuccessFactors Career Site Builder front end (its /go/India/<id>/ URLs are CSB's
// shape, and its page loads SuccessFactors assets); jobs.sap.com is SAP's own SuccessFactors search. Both are read the
// same way as Deloitte: the server-rendered /search/?q=&startrow=N page, no login, no form. Measured 25 Dec 2026 from
// a browser, not yet from the catalog's client: HCLTech's search page renders its shell with no postings to a plain
// fetch, so its admission is a trial the first create either confirms or refuses, and SAP's page is mid-migration to a
// new careers site. If either refuses, its admission is withdrawn rather than grandfathered.
// JOBS-sf-withdrawn (owner, 25 Dec 2026): "Withdraw HCLTech and SAP now. invalid_payload and http_error on a trial
// admission, twice, is exactly the outcome I wrote the withdrawal rule for." Both were admitted on 25 Dec as trials and
// both refused on the create that followed: careers.hcltech.com answered invalid_payload (its search page renders its
// shell with no postings to our fetch, as the admission comment warned it might) and jobs.sap.com answered http_error.
// A trial admission that refuses is withdrawn rather than grandfathered.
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
// Measured 22 Dec 2026, and the reason the list was empty when the reader landed: the Accenture career site serves a
// Cloudflare managed challenge to our HTTP client. From one egress, the same POST and body answered 200 in 2.4s to
// curl with our own user-agent and `total: 2000` of real postings, and answered 429 `cf-mitigated: challenge` ("Security
// Check Enable JavaScript and cookies to continue") to the Node client the API runtime uses, with our user-agent and
// with a browser one. So the URL, the body and the parse are right and the client is refused. Reading it would mean
// defeating someone else's bot protection, which we do not do (owner, 22 Dec 2026). A permanently failing source is
// worse than an honest absence, so no tenant is admitted until one answers our client.
//
// Expedia is the first tenant that answers our client, measured 22 Dec 2026 18:00-18:02 IST from the same egress that
// is refused the five below:
//   - robots.txt 200: `User-agent: *`, `Allow: /search/`, `Disallow: /private/`, `Disallow: /refreshFacet/`;
//   - CXS search 200 with `total: 112` and 20 rows, first posting "Pricing Analyst II";
//   - paging measured, not assumed: offsets 0 and 20 return 20 rows, offset 100 returns 12, offsets 112 and 120 return
//     0 - so the reader's short-page stop lands exactly on the 112th posting.
//
// The five the directory already carries stay refused, each measured the same way (curl 200, our client 429 challenge):
//   accenture.wd103.myworkdayjobs.com/AccentureCareers   curl total 2000, first "Senior Manager Govt Relation"
//   citi.wd5.myworkdayjobs.com/2                         curl total 2000, first "Banks Solution Sales Lead, Services"
//   target.wd5.myworkdayjobs.com/targetcareers           curl total 2000, first "Sr Recruiter - Tech", Bangalore
//   ghr.wd1.myworkdayjobs.com/lateral-us                 curl total 1998, first "Relationship Banker"
//   workday.wd5.myworkdayjobs.com/Workday                curl total 366,  first "Senior Solution Consultant, Financials"
// The refusal is the client, not the request: a current desktop Chrome User-Agent with Accept-Language and matching
// sec-ch-ua headers, no User-Agent at all, a `curl/8.11.1` User-Agent, a GET on the same path, and one retry after
// eight seconds were each measured against accenture on 22 Dec 2026 18:02-18:03 IST, and every one answered 429
// `cf-mitigated: challenge`. Nothing in the request is what is judged, so no header change admits them.
//
// Three more tenants answered our client 200 on 22 Dec 2026 22:02-23:05 IST, measured the same way and paced 1.2s
// apart so a burst cannot be mistaken for a refusal:
//   genpact.wd108.myworkdayjobs.com/External_Careers      total 2000, 19 of the first 20 rows carry an India location,
//                                                         robots.txt 200: `Allow: /External_Careers/`, `Disallow: /refreshFacet/`;
//                                                         posting page 200 at /en-US/External_Careers/job/... (the /en-US/ segment is required)
//   salesforce.wd12.myworkdayjobs.com/External_Career_Site total 1230, 4 of the first 20 rows India,
//                                                         robots.txt 200: `Allow: /External_Career_Site/`
//   postman.wd108.myworkdayjobs.com/careers                total 52, 8 of the first 20 rows India,
//                                                         robots.txt 200: `Allow: /careers/`, `Disallow: /refreshFacet/`
// Fifteen other tenants were measured the same day and stay refused: accenture, citi, target, ghr (Bank of America),
// workday, nvidia, adobe, intel, amd, mastercard, paypal, hsbc, qualcomm, crowdstrike and browserstack each answered
// 429 `cf-mitigated: challenge` to this client while curl on the same URL and body answered 200 (nvidia is the clean
// pair: identical POST, 429 to Node, 200 with a total to curl). The read stays limited to the CXS search endpoint and
// posting pages: no apply, no account, no form, nothing behind a login.
// JOBS-phenom (D-1126, owner, 23 Dec 2026). Measured 23 Dec 2026 15:05-15:09 IST with the catalog's own client
// identity (JOB_SOURCE_USER_AGENT, POST /widgets, the site's refineSearch body). All three answered 200 to that
// client and to a browser UA, with the same totals, and none of the three disallows /widgets in robots.txt
// (adobe and mastercard disallow */jobcart, */chatbot, */apply; cisco also disallows */px-widgets, which is a
// different path from /widgets):
//   careers.adobe.com       total 275,  first "Engineering Manager, Site Reliability & Developer Experience"
//   careers.cisco.com       total 1304, first "Director, Pricing Strategy and Monetization (Remote)"
//   careers.mastercard.com  total 486,  first "Sales Manager, Public Sector and Healthcare Services"
// Every other zero-job employer probed the same day answered nothing at /widgets, so the list stays at three.
// JOBS-terms-withdrawal (owner, 28 Dec 2026): the three Phenom hosts are withdrawn as ambiguous rather than banned.
// /widgets is undocumented, and each employer's clause is tied to something a careers site is not clearly part of (Adobe:
// "the Services and Software"; Cisco: an abuse clause; Mastercard: automated access to mastercard.us). The conservative
// reading closes all three without a yes; the reason recorded is ambiguity, not a prohibition. Phenom serves from the
// employer's own domain, so there is no shared host to refuse - each host is named in REFUSED_CAREER_HOSTS below.
export const ADMITTED_PHENOM_HOSTS = [] as const;
export type AdmittedPhenomHost = (typeof ADMITTED_PHENOM_HOSTS)[number];

let admittedPhenomHosts: readonly string[] = ADMITTED_PHENOM_HOSTS;

/** Test seam only, mirroring the workday one: the reader's tests exercise a host production does not admit. */
export function setAdmittedPhenomHostsForTests(hosts: readonly string[] | null): void {
  admittedPhenomHosts = hosts ?? ADMITTED_PHENOM_HOSTS;
}

/** Exact host match, lowercased: no suffix match, no wildcard, no bare-domain admission. */
export function phenomHostAdmitted(host: string): boolean {
  // JOBS-terms-withdrawal (owner, 28 Dec 2026): a refusal outranks any allowlist, so the guard holds even for a host a
  // future list names - the half-covered guard this file has been bitten by three times.
  if (refusedCareerHost(host)) return false;
  return admittedPhenomHosts.some(entry => entry.toLowerCase() === host.toLowerCase());
}

// JOBS-workday-targets (owner, 25 Dec 2026): "Barclays, Nvidia, BrowserStack as Workday targets ... admitting a public
// board is a read, not a commitment." Two of the three landed here at once; Nvidia is the one-line follow-up, on top of
// the walk fix, because its board reports exactly 2,000 - the cap that made Genpact's walk climb - so admitting it
// before the walk ends at its own end would only buy a fifth non-terminating walk.
//   barclays.wd3.myworkdayjobs.com/External_Career_Site_Barclays  total 409, first "VP, Technology & Operations Executive Re..."
//   browserstack.wd3.myworkdayjobs.com/External                   total 19,  first "Account Manager - Commercial Sales"
// Both totals were read 25 Dec 2026 over the CXS search endpoint from a browser, not yet from the catalog's client.
// browserstack is the tenant that answered 429 `cf-mitigated: challenge` to our Node client on 22 Dec while curl got
// 200, so a throttled sweep on it is the site's answer to us and not a reader fault: the lane leaves it alone and
// writes nothing, exactly as D-1099 records. Nvidia carries the same 429 history, so it is admitted to be read and not
// promised to publish: a challenged sweep writes nothing.
// JOBS-workday-nvidia (owner, 25 Dec 2026): the fourth of the three lands with the walk fix, read the same way on 25 Dec
//   nvidia.wd5.myworkdayjobs.com/NVIDIAExternalCareerSite   total 2000 (its cap, so a floor, never a size), first
//                                                          "Senior Data Engineer, Operational Excellence - EDA
//                                                          Infrastructure"; posting page 200 at
//                                                          /en-US/NVIDIAExternalCareerSite/job/... with a JobPosting
//                                                          block; robots.txt 200, `Allow: /NVIDIAExternalCareerSite/`,
//                                                          `Disallow: /refreshFacet/`.
// A board that reports the cap is exactly the board a cap end must not close anything on, which is why this line is on
// top of #5471 rather than beside it.
// This is a SECOND board, not the company's own. nvidia.com/careers links to jobs.nvidia.com, which is Eightfold, and
// that is the canonical one. The Workday tenant is additional inventory, admitted because it is still updating - not
// because we chose it over the board the company points at, and nobody should read this entry as that choice.
// It is updating: the newest posting carries datePosted 2026-12-24 on its posting page, and a sample of 140 distinct
// postings across 7 pages at fixed offsets (0, 200, 600, 1000, 1400, 1800, 1980) found 120 of them inside 30 days,
// 85.7%. That is a SAMPLE, not a whole-board count - the full walk was refused partway - so 85.7% is not a property of
// all 2,000 postings.
// The 429 at 1.1s pacing is this host's known behaviour, not a surprise: a paced burst of about 15 requests in 40
// seconds was refused, the same cf-mitigated challenge browserstack serves. Nvidia will therefore read partially on
// most sweeps, and that is the accepted outcome - a challenge writes nothing and does not fail the board. Do not raise
// the pacing to get a whole walk: 1,800 of 2,000 postings every sweep is worth more than a board blocked for a day
// trying to read all of them.
// JOBS-workday-crowdstrike-target (owner, 27 Dec 2026): the noon batch aimed at large employers the directory carries
// with no feed. Every tenant below was measured on 27 Dec 2026 with the catalog's own request (POST
// /wday/cxs/<tenant>/<site>/jobs, accept application/json, our user-agent, the 20-row body).
//   crowdstrike.wd5.myworkdayjobs.com/crowdstrikecareers   total 503 (a real total, not the cap), first "Sr. Engineer,
//                                                          Falcon Seraphic Enterprise Browser"; robots.txt 200,
//                                                          `Allow: /crowdstrikecareers/`, `Disallow: /refreshFacet/`;
//                                                          linked from crowdstrike.com/en-us/careers/. ADMITTED.
//   target.wd5.myworkdayjobs.com/targetcareers             total 2000 (Workday's cap, so a floor and never a size);
//                                                          robots.txt 200, `Allow: /targetcareers/`. NOT ADMITTED:
//                                                          the board serves one cold 200 and then a Cloudflare
//                                                          challenge on every repeat (429, cf-mitigated: challenge),
//                                                          and at 20 rows a page a 2000-cap board needs ~100 pages -
//                                                          so it cannot be read whole and page 1 alone is the zero-job
//                                                          row the catalog refuses.
//   workday.wd5.myworkdayjobs.com/Workday                  total 338, robots `Allow: /Workday/`. NOT ADMITTED for the
//                                                          same reason: 200 cold, then challenged on every repeat.
//   visa.wd5.myworkdayjobs.com/Visa                        total 988, robots `Allow: /Visa/` (disallows
//                                                          /Visa_Talent_Portal/). ADMITTED.
//   sec.wd3.myworkdayjobs.com/Samsung_Careers              total 591, robots `Allow: /Samsung_Careers/`. ADMITTED.
//   citi.wd5.myworkdayjobs.com/2                           total 2000 (cap) and readable, but robots says
//                                                          `Disallow: /2/` for that very segment, so it is excluded
//                                                          rather than admitted - the same rule that keeps every other
//                                                          disallowed path out.
// The single cold read that admitted the rest proves the boards are public; it does not prove we can read them whole.
// Target reporting the cap is the case a cap end must never close anything on, which #5471 already enforces.
// JOBS-terms-withdrawal (owner, 28 Dec 2026): the ten Workday tenants that used to be listed here are withdrawn, and the
// class is refused at the host rather than tenant by tenant. Workday's terms forbid data mining, robots and similar
// extraction, forbid copying or publicly displaying portions of its sites, and require a separate agreement for its APIs;
// every CXS read sits on a myworkdayjobs.com host, so the conservative reading covers all of them. It costs seven
// employers their rows - expedia, genpact, salesforce, postman on Workday, adobe, cisco and mastercard on Phenom - and
// about five thousand published postings between them (genpact 2,000, cisco 1,242, salesforce 1,159, mastercard 473,
// adobe 278, plus expedia and postman): the 50-row-per-company cap our own site shows is not the size of the loss. The
// other six tenants here never served a row. Re-admitting any of them needs a licence or the employer's own hosting,
// not a bigger allowlist.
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
// JOBS-refused-beats-allowlist (owner, 27 Dec 2026): careers.hcltech.com and careers.wipro.com came off this list.
// Both were on it, both were seeded, and both are on REFUSED_CAREER_HOSTS below for their own terms of use - so the
// same file admitted and refused the same two hosts, and the sitemap reader only ever asked robots.txt, which is a
// different question from whether the employer permits automated reading at all. 40 live postings each were being
// published against those terms. A refusal now outranks every allowlist, and a host is admitted only if it is on the
// list AND no refusal covers it.
export const ADMITTED_SITEMAP_HOSTS = ["careers.capgemini.com"] as const;
export type AdmittedSitemapHost = (typeof ADMITTED_SITEMAP_HOSTS)[number];

let admittedSitemapHosts: readonly string[] = ADMITTED_SITEMAP_HOSTS;

/**
 * Test seam only: lets a test put a refused host back on the allowlist to prove the refusal still wins. Nothing in the
 * server calls this. Pass null to go back to the production list.
 */
export function setAdmittedSitemapHostsForTests(hosts: readonly string[] | null): void {
  admittedSitemapHosts = hosts ?? ADMITTED_SITEMAP_HOSTS;
}

/**
 * A host is admitted only if it is on the list, exactly (no suffix match, no wildcard, no port, no scheme) and no
 * refusal covers it. The refusal is checked first, so no allowlist, token or seed can re-admit a refused host.
 */
export function sitemapHostAdmitted(host: string): boolean {
  if (refusedCareerHost(host)) return false;
  return admittedSitemapHosts.includes(host);
}

/**
 * The refusal that covers a stored source's board token, or null. A token that names a host (sitemap, careers_page,
 * workday's host/path) is checked; a bare provider token that is not a hostname (greenhouse, lever) matches nothing.
 */
export function refusedSourceHost(boardToken: string): RefusedCareerHost | null {
  const token = String(boardToken ?? "").trim().toLowerCase();
  if (!token) return null;
  const host = token.split("/")[0];
  return /^[a-z0-9.-]+\.[a-z]{2,}$/.test(host) ? refusedCareerHost(host) : null;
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
  if (refusedCareerHost(target.host)) return false;
  const wanted = `${target.host}/${target.site}`.toLowerCase();
  return admittedWorkdayTargets.some(entry => entry.toLowerCase() === wanted);
}
/**
 * JOBS-careers-page-provider (D-1211, 24 Dec 2026): employer sites we do not read at all, by their own terms or by the
 * bot protection they put in front of our client. Admission elsewhere in this file says what may be read; this list
 * says what may not, whatever provider or token names it. An entry covers the host and every host under it
 * (`hcltech.com` covers `careers.hcltech.com`), because the terms are the company's, not one host's. Each entry names
 * the page it was measured on, so the refusal is checked and withdrawn when that page changes, never grandfathered.
 */
export type RefusedCareerHost = {
  host: string;
  /**
   * JOBS-terms-ambiguous (28 Dec 2026): "terms" is a prohibition we can quote; "ambiguous" is a clause that does not
   * clearly reach a careers host (Adobe ties it to "the Services and Software", Cisco's is an abuse clause, Mastercard's
   * covers mastercard.us). Both are refused - we do not read either - but only one of them supports a public sentence
   * saying the terms forbid it, and claiming the stronger thing on the weaker evidence is how a correct decision gets
   * overturned later by someone who reads the clause.
   */
  kind: "terms" | "ambiguous" | "bot_challenge";
  reason: string;
  evidenceUrl: string;
  measured: string;
};
export const REFUSED_CAREER_HOSTS: readonly RefusedCareerHost[] = [
  // JOBS-terms-withdrawal (owner, 28 Dec 2026): the Workday class, refused at the host so that no tenant, board token,
  // seed entry or test seam can re-admit one. Workday's terms forbid data mining, robots and similar extraction, forbid
  // copying or publicly displaying portions of its sites, and require a separate agreement for its APIs.
  {
    host: "myworkdayjobs.com",
    kind: "terms",
    reason: "Workday's terms forbid data mining, robots and similar extraction, forbid copying or publicly displaying portions of its sites, and require a separate agreement for its APIs; every CXS read sits on a myworkdayjobs.com host",
    evidenceUrl: "https://www.workday.com/en-us/legal/terms.html",
    measured: "2026-12-28",
  },
  // The three Phenom hosts, named one by one: Phenom serves from the employer's own domain, so there is no shared host.
  {
    host: "careers.adobe.com",
    kind: "ambiguous",
    reason: "Phenom /widgets is undocumented, and Adobe's prohibition on data mining and scraping is tied to 'the Services and Software', which a careers site is not clearly part of - ambiguous, so the read stops without a yes",
    evidenceUrl: "https://www.adobe.com/legal/terms.html",
    measured: "2026-12-28",
  },
  {
    host: "careers.cisco.com",
    kind: "ambiguous",
    reason: "Phenom /widgets is undocumented, and Cisco's clause is an abuse clause rather than a prohibition on reading a careers board - ambiguous, so the read stops without a yes",
    evidenceUrl: "https://www.cisco.com/c/en/us/about/legal/terms-conditions.html",
    measured: "2026-12-28",
  },
  {
    host: "careers.mastercard.com",
    kind: "ambiguous",
    reason: "Phenom /widgets is undocumented, and Mastercard's clause bans automated access to mastercard.us without clearly reaching the careers host - ambiguous, so the read stops without a yes",
    evidenceUrl: "https://www.mastercard.us/en-us/vision/corp-responsibility/terms.html",
    measured: "2026-12-28",
  },
  {
    host: "hcltech.com",
    kind: "terms",
    reason: "HCLTech's terms of use, linked from every careers.hcltech.com page: \"Any use in any manner of manual or automated software, devices, techniques or other processes/procedures to 'crawl' or 'spider' any web pages contained in this Website is strictly prohibited\" and \"not to ... copy web pages or the content of this Website\"",
    evidenceUrl: "https://www.hcltech.com/terms-use",
    measured: "2026-12-24",
  },
  {
    host: "wipro.com",
    kind: "terms",
    reason: "Wipro's disclaimer, linked from every careers.wipro.com page: \"No material from this site may be copied, modified, reproduced, republished, uploaded, transmitted, posted or distributed in any form without prior written permission from Wipro\"",
    evidenceUrl: "https://www.wipro.com/disclaimer/",
    measured: "2026-12-24",
  },
  {
    host: "jobs.sap.com",
    kind: "bot_challenge",
    reason: "every posting page answers our client 403 with a Cloudflare \"Just a moment...\" challenge, so a posting can never be read or checked; we do not defeat bot protection (owner, 22 Dec 2026), and D-524 already records SAP's terms against SuccessFactors reads",
    evidenceUrl: "https://jobs.sap.com/en/jobs/sitemap.xml",
    measured: "2026-12-24",
  },
];
/** The refusal that covers a host (the entry itself or any host under it), or null. Never a suffix-of-label match. */
export function refusedCareerHost(host: string): RefusedCareerHost | null {
  const wanted = String(host ?? "").trim().toLowerCase().replace(/\.$/, "");
  if (!wanted) return null;
  return REFUSED_CAREER_HOSTS.find(entry => wanted === entry.host || wanted.endsWith(`.${entry.host}`)) ?? null;
}
export type AdmittedSuccessFactorsHost = (typeof ADMITTED_SUCCESS_FACTORS_HOSTS)[number];

/** A host is admitted only if it is on the list, exactly: no suffix match, no wildcard, no port, no scheme. */
export function successFactorsHostAdmitted(host: string): boolean {
  if (refusedCareerHost(host)) return false;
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
  // JOBS-phenom (D-1126, owner, 23 Dec 2026): the provider name carries no blanket permission; only an admitted
  // career-site host does, and only the three measured on 23 Dec are on the list.
  if (key === "phenom") return typeof host === "string" && phenomHostAdmitted(host);
  // D-1033: the provider name carries no blanket permission; only an admitted tenant does.
  if (key === "successfactors") return typeof host === "string" && successFactorsHostAdmitted(host);
  // D-1033 applied to Workday: the provider name carries no permission, only an admitted host/site does.
  if (key === "workday") return typeof host === "string" && admittedWorkdayTargets.some(entry => entry.toLowerCase() === host.toLowerCase());
  // JOBS-sitemap: the same per-host rule, asked about the host the sitemap lives on.
  if (key === "sitemap") return typeof host === "string" && sitemapHostAdmitted(host.toLowerCase());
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
