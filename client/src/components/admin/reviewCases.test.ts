// NO-SHOW-decision-evidence (D-1141 (9), issue #4943): a no-show report's case carries the call's
// start time, duration, proposer and both attendance statements as evidence lines, before the
// thread copy, so the reviewer decides with the facts the notice named. A report with no call
// keeps today's lines unchanged.
import { describe, expect, it } from "vitest";
import type { SafetyReport } from "./adminApi";
import { reportCase } from "./reviewCases";

const STARTS_AT = "2026-12-20T10:00:00.000Z";
const WHEN = "2026-12-20 10:00 UTC";

const base: SafetyReport = {
  id: 7,
  reason: "Did not turn up to an agreed call",
  details: "Waited 20 minutes",
  referralRequestId: 100,
  reportedUserId: 8,
  urgent: false,
  status: "open",
  createdAt: "2026-12-20T12:00:00.000Z",
  updatedAt: null,
};

describe("reportCase: no-show call facts (NO-SHOW-decision-evidence)", () => {
  it("carries the call time, duration, proposer and both attendance statements before the thread copy", () => {
    const item = reportCase({
      ...base,
      callId: 55, startsAt: STARTS_AT, minutes: 20, proposedByUserId: 7, proposedBy: "seeker",
      seekerAttendance: "attended", referrerAttendance: "missed",
      evidence: [{ sender: "reporter", body: "I waited 20 minutes.", sentAt: "2026-12-20T10:30:00.000Z" }],
    });
    expect(item.evidence).toContain(`Call: ${WHEN} · 20 min · proposed by the seeker`);
    expect(item.evidence).toContain("Seeker attendance: Says they attended");
    expect(item.evidence).toContain("Referrer attendance: Says they missed it");
    const callAt = item.evidence.findIndex(line => line.startsWith("Call:"));
    const threadAt = item.evidence.findIndex(line => line.startsWith("Thread copy at filing"));
    expect(callAt).toBeGreaterThanOrEqual(0);
    expect(threadAt).toBeGreaterThan(callAt);
    expect(item.call).toEqual({ startsAt: STARTS_AT, minutes: 20, proposedBy: "seeker", seekerAttendance: "attended", referrerAttendance: "missed" });
  });

  it("keeps today's lines unchanged for a report with no call", () => {
    const item = reportCase({ ...base, evidence: [{ sender: "reporter", body: "Same note 14 times", sentAt: "2026-12-20T10:30:00.000Z" }] });
    expect(item.evidence).toEqual([
      "Waited 20 minutes",
      "Linked referral request #100",
      "Reported account #8",
      "Thread copy at filing · Reporter: Same note 14 times",
    ]);
    expect(item.call).toBeNull();
  });

  it("names the referrer when the referrer proposed the call", () => {
    const item = reportCase({
      ...base,
      callId: 56, startsAt: STARTS_AT, minutes: 15, proposedByUserId: 8, proposedBy: "referrer",
      seekerAttendance: "missed", referrerAttendance: "attended",
    });
    expect(item.evidence).toContain(`Call: ${WHEN} · 15 min · proposed by the referrer`);
    expect(item.evidence).toContain("Seeker attendance: Says they missed it");
    expect(item.evidence).toContain("Referrer attendance: Says they attended");
  });
});
