import { describe, expect, it } from "vitest";
import {
  NO_SHOW_APPEAL_DAYS,
  NO_SHOW_CONSEQUENCE_REFERRER,
  NO_SHOW_CONSEQUENCE_SEEKER,
  NO_SHOW_GRACE_MINUTES,
  NO_SHOW_REPORT_WINDOW_DAYS,
  NO_SHOW_REVIEW_HOURS,
  PROVISIONAL_HOLD_LAPSE_DAYS,
  REPORTER_STRIKES_TO_BAN,
  REPORTER_STRIKES_TO_SUSPEND,
  actionOnFiledReport,
  banIdentityKeys,
  canProposeCall,
  ladderEffect,
  noShowEligibility,
  normalizeEmail,
  normalizeName,
  normalizePhone,
  provisionalHoldLapsed,
  reporterConsequence,
  reviewDueAt,
  appealDeadlineAt,
  signUpBlocked,
  suspensionNotice,
  type NoShowCall,
} from "./noShowPolicy";

const NOW = new Date("2026-12-23T05:00:00Z");
const CALL_START = new Date("2026-12-22T10:00:00Z"); // yesterday
const SEEKER = 11;
const REFERRER = 22;

function call(overrides: Partial<NoShowCall> = {}): NoShowCall {
  return {
    id: 1,
    referralRequestId: 500,
    status: "confirmed",
    startsAt: CALL_START,
    proposedByUserId: REFERRER,
    seekerId: SEEKER,
    referrerId: REFERRER,
    seekerAttendance: "pending",
    referrerAttendance: "pending",
    ...overrides,
  };
}

function report(overrides: Partial<Parameters<typeof noShowEligibility>[0]> = {}) {
  return noShowEligibility({
    reporterUserId: REFERRER,
    requestStatus: "approved",
    call: call(),
    reporterWasThere: true,
    alreadyReportedByReporter: false,
    now: NOW,
    ...overrides,
  });
}

describe("no-show eligibility: a report needs a call both sides confirmed", () => {
  it("accepts a referrer reporting a seeker who missed a confirmed call", () => {
    expect(report()).toEqual({ eligible: true, reportedUserId: SEEKER, otherPartyAttended: false });
  });

  it("accepts a seeker reporting a referrer, so the ladder runs both ways", () => {
    expect(report({ reporterUserId: SEEKER })).toEqual({ eligible: true, reportedUserId: REFERRER, otherPartyAttended: false });
  });

  it("refuses a report before anyone accepted the referral", () => {
    const result = report({ requestStatus: "pending" });
    expect(result.eligible).toBe(false);
    if (!result.eligible) expect(result.reason).toMatch(/accepted the referral/);
  });

  it("refuses a report with no agreed call, and says what to do first", () => {
    const result = report({ call: null });
    expect(result.eligible).toBe(false);
    if (!result.eligible) expect(result.reason).toMatch(/Agree a call/);
  });

  it("refuses a call that was declined or cancelled", () => {
    expect(report({ call: call({ status: "cancelled" }) }).eligible).toBe(false);
    expect(report({ call: call({ status: "declined" }) }).eligible).toBe(false);
  });

  it("refuses a call only one side proposed", () => {
    const result = report({ call: call({ status: "proposed" }) });
    expect(result.eligible).toBe(false);
    if (!result.eligible) expect(result.reason).toMatch(/not been confirmed by both sides/);
  });

  it("refuses someone who was not on the referral", () => {
    const result = report({ reporterUserId: 999 });
    expect(result.eligible).toBe(false);
    if (!result.eligible) expect(result.reason).toMatch(/call you were part of/);
  });

  it("refuses a reporter who does not say they turned up", () => {
    const result = report({ reporterWasThere: false });
    expect(result.eligible).toBe(false);
    if (!result.eligible) expect(result.reason).toMatch(/turned up and waited/);
  });

  it("refuses inside the grace window after the start time", () => {
    const insideGrace = new Date(CALL_START.getTime() + (NO_SHOW_GRACE_MINUTES - 1) * 60_000);
    expect(report({ now: insideGrace }).eligible).toBe(false);
    const afterGrace = new Date(CALL_START.getTime() + NO_SHOW_GRACE_MINUTES * 60_000);
    expect(report({ now: afterGrace }).eligible).toBe(true);
  });

  it("refuses a report filed after the window closes", () => {
    const tooLate = new Date(CALL_START.getTime() + NO_SHOW_REPORT_WINDOW_DAYS * 86_400_000 + 1);
    const result = report({ now: tooLate });
    expect(result.eligible).toBe(false);
    if (!result.eligible) expect(result.reason).toMatch(/within 14 days/);
  });

  it("refuses the same reporter filing twice for one call", () => {
    const result = report({ alreadyReportedByReporter: true });
    expect(result.eligible).toBe(false);
    if (!result.eligible) expect(result.reason).toMatch(/already reported this call/);
  });

  it("reports the other side's attendance so the caller can see when it is a dispute", () => {
    const result = report({ call: call({ seekerAttendance: "attended" }) });
    expect(result.eligible).toBe(true);
    if (result.eligible) expect(result.otherPartyAttended).toBe(true);
  });
});

describe("what happens when the report is filed", () => {
  it("suspends the reported account immediately", () => {
    expect(actionOnFiledReport({ otherPartyAttended: false })).toBe("provisional_suspension");
  });

  it("suspends nobody when the other side already said they attended: two statements go to review", () => {
    expect(actionOnFiledReport({ otherPartyAttended: true })).toBe("review_only");
  });
});

describe("the reviewer's decision", () => {
  it("upheld: permanent ban and the email and mobile are blocked", () => {
    expect(ladderEffect("upheld")).toEqual({ account: "permanent_ban", blockIdentities: true, reporterStrike: false, decisionKind: "ban" });
  });

  it("overturned: the account is restored and the reporter takes a strike", () => {
    expect(ladderEffect("overturned")).toEqual({ account: "restore", blockIdentities: false, reporterStrike: true, decisionKind: "warning" });
  });
});

describe("reporting is not free either", () => {
  it("walks the reporter ladder: warning, suspension, ban", () => {
    expect(reporterConsequence(0)).toBe("none");
    expect(reporterConsequence(1)).toBe("warning");
    expect(reporterConsequence(REPORTER_STRIKES_TO_SUSPEND)).toBe("suspension");
    expect(reporterConsequence(REPORTER_STRIKES_TO_BAN)).toBe("ban");
  });
});

describe("time limits on a provisional hold", () => {
  it("lapses only after the full lapse window", () => {
    const started = NOW;
    const justBefore = new Date(started.getTime() + PROVISIONAL_HOLD_LAPSE_DAYS * 86_400_000 - 1);
    const atLimit = new Date(started.getTime() + PROVISIONAL_HOLD_LAPSE_DAYS * 86_400_000);
    expect(provisionalHoldLapsed(started, justBefore)).toBe(false);
    expect(provisionalHoldLapsed(started, atLimit)).toBe(true);
  });

  it("gives the reviewer 48 hours and the person 14 days to appeal", () => {
    expect(reviewDueAt(NOW).getTime() - NOW.getTime()).toBe(NO_SHOW_REVIEW_HOURS * 3_600_000);
    expect(appealDeadlineAt(NOW).getTime() - NOW.getTime()).toBe(NO_SHOW_APPEAL_DAYS * 86_400_000);
  });
});

describe("agreeing a call", () => {
  it("needs an accepted referral, a participant and a future time", () => {
    expect(canProposeCall({ requestStatus: "approved", proposedStartsAt: new Date(NOW.getTime() + 3_600_000), now: NOW, isParticipant: true }).eligible).toBe(true);
    expect(canProposeCall({ requestStatus: "pending", proposedStartsAt: new Date(NOW.getTime() + 3_600_000), now: NOW, isParticipant: true }).eligible).toBe(false);
    expect(canProposeCall({ requestStatus: "approved", proposedStartsAt: CALL_START, now: NOW, isParticipant: true }).eligible).toBe(false);
    expect(canProposeCall({ requestStatus: "approved", proposedStartsAt: new Date(NOW.getTime() + 3_600_000), now: NOW, isParticipant: false }).eligible).toBe(false);
  });
});

describe("ban keys: email and mobile hold, a name alone never does", () => {
  const PEPPER = "test-pepper";

  it("normalises email case and whitespace", () => {
    expect(normalizeEmail("  Ayodhya@Example.COM ")).toBe("ayodhya@example.com");
    expect(normalizeEmail("not-an-email")).toBeNull();
  });

  it("normalises a mobile across formats, so one number is one ban", () => {
    expect(normalizePhone("+91 72072 34883")).toBe("917207234883");
    expect(normalizePhone("7207234883")).toBe("917207234883");
    expect(normalizePhone("(720) 723-4883")).toBe("917207234883");
    expect(normalizePhone("12")).toBeNull();
  });

  it("normalises names for the reviewer only", () => {
    expect(normalizeName("  Ayodhya   Mohanthy ")).toBe("ayodhya mohanthy");
  });

  it("blocks a new sign-up that presents a banned email", () => {
    const banned = banIdentityKeys({ email: "Seeker@Example.com", phone: "+91 90000 00001", name: "Ravi Kumar" }, PEPPER);
    const again = banIdentityKeys({ email: "seeker@example.com" }, PEPPER);
    expect(signUpBlocked(again, { emailHashes: [banned.emailHash!], phoneHashes: [banned.phoneHash!] })).toBe(true);
  });

  it("blocks a new sign-up that presents a banned mobile in a different format", () => {
    const banned = banIdentityKeys({ email: "a@example.com", phone: "7207234883" }, PEPPER);
    const again = banIdentityKeys({ email: "brand-new@example.com", phone: "+91 72072 34883" }, PEPPER);
    expect(signUpBlocked(again, { emailHashes: [banned.emailHash!], phoneHashes: [banned.phoneHash!] })).toBe(true);
  });

  it("does not block on a matching name alone", () => {
    const banned = banIdentityKeys({ email: "a@example.com", phone: "7207234883", name: "Ravi Kumar" }, PEPPER);
    const sameName = banIdentityKeys({ email: "other@example.com", phone: "9000000002", name: "ravi kumar" }, PEPPER);
    expect(sameName.nameKey).toBe(banned.nameKey);
    expect(signUpBlocked(sameName, { emailHashes: [banned.emailHash!], phoneHashes: [banned.phoneHash!] })).toBe(false);
  });

  it("lets an unrelated sign-up through", () => {
    const banned = banIdentityKeys({ email: "a@example.com", phone: "7207234883" }, PEPPER);
    const fresh = banIdentityKeys({ email: "fresh@example.com", phone: "9812345678" }, PEPPER);
    expect(signUpBlocked(fresh, { emailHashes: [banned.emailHash!], phoneHashes: [banned.phoneHash!] })).toBe(false);
  });
});

describe("copy", () => {
  it("tells a seeker the consequence before they ask", () => {
    expect(NO_SHOW_CONSEQUENCE_SEEKER).toMatch(/suspended/);
    expect(NO_SHOW_CONSEQUENCE_SEEKER).toMatch(/banned for good/);
    expect(NO_SHOW_CONSEQUENCE_SEEKER).toMatch(/Both sides can report/);
  });

  it("tells a referrer the same ladder applies to them", () => {
    expect(NO_SHOW_CONSEQUENCE_REFERRER).toMatch(/Seekers can report a missed call too/);
  });

  it("names the rule, the call, the decision time and the appeal on the suspension notice", () => {
    const notice = suspensionNotice({
      role: "seeker",
      otherPartyName: "Priya",
      callStartsAt: CALL_START,
      reviewDueAt: reviewDueAt(NOW),
      appealDeadlineAt: appealDeadlineAt(NOW),
    });
    expect(notice.title).toBe("Your account is suspended");
    expect(notice.body).toContain("Priya");
    expect(notice.body).toContain("2026-12-22 10:00");
    expect(notice.body).toMatch(/banned permanently/);
    expect(notice.body).toMatch(/cannot be used to sign up again/);
    expect(notice.body).toMatch(/counts against the person who filed it/);
    expect(notice.body).toMatch(/You can appeal until/);
  });
});
