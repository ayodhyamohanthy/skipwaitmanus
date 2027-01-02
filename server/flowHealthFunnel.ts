import { isDemandEligibleSeeker } from "../shared/companyDemand";
import { isExcludedFunnelActor } from "../shared/activationFunnel";

// D-637 (ADMIN-flow-health-funnel): the admin flow-health "Referral funnel" counts claims and
// decisions from the durable request history, not the row's current shape.
// - A personal-link ask carries referrerId from creation while pending (D-050), so referrerId
//   cannot prove an employee acted.
// - A pass, claim lapse, allocation lapse or step-back resets referrerId to null, so a real claim
//   would vanish.
// - A seeker withdrawal or an unclaimed expiry is not a referral decision, while a pass returns
//   the request to pending.
// Counts only: joined account scope is used internally; no identity or per-person row is returned.
//
// `review` is the approval written by the claimed-request review route
// (server/db.ts reviewReferralRequest) and is listed beside approve in the same way as
// DECISION_ACTIONS and PUBLIC_PROOF_DECISION_ACTIONS.
export const FLOW_HEALTH_CLAIM_ACTIONS = ["claim", "approve", "review", "pass", "decline"] as const;
export const FLOW_HEALTH_DECISION_ACTIONS = ["approve", "review", "pass", "decline"] as const;
/** D-180000 (D-71000): a rules request closed by its release path ends `declined` with no decision. */
export const FLOW_HEALTH_RELEASE_ACTIONS = ["claim_lapse", "step_back", "referred_lapse"] as const;
/** Every transition action the funnel query reads; a superset of the decision actions. */
export const FLOW_HEALTH_TRANSITION_ACTIONS = [...FLOW_HEALTH_CLAIM_ACTIONS, ...FLOW_HEALTH_RELEASE_ACTIONS] as const;

/** Legacy rows that ended in an employee decision before transition events existed. */
export const FLOW_HEALTH_LEGACY_DECIDED_STATUSES = ["approved", "declined", "intro_made", "interview", "offer"] as const;

const CLAIM_ACTIONS: ReadonlySet<string> = new Set(FLOW_HEALTH_CLAIM_ACTIONS);
const DECISION_ACTIONS: ReadonlySet<string> = new Set(FLOW_HEALTH_DECISION_ACTIONS);
const RELEASE_ACTIONS: ReadonlySet<string> = new Set(FLOW_HEALTH_RELEASE_ACTIONS);
const LEGACY_DECIDED_STATUSES: ReadonlySet<string> = new Set(FLOW_HEALTH_LEGACY_DECIDED_STATUSES);

export type FlowHealthFunnelRequest = {
  id: number;
  status: string;
  referrerId: number | null;
  waitingForCoverage: boolean;
  /** D-807: the real-ask scope fields the flow-health query already reads. */
  companyDomain?: string | null;
  role?: string | null;
  userSuspended?: boolean | null;
  personSuspended?: boolean | null;
  /** D-900000000000: the seeker account's email for the operator-domain rule (never returned). */
  email?: string | null;
};

export type FlowHealthFunnelTransition = {
  referralRequestId: number;
  action: string;
  /** BUG-8387: joined actor scope, used only to exclude non-market activity. */
  actorUserId?: number | null;
  role?: string | null;
  userSuspended?: boolean | null;
  personSuspended?: boolean | null;
  email?: string | null;
};

export type FlowHealthFunnel = {
  requestsCreated: number;
  requestsClaimed: number;
  decisionsRecorded: number;
  waitingForCoverage: number;
};

/**
 * Build the four lifetime funnel numbers.
 *
 * - `requestsClaimed`: distinct requests a verified employee acted on — a claim, approve, review,
 *   pass or decline transition, or a legacy decided status.
 * - `decisionsRecorded`: distinct requests with a recorded approve, review, pass or decline
 *   transition, or a legacy decided status. A withdrawal or unclaimed expiry never counts.
 * - D-180000: a rules request closed to `declined` by a release action (`claim_lapse`, `step_back`,
 *   `referred_lapse`) with no decision action is not a legacy decided row; only its real claim or
 *   approve transition counts.
 * - `waitingForCoverage`: pending requests whose row is waiting for company coverage (D-733).
 * - Transitions for ids outside `requests` are ignored so filtered-out (sandbox) requests never count.
 * - D-807: the real-ask scope (operator domains, admin accounts, suspended users and suspended
 *   canonical people) is applied before every count, the same rule as the coverage-gap table and
 *   the D-018 baseline (D-593/D-704/D-710).
 * - BUG-8387: known excluded actors never advance a count. When decision history exists, it is
 *   authoritative; current status cannot restore an excluded decision through the legacy fallback.
 *   Actor-less history and genuinely history-free legacy decisions keep their existing behavior.
 */
export function buildFlowHealthFunnel(
  requests: readonly FlowHealthFunnelRequest[],
  transitions: readonly FlowHealthFunnelTransition[],
  operatorDomains: readonly string[] = [],
): FlowHealthFunnel {
  const operator = new Set(operatorDomains.map(domain => domain.trim().toLowerCase()).filter(Boolean));
  const realRequests = requests.filter(request => !operator.has((request.companyDomain ?? "").trim().toLowerCase()) && isDemandEligibleSeeker(request, operatorDomains));
  const requestIds = new Set(realRequests.map(request => request.id));
  const claimed = new Set<number>();
  const decided = new Set<number>();
  // D-180000 (D-71000): a rules request closed to `declined` by claim_lapse/step_back/referred_lapse
  // with no decision action is a release close, not a legacy decided row; its real claim/approve
  // transitions (if any) still count through the loop below.
  const releaseActionIds = new Set<number>();
  // Raw evidence is collected before actor filtering: an excluded decision must also prevent
  // current status from being mistaken for a decision made before transition history existed.
  const decisionActionIds = new Set<number>();
  for (const transition of transitions) {
    if (!requestIds.has(transition.referralRequestId)) continue;
    if (RELEASE_ACTIONS.has(transition.action)) releaseActionIds.add(transition.referralRequestId);
    if (DECISION_ACTIONS.has(transition.action)) decisionActionIds.add(transition.referralRequestId);
  }
  for (const request of realRequests) {
    const releaseClosedWithoutDecision = request.status === "declined" && releaseActionIds.has(request.id) && !decisionActionIds.has(request.id);
    if (LEGACY_DECIDED_STATUSES.has(request.status) && !decisionActionIds.has(request.id) && !releaseClosedWithoutDecision) {
      claimed.add(request.id);
      decided.add(request.id);
    }
  }
  for (const transition of transitions) {
    if (!requestIds.has(transition.referralRequestId)) continue;
    if (transition.actorUserId != null && isExcludedFunnelActor(transition, operatorDomains)) continue;
    if (CLAIM_ACTIONS.has(transition.action)) claimed.add(transition.referralRequestId);
    if (DECISION_ACTIONS.has(transition.action)) decided.add(transition.referralRequestId);
  }
  return {
    requestsCreated: realRequests.length,
    requestsClaimed: claimed.size,
    decisionsRecorded: decided.size,
    waitingForCoverage: realRequests.filter(request => request.status === "pending" && request.waitingForCoverage === true).length,
  };
}
