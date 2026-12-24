import { z } from "zod";
import { companySlugSchema } from "./companies";

/** D-456 built it dark; D-538 (owner, Dec 17 2026: turn on what is built) switches it on. Rollback: false. */
export const MEANWHILE_ENABLED = true;
export const SIMILAR_COMPANY_LIMIT = 3;
export const SIMILAR_JOB_LIMIT = 3;
export const SIMILAR_SOURCE_MAX_AGE_MS = 60 * 60 * 1000;

export const similarCompaniesQuerySchema = z.strictObject({
  q: z.string().trim().max(200).default(""),
  loc: z.string().trim().max(80).default(""),
});
export type SimilarCompaniesQuery = z.infer<typeof similarCompaniesQuerySchema>;

const publicJobUrlSchema = z.string().max(2048).url().refine(value => {
  try {
    const url = new URL(value);
    return (url.protocol === "https:" || url.protocol === "http:") && !url.username && !url.password;
  } catch {
    return false;
  }
}, "Use a public careers link");

export const similarCompanyJobSchema = z.strictObject({
  id: z.number().int().positive(),
  title: z.string().trim().min(1).max(300),
  locations: z.array(z.string().trim().min(1).max(120)).max(20),
  applyUrl: publicJobUrlSchema,
});
export type SimilarCompanyJob = z.infer<typeof similarCompanyJobSchema>;

export const similarCompanySchema = z.strictObject({
  slug: companySlugSchema,
  name: z.string().trim().min(1).max(160),
  jobs: z.array(similarCompanyJobSchema).min(1).max(SIMILAR_JOB_LIMIT),
  syncedAt: z.string().datetime(),
});
export type SimilarCompany = z.infer<typeof similarCompanySchema>;

/** Public projection only: company names and open jobs, never employee records. */
export const similarCompaniesResponseSchema = z.strictObject({
  companies: z.array(similarCompanySchema).max(SIMILAR_COMPANY_LIMIT),
}).superRefine(({ companies }, context) => {
  if (new Set(companies.map(company => company.slug)).size !== companies.length) {
    context.addIssue({ code: "custom", message: "List each company once", path: ["companies"] });
  }
  for (let index = 0; index < companies.length; index += 1) {
    const company = companies[index];
    if (new Set(company.jobs.map(job => job.id)).size !== company.jobs.length) {
      context.addIssue({ code: "custom", message: "List each job once", path: ["companies", index, "jobs"] });
    }
  }
});
export type SimilarCompaniesResponse = z.infer<typeof similarCompaniesResponseSchema>;
