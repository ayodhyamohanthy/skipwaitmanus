import { ASK_LEVEL_COST_CLIENT } from "@/lib/goalFlags";
import { addCreditPhrase, creditUsedPhrase, CREDIT_ENDED_CAVEAT } from "@shared/moneyCopy";
import { askDaysLeft, askDaysShown, isPostApprovalReferralStatus } from "@shared/referral";
import { companyIdentityOf, isUnknownCompany, type CompanyIdentitySource } from "@shared/companies";
import type { ThreadRequest, ThreadRole } from "@/lib/threadApi";

/** Kit v4 thread stages, in order. */
export const STAGES = ["Requested", "Accepted", "Referred", "Interviewing", "Offer", "Hired"] as const;
export type Stage = (typeof STAGES)[number];
/** The seeker-recorded milestones after "Referred", in order (moved here from the retired kit ThreadDecisionPanels, D-048-K-kit). */
export const SEEKER_MILESTONES = [
  { status: "interview", stage: "Interviewing" },
  { status: "offer", stage: "Offer" },
  { status: "closed", stage: "Hired" },
] as const;
/** Kit stage label for the request, including the kit's terminal states. */
export type StageLabel = Stage | "Declined" | "Expired" | "Withdrawn";

/**
 * Map live status to the kit vocabulary. An unclaimed ask that reached its
 * shelf life is closed by the server with no referrer: that is "Expired",
 * never "Hired". A claimed request is closed only by the Hired milestone.
 */
export function stageOf(request: Pick<ThreadRequest, "status" | "referrerId">): StageLabel {
  switch (request.status) {
    case "pending": return "Requested";
    case "approved": return "Accepted";
    case "intro_made": return "Referred";
    case "interview": return "Interviewing";
    case "offer": return "Offer";
    case "closed": return request.referrerId === null ? "Expired" : "Hired";
    case "declined": return "Declined";
    case "withdrawn": return "Withdrawn";
  }
}

export function stageIndex(stage: StageLabel): number {
  return STAGES.indexOf(stage as Stage);
}

/** Accepted and later: identities, resume and messages are open. */
export function isAccepted(request: Pick<ThreadRequest, "status" | "referrerId">): boolean {
  return isPostApprovalReferralStatus(request.status) && request.referrerId !== null;
}

export function canMessage(role: ThreadRole, request: Pick<ThreadRequest, "status" | "referrerId">): boolean {
  if (role === "referrer-pending") return false;
  return isAccepted(request);
}

/** The company directory's display name, resolved by the server ("wipro.com" -> "Wipro"); the raw domain otherwise. */
export function companyName(request: CompanyIdentitySource): string {
  return companyIdentityOf(request).name;
}

export function companyInitials(request: CompanyIdentitySource): string {
  return companyIdentityOf(request).mark;
}

/** FIRSTVISIT-inbox-alerts: an anonymous pass shown on the request itself, with the seeker's next step. */
export function seekerPassedCopy(request: Pick<ThreadRequest, "companyDomain" | "companyName" | "companyInitials">): string {
  const unknown = isUnknownCompany(request);
  const company = companyName(request);
  const who = unknown ? "referrer" : `${company} referrer`;
  const others = unknown ? "another verified employee" : `another verified employee at ${company}`;
  // COVERAGE-truth (owner, 3 Jan 2027): never promise "other verified employees" when the company has none.
  // The copy says only what holds either way: it stays open, it costs nothing, and an employee who joins can see it.
  return `A verified ${who} passed on your request. It stays open and costs nothing; if ${others} joins, they can see it. You can leave it open or withdraw it.`;
}

/**
 * Seeker waiting line for a pending ask, with the real expiry when it applies. A personal-link ask its
 * employee has not acted on (D-050) is with that one employee and expires like an unclaimed ask.
 * A waiting ask (D-034) has reached no employee and waits at no cost — no expiry countdown applies;
 * a held ask (D-047) has an available employee but no credit, so the next step is adding one.
 */
export function seekerWaitingCopy(request: Pick<ThreadRequest, "companyDomain" | "companyName" | "companyInitials" | "referrerId" | "createdAt" | "heldForReferrer" | "queueStatus" | "passedAt">, nowMs: number = Date.now()): string {
  // An ask from a shared job link can have no employer on record: say "the company", never the platform's own domain.
  const unknown = isUnknownCompany(request);
  const company = companyName(request);
  const referrer = unknown ? "referrer at the company" : `${company} referrer`;
  const employee = unknown ? "employee at the company" : `${company} employee`;
  const held = request.referrerId !== null && request.heldForReferrer === true;
  if (request.referrerId !== null && !held) return `A verified ${employee} is reviewing your request. We'll notify you the moment it's accepted.`;
  // FIRSTVISIT-inbox-alerts: after an employee passes, the request page says so instead of plain Waiting.
  if (request.referrerId === null && !held && request.passedAt) return seekerPassedCopy(request);
  if (request.queueStatus === "held_for_credit") return `A verified ${employee} can see referral requests now. ${addCreditPhrase(ASK_LEVEL_COST_CLIENT)} to send yours.`;
  if (request.queueStatus === "waiting_for_coverage") return `No verified ${employee} is available yet. Your referral request waits at no cost, and when one can see it, ${creditUsedPhrase(ASK_LEVEL_COST_CLIENT)} — we'll notify you.`;
  const days = askDaysShown({ createdAt: request.createdAt }, nowMs);
  const when = days === null || days < 0 ? null : days === 0 ? "Expires today" : days === 1 ? "Expires tomorrow" : `Expires in ${days} days`;
  if (held) {
    const lead = `Sent privately to the ${unknown ? "employee" : `${company} employee`} whose link you used.`;
    return when ? `${lead} ${when} if they don't respond. Your credit comes back, ${CREDIT_ENDED_CAVEAT}.` : lead;
  }
  if (!when) return `Waiting for a verified ${referrer}.`;
  return `Waiting for a verified ${referrer}. ${when} if nobody accepts. Your credit comes back, ${CREDIT_ENDED_CAVEAT}.`;
}

/** Referrer-side pending line: the real expiry first, then the existing "no reply needed" reassurance. */
export function referrerPendingCopy(request: Pick<ThreadRequest, "createdAt">, nowMs: number = Date.now()): string {
  const base = "No reply needed to pass — but a quick answer helps.";
  const days = askDaysShown({ createdAt: request.createdAt }, nowMs);
  if (days === null || days < 0) return base;
  const when = days === 0 ? "Expires today." : days === 1 ? "Expires tomorrow." : `Expires in ${days} days.`;
  return `${when} ${base}`;
}
