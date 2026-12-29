// Verified-referrer contract: GET /api/company-referrals/access.
//
// The server alone decides who is a verified referrer: the canonical account's
// profile holds a work-email domain verified for that company
// (server/db.ts getVerifiedWorkEmailAccess -> isVerifiedEmployeeOfCompany), the
// same check the company inbox runs. Every referrer surface gates on this
// response through isVerifiedReferrer, never on the sign-in account's own email
// addresses: a Google SSO session that verified a work email by one-time code
// only carries the personal address, yet it is a verified referrer.
import { z } from "zod";
import { companyIdentityFieldsSchema } from "./companies";

export const REFERRER_ACCESS_PATH = "/api/company-referrals/access";

/** The response the server sends; every field is always present. */
export type ReferrerAccessResponse = {
  verifiedCompanyAccess: boolean;
  workEmailDomain: string | null;
  companyName: string | null;
  companyInitials: string | null;
  /**
   * D-057 (D-245): true only for a verified referrer whose current session has
   * neither a work-email code session nor a fresh in-session step-up proof. The
   * record and the referrer links stay; referrer actions ask for the code first.
   */
  codeRequired?: boolean;
  /**
   * BUG-3154 (D-425, D-497): true only when this verified referrer is admitted to the
   * referrer side of Open to referrals (a listed company's domain, not a sandbox or
   * operator account). Present only when the server checked it; absent on older
   * servers or answers that did not ask, and the home then shows no card section.
   */
  openReferralsAvailable?: boolean;
  /**
   * BUG-3347: true only when this verified referrer can use candidate search (listed
   * company, not a sandbox or operator account). Present only when the server checked
   * it; the home mounts no entry and makes no aggregate request otherwise.
   */
  referrerSearchAvailable?: boolean;
  /**
   * D-31000: true only for a verified referrer whose work email is not current under the
   * shared freshness rule (older than 30 days or hard-bounced, while REVERIFY_ENFORCE
   * is on). Present only when the server sent it; older answers parse as today.
   */
  reverifyRequired?: boolean;
};

/**
 * Parses the access response at the client edge. `verifiedCompanyAccess` is
 * required: a payload without it is an error, never a silent "not verified".
 * Unknown fields are dropped; absent directory name fields read as null.
 */
export const referrerAccessResponseSchema = z.object({
  verifiedCompanyAccess: z.boolean(),
  workEmailDomain: z.string().nullish(),
  // An older server sends no codeRequired: read as false.
  codeRequired: z.boolean().optional(),
  // Absent unless the server computed the open-referrals verdict for this answer.
  openReferralsAvailable: z.boolean().optional(),
  // Absent unless the server computed the candidate-search verdict for this answer.
  referrerSearchAvailable: z.boolean().optional(),
  // Absent unless the server computed the work-email freshness verdict for this answer.
  reverifyRequired: z.boolean().optional(),
  ...companyIdentityFieldsSchema.shape,
}).transform((access): ReferrerAccessResponse => ({
  verifiedCompanyAccess: access.verifiedCompanyAccess,
  workEmailDomain: access.workEmailDomain ?? null,
  companyName: access.companyName ?? null,
  companyInitials: access.companyInitials ?? null,
  // Round-trips unchanged: present only when the server sent it, and never true for an unverified answer.
  ...(access.codeRequired === undefined ? {} : { codeRequired: access.verifiedCompanyAccess && access.codeRequired }),
  ...(access.openReferralsAvailable === undefined ? {} : { openReferralsAvailable: access.verifiedCompanyAccess && access.openReferralsAvailable }),
  ...(access.referrerSearchAvailable === undefined ? {} : { referrerSearchAvailable: access.verifiedCompanyAccess && access.referrerSearchAvailable }),
  ...(access.reverifyRequired === undefined ? {} : { reverifyRequired: access.verifiedCompanyAccess && access.reverifyRequired }),
}));

/** The one verified-referrer predicate: the server granted access for a company domain. */
export function isVerifiedReferrer(access: Pick<ReferrerAccessResponse, "verifiedCompanyAccess" | "workEmailDomain"> | null | undefined): boolean {
  return Boolean(access?.verifiedCompanyAccess && access.workEmailDomain);
}
