import { describe, expect, it } from "vitest";
import {
  PUBLIC_PROOF_ENABLED,
  PUBLIC_PROOF_MIN_ANSWERED,
  PUBLIC_PROOF_MAX_SHARED_COMPANIES,
  PUBLIC_PROOF_SOURCES,
  publicProofReportSchema,
  summarizePublicProof,
  type PublicProofFacts,
} from "./publicProof";

const NOW = Date.UTC(2026, 11, 18, 12, 0, 0); // 2026-12-18T12:00:00Z
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

const decision = (overrides: Record<string, unknown> = {}) => ({
  requestId: 1,
  decidedAtMs: NOW - 2 * DAY,
  visibleAtMs: NOW - 2 * DAY - 3 * HOUR,
  approved: true,
  decidingPersonId: 10,
  ...overrides,
});

const facts = (overrides: Partial<PublicProofFacts> = {}): PublicProofFacts => ({
  decisions: [],
  completedReferralRequestIds: [],
  sharedOutcomes: [],
  ...overrides,
});

describe("public proof contract (D-088, D-426 floors)", () => {
  it("is enabled with false as the one-line rollback and names both sources", () => {
    expect(PUBLIC_PROOF_ENABLED).toBe(true);
    expect(PUBLIC_PROOF_MIN_ANSWERED).toBe(3);
    expect(PUBLIC_PROOF_MAX_SHARED_COMPANIES).toBe(6);
    expect(PUBLIC_PROOF_SOURCES.referrals).toBe("SkipWait referral records");
    expect(PUBLIC_PROOF_SOURCES.outcomes).toMatch(/Self-reported/);
    expect(PUBLIC_PROOF_SOURCES.outcomes).toMatch(/not employer-verified/);
  });

  it("hides accept rate and response time under the k-anonymity floor and never shows a zero", () => {
    const report = summarizePublicProof(facts({ decisions: [decision({ requestId: 1 }), decision({ requestId: 2 })] }), NOW);
    expect(report.asOf).toBe("2026-12-18");
    expect(report.blocks.acceptRate).toEqual({ state: "insufficient", source: "referrals", asOf: "2026-12-18" });
    expect(report.blocks.responseTime).toEqual({ state: "insufficient", source: "referrals", asOf: "2026-12-18" });
    expect(JSON.stringify(report)).not.toMatch(/percent|answeredRequests|medianHours/);
  });

  it("needs three distinct deciding referrers as well as three answered requests", () => {
    const report = summarizePublicProof(
      facts({
        decisions: [
          decision({ requestId: 1 }),
          decision({ requestId: 2 }),
          decision({ requestId: 3, decidingPersonId: 11 }),
        ],
      }),
      NOW,
    );
    expect(report.blocks.acceptRate.state).toBe("insufficient");
    expect(report.blocks.responseTime.state).toBe("insufficient");
  });

  it("shows the accept rate and answered sample once the floor is met", () => {
    const decisions = [1, 2, 3, 4].map((requestId, index) => decision({ requestId, decidingPersonId: 10 + index, approved: index !== 0 }));
    const report = summarizePublicProof(facts({ decisions }), NOW);
    expect(report.blocks.acceptRate).toEqual({ state: "shown", source: "referrals", asOf: "2026-12-18", percent: 75, answeredRequests: 4 });
  });

  it("rounds the accept rate to the nearest whole percent", () => {
    const decisions = [1, 2, 3].map((requestId, index) => decision({ requestId, decidingPersonId: 10 + index, approved: index !== 0 }));
    expect(summarizePublicProof(facts({ decisions }), NOW).blocks.acceptRate).toMatchObject({ state: "shown", percent: 67, answeredRequests: 3 });
  });

  it("ignores decisions whose first answer falls outside the 90-day window", () => {
    const old = decision({ requestId: 1, decidedAtMs: NOW - 91 * DAY, visibleAtMs: NOW - 91 * DAY - HOUR });
    const decisions = [old, decision({ requestId: 2, decidingPersonId: 10 }), decision({ requestId: 3, decidingPersonId: 11 }), decision({ requestId: 4, decidingPersonId: 12 })];
    const report = summarizePublicProof(facts({ decisions }), NOW);
    expect(report.blocks.acceptRate).toMatchObject({ state: "shown", answeredRequests: 3 });
  });

  it("keeps only the earliest decision for a request", () => {
    const later = decision({ requestId: 1, decidedAtMs: NOW - 1 * DAY, approved: true, decidingPersonId: 99 });
    const earlier = decision({ requestId: 1, decidedAtMs: NOW - 3 * DAY, approved: false, decidingPersonId: 10 });
    const report = summarizePublicProof(
      facts({ decisions: [later, earlier, decision({ requestId: 2, decidingPersonId: 11 }), decision({ requestId: 3, decidingPersonId: 12 })] }),
      NOW,
    );
    // The earlier decision (a pass) is kept, so two of three answered requests were accepted.
    expect(report.blocks.acceptRate).toMatchObject({ state: "shown", percent: 67, answeredRequests: 3 });
  });

  it("shows the median hours rounded up and excludes answers without a valid visibility start", () => {
    const decisions = [
      decision({ requestId: 1, decidingPersonId: 10, visibleAtMs: NOW - 2 * DAY - 1 * HOUR }),
      decision({ requestId: 2, decidingPersonId: 11, visibleAtMs: NOW - 2 * DAY - 2 * HOUR }),
      decision({ requestId: 3, decidingPersonId: 12, visibleAtMs: NOW - 2 * DAY - 9 * HOUR }),
      decision({ requestId: 4, decidingPersonId: 13, visibleAtMs: null }),
      decision({ requestId: 5, decidingPersonId: 14, visibleAtMs: NOW - 1 * DAY }),
    ];
    const report = summarizePublicProof(facts({ decisions }), NOW);
    expect(report.blocks.responseTime).toEqual({ state: "shown", source: "referrals", asOf: "2026-12-18", medianHoursRoundedUp: 2, answeredRequests: 3 });
  });

  it("rounds an even median up to a whole hour", () => {
    const decisions = [
      decision({ requestId: 1, decidingPersonId: 10, visibleAtMs: NOW - 2 * DAY - 1 * HOUR }),
      decision({ requestId: 2, decidingPersonId: 11, visibleAtMs: NOW - 2 * DAY - 2 * HOUR }),
      decision({ requestId: 3, decidingPersonId: 12, visibleAtMs: NOW - 2 * DAY - 3 * HOUR }),
      decision({ requestId: 4, decidingPersonId: 13, visibleAtMs: NOW - 2 * DAY - 4 * HOUR }),
    ];
    // Median of 1, 2, 3, 4 hours is 2.5 h; rounded up to 3 h.
    expect(summarizePublicProof(facts({ decisions }), NOW).blocks.responseTime).toMatchObject({ state: "shown", medianHoursRoundedUp: 3, answeredRequests: 4 });
  });

  it("counts completed referrals only from three distinct requests", () => {
    expect(summarizePublicProof(facts({ completedReferralRequestIds: [1, 2, 2] }), NOW).blocks.referralsCompleted).toEqual({
      state: "insufficient", source: "referrals", asOf: "2026-12-18",
    });
    expect(summarizePublicProof(facts({ completedReferralRequestIds: [1, 2, 3, 3] }), NOW).blocks.referralsCompleted).toEqual({
      state: "shown", source: "referrals", asOf: "2026-12-18", count: 3,
    });
  });

  it("shows only consented thresholded company buckets, ordered by total then name, capped at six", () => {
    const sharedOutcomes = [
      { slug: "beta", name: "Beta", counts: [{ value: "hired" as const, count: 2 }, { value: "offer" as const, count: 3 }] },
      { slug: "alpha", name: "Alpha", counts: [{ value: "hired" as const, count: 5 }, { value: "interview" as const, count: 3 }] },
      ...Array.from({ length: 6 }, (_, index) => ({ slug: `c${index}`, name: `C${index}`, counts: [{ value: "referred" as const, count: 4 }] })),
    ];
    const block = summarizePublicProof(facts({ sharedOutcomes }), NOW).blocks.consentedStories;
    expect(block).toMatchObject({ state: "shown", source: "outcomes", asOf: "2026-12-18" });
    if (block.state !== "shown") throw new Error("expected shown");
    expect(block.companies).toHaveLength(6);
    expect(block.companies[0]).toEqual({ slug: "alpha", name: "Alpha", counts: [{ value: "interview", count: 3 }, { value: "hired", count: 5 }] });
    expect(JSON.stringify(block)).not.toContain('"slug":"beta"');
  });

  it("answers insufficient consented stories when no bucket clears the floor", () => {
    const block = summarizePublicProof(
      facts({ sharedOutcomes: [{ slug: "beta", name: "Beta", counts: [{ value: "hired", count: 2 }] }] }),
      NOW,
    ).blocks.consentedStories;
    expect(block).toEqual({ state: "insufficient", source: "outcomes", asOf: "2026-12-18" });
  });

  it("rejects malformed facts rather than publishing a wrong figure", () => {
    expect(() => summarizePublicProof(facts(), Number.NaN)).toThrow();
    expect(() => summarizePublicProof(facts({ decisions: [decision({ requestId: 0 })] }), NOW)).toThrow();
    expect(() => summarizePublicProof(facts({ decisions: [decision({ decidingPersonId: 0 })] }), NOW)).toThrow();
    expect(() => summarizePublicProof(facts({ completedReferralRequestIds: [1.5] }), NOW)).toThrow();
  });

  it("pins the strict schema: no small shown counts, no extra fields, no wrong source or date", () => {
    const report = summarizePublicProof(
      facts({
        decisions: [1, 2, 3].map(requestId => decision({ requestId, decidingPersonId: 10 + requestId })),
        completedReferralRequestIds: [1, 2, 3],
        sharedOutcomes: [{ slug: "acme", name: "Acme", counts: [{ value: "hired", count: 3 }] }],
      }),
      NOW,
    );
    expect(publicProofReportSchema.safeParse(report).success).toBe(true);
    const tampered = (mutate: (copy: typeof report) => void) => {
      const copy = JSON.parse(JSON.stringify(report)) as typeof report;
      mutate(copy);
      return publicProofReportSchema.safeParse(copy).success;
    };
    expect(tampered(copy => { (copy.blocks.acceptRate as { percent: number }).percent = 101; })).toBe(false);
    expect(tampered(copy => { (copy.blocks.acceptRate as { answeredRequests: number }).answeredRequests = 2; })).toBe(false);
    expect(tampered(copy => { (copy.blocks.referralsCompleted as { count: number }).count = 2; })).toBe(false);
    expect(tampered(copy => { (copy.blocks.responseTime as { medianHoursRoundedUp: number }).medianHoursRoundedUp = 0; })).toBe(false);
    expect(tampered(copy => { (copy.blocks.consentedStories as { companies: Array<{ counts: Array<{ count: number }> }> }).companies[0].counts[0].count = 2; })).toBe(false);
    expect(tampered(copy => { Object.assign(copy.blocks.acceptRate, { email: "someone@example.com" }); })).toBe(false);
    expect(tampered(copy => { Object.assign(copy.blocks.acceptRate, { source: "outcomes" }); })).toBe(false);
    expect(tampered(copy => { (copy.blocks.responseTime as { asOf: string }).asOf = "2026-13-40"; })).toBe(false);
    expect(tampered(copy => { (copy as { userCount?: number }).userCount = 4; })).toBe(false);
  });
});
