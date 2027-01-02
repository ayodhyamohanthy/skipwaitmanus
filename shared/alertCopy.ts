/**
 * AUDIT-alert-words (D-490 A6; D-173, D-180, D-153): every server-written
 * notification and user-facing referral email body in one module beside
 * shared/moneyCopy.ts, in referral words.
 *
 * Public vocabulary is "referral request"; the noun "ask" and "credit" stay
 * internal (D-180). The buyer-facing unit is the referral; where a charge moves
 * the copy says "the charge", never "credit" (D-173). Each sentence states only
 * what the server actually does: a reopened request is unclaimed again, so its
 * charge is refunded only if the seeker withdraws it before someone picks it up
 * (D-034/D-076, D-411 caveat). server/alertWords.test.ts fails if the banned
 * words return to any server alert or email.
 */
import { CREDIT_ENDED_CAVEAT } from "./moneyCopy";

export type AlertCopy = { title: string; body: string };

/** A reopened request holds its charge until the seeker withdraws it unclaimed. */
const REFUND_ON_WITHDRAW = `If nobody picks it up, you can withdraw it and the charge is refunded, ${CREDIT_ENDED_CAVEAT}.`;

/* ---- Saved alerts, rewards and balances ------------------------------------------------ */

export function slotOpenAlert(companyLabel: string): AlertCopy {
  return {
    title: `Someone inside ${companyLabel} can refer`,
    body: `A verified employee at ${companyLabel} is now open to referral requests. Send your referral request while the door is open.`,
  };
}

export function coverageRewardPendingNotice(role: "inviter" | "joiner"): AlertCopy {
  return role === "inviter"
    ? { title: "Company coverage pending reward", body: "A matching employee verified their work email. One extra referral request unlocks after your next referral request." }
    : { title: "Coverage reward pending", body: "Welcome to private company coverage. One extra referral request unlocks after you accept your first referral request." };
}

export function inviteRewardPendingNotice(role: "inviter" | "joiner"): AlertCopy {
  return role === "inviter"
    ? { title: "Invite reward pending", body: "A friend joined with your link. One extra referral request unlocks after you send your next private referral request." }
    : { title: "Invite reward pending", body: "You joined with an invite. One extra referral request unlocks after you send your first private referral request." };
}

export function inviteRewardsUnlockedNotice(total: number): AlertCopy {
  return {
    title: "Extra referral requests unlocked",
    body: `Your ${total} extra referral request${total === 1 ? " was" : "s were"} added after your referral action.`,
  };
}

export function promoGrantNotice(count: number): AlertCopy {
  return {
    title: `${count} bonus referral requests`,
    body: `Your verified payment earned ${count} bonus referral requests. They expire in 30 days and are used before your monthly referral requests.`,
  };
}

export function adminAdjustmentNotice(count: number): AlertCopy {
  return {
    title: "Referral requests added",
    body: `${count} referral request${count === 1 ? " was" : "s were"} added after a support review.`,
  };
}

/* ---- Withdrawals, expiry and invoices -------------------------------------------------- */

export function reservedInviteClosedNotice(): AlertCopy {
  return {
    title: "Your reserved referral request is no longer available",
    body: "The referral request closed before this reservation was completed, so the invite can no longer be used.",
  };
}

export function reservedInviteOutcomeNotice(outcome: "ask_withdrawn" | "ask_expired"): AlertCopy {
  return {
    title: "Your reserved referral request is no longer available",
    body: outcome === "ask_withdrawn"
      ? "The seeker withdrew their referral request, so this invite can no longer be used."
      : "The referral request expired before this reservation was completed, so the invite can no longer be used.",
  };
}

export function withdrawnReferralNotice(chargeStays: boolean): AlertCopy {
  return {
    title: "Your referral request was withdrawn",
    body: chargeStays
      ? "Your referral request was withdrawn and its open slot is free again. A verified employee previously picked it up, so it stays charged."
      : "Your referral request was withdrawn and its open slot is free again.",
  };
}

export function coverageWithdrawnCopy(): AlertCopy {
  return {
    title: "Your referral request was withdrawn",
    body: "Your referral request never reached an employee, so no referral was used. You can send a new referral request anytime.",
  };
}

export function coverageWaitExpiredCopy(companyDomain: string, waitDays: number): AlertCopy {
  return {
    title: "Your referral request closed — no referral used",
    body: `No verified employee at ${companyDomain} became available within ${waitDays} days, and nothing was used for your referral request. You can send it again anytime.`,
  };
}

export function expiryAfterClaimNotice(chargeStays: boolean): AlertCopy {
  return {
    title: "Your referral request expired",
    body: chargeStays
      ? "Your referral request expired. A verified employee previously picked it up, so it stays charged; its open slot is free again."
      : "Your referral request expired and its open slot is free again.",
  };
}

export function ledgerExpiryNotice(lead: string, refunded: boolean): AlertCopy {
  return refunded
    ? { title: "Your referral request expired — charge refunded", body: `${lead} The charge was refunded; you can send a new referral request anytime.` }
    : { title: "Your referral request expired", body: `${lead} The allowance it came from has ended or is already full, so the charge could not be refunded; you can send a new referral request anytime.` };
}

export type LegacyExpiryRefund = "none" | "returned" | "cycle_ended" | "allowance_full";

export function legacyExpiryNotice(lead: string, refund: LegacyExpiryRefund): AlertCopy {
  switch (refund) {
    case "returned": return { title: "Your referral request expired — charge refunded", body: `${lead} The reserved charge was refunded to your balance; you can send a new referral request anytime.` };
    case "cycle_ended": return { title: "Your referral request expired", body: `${lead} The charge came from an allowance that has since ended, so it could not be refunded; you can send a new referral request anytime.` };
    case "allowance_full": return { title: "Your referral request expired", body: `${lead} Your monthly allowance is already full, so this charge could not be added back; you can send a new referral request anytime.` };
    case "none": return { title: "Your referral request expired — slot freed", body: `${lead} Its open slot is free again; you can send a new referral request anytime.` };
  }
}

/* ---- Pass, lapses and reminders -------------------------------------------------------- */

export function passSeekerNotice(companyDomain: string, input: { reopened: boolean; reasonLabel: string | null }): AlertCopy {
  const reason = input.reasonLabel ? ` (${input.reasonLabel})` : "";
  return {
    title: `Update on your referral request — ${companyDomain}`,
    body: input.reopened
      ? `The employee who was reviewing your request can't take it on${reason}. Your request stays open and costs nothing; if another verified employee at ${companyDomain} joins, they can see it.`
      : `The employee can't help right now${reason}. Your request stays open and costs nothing.`,
  };
}

export const PASS_REOPENED_EMAIL_LINE = "It stays open and costs nothing; if another verified employee at your company joins, they can see it.";

export function decisionReminderNotice(companyDomain: string): AlertCopy {
  return {
    title: "A referral request is waiting for your decision",
    body: `You have a referral request from a ${companyDomain} candidate. Accept or pass when you can. After 48 hours it goes back to your colleagues.`,
  };
}

export function claimLapsedReferrerNotice(companyDomain: string): AlertCopy {
  return {
    title: "A referral request went back to your colleagues",
    body: `You didn't accept or pass within 48 hours, so it's open to other verified employees at ${companyDomain} again.`,
  };
}

export function allocationLapsedReferrerNotice(companyDomain: string): AlertCopy {
  return {
    title: "A referral request went back to your colleagues",
    body: `You didn't respond within 48 hours, so it's open to other verified employees at ${companyDomain} again.`,
  };
}

export function referredLapsedReferrerNotice(companyDomain: string): AlertCopy {
  return {
    title: "An accepted referral request went back to your colleagues",
    body: `It wasn't marked Referred in time, so it's open to other verified employees at ${companyDomain} again.`,
  };
}

export function stepBackReferrerNotice(companyDomain: string): AlertCopy {
  return {
    title: "An accepted referral request went back to your colleagues",
    body: `You stepped back, so it's open to other verified employees at ${companyDomain} again.`,
  };
}

export function claimLapsedSeekerNotice(companyDomain: string): AlertCopy {
  return {
    title: `Update on your referral request — ${companyDomain}`,
    body: `The verified employee who picked up your referral request didn't decide within 48 hours. Your request stays open and costs nothing; if another verified employee at ${companyDomain} joins, they can see it. ${REFUND_ON_WITHDRAW}`,
  };
}

export function allocationLapsedSeekerNotice(companyDomain: string): AlertCopy {
  return {
    title: `Update on your referral request — ${companyDomain}`,
    body: `The verified employee it reached didn't respond within 48 hours. Your request stays open and costs nothing; if another verified employee at ${companyDomain} joins, they can see it. ${REFUND_ON_WITHDRAW}`,
  };
}

export function referredLapsedSeekerNotice(companyDomain: string): AlertCopy {
  return {
    title: `Update on your referral request — ${companyDomain}`,
    body: `The employee who accepted didn't confirm the referral within the deadline. Your request stays open and costs nothing; if another verified employee at ${companyDomain} joins, they can see it. ${REFUND_ON_WITHDRAW}`,
  };
}

export function stepBackSeekerNotice(companyDomain: string): AlertCopy {
  return {
    title: `Update on your referral request — ${companyDomain}`,
    body: `The employee who accepted stepped back, no reflection on you. Your request stays open and costs nothing; if another verified employee at ${companyDomain} joins, they can see it. ${REFUND_ON_WITHDRAW}`,
  };
}

/* ---- Rules-post release notices (D-517 (4), D-71000) ---------------------------------- */

export type RulesReleaseRefund = "refunded" | "not_refunded" | "none";

/** D-517 (4): a rules request stays with its poster alone; a release closes it and never notifies colleagues. */
const RULES_STAYS_WITH_POSTER = "A request sent through a post with rules stays with its poster alone, so it is closed and is not shown to other verified employees";

function rulesReleasedSeekerNotice(lead: string, companyDomain: string, refund: RulesReleaseRefund): AlertCopy {
  const tail = refund === "refunded"
    ? "The charge was refunded; you can send a new referral request anytime."
    : refund === "not_refunded"
      ? "The allowance it came from has ended or is already full, so the charge could not be refunded; you can send a new referral request anytime."
      : "You can send a new referral request anytime.";
  return {
    title: refund === "refunded" ? "Your referral request is closed — charge refunded" : "Your referral request is closed",
    body: `${lead} ${RULES_STAYS_WITH_POSTER} at ${companyDomain}. ${tail}`,
  };
}

export function rulesClaimLapsedReferrerNotice(companyDomain: string): AlertCopy {
  return { title: "A rules referral request closed", body: `You didn't accept or pass within 48 hours. ${RULES_STAYS_WITH_POSTER} at ${companyDomain}.` };
}

export function rulesReferredLapsedReferrerNotice(companyDomain: string): AlertCopy {
  return { title: "A rules referral request closed", body: `It wasn't marked Referred in time. ${RULES_STAYS_WITH_POSTER} at ${companyDomain}.` };
}

export function rulesStepBackReferrerNotice(companyDomain: string): AlertCopy {
  return { title: "A rules referral request closed", body: `You stepped back. ${RULES_STAYS_WITH_POSTER} at ${companyDomain}.` };
}

export function rulesClaimLapsedSeekerNotice(companyDomain: string, refund: RulesReleaseRefund): AlertCopy {
  return rulesReleasedSeekerNotice("The verified employee who picked up your referral request didn't decide within 48 hours.", companyDomain, refund);
}

export function rulesReferredLapsedSeekerNotice(companyDomain: string, refund: RulesReleaseRefund): AlertCopy {
  return rulesReleasedSeekerNotice("The employee who accepted didn't confirm the referral within the deadline.", companyDomain, refund);
}

export function rulesStepBackSeekerNotice(companyDomain: string, refund: RulesReleaseRefund): AlertCopy {
  return rulesReleasedSeekerNotice("The employee who accepted stepped back, no reflection on you.", companyDomain, refund);
}

/* ---- Invite link and reservation notices (BYOR) ---------------------------------------- */

export function inviteLinkExpiredNotice(): AlertCopy {
  return {
    title: "Your invite link expired",
    body: "The one-time link for your referral request expired. Your referral request is still waiting for a verified employee.",
  };
}

export function inviteReservationExpiredSeekerNotice(): AlertCopy {
  return {
    title: "Your referral request is back in the queue",
    body: "The employee could not take your referral request in time. It is back in the company's waiting queue.",
  };
}

export function inviteReservationExpiredClaimerNotice(): AlertCopy {
  return {
    title: "Your invite reservation lapsed",
    body: "The referral request is back in the company's waiting queue, so this link can no longer be used.",
  };
}
