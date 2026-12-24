// COMPANY-directory-create-path (D-573, owner, Dec 21 2026): the guarded shape of an admin bulk
// import of directory companies. A row is exactly an admin create (shared/companies.ts) plus the
// source URL the admin read the company's own site at, so what is written is what was previewed.
// Nothing here can update a company: a domain or slug that is already taken is skipped, never
// overwritten (D-086: no invented companies; the owner's 21 Dec rule: a wrong domain is worse
// than a missing company).
import { z } from "zod";
import { adminCompanyCreateSchema } from "./companies";

/** One import is one sitting: large enough for a country list, small enough to read on screen. */
export const COMPANY_IMPORT_MAX_ROWS = 100;
/** How many rows one apply request writes before it answers with the offset to continue from. */
export const COMPANY_IMPORT_APPLY_CHUNK = 10;

export const companyImportRowSchema = adminCompanyCreateSchema.extend({
  /** The employer's own page the admin read the name and domain on. Shown before anything is written. */
  sourceUrl: z.string().trim().url().max(2048),
});
export type CompanyImportRow = z.infer<typeof companyImportRowSchema>;

export const companyImportRequestSchema = z.strictObject({
  rows: z.array(companyImportRowSchema).min(1).max(COMPANY_IMPORT_MAX_ROWS),
  /** false previews; true writes the rows the preview marked "add". */
  apply: z.boolean().default(false),
  /** The planHash the admin saw. Required when apply is true; a stale hash is refused. */
  planHash: z.string().regex(/^[a-f0-9]{64}$/).optional(),
  /**
   * COMPANY-import-chunked (owner, 21 Dec 2026): the apply writes a bounded slice per request and answers where it
   * stopped, so a long list can never outlive the edge's own request limit and come back as a proxy error page
   * instead of this route's JSON. 0 starts at the top; the client sends the nextOffset it was given.
   */
  offset: z.number().int().min(0).max(COMPANY_IMPORT_MAX_ROWS).default(0),
});
export type CompanyImportRequest = z.infer<typeof companyImportRequestSchema>;

/**
 * add: the domain and slug are free and the domain resolves, so the row may be written.
 * skip: a company already owns this domain or slug. The row is left alone, never updated.
 * reject: the row cannot be written (a domain that does not resolve, a malformed domain).
 */
export const companyImportDecisionSchema = z.enum(["add", "skip", "reject"]);
export type CompanyImportDecision = z.infer<typeof companyImportDecisionSchema>;

export const companyImportPlanRowSchema = z.object({
  name: z.string(),
  primaryDomain: z.string(),
  slug: z.string(),
  sourceUrl: z.string(),
  decision: companyImportDecisionSchema,
  reason: z.string().optional(),
});
export type CompanyImportPlanRow = z.infer<typeof companyImportPlanRowSchema>;

export const companyImportPlanSchema = z.object({
  /** SHA-256 over every row's name, domain and source, in order: the exact list the admin saw. */
  planHash: z.string(),
  counts: z.object({ add: z.number(), skip: z.number(), reject: z.number() }),
  rows: z.array(companyImportPlanRowSchema),
});
export type CompanyImportPlan = z.infer<typeof companyImportPlanSchema>;
