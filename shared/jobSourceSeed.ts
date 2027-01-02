// Verified job source seed (SEARCH-job-sources / D-394).
// Public Greenhouse, Ashby, and Lever boards for listed and discovered companies,
// each verified against the company's official careers evidence page.
// Free, public, documented endpoints only (D-031, D-170, D-175, D-394).
// Uncovered companies (e.g. Workday, SuccessFactors, Taleo, custom ATS) are
// recorded as not covered in the packet, never faked or left empty.
//
// JOBS-seed-authoritative (owner, 27 Dec 2026): for the companies named here, this file is the record of truth and the
// admin UI is subordinate to it. On the first page read of each process, server/jobSources/seed.ts reconciles every
// company named here against the row the catalog holds: a row that already matches is kept whatever its status, a row
// that has never published anything (or a dead row this entry postdates) is replaced in place, and a row that is live and
// working - or dead with a marker newer than this entry - is left alone and reported instead. So the place to record a
// board token you want to keep is this file.

import { z } from "zod";
import { jobCatalogProviderSchema } from "./jobCatalog";

export const jobSourceSeedSchema = z
  .object({
    companySlug: z.string().min(1).max(48),
    provider: jobCatalogProviderSchema,
    boardToken: z.string().min(1).max(120),
    evidenceUrl: z.string().url().max(2048),
    verifiedAt: z.string().datetime(),
    status: z.literal("verified"),
  })
  .strict();

export type JobSourceSeed = z.infer<typeof jobSourceSeedSchema>;

const VERIFIED_AT = "2026-11-24T00:00:00.000Z";

export const JOB_SOURCE_SEED: readonly JobSourceSeed[] = [
  // D-1033: the first SuccessFactors tenant, admitted per host. Deloitte India publishes 2,487 India roles at
  // southasiacareers.deloitte.com/search/, 25 rows a page, server-rendered; robots.txt allows /search/ and /job/.
  {
    companySlug: "deloitte",
    provider: "successfactors",
    boardToken: "southasiacareers.deloitte.com",
    evidenceUrl: "https://southasiacareers.deloitte.com/search/?q=&startrow=0",
    verifiedAt: "2026-12-21T18:00:00.000Z",
    status: "verified",
  },
  // SEARCH-jobs-workday (issue #4521): the first Workday tenant that answers our own HTTP client. Expedia publishes
  // 112 postings on expedia.wd108.myworkdayjobs.com/search, 20 rows a page, read through the CXS search endpoint;
  // robots.txt allows /search/ and disallows only /private/ and /refreshFacet/ (measured 22 Dec 2026, evidence in
  // sourceAdmission.ts). The five Workday tenants the directory already carries are deliberately not seeded: their
  // hosts answer our client a Cloudflare challenge, so a row here would be a source that fails every sweep.
  // SUPERSEDED 31 Dec 2026: the owner reversed D-469 ("Read the boards we need jobs"), so Workday is a permitted
  // provider and the tenants below are seeded on their own measurements.
  {
    companySlug: "expedia",
    provider: "workday",
    boardToken: "expedia.wd108.myworkdayjobs.com/search",
    evidenceUrl: "https://expedia.wd108.myworkdayjobs.com/search",
    verifiedAt: "2026-12-22T12:30:00.000Z",
    status: "verified",
  },
  // JOBS-workday (owner, 22 Dec 2026): the three further Workday tenants that answer our own client, measured at
  // 22:02-23:05 IST and recorded in sourceAdmission.ts with their robots and totals. Genpact carries 2000 postings with
  // 19 of the first 20 rows in India, Salesforce 1230 with 4 of 20 India, Postman 52 with 8 of 20 India. Each host's
  // robots.txt allows exactly the career site named here and disallows only /refreshFacet/.
  {
    companySlug: "genpact",
    provider: "workday",
    boardToken: "genpact.wd108.myworkdayjobs.com/External_Careers",
    evidenceUrl: "https://genpact.wd108.myworkdayjobs.com/External_Careers",
    verifiedAt: "2026-12-22T16:35:00.000Z",
    status: "verified",
  },
  {
    companySlug: "salesforce",
    provider: "workday",
    boardToken: "salesforce.wd12.myworkdayjobs.com/External_Career_Site",
    evidenceUrl: "https://salesforce.wd12.myworkdayjobs.com/External_Career_Site",
    verifiedAt: "2026-12-22T16:35:00.000Z",
    status: "verified",
  },
  {
    companySlug: "postman",
    provider: "workday",
    boardToken: "postman.wd108.myworkdayjobs.com/careers",
    evidenceUrl: "https://postman.wd108.myworkdayjobs.com/careers",
    verifiedAt: "2026-12-22T16:35:00.000Z",
    status: "verified",
  },
  // JOBS-workday-reversal (owner, 31 Dec 2026): after D-469 was reversed, every Workday tenant still missing from this
  // file was measured on
  // 31 Dec between 18:09 and 18:13 IST with the reader's own call - POST https://<host>/wday/cxs/<tenant>/<site>/jobs,
  // {"appliedFacets":{},"limit":20,"offset":0,"searchText":""} - and each host's robots.txt was read first and allows
  // the site path named here. `total` is Workday's cap, not a count, so a tenant reporting 2000 is a board of at least
  // 2000 and the reader pages until a page comes back short.
  //
  // CrowdStrike, Visa and Samsung are measured the same way and are NOT repeated here: this file already names all
  // three from 27 Dec (JOBS-workday-class), and the seed asserts one entry per companySlug. Target is still absent on
  // purpose - the 27 Dec measurement recorded it serving one cold 200 and then a Cloudflare challenge on every repeat,
  // and that is unchanged today: its board answered once at 18:10 IST and its robots is a plain Allow, but a board at
  // its 2000 cap needs ~100 pages, so it stays out until something can read it whole.
  //
  // Provenance is stated per entry because it differs. barclays' token was read off search.jobs.barclays, browserstack's
  // off browserstack.com/careers, accenture's off accenture.com/careers, intel's off jobs.intel.com and iqvia's off
  // iqvia.com/careers. nvidia's was not on nvidia.com's own careers pages, which name no Workday host; it is on
  // jobs.nvidia.com, which does, so the token has the same provenance as the rest.
  {
    companySlug: "barclays",
    provider: "workday",
    boardToken: "barclays.wd3.myworkdayjobs.com/External_Career_Site_Barclays",
    evidenceUrl: "https://barclays.wd3.myworkdayjobs.com/External_Career_Site_Barclays",
    verifiedAt: "2026-12-31T12:45:00.000Z",
    status: "verified",
  },
  {
    companySlug: "browserstack",
    provider: "workday",
    boardToken: "browserstack.wd3.myworkdayjobs.com/External",
    evidenceUrl: "https://browserstack.wd3.myworkdayjobs.com/External",
    verifiedAt: "2026-12-31T12:45:00.000Z",
    status: "verified",
  },
  {
    companySlug: "nvidia",
    provider: "workday",
    boardToken: "nvidia.wd5.myworkdayjobs.com/NVIDIAExternalCareerSite",
    evidenceUrl: "https://nvidia.wd5.myworkdayjobs.com/NVIDIAExternalCareerSite",
    verifiedAt: "2026-12-31T12:45:00.000Z",
    status: "verified",
  },
  {
    companySlug: "accenture",
    provider: "workday",
    boardToken: "accenture.wd103.myworkdayjobs.com/AccentureCareers",
    evidenceUrl: "https://accenture.wd103.myworkdayjobs.com/AccentureCareers",
    verifiedAt: "2026-12-31T12:45:00.000Z",
    status: "verified",
  },
  // JOBS-workday-reversal, second pass (31 Dec 2026, 18:22 IST): the same measurement found two more tenants people
  // search for while sizing the 111. Intel 790 postings (first "Sort/Test Module Engineering Manager"), site path taken
  // from its own robots Allow: /External/. IQVIA 1,744 (first "Country Site Activation Internship - 6 months"), path
  // from robots Allow: /IQVIA/. Concentrix, Bank of America and Palo Alto Networks were also found on Workday and are
  // NOT seeded here: Concentrix runs one career site per country and the India one answered 0 postings, and Bank of
  // America's and Palo Alto's site paths could not be established from robots, so a token for them would be a guess.
  {
    companySlug: "intel",
    provider: "workday",
    boardToken: "intel.wd1.myworkdayjobs.com/External",
    evidenceUrl: "https://intel.wd1.myworkdayjobs.com/External",
    verifiedAt: "2026-12-31T12:52:00.000Z",
    status: "verified",
  },
  {
    companySlug: "iqvia",
    provider: "workday",
    boardToken: "iqvia.wd1.myworkdayjobs.com/IQVIA",
    evidenceUrl: "https://iqvia.wd1.myworkdayjobs.com/IQVIA",
    verifiedAt: "2026-12-31T12:52:00.000Z",
    status: "verified",
  },
  // JOBS-successfactors-seeds (owner, 31 Dec 2026): the four SuccessFactors employers among the 111 that had no source
  // row. This reader already exists and is seeded for Deloitte India, so these cost a seed entry and a first read, not
  // a build. Each was read on 31 Dec at 18:30 IST through the reader's own path - GET https://<host>/search/?q=&startrow=0 -
  // and each served the exact markup it parses (25 rows a page with class data-row and jobTitle-link, the total in
  // "of <b>N</b>"): SAP 270 postings, EY 9,842, PwC 89, Nomura 491. EY is the one to watch: at 25 rows a page that is
  // 394 pages, so a full pass over it is a sweep of its own and its cursor will take many runs to clear.
  {
    companySlug: "sap",
    provider: "successfactors",
    boardToken: "careers.sap.com",
    evidenceUrl: "https://careers.sap.com/search/?q=&startrow=0",
    verifiedAt: "2026-12-31T13:00:00.000Z",
    status: "verified",
  },
  {
    companySlug: "ey",
    provider: "successfactors",
    boardToken: "careers.ey.com",
    evidenceUrl: "https://careers.ey.com/search/?q=&startrow=0",
    verifiedAt: "2026-12-31T13:00:00.000Z",
    status: "verified",
  },
  {
    companySlug: "pwc",
    provider: "successfactors",
    boardToken: "careers.pwc.com",
    evidenceUrl: "https://careers.pwc.com/search/?q=&startrow=0",
    verifiedAt: "2026-12-31T13:00:00.000Z",
    status: "verified",
  },
  {
    companySlug: "nomura",
    provider: "successfactors",
    boardToken: "careers.nomura.com",
    evidenceUrl: "https://careers.nomura.com/search/?q=&startrow=0",
    verifiedAt: "2026-12-31T13:00:00.000Z",
    status: "verified",
  },
  // JOBS-radancy (owner, 22 Dec 2026): Intuit's board is Radancy's other template - 599 postings over 40 pages,
  // server-rendered, robots-clear, read through the same reader as Ford with the shape named per host.
  {
    companySlug: "intuit",
    provider: "radancy",
    boardToken: "jobs.intuit.com",
    evidenceUrl: "https://jobs.intuit.com/search-jobs",
    verifiedAt: "2026-12-22T17:35:00.000Z",
    status: "verified",
  },
  // Listed directory companies (shared/companyDirectoryExpansionSeed.ts)
  // JOBS-sitemap (owner, 22 Dec 2026): two SuccessFactors Career Site Builder sites whose JSON endpoint sits on a
  // robots-disallowed path. Their sitemaps are the permitted surface, so the source is the host and the reader walks
  // /sitemap.xml then the /job/ pages. The rows go in with the reader; the company pages stay honestly empty until a
  // sweep has actually produced rows.
  // JOBS-radancy (owner, 22 Dec 2026): Ford's careers site is a Radancy site with 810 postings, India among them, and
  // no challenge in the way. The row goes in with the reader; the company page stays honestly empty until a sweep has
  // actually produced rows.
  {
    companySlug: "ford",
    provider: "radancy",
    boardToken: "www.careers.ford.com",
    evidenceUrl: "https://www.careers.ford.com/en/search-jobs",
    verifiedAt: "2026-12-22T14:40:00.000Z",
    status: "verified",
  },
  {
    companySlug: "capgemini",
    provider: "sitemap",
    boardToken: "careers.capgemini.com",
    evidenceUrl: "https://careers.capgemini.com/sitemap.xml",
    verifiedAt: "2026-12-22T14:35:00.000Z",
    status: "verified",
  },
  {
    companySlug: "snap",
    provider: "sitemap",
    boardToken: "careers.snap.com",
    evidenceUrl: "https://careers.snap.com/sitemap.xml",
    verifiedAt: "2026-12-22T13:45:00.000Z",
    status: "verified",
  },
  // JOBS-refused-beats-allowlist (owner, 27 Dec 2026): wipro and hcltech are NOT seeded. Both were seeded here as
  // sitemap sources on 22 Dec and both are on REFUSED_CAREER_HOSTS (server/jobSources/sourceAdmission.ts) for their own
  // terms of use, measured 24 Dec: Wipro's disclaimer forbids copying material from the site without written
  // permission, and HCLTech's terms forbid crawling or spidering its pages. robots.txt permitted the paths this reader
  // uses, which is why the read shipped; permitting a path is not the same as permitting the read. A refusal outranks
  // every allowlist now, so neither host can be admitted here again without the refusal being withdrawn first.
  {
    companySlug: "stripe",
    provider: "greenhouse",
    boardToken: "stripe",
    evidenceUrl: "https://stripe.com/jobs",
    verifiedAt: VERIFIED_AT,
    status: "verified",
  },
  {
    companySlug: "openai",
    provider: "ashby",
    boardToken: "openai",
    evidenceUrl: "https://openai.com/careers",
    verifiedAt: VERIFIED_AT,
    status: "verified",
  },
  {
    companySlug: "coinbase",
    provider: "greenhouse",
    boardToken: "coinbase",
    evidenceUrl: "https://www.coinbase.com/careers",
    verifiedAt: VERIFIED_AT,
    status: "verified",
  },
  {
    companySlug: "discord",
    provider: "greenhouse",
    boardToken: "discord",
    evidenceUrl: "https://discord.com/careers",
    verifiedAt: VERIFIED_AT,
    status: "verified",
  },
  {
    companySlug: "mongodb",
    provider: "greenhouse",
    boardToken: "mongodb",
    evidenceUrl: "https://www.mongodb.com/company/careers",
    verifiedAt: VERIFIED_AT,
    status: "verified",
  },
  {
    companySlug: "pinterest",
    provider: "greenhouse",
    boardToken: "pinterest",
    evidenceUrl: "https://www.pinterestcareers.com/",
    verifiedAt: VERIFIED_AT,
    status: "verified",
  },
  {
    companySlug: "snowflake",
    provider: "ashby",
    boardToken: "snowflake",
    evidenceUrl: "https://careers.snowflake.com/",
    verifiedAt: VERIFIED_AT,
    status: "verified",
  },
  {
    companySlug: "1password",
    provider: "ashby",
    boardToken: "1password",
    evidenceUrl: "https://jobs.1password.com/",
    verifiedAt: VERIFIED_AT,
    status: "verified",
  },
  {
    companySlug: "sofi",
    provider: "greenhouse",
    boardToken: "sofi",
    evidenceUrl: "https://www.sofi.com/careers/",
    verifiedAt: VERIFIED_AT,
    status: "verified",
  },
  {
    companySlug: "gemini",
    provider: "greenhouse",
    boardToken: "gemini",
    evidenceUrl: "https://www.gemini.com/careers",
    verifiedAt: VERIFIED_AT,
    status: "verified",
  },
  {
    companySlug: "nintendo",
    provider: "greenhouse",
    boardToken: "nintendo",
    evidenceUrl: "https://careers.nintendo.com/",
    verifiedAt: VERIFIED_AT,
    status: "verified",
  },
  {
    companySlug: "upstart",
    provider: "greenhouse",
    boardToken: "upstart",
    evidenceUrl: "https://www.upstart.com/careers",
    verifiedAt: VERIFIED_AT,
    status: "verified",
  },

  // High-demand discovered companies frequently queried by seekers
  {
    companySlug: "figma",
    provider: "greenhouse",
    boardToken: "figma",
    evidenceUrl: "https://www.figma.com/careers/",
    verifiedAt: VERIFIED_AT,
    status: "verified",
  },
  {
    companySlug: "notion",
    provider: "ashby",
    boardToken: "notion",
    evidenceUrl: "https://www.notion.so/careers",
    verifiedAt: VERIFIED_AT,
    status: "verified",
  },
  {
    companySlug: "airbnb",
    provider: "greenhouse",
    boardToken: "airbnb",
    evidenceUrl: "https://careers.airbnb.com/",
    verifiedAt: VERIFIED_AT,
    status: "verified",
  },
  {
    companySlug: "lyft",
    provider: "greenhouse",
    boardToken: "lyft",
    evidenceUrl: "https://www.lyft.com/careers",
    verifiedAt: VERIFIED_AT,
    status: "verified",
  },
  {
    companySlug: "datadog",
    provider: "greenhouse",
    boardToken: "datadog",
    evidenceUrl: "https://www.datadoghq.com/careers/",
    verifiedAt: VERIFIED_AT,
    status: "verified",
  },
  {
    companySlug: "reddit",
    provider: "greenhouse",
    boardToken: "reddit",
    evidenceUrl: "https://www.redditinc.com/careers",
    verifiedAt: VERIFIED_AT,
    status: "verified",
  },

  // JOBS-miro-former-name (owner, 27 Dec 2026): Miro's Greenhouse board is `realtimeboardglobal`, the company's former
  // product name, not `miro`. The row the catalog carried under `miro` answers a real but empty board, so Miro's page
  // listed nothing while its live board published 10 postings (measured 27 Dec 2026; miro.com/careers links
  // boards.greenhouse.io/realtimeboardglobal/jobs, whose board answers name "Miro"). A token that does not match the
  // slug is normal here - 124 of 736 sources differ from their slug and 14 share no four-character run with it - so the
  // employer's own careers page is the only test. The stale `miro` row is replaced by this entry on the first read after
  // the deploy - it is the replace case because it has never published anything - and the 10 postings appear with it.
  {
    companySlug: "miro",
    provider: "greenhouse",
    boardToken: "realtimeboardglobal",
    evidenceUrl: "https://miro.com/careers/",
    verifiedAt: "2026-12-27T07:00:00.000Z",
    status: "verified",
  },

  // JOBS-workday-read (owner, 31 Dec 2026): "Read the boards we need jobs". Three tenants the admission list has carried
  // since 25 Dec had no seed entry, so their pages showed zero jobs while the board itself answers:
  //   barclays.wd3.myworkdayjobs.com/External_Career_Site_Barclays  total 409, first "VP, Technology & Operations
  //     Executive Re..."; measured 25 Dec 2026 over the CXS search endpoint from a browser, not yet from the catalog's
  //     own client (recorded as measured, not as read).
  //   browserstack.wd3.myworkdayjobs.com/External  total 19, first "Account Manager - Commercial Sales"; same day, same
  //     method. browserstack answered 429 `cf-mitigated: challenge` to our Node client on 22 Dec while curl got 200, so a
  //     challenged sweep on it writes nothing and that is the site's answer, not a reader fault (D-1099).
  //   nvidia.wd5.myworkdayjobs.com/NVIDIAExternalCareerSite  total 2000, which is Workday's cap and therefore a floor and
  //     never a size; read 25 Dec 2026 with the catalog's own request, robots.txt 200 with `Allow:
  //     /NVIDIAExternalCareerSite/` and `Disallow: /refreshFacet/`. Nvidia carries the same 429 history and will read
  //     partially on most sweeps, which is the accepted outcome - do not raise the pacing to get a whole walk.
  // The evidence URL recorded for each is the board that answered, because the employer's own careers page was not
  // separately measured on that day and this file does not carry a URL nobody read.
  {
    companySlug: "barclays",
    provider: "workday",
    boardToken: "barclays.wd3.myworkdayjobs.com/External_Career_Site_Barclays",
    evidenceUrl: "https://barclays.wd3.myworkdayjobs.com/External_Career_Site_Barclays",
    verifiedAt: "2026-12-25T12:00:00.000Z",
    status: "verified",
  },
  {
    companySlug: "browserstack",
    provider: "workday",
    boardToken: "browserstack.wd3.myworkdayjobs.com/External",
    evidenceUrl: "https://browserstack.wd3.myworkdayjobs.com/External",
    verifiedAt: "2026-12-25T12:05:00.000Z",
    status: "verified",
  },
  {
    companySlug: "nvidia",
    provider: "workday",
    boardToken: "nvidia.wd5.myworkdayjobs.com/NVIDIAExternalCareerSite",
    evidenceUrl: "https://nvidia.wd5.myworkdayjobs.com/NVIDIAExternalCareerSite",
    verifiedAt: "2026-12-25T12:10:00.000Z",
    status: "verified",
  },
  // JOBS-workday-crowdstrike-target (owner, 27 Dec 2026): the noon batch, aimed at the absence gap rather than at easy
  // boards - large employers the directory already carries with no feed at all. Measured on 27 Dec 2026 with the
  // catalog's own Workday request, admitted per tenant in sourceAdmission.ts with the robots line and the total:
  // CrowdStrike 503 postings, Visa 988, Samsung 591. Target (2000, its cap) and Workday (338) were measured and are
  // NOT here: both serve one cold 200 and then a Cloudflare challenge on every repeat, so a board that needs ~100 pages
  // at 20 rows a page cannot be read whole. Flipkart was the other large absent employer checked and is not here: its
  // careers site links flipkart.turbohire.co, which no reader of ours supports. Swiggy, Zepto, Dream11, Meesho and Canva
  // serve their own portals with no ATS to read, and Booking.com and Atlassian are on iCIMS, which is also unread.
  {
    companySlug: "crowdstrike",
    provider: "workday",
    boardToken: "crowdstrike.wd5.myworkdayjobs.com/crowdstrikecareers",
    evidenceUrl: "https://www.crowdstrike.com/en-us/careers/",
    verifiedAt: "2026-12-27T12:45:00.000Z",
    status: "verified",
  },
  // JOBS-workday-class (owner, 27 Dec 2026): the rest of the Workday class, same day and same request, added to the same
  // batch: Visa 988 postings, Samsung 591. Citi measured 2000 (its cap) and is deliberately absent - its robots.txt
  // disallows the very segment that serves the board, and we do not read a path a site has closed.
  {
    companySlug: "visa",
    provider: "workday",
    boardToken: "visa.wd5.myworkdayjobs.com/Visa",
    evidenceUrl: "https://usa.visa.com/careers.html",
    verifiedAt: "2026-12-27T12:50:00.000Z",
    status: "verified",
  },
  {
    companySlug: "samsung",
    provider: "workday",
    boardToken: "sec.wd3.myworkdayjobs.com/Samsung_Careers",
    evidenceUrl: "https://www.samsung.com/us/careers/",
    verifiedAt: "2026-12-27T12:50:00.000Z",
    status: "verified",
  },
  // JOBS-sitemap-citi (28 Dec 2026): Citi's own job site, read through the sitemap reader that already serves
  // careers.capgemini.com. 2,811 /job/ URLs against the 2,717 the eightfold careers page displays, robots disallowing
  // only /search-jobs/, and each posting page carrying the role in <title> plus a schema.org JobPosting block.
  {
    companySlug: "citi",
    provider: "sitemap",
    boardToken: "jobs.citi.com",
    evidenceUrl: "https://jobs.citi.com/sitemap.xml",
    verifiedAt: "2026-12-28T05:30:00.000Z",
    status: "verified",
  },
];

const seedBySlug = new Map<string, JobSourceSeed>(
  JOB_SOURCE_SEED.map((s) => [s.companySlug, s])
);

export function getJobSourceForCompany(slug: string): JobSourceSeed | undefined {
  return seedBySlug.get(slug);
}
