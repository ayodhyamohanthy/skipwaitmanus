// Verified job source seed (SEARCH-job-sources / D-394).
// Public Greenhouse, Ashby, and Lever boards for listed and discovered companies,
// each verified against the company's official careers evidence page.
// Free, public, documented endpoints only (D-031, D-170, D-175, D-394).
// Uncovered companies (e.g. Workday, SuccessFactors, Taleo, custom ATS) are
// recorded as not covered in the packet, never faked or left empty.
//
// JOBS-seed-authoritative (owner, 27 Dec 2026): for the companies named here, this file is the record of truth and the
// admin UI is subordinate to it. A source added through the admin UI for a company in this list is replaced on the next
// process start unless it matches the entry here (server/jobSources/seed.ts, reconcileSeededJobSources), except that a
// row which is live and working is never replaced and a dead row newer than the entry here is never revived - both are
// reported instead. So the place to record a board token you want to keep is this file.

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

  // JOBS-miro-former-name (owner, 27 Dec 2026): Miro's Greenhouse board is `realtimeboardglobal`, the company's former
  // product name, not `miro`. The row the catalog carried under `miro` answers a real but empty board, so Miro's page
  // listed nothing while its live board published 10 postings (measured 27 Dec 2026; miro.com/careers links
  // boards.greenhouse.io/realtimeboardglobal/jobs, whose board answers name "Miro"). A token that does not match the
  // slug is normal here - 124 of 736 sources differ from their slug and 14 share no four-character run with it - so the
  // employer's own careers page is the only test. The stale `miro` row is retired through the admin status route; this
  // entry is what puts the jobs back on the page.
  {
    companySlug: "miro",
    provider: "greenhouse",
    boardToken: "realtimeboardglobal",
    evidenceUrl: "https://miro.com/careers/",
    verifiedAt: "2026-12-27T07:00:00.000Z",
    status: "verified",
  },
];

const seedBySlug = new Map<string, JobSourceSeed>(
  JOB_SOURCE_SEED.map((s) => [s.companySlug, s])
);

export function getJobSourceForCompany(slug: string): JobSourceSeed | undefined {
  return seedBySlug.get(slug);
}
