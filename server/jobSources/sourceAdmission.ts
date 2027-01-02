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
// The five the directory already carries stay refused. None of them can be read to completion, and that - not one
// sentence about "a challenge" - is why. Each reason below is what was measured, with the day it was measured:
//
//   citi.wd5.myworkdayjobs.com/2                  robots.txt disallows the very site the token names (`Disallow: /2/`),
//                                                 so this one is refused before any request is made and no client change
//                                                 could admit it. The strongest reason on the list.
//   target.wd5.myworkdayjobs.com/targetcareers    served exactly one 200 at 13:26:35 on 27 Dec, between 429s at
//                                                 13:24:14, 13:24:25, 13:26:14, 13:26:55 and 13:27:15. One page and
//                                                 then a challenge cannot read a board whole, and Target needs about 100.
//   workday.wd5.myworkdayjobs.com/Workday         200 at 13:24:14 on 27 Dec, then 429 on all four attempts through
//                                                 13:27:26. The same shape, against about 17 pages.
//   ghr.wd1.myworkdayjobs.com/lateral-us          genuinely challenged to the catalog client, measured 27 Dec.
//   accenture.wd103.myworkdayjobs.com/AccentureCareers
//                                                 not "always challenged" and not "readable" - it varies by the day.
//                                                 It answered a cold 200 with total 2000 and no challenge marker on
//                                                 27 Dec, and returned 429 on the very first request on 29 Dec. Either
//                                                 way 2000 openings at 20 a page is 100 pages, which is more than the
//                                                 reader can read whole: the same reason Target and Workday are out.
//                                                 So it is not refused because the host always challenges; it is
//                                                 refused because a 100-page board cannot be read in the windows this
//                                                 host allows, and it comes out only on a paging read that completes.
//
// The refusal is never the request: a current desktop Chrome User-Agent with Accept-Language and matching sec-ch-ua
// headers, no User-Agent at all, a `curl/8.11.1` User-Agent, a GET on the same path, and one retry after eight seconds
// were each measured against accenture on 22 Dec 2026 18:02-18:03 IST, and every one answered 429
// `cf-mitigated: challenge` from the client. Nothing in the request is what is judged, so no header change admits them.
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
export const ADMITTED_PHENOM_HOSTS = [
  "careers.adobe.com",
  "careers.cisco.com",
  "careers.mastercard.com",
] as const;
export type AdmittedPhenomHost = (typeof ADMITTED_PHENOM_HOSTS)[number];

let admittedPhenomHosts: readonly string[] = ADMITTED_PHENOM_HOSTS;

/** Test seam only, mirroring the workday one: the reader's tests exercise a host production does not admit. */
export function setAdmittedPhenomHostsForTests(hosts: readonly string[] | null): void {
  admittedPhenomHosts = hosts ?? ADMITTED_PHENOM_HOSTS;
}

/** Exact host match, lowercased: no suffix match, no wildcard, no bare-domain admission. */
export function phenomHostAdmitted(host: string): boolean {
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
export const ADMITTED_WORKDAY_TARGETS = [
  "expedia.wd108.myworkdayjobs.com/search",
  "genpact.wd108.myworkdayjobs.com/External_Careers",
  "salesforce.wd12.myworkdayjobs.com/External_Career_Site",
  "postman.wd108.myworkdayjobs.com/careers",
  "barclays.wd3.myworkdayjobs.com/External_Career_Site_Barclays",
  "browserstack.wd3.myworkdayjobs.com/External",
  "nvidia.wd5.myworkdayjobs.com/NVIDIAExternalCareerSite",
  "crowdstrike.wd5.myworkdayjobs.com/crowdstrikecareers",
  "visa.wd5.myworkdayjobs.com/Visa",
  "sec.wd3.myworkdayjobs.com/Samsung_Careers",
] as const;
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
 * careers.snap.com, measured 22 Dec 2026: robots.txt is "# a file without rules allows all traffic" plus a sitemap
 * line, so every path is allowed. Its sitemap lists 266 posting URLs in the form /careers/job?id=<reqId>, and that
 * form answers 302 to /404 while /job?id=<reqId> answers 200 with the posting's own title. The careers-page reader
 * cannot read this site at all (47 job pages read, none carrying schema.org JobPosting, no readable board), so the
 * sitemap and the posting page are the surface, with the URL form rewritten per host in sitemapJobs.ts.
 */
// JOBS-refused-beats-allowlist (owner, 27 Dec 2026): careers.hcltech.com and careers.wipro.com came off this list.
// Both were on it, both were seeded, and both are on REFUSED_CAREER_HOSTS below for their own terms of use - so the
// same file admitted and refused the same two hosts, and the sitemap reader only ever asked robots.txt, which is a
// different question from whether the employer permits automated reading at all. 40 live postings each were being
// published against those terms. A refusal now outranks every allowlist, and a host is admitted only if it is on the
// list AND no refusal covers it.
// JOBS-sitemap-citi (28 Dec 2026): jobs.citi.com is Citi's own job site (TalentBrew/Radancy), linked from the logo on
// citi.eightfold.ai/careers, and it is readable with the client we already have - the reason Citi was dropped was the
// Workday tenant citi.wd5.myworkdayjobs.com/2, whose robots disallows /2/, and that reason never applied to this host.
// Measured 28 Dec 2026: robots.txt 200, 39 bytes, "User-agent: * / Disallow:/search-jobs/" and nothing else;
// /sitemap.xml 200, application/xml, 1,606,264 bytes, 6,944 <loc> entries of which 2,811 are /job/ posting URLs in the
// /job/<city>/<slug>/<n>/<id> shape; a posting page answers 200, 13,365 bytes, with the role in <title> and a
// schema.org JobPosting block carrying datePosted and addressLocality. Nothing behind a login, no apply, no form.
// Re-measured 29 Dec 2026 before landing: robots.txt still 200 and 39 bytes with the same single Disallow; sitemap 200
// at 1,592,883 bytes, 6,882 <loc> entries, 2,773 posting URLs. The counts move with the board day to day, which is why
// the admission rests on the shape and the permissions, not on a total.
export const ADMITTED_SITEMAP_HOSTS = ["careers.capgemini.com", "careers.snap.com", "jobs.citi.com"] as const;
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
// A test that supplies its own list is exercising the reader against a tenant production refuses, so the refusal table
// steps aside for that list. Production never calls the seam, so a refusal still beats every allowlist, token and seed.
let admittedWorkdayTargetsOverridden = false;

/**
 * Test seam only: the reader's own tests exercise a target that production does not admit, because no Workday tenant
 * answers our client today. Pass null to go back to the production list. Nothing in the server calls this.
 */
export function setAdmittedWorkdayTargetsForTests(targets: readonly string[] | null): void {
  admittedWorkdayTargets = targets ?? ADMITTED_WORKDAY_TARGETS;
  admittedWorkdayTargetsOverridden = targets !== null;
}

/**
 * JOBS-admission-reprobe (owner, 3 Jan 2027): a refusal used to be permanent. A host that is not on an allowlist is
 * refused before any request, so nothing ever asks it again - and the measurements say these refusals are not one
 * thing. browserstack answered 200 with 20 postings on 2 Jan and 429 `cf-mitigated: challenge` on 3 Jan; accenture
 * answered a cold 200 on 27 Dec and 429 on 29 Dec; citi's robots.txt disallows the site its token names on every day;
 * and a 2,000-posting board is 100 pages whatever the host answers that morning. So a refusal carries a class, and only
 * the class whose answer genuinely changes by the day is asked again:
 *   challenge   the host answers or challenges by the day. Re-probed once ADMISSION_REFUSAL_REPROBE_MS has passed.
 *   robots      the site itself forbids the path. Never probed: a probe is the request the file exists to prevent.
 *   page_count  the board cannot be read whole in the windows the host allows, which no day changes. Never probed.
 * A probe is one request and no paging. A host that keeps refusing costs exactly that, once an interval, and nothing
 * else: it is not parked harder, escalated, or closed by hand. A probe that comes back with postings admits the host
 * for the rest of the process, so the next sweep reads it normally.
 */
export type RefusalClass = "challenge" | "robots" | "page_count";

/** One clock for "the host said no": the same 20 hours a failed read is retried on (JOB_CATALOG_FAILING_RETRY_MS). */
export const ADMISSION_REFUSAL_REPROBE_MS = 20 * 60 * 60_000;

export type RefusedWorkdayTarget = { target: string; refusal: RefusalClass; reason: string; measured: string };

/** Every Workday tenant refused with its measured reason and the class that reason belongs to. */
export const REFUSED_WORKDAY_TARGETS: readonly RefusedWorkdayTarget[] = [
  {
    target: "citi.wd5.myworkdayjobs.com/2",
    refusal: "robots",
    reason: "robots.txt disallows the very site the token names (Disallow: /2/), so no request may be made at all",
    measured: "2026-12-27",
  },
  {
    target: "target.wd5.myworkdayjobs.com/targetcareers",
    refusal: "page_count",
    reason: "exactly one 200 at 13:26:35 on 27 Dec between 429s, and about 100 pages at 20 a page: more than a read window holds whatever the host answers that day",
    measured: "2026-12-27",
  },
  {
    target: "workday.wd5.myworkdayjobs.com/Workday",
    refusal: "page_count",
    reason: "200 at 13:24:14 on 27 Dec then 429 on all four attempts through 13:27:26, and about 17 pages",
    measured: "2026-12-27",
  },
  {
    target: "ghr.wd1.myworkdayjobs.com/lateral-us",
    refusal: "challenge",
    reason: "challenged to the catalog client on 27 Dec; nothing about the board is unreadable, only the day it is asked",
    measured: "2026-12-27",
  },
  {
    target: "accenture.wd103.myworkdayjobs.com/AccentureCareers",
    refusal: "page_count",
    reason: "cold 200 with total 2000 on 27 Dec and 429 on the first request on 29 Dec; either way 2000 openings at 20 a page is 100 pages",
    measured: "2026-12-29",
  },
];

/** The refusal entry that covers a Workday target, or null. */
export function refusedWorkdayTarget(target: { host: string; site: string | null }): RefusedWorkdayTarget | null {
  if (!target.site) return null;
  const wanted = `${target.host}/${target.site}`.toLowerCase();
  return REFUSED_WORKDAY_TARGETS.find(entry => entry.target.toLowerCase() === wanted) ?? null;
}

/** Hosts that came back on a probe in this process: `${provider}:${token}`, lowercased. */
const probeAdmitted = new Set<string>();
const probeKey = (provider: string, token: string): string => `${keyOf(provider)}:${String(token ?? "").trim().toLowerCase()}`;

/** Records that a probe of this host came back with postings, so it is read normally until the process restarts. */
export function noteAdmissionProbeSuccess(provider: string, token: string): void {
  probeAdmitted.add(probeKey(provider, token));
}

/** Whether a probe already brought this host back in this process. */
export function admissionProbeAdmitted(provider: string, token: string): boolean {
  return probeAdmitted.has(probeKey(provider, token));
}

/** Tests only: forget every probed host. */
export function resetAdmissionProbesForTests(): void {
  probeAdmitted.clear();
}

/**
 * Whether a refused source is due a probe. Only a challenge refusal is ever probed, and only once the interval has
 * passed since the last attempt - so a host that keeps refusing is asked exactly once per interval, not every sweep.
 */
export function admissionProbeDue(row: { refusal: RefusalClass | null; lastAttemptAt: Date | null }, now: Date): boolean {
  if (row.refusal !== "challenge") return false;
  if (row.lastAttemptAt === null) return true;
  const at = row.lastAttemptAt instanceof Date ? row.lastAttemptAt.getTime() : Date.parse(String(row.lastAttemptAt));
  if (!Number.isFinite(at)) return true;
  return now.getTime() - at >= ADMISSION_REFUSAL_REPROBE_MS;
}

/**
 * The refusal class that covers a stored source, or null when nothing refuses it. A terms refusal is never probed, so it
 * answers null here rather than a class: no interval re-opens a site that told us not to read it.
 */
export function refusalClassFor(provider: string, boardToken: string): RefusalClass | null {
  const token = String(boardToken ?? "").trim();
  if (keyOf(provider) === "workday") {
    const slash = token.indexOf("/");
    const target = slash < 0 ? { host: token, site: null } : { host: token.slice(0, slash), site: token.slice(slash + 1) };
    return refusedWorkdayTarget(target)?.refusal ?? null;
  }
  const host = token.split("/")[0].toLowerCase();
  const refused = refusedCareerHost(host);
  return refused && refused.kind === "bot_challenge" ? "challenge" : null;
}

/** Admitted only on an exact host+site match: no suffix match, no wildcard, no bare host, no extra segment. */
export function workdayTargetAdmitted(target: { host: string; site: string | null }, opts: { probe?: boolean } = {}): boolean {
  if (!target.site) return false;
  const refused = admittedWorkdayTargetsOverridden ? null : refusedWorkdayTarget(target);
  if (refused) {
    // A challenge refusal is the only one a probe may pass, and only for that one read.
    return refused.refusal === "challenge" && (opts.probe === true || admissionProbeAdmitted("workday", `${target.host}/${target.site}`));
  }
  if (refusedCareerHost(target.host)) return false;
  const wanted = `${target.host}/${target.site}`.toLowerCase();
  return admittedWorkdayTargets.some(entry => entry.toLowerCase() === wanted)
    || admissionProbeAdmitted("workday", wanted);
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
  kind: "terms" | "bot_challenge";
  reason: string;
  evidenceUrl: string;
  measured: string;
};
export const REFUSED_CAREER_HOSTS: readonly RefusedCareerHost[] = [
  // JOBS-crawl-delay: api.recruitee.com answers `Disallow: /` to every agent - measured 2 Jan 2027,
  // HTTP 200, 26 bytes, "User-agent: *" then "Disallow: /". Nothing reads it today: the recruitee reader builds its feed
  // from the tenant's own host, `https://<token>.recruitee.com/api/offers/` (careerBoards.ts:34 and :117-120), and three
  // tenants checked the same day (aedifion, axi, all4running) answer with `Disallow: /v/` only, so /api/offers/ is
  // allowed there. The entry is not dead code and must not be removed as such: it is here so that a future change to the
  // reader cannot start calling a host that disallows us without anyone noticing.
  {
    host: "api.recruitee.com",
    kind: "terms",
    reason: "api.recruitee.com answers robots.txt `User-agent: * / Disallow: /`; the recruitee reader uses the per-tenant host <token>.recruitee.com instead, so this guards a host we do not call today",
    evidenceUrl: "https://api.recruitee.com/robots.txt",
    measured: "2027-01-02",
  },
  // JOBS-terms-withdrawal (owner, 29 Dec 2026): myworkdaysite.com is the same vendor under a second hostname, and the
  // reasoning that withdrew the class - Workday's terms on extraction, copying and public display - reads identically
  // here. Found on Snap's posting record, whose apply target is wd1.myworkdaysite.com: nothing reads it today, but a
  // refusal list that stops at the hostname someone happened to notice is a habit rather than a policy.
  {
    host: "myworkdaysite.com",
    kind: "terms",
    reason: "Workday's site-builder hostname: the same terms on extraction, copying and public display that withdrew myworkdayjobs.com, under a second domain",
    evidenceUrl: "https://www.workday.com/en-us/legal/terms.html",
    measured: "2026-12-29",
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
export function isSourceAdmitted(provider: string, host?: string, opts: { probe?: boolean } = {}): boolean {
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
  // D-1033 applied to Workday: the provider name carries no permission, only an admitted host/site does. The answer
  // comes from workdayTargetAdmitted so the refusal classes and the probe rule live in one place.
  if (key === "workday") {
    if (typeof host !== "string") return false;
    const slash = host.indexOf("/");
    const target = slash < 0 ? { host, site: null } : { host: host.slice(0, slash), site: host.slice(slash + 1) };
    return workdayTargetAdmitted(target, opts);
  }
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
