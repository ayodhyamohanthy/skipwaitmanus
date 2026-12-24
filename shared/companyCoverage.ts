// ACTIVATION-coverage-before-resume (#99): a seeker learns whether a company has any verified
// employee on SkipWait before spending a resume and a sign-in on a request nobody can review.
//
// The answer is the directory's own referrerPresence, reduced to a coarse state: "covered" (at
// least one verified, unsuspended referrer with a current work email at that domain) or "waiting"
// (nobody yet). No names, no emails, no per-person rows, no exact employee count: the founder's
// question in #99 about showing a number is answered by showing none (D-174 public payload).
// The waiting wording is D-439's owner-approved line, not a new promise: a request at a company
// with nobody yet still goes there as employees join, waits privately, and spends nothing until a
// verified employee can see it (D-034/D-047, D-363, D-153).
import { z } from "zod";
import { noReferrerYetExplainer, referrerPresenceLabel } from "./referrerPresenceCopy";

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
});
export type CompanyCoverageResponse = z.infer<typeof companyCoverageResponseSchema>;

export function normalizeCoverageDomain(value: string): string {
  return value.trim().toLowerCase().replace(/^www\./, "");
}

/** The line under "Company identified", before the resume step. */
export function companyCoverageLine(state: CompanyCoverageState, companyName?: string | null): string {
  return state === "covered"
    ? "Verified employees review requests here."
    : referrerPresenceLabel("none", companyName);
}

/** The one-sentence explanation under the waiting line; covered companies need none. */
export function companyCoverageExplainer(state: CompanyCoverageState, companyName?: string | null): string | undefined {
  if (state === "covered") return undefined;
  const name = companyName?.trim();
  return name
    ? noReferrerYetExplainer(name)
    : "Send your request now. It goes to verified employees there as they join SkipWait, and nothing is spent until one can see it.";
}
