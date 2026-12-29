import { describe, expect, it, vi } from "vitest";
import { notifications } from "../drizzle/schema";
import {
  OUTCOME_CAPTURE_ANSWER_LABELS, OUTCOME_CAPTURE_MILESTONES_DAYS, decideOutcomeCapture,
  nextOutcomeCaptureMilestone, outcomeCaptureAnswerWrite, outcomeCaptureDueAt, outcomeCaptureEventKey,
  outcomeCaptureMilestoneFromEventKey, outcomeCapturePrompt, type OutcomeCaptureCandidate,
} from "../shared/outcomeCapture";
import { createInMemoryDrizzle } from "./inMemoryDrizzle.testkit";
import { createOutcomeCaptureSweep } from "./outcomeCapture";

const NOW = new Date("2026-12-18T12:00:00.000Z");
const daysAgo = (days: number) => new Date(NOW.getTime() - days * 86_400_000).toISOString();

const candidate = (overrides: Partial<OutcomeCaptureCandidate> = {}): OutcomeCaptureCandidate => ({
  requestId: 501, acceptEventId: 77, role: "seeker", userId: 11,
  referredAt: daysAgo(15), companyName: "Cedar Labs", roleTitle: "Staff Engineer",
  reportedValues: [], promptedDays: [], lastPromptAt: null, emailAllowed: true, suspended: false,
  ...overrides,
});

describe("outcome capture schedule", () => {
  it("prompts at 14, 30 and 60 days after Referred, never before", () => {
    expect(OUTCOME_CAPTURE_MILESTONES_DAYS).toEqual([14, 30, 60]);
    const referredAt = new Date("2026-12-01T00:00:00.000Z");
    expect(outcomeCaptureDueAt(referredAt, 14).toISOString()).toBe("2026-12-15T00:00:00.000Z");
    expect(nextOutcomeCaptureMilestone({ referredAt, now: new Date("2026-12-14T23:59:59.000Z"), reportedValues: [], promptedDays: [] })).toBeNull();
    expect(nextOutcomeCaptureMilestone({ referredAt, now: new Date("2026-12-15T00:00:00.000Z"), reportedValues: [], promptedDays: [] })).toBe(14);
    expect(nextOutcomeCaptureMilestone({ referredAt, now: new Date("2027-01-31T00:00:00.000Z"), reportedValues: [], promptedDays: [14] })).toBe(60);
  });

  it("sends only the latest due milestone, so a missed earlier one never causes a burst", () => {
    const referredAt = new Date("2026-11-01T00:00:00.000Z");
    expect(nextOutcomeCaptureMilestone({ referredAt, now: new Date("2026-12-18T00:00:00.000Z"), reportedValues: [], promptedDays: [] })).toBe(30);
    expect(nextOutcomeCaptureMilestone({ referredAt, now: new Date("2026-12-18T00:00:00.000Z"), reportedValues: [], promptedDays: [30] })).toBe(14);
  });

  it("stops at the first reported outcome and keeps going after no news yet", () => {
    const referredAt = new Date("2026-11-01T00:00:00.000Z");
    for (const value of ["interview", "offer", "hired"]) {
      expect(nextOutcomeCaptureMilestone({ referredAt, now: NOW, reportedValues: [value], promptedDays: [] })).toBeNull();
    }
    expect(nextOutcomeCaptureMilestone({ referredAt, now: NOW, reportedValues: ["no_news"], promptedDays: [14] })).toBe(30);
  });

  it("round-trips the durable event key and ignores other keys", () => {
    const key = outcomeCaptureEventKey(501, 77, "referrer", 30);
    expect(key).toBe("outcome-capture:501:77:referrer:30");
    expect(outcomeCaptureMilestoneFromEventKey(key, 501, 77, "referrer")).toBe(30);
    expect(outcomeCaptureMilestoneFromEventKey(key, 501, 77, "seeker")).toBeNull();
    expect(outcomeCaptureMilestoneFromEventKey("other:key", 501, 77, "referrer")).toBeNull();
  });

  it("drafts honest seeker and referrer copy with four one-tap answers and a private link", () => {
    const seeker = outcomeCapturePrompt({ requestId: 501, acceptEventId: 77, role: "seeker", milestoneDay: 14, referredAt: new Date(daysAgo(15)), companyName: "Cedar Labs", roleTitle: "Staff Engineer", origin: "https://skipwait.me" });
    expect(seeker.title).toBe("Any news on your referral at Cedar Labs?");
    expect(seeker.body).toContain("Staff Engineer");
    expect(seeker.body).toContain("stays private");
    expect(seeker.href).toBe("/conversation/501");
    expect(seeker.options.map(option => option.label)).toEqual(["Interview", "Offer", "Hired", "No news yet"]);
    const referrer = outcomeCapturePrompt({ requestId: 501, acceptEventId: 77, role: "referrer", milestoneDay: 30, referredAt: new Date(daysAgo(31)), companyName: "Cedar Labs", roleTitle: null });
    expect(referrer.title).toBe("Any news on the person you referred at Cedar Labs?");
    expect(referrer.eventKey).toBe("outcome-capture:501:77:referrer:30");
    expect(Object.values(OUTCOME_CAPTURE_ANSWER_LABELS)).toEqual(["Interview", "Offer", "Hired", "No news yet"]);
  });

  it("skips suspended people, reported outcomes, completed schedules and the same-day cap", () => {
    expect(decideOutcomeCapture(candidate({ suspended: true }), NOW)).toEqual({ action: "skip", reason: "suspended" });
    expect(decideOutcomeCapture(candidate({ reportedValues: ["hired"] }), NOW)).toEqual({ action: "skip", reason: "outcome_reported" });
    expect(decideOutcomeCapture(candidate({ promptedDays: [14, 30, 60] }), NOW)).toEqual({ action: "skip", reason: "completed" });
    expect(decideOutcomeCapture(candidate({ lastPromptAt: "2026-12-18T01:00:00.000Z" }), NOW)).toEqual({ action: "skip", reason: "daily_cap" });
    expect(decideOutcomeCapture(candidate({ lastPromptAt: "2026-12-17T23:59:59.000Z" }), NOW)).toMatchObject({ action: "prompt" });
  });

  it("maps a one-tap answer to a private outcome write", () => {
    const write = outcomeCaptureAnswerWrite({
      value: "interview", operationId: "11111111-1111-4111-8111-111111111111",
    }, 2);
    expect(write).toEqual({
      operationId: "11111111-1111-4111-8111-111111111111", expectedRevision: 2, value: "interview",
      shareWithPartner: false, includeInCompanyCounts: false,
    });
  });
});

describe("outcome capture sweep", () => {
  it("claims each prompt once, sends one email with the direct link and stays idempotent on replay", async () => {
    const claimed = new Set<string>();
    const claimPrompt = vi.fn(async (_candidate: OutcomeCaptureCandidate, prompt: { eventKey: string }) => {
      if (claimed.has(prompt.eventKey)) return false;
      claimed.add(prompt.eventKey);
      return true;
    });
    const sendEmail = vi.fn(async () => ({ sent: true }));
    const deps = {
      getDb: async () => ({}) as never,
      listCandidates: async () => [candidate()],
      claimPrompt, sendEmail, emailFor: async () => "seeker@example.org",
      now: () => NOW.getTime(), origin: () => "https://skipwait.me",
    };
    const sweep = createOutcomeCaptureSweep(deps);
    expect(await sweep()).toEqual({ processed: 1, failed: 0 });
    expect(claimPrompt).toHaveBeenCalledTimes(1);
    expect(sendEmail).toHaveBeenCalledTimes(1);
    expect(sendEmail.mock.calls[0]?.[0]).toMatchObject({ to: "seeker@example.org", subject: "Any news on your referral at Cedar Labs?" });
    expect(sendEmail.mock.calls[0]?.[0]?.text).toContain("https://skipwait.me/conversation/501");
    expect(await sweep()).toEqual({ processed: 0, failed: 0 });
    expect(sendEmail).toHaveBeenCalledTimes(1);
  });

  it("skips the same-day cap and reported outcomes without claiming or emailing", async () => {
    const claimPrompt = vi.fn(async () => true);
    const sendEmail = vi.fn(async () => ({ sent: true }));
    const sweep = createOutcomeCaptureSweep({
      getDb: async () => ({}) as never,
      listCandidates: async () => [
        candidate({ userId: 11, lastPromptAt: "2026-12-18T02:00:00.000Z" }),
        candidate({ userId: 12, role: "referrer", reportedValues: ["offer"] }),
      ],
      claimPrompt, sendEmail, emailFor: async () => "x@example.org", now: () => NOW.getTime(),
    });
    expect(await sweep()).toEqual({ processed: 0, failed: 0 });
    expect(claimPrompt).not.toHaveBeenCalled();
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("keeps the in-app prompt when email is not allowed and reports an email failure", async () => {
    const claimPrompt = vi.fn(async () => true);
    const sendEmail = vi.fn(async () => ({ sent: true }));
    const noEmail = createOutcomeCaptureSweep({
      getDb: async () => ({}) as never,
      listCandidates: async () => [candidate({ emailAllowed: false })],
      claimPrompt, sendEmail, emailFor: async () => "x@example.org", now: () => NOW.getTime(),
    });
    expect(await noEmail()).toEqual({ processed: 1, failed: 0 });
    expect(sendEmail).not.toHaveBeenCalled();

    const failing = createOutcomeCaptureSweep({
      getDb: async () => ({}) as never,
      listCandidates: async () => [candidate()],
      claimPrompt: async () => true, sendEmail: async () => { throw new Error("smtp down"); },
      emailFor: async () => "x@example.org", now: () => NOW.getTime(),
    });
    const result = await failing();
    expect(result.processed).toBe(1);
    expect(result.failed).toBe(1);
    expect(result.firstError).toBeInstanceOf(Error);
  });

  it("writes the referrer's prompt as a referral alert and the seeker's as a status alert", async () => {
    const store = createInMemoryDrizzle();
    store.reset([[notifications, []]]);
    const sweep = createOutcomeCaptureSweep({
      getDb: async () => store.db as never,
      listCandidates: async () => [candidate({ role: "seeker", userId: 11 }), candidate({ role: "referrer", userId: 12 })],
      sendEmail: async () => ({ sent: true }), emailFor: async () => null,
      now: () => NOW.getTime(), origin: () => "https://skipwait.me",
    });
    expect(await sweep()).toEqual({ processed: 2, failed: 0 });
    expect(store.rows(notifications).map(row => [row.userId, row.category]).sort()).toEqual([
      [11, "status"],
      [12, "referral"],
    ]);
  });

  it("returns a skipped result when the database is unavailable", async () => {
    const sweep = createOutcomeCaptureSweep({ getDb: async () => null as never });
    expect(await sweep()).toEqual({ processed: 0, failed: 0, skipped: "database unavailable" });
  });
});
