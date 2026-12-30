// D-094-ai-in-ui.status-help (packet §4.7, D-264 (3), §15 F3): plain-language
// help for one referral request, retrieved from this catalogue and never
// generated. It is keyed by what the seeker sees - the askView label, plus the
// pending queueStatus for "Waiting" - because one "pending" sentence would be
// false for states as different as "waiting for coverage" and "under review".
// No entry states a money movement: held_for_credit has none and keeps
// requestNote's own line (the MyRequests contract, packet §2). D-094 (3)
// requires "localised"; keying by view lets the i18n foundation carry each
// entry per locale, and the row stops before landing until that ruling and the
// catalogue's approval are accepted (packet §4.9-4.10).
import { ASK_NO_EXPIRY_ENABLED } from "@shared/askNoExpiry";
import { askView } from "./askView";

export const STATUS_HELP_ENABLED = true;

export type WaitingHelpKey = "available_for_review" | "waiting_for_coverage" | "default";
export type StatusHelpKey =
  | "under_review"
  | "accepted"
  | "referred"
  | "interviewing"
  | "offer"
  | "declined"
  | "withdrawn"
  | "closed"
  | "expired"
  | `waiting:${WaitingHelpKey}`;

export type StatusHelp = { readonly title: string; readonly body: string };

/** Everything this module reads from a request; ReferralRequest satisfies it. */
export type StatusHelpSource = {
  status: "pending" | "approved" | "intro_made" | "interview" | "offer" | "declined" | "withdrawn" | "closed";
  referrerId: number | null;
  heldForReferrer?: boolean;
  unclaimedAssignment?: boolean;
  queueStatus?: "available_for_review" | "waiting_for_coverage" | "held_for_credit" | null;
};

/**
 * Candidate entries, drafted from wording already on main and awaiting the
 * approval packet §4.10 requires: askView's labels, askNextLine and
 * requestNote (MyRequests.tsx, requestModel.ts), getJobSeekerReferralState
 * (shared/referral.ts), the D-019(e) privacy rule and D-034's oldest-first
 * delivery. Referral vocabulary only (D-173/D-180); no sentence promises a
 * referral, a yes or an outcome, and none mentions money.
 */
export const STATUS_HELP: Readonly<Record<StatusHelpKey, StatusHelp>> = {
  "waiting:waiting_for_coverage": {
    title: "Waiting for a verified employee",
    // D-379 (3): the 90-day sentence is true only while the legacy close runs; D-174 removes it with the clocks.
    body: ASK_NO_EXPIRY_ENABLED
      ? "No verified employee at this company can see it yet. It stays private while it waits; when one joins, the oldest waiting referrals reach them first."
      : "No verified employee at this company can see it yet. It stays private while it waits; when one joins, the oldest waiting referrals reach them first. If none joins within 90 days, it closes, and you can send it again while you are under your limit.",
  },
  "waiting:available_for_review": {
    title: "With the company's verified employees",
    body: "Verified employees at this company can see your referral now. They can't see your name or files until one of them accepts, and you'll see an update when one decides.",
  },
  "waiting:default": {
    title: "Waiting for a verified employee",
    body: "Your referral is routed privately to verified employees at this company. You'll see an update when one of them decides; nothing here is public.",
  },
  under_review: {
    title: "A verified employee is reviewing it",
    body: "Someone who works there picked it up. Their identity stays private, and so do your name and files, until they accept. There is nothing to do until you see their decision.",
  },
  accepted: {
    title: "Your referrer said yes",
    body: "A verified employee accepted your referral request. Acceptance does not mean the referral has been submitted. If they submit it through the company's own process, they mark it Referred here. Message them in the conversation if you need to share something.",
  },
  referred: {
    title: "Referred",
    body: "Your referrer has submitted the referral. Watch your email for the company's recruiters; the company decides hiring, and your status updates as real milestones happen.",
  },
  interviewing: {
    title: "Interview in progress",
    body: "An interview milestone was recorded for this referral. You or the referrer can update the status when the next real step happens; keep the conversation private.",
  },
  offer: {
    title: "Offer recorded",
    body: "An offer milestone was recorded. This is a factual private update, not a public claim.",
  },
  declined: {
    title: "The referrer declined",
    body: "This request is closed. Your documents stay private, and you can send a new referral request, at this company or another, while you are under your limit.",
  },
  withdrawn: {
    title: "You withdrew this request",
    body: "It is closed and no longer shown to employees. You can send a new referral request while you are under your limit.",
  },
  closed: {
    title: "This request is closed",
    body: "This request is no longer active. Your history and documents stay private. You can send a new referral request while you are under your limit.",
  },
  expired: {
    title: "This request ended without a referrer",
    body: "No verified employee picked it up before it ended. You can send a new referral request, at this company or another, while you are under your limit.",
  },
};

const SETTLED_LABEL_KEYS = {
  "Under review": "under_review",
  "Accepted": "accepted",
  "Referred": "referred",
  "Interviewing": "interviewing",
  "Offer": "offer",
  "Declined": "declined",
  "Withdrawn": "withdrawn",
  "Closed": "closed",
  "Expired": "expired",
} as const satisfies Record<string, StatusHelpKey>;

const isSettledLabel = (label: string): label is keyof typeof SETTLED_LABEL_KEYS => label in SETTLED_LABEL_KEYS;

/** The catalogue key for what this request shows, or null where no entry may exist. */
export function statusHelpKeyFor(source: StatusHelpSource): StatusHelpKey | null {
  const { label } = askView(source);
  if (label === "Waiting") {
    // D-047: a request held for a missing referral cannot be explained without money.
    if (source.queueStatus === "held_for_credit") return null;
    if (source.queueStatus === "waiting_for_coverage") return "waiting:waiting_for_coverage";
    if (source.queueStatus === "available_for_review") return "waiting:available_for_review";
    return "waiting:default";
  }
  return isSettledLabel(label) ? SETTLED_LABEL_KEYS[label] : null;
}

export function statusHelpFor(source: StatusHelpSource): StatusHelp | null {
  const key = statusHelpKeyFor(source);
  return key ? STATUS_HELP[key] : null;
}
