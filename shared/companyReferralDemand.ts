// KEYWORD-demand (owner, 23 Dec 2026): a seeker can say "refer me here" at a company that has no
// referrer yet, and that intent is kept per company instead of being lost. The count is how we know
// which company to recruit the first referrer at, so it is a growth input, not an empty state.
//
// Honest by construction: this records a wish, never a referrer. It promises only that the person is
// told when a verified employee of that company joins, and the copy says exactly that.
import { z } from "zod";

export const COMPANY_REFERRAL_DEMAND_PATH = "/api/company-referral-demand";
export const ADMIN_COMPANY_REFERRAL_DEMAND_PATH = "/api/admin/company-referral-demand";

/** Where the person said it. Kept because the row that converts best tells us where to put the next one. */
export const companyReferralDemandSources = ["jobs_row", "company_page", "ask"] as const;
export type CompanyReferralDemandSource = (typeof companyReferralDemandSources)[number];

export const companyReferralDemandInputSchema = z.strictObject({
  companySlug: z.string().trim().toLowerCase().regex(/^[a-z0-9][a-z0-9-]{0,63}$/),
  source: z.enum(companyReferralDemandSources),
  /** The role the person was looking at, when the intent came from a row. Never required: the wish is about the company. */
  roleUrl: z.string().url().max(2_048).optional(),
  /** The company's display name when the caller already has it. Optional: the route falls back to the slug. */
  companyName: z.string().trim().min(1).max(120).optional(),
});

export const companyReferralDemandResponseSchema = z.strictObject({
  companySlug: z.string(),
  /** True when this person had already said it: the answer is the same and nothing is counted twice. */
  alreadySaved: z.boolean(),
  /** What the person is told. No referrer is promised, and the promise is one the product keeps. */
  message: z.string(),
});

export const adminCompanyReferralDemandRowSchema = z.strictObject({
  companySlug: z.string(),
  /** Distinct signed-in people who asked to be referred here. */
  seekers: z.number().int().nonnegative(),
  firstAskedAt: z.string(),
  lastAskedAt: z.string(),
});

export const adminCompanyReferralDemandResponseSchema = z.strictObject({
  companies: z.array(adminCompanyReferralDemandRowSchema),
});

export type CompanyReferralDemandInput = z.infer<typeof companyReferralDemandInputSchema>;
export type CompanyReferralDemandResponse = z.infer<typeof companyReferralDemandResponseSchema>;
export type AdminCompanyReferralDemandRow = z.infer<typeof adminCompanyReferralDemandRowSchema>;

/** One sentence, and it is a promise the product keeps: we email when a verified employee joins. A wish carries no request, so it never claims one. */
export function companyReferralDemandMessage(companyName: string): string {
  return `Saved. We will email you when a verified ${companyName} employee joins SkipWait.`;
}

/** The digest line for a saved wish once a verified employee of that company exists (D-1700000). True for a wish: it never claims a request exists. */
export function companyReferralDemandJoinedLine(companyName: string): string {
  return `A verified ${companyName} employee has joined SkipWait, so referral requests there can now reach a verified employee.`;
}
