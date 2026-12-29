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
// 29 Dec 2026: two sentences corrected, the wording otherwise untouched. The waiting line said the request
// was "already in line" before anything had been sent, which is the opposite of what the page has done at that
// point; it now says the seeker can still send it (#99's own words: "No verified employee yet. You can still
// send"). The cost sentence said "costs nothing" with no condition, the one money claim on the surface that
// dropped it; it now carries the same condition every other surface states, in the product's existing words
// (GoalSkippy's "costs nothing until a verified employee can see it", COVERAGE_WAIT_REASON's "nothing is used
// until then"), pointed at the company. "We'll tell you the moment one picks it up" is unchanged and holds:
// the pickup notification is sent inline by the decision route, with the hourly coverage-delivery-retry as
// backstop (#6396 records the provenance).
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

/**
 * What a client reads: the fields it uses, and nothing else. `z.object` strips unknown keys, so a field the
 * server adds later cannot blank a line the client already knows how to draw.
 *
 * 27 Dec 2026: the strict schema above blanked /start's coverage line for about an hour, for every visitor,
 * when the API shipped `companySlug` ahead of the web build and the deployed client's strict parse rejected
 * the response it had not been built for. The API container deploy is the gate, so the API always lands
 * first; a strict receiver turns that order into a live gap. The server stays strict about what it emits -
 * the leniency belongs at the boundary that receives it.
 */
export const companyCoverageClientSchema = z.object({
  domain: z.string().regex(COMPANY_COVERAGE_DOMAIN_PATTERN),
  state: companyCoverageStateSchema,
  companyName: z.string().trim().min(1).max(160).optional(),
  companySlug: companySlugSchema.optional(),
});
export type CompanyCoverageClientResponse = z.infer<typeof companyCoverageClientSchema>;

export function normalizeCoverageDomain(value: string): string {
  return value.trim().toLowerCase().replace(/^www\./, "");
}

/** The line under "Company identified", before the resume step. */
export function companyCoverageLine(state: CompanyCoverageState, companyName?: string | null): string {
  if (state === "covered") return "Verified employees review requests here.";
  const name = companyName?.trim();
  return name
    ? `No one at ${name} can review your request yet, but you can still send it.`
    : "No one at this company can review your request yet, but you can still send it.";
}

/**
 * The one-sentence explanation under the waiting line; covered companies need none.
 *
 * COPY-coverage-promise (checked 28 Dec 2026, from the code rather than the intent): both promises in this sentence
 * are backed, and this note says by what, so the next person editing the line knows what they would be breaking.
 *
 * "your request is there waiting for them" - enrollment delivers a waiting ask to the new employee in the same
 * transaction (completeWorkEmailOtpEnrollment / saveVerifiedWorkEmail -> server/coverageDelivery.ts), with the hourly
 * "coverage-delivery-retry" job as the backstop (COVERAGE_WAITING_BATCH = 100 asks per window, oldest first).
 *
 * "We'll tell you the moment one picks it up" - the decision route notifies the seeker synchronously: an in-app
 * notification and a transactional email (server/privateReferralRoutes.ts, notifyInApp / notifyEmail, wired to
 * db.createNotification and sendTransactionalEmail at server/_core/index.ts:456). No sweep sits in that path, so "the
 * moment" is accurate. Both sends are fire-and-forget and swallow a failure, so a failed email is silent and the
 * in-app notice is what remains.
 *
 * Delivery itself also tells the seeker: a coverage_delivered notification plus an enqueued push (server/db.ts).
 */
export function companyCoverageExplainer(state: CompanyCoverageState, companyName?: string | null): string | undefined {
  if (state === "covered") return undefined;
  const name = companyName?.trim();
  const joined = name ? `a verified ${name} employee` : "a verified employee there";
  return `Send it now. It stays private and costs nothing until ${joined} can see it. The moment ${joined} joins SkipWait, your request is there waiting for them, with your profile and resume attached. We'll tell you the moment one picks it up.`;
}
