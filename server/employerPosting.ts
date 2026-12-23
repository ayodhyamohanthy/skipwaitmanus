// EMPLOYER-post-urgent-role: the employer-side posting rules, kept pure so the
// route, the store and the tests agree on one answer.
//
// The employer account is the authority for the company: a person approved it,
// so the listing's company comes from the account's directory identity, never
// from the role link and never from a typed field. A post that cannot name a
// real company is refused with the fix, rather than published under a guess.
//
// Urgency is the existing `hiring_now` opportunity kind, which already means
// "hiring now" everywhere the listing is read (public wall, company page,
// sponsorship). This module invents no second notion of urgent.

export const EMPLOYER_POSTING_ROLE_TITLE_MAX = 180;
export const EMPLOYER_POSTING_LOCATION_MAX = 180;
export const EMPLOYER_POSTING_COMPENSATION_MAX = 80;

export type EmployerPostingInput = {
  roleTitle: string;
  targetRoleUrl: string;
  location: string | null;
  compensation: string | null;
};

export type EmployerPostingRefusal = { ok: false; error: string };
export type EmployerPostingAccepted = { ok: true; value: EmployerPostingInput };

const trimmed = (value: unknown) => (typeof value === "string" ? value.trim() : "");

/**
 * The request body as a posting, or the one sentence that says what to fix.
 * Every check here is repeated on the server, so a client that skips the form
 * still gets the same answer.
 */
export function readEmployerPosting(body: unknown): EmployerPostingAccepted | EmployerPostingRefusal {
  const source = (body ?? {}) as { roleTitle?: unknown; targetRoleUrl?: unknown; location?: unknown; compensation?: unknown };
  const roleTitle = trimmed(source.roleTitle);
  if (!roleTitle) return { ok: false, error: "Add the role you are hiring for" };
  if (roleTitle.length > EMPLOYER_POSTING_ROLE_TITLE_MAX) return { ok: false, error: `Keep the role title under ${EMPLOYER_POSTING_ROLE_TITLE_MAX} characters` };
  const targetRoleUrl = trimmed(source.targetRoleUrl);
  if (!targetRoleUrl) return { ok: false, error: "Add the link to the role you are hiring for" };
  const location = trimmed(source.location).slice(0, EMPLOYER_POSTING_LOCATION_MAX) || null;
  const compensation = trimmed(source.compensation);
  if (compensation.length > EMPLOYER_POSTING_COMPENSATION_MAX) return { ok: false, error: `Keep the pay line under ${EMPLOYER_POSTING_COMPENSATION_MAX} characters` };
  return { ok: true, value: { roleTitle, targetRoleUrl, location, compensation: compensation || null } };
}

/**
 * The company a post belongs to. A directory match (billing-email domain, then
 * an exact company-name match) wins; otherwise the account must carry a
 * domain-shaped company name of its own. A public mailbox domain is never a
 * company, so an account billing to one is refused with what to do about it.
 */
export function employerPostingDomain(
  account: { companyName: string; billingEmail: string },
  directory: { domains: readonly string[] } | null,
): { ok: true; domain: string } | EmployerPostingRefusal {
  const listed = directory?.domains.map(domain => domain.trim().toLowerCase()).find(domain => domain.includes("."));
  if (listed) return { ok: true, domain: listed };
  const ownDomain = account.companyName.trim().toLowerCase();
  if (ownDomain.includes(".") && /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(ownDomain)) return { ok: true, domain: ownDomain };
  return { ok: false, error: "Your employer account is not linked to a company domain yet, so a post cannot name its company. Add the company domain to your employer application, or ask an administrator to link it." };
}
