// OUTCOME-ui (D-426): plain copy for the private outcome panel and public company
// counts. Every sentence stays truthful while the switch is off and never claims
// employer verification, a hiring promise or a public per-person fact.
import type { ReferralOutcomeReport } from "@shared/referralOutcomes";

export type OutcomeValue = ReferralOutcomeReport["value"];

export const OUTCOME_VALUES: readonly OutcomeValue[] = ["referred", "interview", "offer", "hired", "no_news"];

export const OUTCOME_LABEL: Record<OutcomeValue, string> = {
  referred: "Referred",
  interview: "Interview",
  offer: "Offer",
  hired: "Hired",
  no_news: "No news",
};

export const OUTCOME_COPY = {
  heading: "Outcome updates",
  intro: "Each person records their own update. Your update stays private unless you choose to share it.",
  own: "Reported by you",
  partner: "Shared by your referral partner",
  empty: "You haven't recorded an outcome yet.",
  record: "Record an outcome",
  correct: "Correct update",
  remove: "Remove update",
  save: "Save update",
  cancel: "Cancel",
  question: "What happened?",
  shareLabel: "Share this with your referral partner",
  shareHelp: "They see only the update you choose, never your private notes or other details.",
  publicHelp: "Public counts are self-reported SkipWait totals, shown only when at least 3 people report the same outcome. They do not verify that an employer hired anyone.",
  noNewsPublic: "No news is private and never counts toward public company totals.",
  referrerPublic: "Only the seeker can add an update to public company counts.",
  recordTitle: "Record an outcome",
  recordDescription: "Only you can record your own update. It changes nothing about your referral request.",
  correctTitle: "Correct update",
  correctDescription: "Your update replaces only your own report. It never changes the request status or your partner's update.",
  removeQuestion: "Remove your outcome update?",
  removeBody: "This hides it from your referral partner and removes it from public company counts. Your request and conversation stay as they are.",
  removeConfirm: "Remove",
  loading: "Loading outcome updates…",
  offlineLoad: "You're offline. Reconnect to see outcome updates.",
  offlineSave: "You're offline. Your update is kept here and won't send until you reconnect.",
  offlineSaveReason: "You're offline. Reconnect to send your update.",
  loadFailed: "We couldn't load outcome updates right now.",
  invalidReport: "We couldn't read the outcome updates. Try again in a moment.",
  rateLimited: (seconds?: number) => seconds ? `Too many attempts. Try again in ${seconds} seconds.` : "Too many attempts. Try again in a minute.",
  stepUp: "Confirm your work email with a code to record an outcome. Your update stays private until you share it.",
  stepUpLink: "Confirm your work email",
  signInAgain: "Sign in again to see or record an outcome.",
  unavailableForRequest: "Outcome updates are not available for this request.",
  unconfirmed: "We couldn't confirm your update. Try again — the same request is reused, so it won't save twice.",
  conflict: "This request changed since you opened it. We refreshed it; review and press Save update again.",
  operationConflict: "That update couldn't be matched. Press Save update again to send it as a new update.",
  notReferred: "An outcome can be recorded only after the referral has been marked as referred.",
  chooseFirst: "Choose what happened first",
  sharedPrivate: { shared: "Shared with your referral partner", private: "Kept private from your referral partner" },
  publicStatus: { included: "Included in public company counts", excluded: "Not included in public company counts" },
} as const;

export const publicCountsLabel = (companyName: string): string => `Include in ${companyName}'s public counts`;
export const publicCountsQualification = "Self-reported by people using SkipWait, not employer-verified.";
export const publicCountsFloor = "Counts show only when at least 3 people report the same outcome. SkipWait does not verify that an employer hired anyone.";
