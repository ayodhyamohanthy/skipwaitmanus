// Verified job source seed (SEARCH-job-sources / D-394).
// Public Greenhouse, Ashby, and Lever boards for listed and discovered companies,
// each verified against the company's official careers evidence page.
// Free, public, documented endpoints only (D-031, D-170, D-175, D-394).
// Uncovered companies (e.g. Workday, SuccessFactors, Taleo, custom ATS) are
// recorded as not covered in the packet, never faked or left empty.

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
  // JOBS-source-batch-1 (owner, 23 Dec 2026): six public boards read live and verified one by one, each the company's
  // own board rather than a namesake. Counts are what the board served at 04:12 IST on 23 Dec 2026.
  //   Anthropic  greenhouse/anthropic  731 postings
  //   Affirm     greenhouse/affirm     211
  //   Adyen      greenhouse/adyen      199
  //   Appian     greenhouse/appian     159
  //   Alpaca     greenhouse/alpaca      74
  //   Benchling  ashby/benchling        56
  {
    companySlug: "anthropic",
    provider: "greenhouse",
    boardToken: "anthropic",
    evidenceUrl: "https://boards.greenhouse.io/anthropic",
    verifiedAt: "2026-12-23T04:12:00.000Z",
    status: "verified",
  },
  {
    companySlug: "affirm",
    provider: "greenhouse",
    boardToken: "affirm",
    evidenceUrl: "https://boards.greenhouse.io/affirm",
    verifiedAt: "2026-12-23T04:12:00.000Z",
    status: "verified",
  },
  {
    companySlug: "adyen",
    provider: "greenhouse",
    boardToken: "adyen",
    evidenceUrl: "https://boards.greenhouse.io/adyen",
    verifiedAt: "2026-12-23T04:12:00.000Z",
    status: "verified",
  },
  {
    companySlug: "appian",
    provider: "greenhouse",
    boardToken: "appian",
    evidenceUrl: "https://boards.greenhouse.io/appian",
    verifiedAt: "2026-12-23T04:12:00.000Z",
    status: "verified",
  },
  {
    companySlug: "alpaca",
    provider: "greenhouse",
    boardToken: "alpaca",
    evidenceUrl: "https://boards.greenhouse.io/alpaca",
    verifiedAt: "2026-12-23T04:12:00.000Z",
    status: "verified",
  },
  {
    companySlug: "benchling",
    provider: "ashby",
    boardToken: "benchling",
    evidenceUrl: "https://jobs.ashbyhq.com/benchling",
    verifiedAt: "2026-12-23T04:12:00.000Z",
    status: "verified",
  },
  // JOBS-source-batch-3 (owner, 23 Dec 2026): the other ATS families that publish public JSON - smartrecruiters,
  // workable, recruitee and teamtailor - read through their own feeds with no key. All four already have readers on
  // main (smartRecruiters.ts; workable/teamtailor/recruitee in careerBoards.ts), so these are seed rows, not code.
  // Measured 23 Dec 2026 04:57-04:58 IST:
  //   Swiggy           smartrecruiters/swiggy      133 postings, every one Bengaluru or Mumbai
  //   Alex             recruitee/alex                3
  //   All4Running      recruitee/all4running          2
  // The families are thin in this directory: of 85 employer slugs read across the four feeds, only these three carry
  // postings and are already in the company directory. The bigger hits found (Shine teamtailor 12, Unacademy 3,
  // Instahyre 3, Whatfix 1, InterviewBit 1, Upstox 1) have no company row yet, so they wait for the directory source.
  {
    companySlug: "swiggy",
    provider: "smartrecruiters",
    boardToken: "swiggy",
    evidenceUrl: "https://careers.smartrecruiters.com/swiggy",
    verifiedAt: "2026-12-23T04:57:00.000Z",
    status: "verified",
  },
  {
    companySlug: "alex",
    provider: "recruitee",
    boardToken: "alex",
    evidenceUrl: "https://alex.recruitee.com",
    verifiedAt: "2026-12-23T04:58:00.000Z",
    status: "verified",
  },
  {
    companySlug: "all4running",
    provider: "recruitee",
    boardToken: "all4running",
    evidenceUrl: "https://all4running.recruitee.com",
    verifiedAt: "2026-12-23T04:58:00.000Z",
    status: "verified",
  },
  // Listed directory companies (shared/companyDirectoryExpansionSeed.ts)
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
];

const seedBySlug = new Map<string, JobSourceSeed>(
  JOB_SOURCE_SEED.map((s) => [s.companySlug, s])
);

export function getJobSourceForCompany(slug: string): JobSourceSeed | undefined {
  return seedBySlug.get(slug);
}
