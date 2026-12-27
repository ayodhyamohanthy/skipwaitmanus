// ACTIVATION-coverage-before-resume (#99): a seeker learns whether a company has any verified
// employee on SkipWait before spending a resume and a sign-in on a request nobody can review.
//
// The answer is the directory's own referrerPresence, reduced to a coarse state: "covered" (at
// least one verified, unsuspended referrer with a current work email at that domain) or "waiting"
// (nobody yet). No names, no emails, no per-person rows, no exact employee count: the founder's
// question in #99 about showing a number is answered by showing none (D-174 public payload).
//
// 27 Dec 2026: at /start the waiting state now says what is true today in the present tense, in the
// owner's own #99 words ("No verified employee yet. You can still send; it waits privately"), and
// /start offers the companies where a verified employee can review the request now (SEEKER-meanwhile,
// D-456). D-439's "goes to <Company> employees as they join" stays on the company page, the drawer
// and /ask, where it replaced a bare dead-end label; here the seeker is about to spend a resume, so a
// line a skimmer can read as "employees will see it" is the defect #99 is about. Nothing is promised:
// a waiting request still waits free and spends nothing until a verified employee can see it
// (D-034/D-047, D-363, D-153).
import { z } from "zod";
import { companySlugSchema } from "./companies";

export const COMPANY_COVERAGE_PATH = "/api/company-coverage";
export const COMPANY_COVERAGE_LIMIT = 60;
export const COMPANY_COVERAGE_WINDOW_MS = 60_000;

/** One lower-case host name, no scheme, no path, no port. */
export const COMPANY_COVERAGE_DOMAIN_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?)+$/;

export const companyCoverageStateSchema = z.enum(["covered", "waiting"]);
export type CompanyCoverageState = z.infer<typeof companyCoverageStateSchema>;

export const companyCoverageResponseSchema = z.strictObject({
  domain: z.string().regex(COMPANY_COVERAGE_DOMAIN_PATTERN),
  state: companyCoverageStateSchema,
  /** The directory's name for the domain, when it knows one. Never a person. */
  companyName: z.string().trim().min(1).max(160).optional(),
  /** The directory's slug for the domain, so /start can name companies that can review now. */
  companySlug: companySlugSchema.optional(),
});
export type CompanyCoverageResponse = z.infer<typeof companyCoverageResponseSchema>;

export function normalizeCoverageDomain(value: string): string {
  return value.trim().toLowerCase().replace(/^www\./, "");
}

/** The line under "Company identified", before the resume step. */
export function companyCoverageLine(state: CompanyCoverageState, companyName?: string | null): string {
  if (state === "covered") return "Verified employees review requests here.";
  const name = companyName?.trim();
  return name ? `Nobody at ${name} can review your request yet.` : "Nobody at this company can review your request yet.";
}

/** The one-sentence explanation under the waiting line; covered companies need none. */
export function companyCoverageExplainer(state: CompanyCoverageState, companyName?: string | null): string | undefined {
  if (state === "covered") return undefined;
  const name = companyName?.trim();
  return name
    ? `You can still send it. It waits privately, and nothing is spent until a verified ${name} employee joins SkipWait.`
    : "You can still send it. It waits privately, and nothing is spent until a verified employee there can see it.";
}
