import { describe, expect, it } from "vitest";
import {
  adminAdjustmentNotice,
  allocationLapsedReferrerNotice,
  allocationLapsedSeekerNotice,
  claimLapsedReferrerNotice,
  claimLapsedSeekerNotice,
  coverageRewardPendingNotice,
  coverageWaitExpiredCopy,
  coverageWithdrawnCopy,
  decisionReminderNotice,
  expiryAfterClaimNotice,
  inviteLinkExpiredNotice,
  inviteReservationExpiredClaimerNotice,
  inviteReservationExpiredSeekerNotice,
  inviteRewardPendingNotice,
  inviteRewardsUnlockedNotice,
  ledgerExpiryNotice,
  legacyExpiryNotice,
  PASS_REOPENED_EMAIL_LINE,
  passSeekerNotice,
  promoGrantNotice,
  referredLapsedReferrerNotice,
  referredLapsedSeekerNotice,
  reservedInviteClosedNotice,
  reservedInviteOutcomeNotice,
  rulesClaimLapsedReferrerNotice,
  rulesClaimLapsedSeekerNotice,
  rulesReferredLapsedReferrerNotice,
  rulesReferredLapsedSeekerNotice,
  rulesStepBackReferrerNotice,
  rulesStepBackSeekerNotice,
  slotOpenAlert,
  stepBackReferrerNotice,
  stepBackSeekerNotice,
  withdrawnReferralNotice,
} from "./alertCopy";

const BANNED = /\b(?:ask|asks|credit|credits)\b/i;

describe("shared alert copy (D-173, D-180, D-153)", () => {
  const copies = [
    slotOpenAlert("Acme"),
    coverageRewardPendingNotice("inviter"),
    coverageRewardPendingNotice("joiner"),
    inviteRewardPendingNotice("inviter"),
    inviteRewardPendingNotice("joiner"),
    inviteRewardsUnlockedNotice(1),
    inviteRewardsUnlockedNotice(2),
    promoGrantNotice(5),
    adminAdjustmentNotice(1),
    adminAdjustmentNotice(3),
    reservedInviteClosedNotice(),
    reservedInviteOutcomeNotice("ask_withdrawn"),
    reservedInviteOutcomeNotice("ask_expired"),
    withdrawnReferralNotice(true),
    withdrawnReferralNotice(false),
    coverageWithdrawnCopy(),
    coverageWaitExpiredCopy("acme.com", 90),
    expiryAfterClaimNotice(true),
    expiryAfterClaimNotice(false),
    ledgerExpiryNotice("No verified employee claimed it within 7 days.", true),
    ledgerExpiryNotice("No verified employee claimed it within 7 days.", false),
    legacyExpiryNotice("Lead.", "none"),
    legacyExpiryNotice("Lead.", "returned"),
    legacyExpiryNotice("Lead.", "cycle_ended"),
    legacyExpiryNotice("Lead.", "allowance_full"),
    passSeekerNotice("acme.com", { reopened: true, reasonLabel: "At capacity right now" }),
    passSeekerNotice("acme.com", { reopened: false, reasonLabel: null }),
    decisionReminderNotice("acme.com"),
    claimLapsedReferrerNotice("acme.com"),
    allocationLapsedReferrerNotice("acme.com"),
    referredLapsedReferrerNotice("acme.com"),
    stepBackReferrerNotice("acme.com"),
    claimLapsedSeekerNotice("acme.com"),
    allocationLapsedSeekerNotice("acme.com"),
    referredLapsedSeekerNotice("acme.com"),
    stepBackSeekerNotice("acme.com"),
    rulesClaimLapsedReferrerNotice("acme.com"),
    rulesClaimLapsedSeekerNotice("acme.com", "refunded"),
    rulesReferredLapsedReferrerNotice("acme.com"),
    rulesReferredLapsedSeekerNotice("acme.com", "refunded"),
    rulesStepBackReferrerNotice("acme.com"),
    rulesStepBackSeekerNotice("acme.com", "refunded"),
    inviteLinkExpiredNotice(),
    inviteReservationExpiredSeekerNotice(),
    inviteReservationExpiredClaimerNotice(),
  ];

  it("never says the noun ask or credit in a title or body", () => {
    for (const copy of copies) {
      expect(copy.title, copy.title).not.toMatch(BANNED);
      expect(copy.body, copy.body).not.toMatch(BANNED);
    }
    expect(PASS_REOPENED_EMAIL_LINE).not.toMatch(BANNED);
  });

  it("uses referral words for the core notice titles", () => {
    expect(decisionReminderNotice("acme.com").title).toBe("A referral request is waiting for your decision");
    expect(claimLapsedReferrerNotice("acme.com").title).toBe("A referral request went back to your colleagues");
    expect(referredLapsedReferrerNotice("acme.com").title).toBe("An accepted referral request went back to your colleagues");
    expect(withdrawnReferralNotice(false).title).toBe("Your referral request was withdrawn");
    expect(expiryAfterClaimNotice(false).title).toBe("Your referral request expired");
  });

  it("keeps the charge truthful: a reopened request is refundable only when withdrawn unclaimed", () => {
    const notice = stepBackSeekerNotice("acme.com");
    expect(notice.body).toContain("The employee who accepted stepped back");
    expect(notice.body).toContain("Your request stays open and costs nothing; if another verified employee at acme.com joins, they can see it.");
    expect(notice.body).toContain("If nobody picks it up, you can withdraw it and the charge is refunded");
    expect(notice.body).not.toMatch(/credit/i);
  });

  it("keeps the withdrawn and expired charge notices distinct", () => {
    expect(withdrawnReferralNotice(true).body).toContain("stays charged");
    expect(expiryAfterClaimNotice(true).body).toContain("stays charged");
    expect(withdrawnReferralNotice(false).body).not.toContain("charged");
  });

  // RULES-post-release-truth (D-517 (4), D-71000): a released rules request closes; it never opens to colleagues.
  it("a released rules request's notices say it closes with its poster alone, never colleague release", () => {
    const notices = [
      rulesClaimLapsedReferrerNotice("acme.com"), rulesClaimLapsedSeekerNotice("acme.com", "refunded"),
      rulesReferredLapsedReferrerNotice("acme.com"), rulesReferredLapsedSeekerNotice("acme.com", "refunded"),
      rulesStepBackReferrerNotice("acme.com"), rulesStepBackSeekerNotice("acme.com", "refunded"),
    ];
    for (const copy of notices) {
      expect(copy.title, copy.title).not.toMatch(/colleagues|open again/i);
      expect(copy.body, copy.body).not.toContain("open again to other verified employees");
      expect(copy.body, copy.body).not.toContain("stays active for other employees");
      expect(copy.body, copy.body).not.toContain("open to other verified employees");
      expect(copy.body, copy.body).not.toContain("went back to your colleagues");
      expect(copy.body, copy.body).toContain("post with rules");
      expect(copy.body, copy.body).toContain("poster alone");
      expect(copy.body, copy.body).toMatch(/clos(ed|es)/i);
    }
    expect(rulesStepBackSeekerNotice("acme.com", "refunded").body).toContain("The charge was refunded");
    expect(rulesStepBackSeekerNotice("acme.com", "not_refunded").body).toContain("could not be refunded");
    expect(rulesStepBackSeekerNotice("acme.com", "none").body).not.toContain("refunded");
    // The plain notices keep their pinned wording byte-for-byte.
    expect(claimLapsedSeekerNotice("acme.com").body).toContain("Your request stays open and costs nothing; if another verified employee at acme.com joins, they can see it.");
    expect(stepBackReferrerNotice("acme.com").body).toContain("it's open to other verified employees at acme.com again");
  });
});
