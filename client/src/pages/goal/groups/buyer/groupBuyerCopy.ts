// GROUP-buyer-ui (§6.10, D-413): plain copy for the buyer flow. No price is invented here:
// the server quote is the only source of amounts; plan labels and included counts come from the
// frozen plan family, and the renewal terms restate the approved D-413 (4) policy.
import {
  BAND_LEVELS, LEVEL_DISPLAY_NAME, PLAN_FAMILY, PLAN_FAMILY_IDS,
  type PlanFamilyId, type ReferralLevel,
} from "@shared/planFamily";
import {
  GROUP_PLAN_ALLOCATION_STATES, GROUP_PLAN_COMPONENT_STATES, GROUP_PLAN_ORDER_STATES,
  type GroupPlanAllocationState, type GroupPlanComponentState, type GroupPlanOrderState,
} from "@shared/groupPlan";

export const GROUPS_PAGE_TITLE = "Groups";

export const PLAN_LABEL: Record<PlanFamilyId, string> = Object.fromEntries(
  PLAN_FAMILY.map(plan => [plan.id, plan.label]),
) as Record<PlanFamilyId, string>;

export const PLAN_INCLUDED: Record<PlanFamilyId, string> = Object.fromEntries(
  PLAN_FAMILY.map(plan => {
    const parts = Object.entries(plan.includedReferrals)
      .filter(([, count]) => count > 0)
      .map(([level, count]) => `${count} ${LEVEL_DISPLAY_NAME[level as ReferralLevel]}`);
    return [plan.id, `Includes ${parts.join(" and ")} referrals a month`];
  }),
) as Record<PlanFamilyId, string>;

export const PLAN_BY_APPLICATION: Record<PlanFamilyId, boolean> = Object.fromEntries(
  PLAN_FAMILY.map(plan => [plan.id, plan.byApplication === true]),
) as Record<PlanFamilyId, boolean>;

export const LEVEL_LABEL: Record<ReferralLevel, string> = LEVEL_DISPLAY_NAME;

export const ORDER_STATE_LABEL: Record<GroupPlanOrderState, string> = {
  draft: "Draft",
  quoted: "Quoted",
  creating_checkout: "Starting checkout",
  pending_payment: "Waiting for payment",
  partially_paid: "Partially paid",
  paid: "Paid",
  activating: "Activating benefits",
  complete: "Complete",
  requires_review: "Needs review",
  cancelled: "Cancelled",
};

export const ALLOCATION_STATE_LABEL: Record<GroupPlanAllocationState, string> = {
  awaiting_payment: "Waiting for payment",
  paid: "Paid — waiting for the candidate to claim",
  claimed: "Candidate claimed",
  activating: "Activating benefits",
  active: "Benefits active",
  requires_review: "Needs review",
  refunded: "Refunded",
  cancelled: "Cancelled",
};

export const ALLOCATION_PROGRESS: Record<GroupPlanAllocationState, string> = {
  awaiting_payment: "We update this seat when the payment provider confirms the payment.",
  paid: "We email the candidate to claim their seat; our team retries a failed activation email.",
  claimed: "The candidate claimed their seat. Their full monthly term starts now.",
  activating: "The candidate claimed their seat; we are activating their benefits.",
  active: "The candidate's benefits are active for this monthly term.",
  requires_review: "This seat needs a review by our team. Nothing else is charged.",
  refunded: "This seat was refunded under the current Refund Policy.",
  cancelled: "This seat was cancelled.",
};

export const COMPONENT_STATE_LABEL: Record<GroupPlanComponentState, string> = {
  pending: "Pending",
  creating_checkout: "Starting checkout",
  pending_payment: "Waiting for payment",
  paid: "Paid",
  requires_review: "Needs review",
  cancelled: "Cancelled",
  refunded: "Refunded",
};

export const COMPONENT_PURPOSE_LABEL: Record<"plan" | "referrals", string> = {
  plan: "Monthly plan",
  referrals: "Extra referrals",
};

export const COMPONENT_KIND_LABEL: Record<"recurring" | "one_time", string> = {
  recurring: "Recurring monthly",
  one_time: "One-time",
};

export const RENEWAL_TERMS: readonly string[] = [
  "You are the payer and renewer for every seat in this group.",
  "Each candidate's seat starts its own full monthly term when the candidate claims it. A one-seat addition starts its own term and changes no existing seat.",
  "No proration: a seat starts a full month when claimed.",
  "A paid seat nobody has claimed stays claimable for that term and carries no new refund promise beyond the current Refund Policy.",
  "A candidate who already holds an active paid plan is left out before payment, so nobody pays twice.",
];

export const GROUPS_OFFLINE = "You’re offline. Connect to load or change your group order.";
export const GROUPS_NETWORK_ERROR = "We could not reach skipwait.me. Check your connection and try again.";
export const GROUPS_LOAD_ERROR = "We could not load that group order. Try again.";
export const GROUPS_QUOTE_ERROR = "We could not get a quote for this group. Check the details and try again.";
export const GROUPS_CONFIRM_ERROR = "We could not confirm this quote. Get a fresh quote and try again.";
export const GROUPS_CHECKOUT_ERROR = "We could not start the payment. Nothing was charged twice.";
export const GROUPS_RECOVERY_ERROR = "We could not refresh this order’s status. Try again.";

const ERROR_COPY: Readonly<Record<string, string>> = {
  not_available: "Group Plan is not available right now.",
  not_found: "We could not find that group order.",
  sign_in_required: "Sign in to continue with your group order.",
  forbidden_origin: "Use SkipWait to change this group order.",
  invalid_input: "Check the details and try again.",
  quote_changed: "That quote changed or expired. Get a fresh quote before paying.",
  group_terms_unconfirmed: "Group Plan terms are not confirmed yet. Nothing has been charged.",
  founding_full: "Founding places for this plan are taken. Nothing has been charged.",
  unsupported_composition: "This group order cannot be checked out yet. Nothing has been charged.",
  checkout_key_used: "This checkout was already started or expired. Start a new checkout; nothing has been charged.",
  idempotency_conflict: "This checkout key was already used for a different request.",
  requires_review: "The checkout was created but its binding could not be saved. Retry to recover the same checkout; nothing was charged twice.",
  invalid_transition: "This group order cannot continue in its current state.",
  provider_error: "The payment provider could not open the checkout. Retry to reconcile the same checkout.",
  provider_timeout: "The payment provider timed out. Retry to reconcile the same checkout before starting another.",
  provider_unavailable: "Payments are not available right now. Retry to reconcile the same checkout.",
  rate_limited: "Too many requests. Wait a minute and try again.",
  unavailable: "We could not complete that Group Plan request. Try again.",
  network: GROUPS_NETWORK_ERROR,
  invalid_response: "We could not read the Group Plan response. Try again.",
};

export function buyerErrorMessage(code: string | undefined, fallback: string): string {
  if (code && ERROR_COPY[code]) return ERROR_COPY[code];
  return fallback;
}

/** Minor units (paise/cents) to a plain currency string; the server quote owns the amount. */
export function formatMinor(amount: number, currency: string): string {
  const major = amount / 100;
  return `${currency} ${major % 1 === 0 ? major.toFixed(0) : major.toFixed(2)}`;
}

export function formatQuoteExpiry(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "soon";
  return new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(date);
}

export function planExtras(plan: PlanFamilyId): readonly ReferralLevel[] {
  return BAND_LEVELS[plan];
}

export function planOptions(): readonly PlanFamilyId[] {
  return PLAN_FAMILY_IDS;
}

export function isOrderState(value: string): value is GroupPlanOrderState {
  return (GROUP_PLAN_ORDER_STATES as readonly string[]).includes(value);
}

export function isAllocationState(value: string): value is GroupPlanAllocationState {
  return (GROUP_PLAN_ALLOCATION_STATES as readonly string[]).includes(value);
}

export function isComponentState(value: string): value is GroupPlanComponentState {
  return (GROUP_PLAN_COMPONENT_STATES as readonly string[]).includes(value);
}
