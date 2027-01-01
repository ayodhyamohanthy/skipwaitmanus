import { describe, expect, it } from "vitest";
import { emptyFlowBaseline, type FlowBaseline } from "../shared/flowBaseline";
import { buildFlowBaseline } from "./flowBaseline";
import { formatSupplyReadingEmail } from "./flowBaselineEmail";
import type { BaselineReferrerRow, FlowBaselineSource } from "./flowBaselineSource";

// Fixed clock: Monday 2026-12-21 12:00 UTC, the D-064 weekly reading day.
const MONDAY = Date.parse("2026-12-21T12:00:00.000Z");
const DAY = 24 * 60 * 60 * 1000;
const UNAVAILABLE = "Supply reading (D-064): unavailable. The flow-health baseline could not be read or validated; no supply counts are reported.";

const referrer = (userId: number, domain: string, overrides: { paused?: boolean; referralCapacity?: number } = {}): BaselineReferrerRow => ({
  userId, accountType: "referrer", workEmailDomain: domain, workEmailVerifiedAt: new Date(MONDAY - 30 * DAY), workEmailBouncedAt: null,
  paused: overrides.paused ?? false, referralCapacity: overrides.referralCapacity ?? 3, userSuspended: false, personSuspended: null,
});

// acme.com: two waiting asks (oldest 6 d), one available and one paused referrer.
// beta.com: one waiting ask (4 d), one referrer whose only slot is taken (full).
const source: FlowBaselineSource = {
  loadRequests: async () => [
    { id: 1, companyDomain: "acme.com", status: "pending", referrerId: null, createdAt: new Date(MONDAY - 6 * DAY) },
    { id: 2, companyDomain: "acme.com", status: "pending", referrerId: null, createdAt: new Date(MONDAY - 2 * DAY) },
    { id: 3, companyDomain: "beta.com", status: "pending", referrerId: null, createdAt: new Date(MONDAY - 4 * DAY) },
  ],
  loadPassedRequestIds: async () => [2],
  loadTransitionsSince: async () => [{ requestId: 2, actorUserId: 11, action: "pass", createdAt: new Date(MONDAY - DAY), resultingStatus: "pending" }],
  loadPriorDecisionRequestIds: async () => new Set<number>(),
  loadReferrerProfiles: async () => [referrer(11, "acme.com"), referrer(12, "acme.com", { paused: true }), referrer(13, "beta.com", { referralCapacity: 1 })],
  loadAllocatedSlotCounts: async () => new Map([[13, 1]]),
  loadCompanyDomains: async () => [{ companyId: 1, domain: "acme.com" }, { companyId: 2, domain: "beta.com" }],
  loadSubscriberWallets: async () => [],
};

const baseline = () => buildFlowBaseline(source, { nowMs: MONDAY, operatorDomains: ["skipwait.me"] });

describe("formatSupplyReadingEmail (D-064 Monday supply reading)", () => {
  it("renders the same aggregate numbers a fixed-clock buildFlowBaseline returns", async () => {
    const reading = await baseline();
    expect(reading.coverageSummary).toMatchObject({ totalCompanies: 2, atOrAboveOneAvailable: 1, atOrAboveTwoAvailable: 0, atOrAboveThreeAvailable: 0, totalVerifiedReferrers: 3, totalAvailableReferrers: 1, totalPausedOrFull: 2 });
    const text = formatSupplyReadingEmail(reading);
    expect(text.split("\n")).toEqual([
      "Supply reading (D-064)",
      "Generated: 2026-12-21T12:00:00.000Z. Companies outside operator and sandbox domains only.",
      "Verified companies: 2",
      "Verified referrers: 3",
      "Available now: 1",
      "Paused or full: 2",
      "Companies with 1+ / 2+ / 3+ available referrers: 1 / 0 / 0",
      "Companies with waiting demand: 2",
      "- acme.com: 2 waiting, oldest 6 d, 2 verified, 1 available now, 1 paused or full",
      "- beta.com: 1 waiting, oldest 4 d, 1 verified, 0 available now, 1 paused or full",
      "External referrers active: 1 in the last 7 days, 1 in the window",
      "Median time to first decision: 24 h (p90 24 h, 1 ask with an accept, pass or decline)",
      "Live panel: https://skipwait.me/admin/flow-health",
    ]);
  });

  it("carries the full-list referrer totals when more than 12 companies are verified (D-1335)", async () => {
    const waitingDomains = Array.from({ length: 12 }, (_, index) => `waiting${String(index + 1).padStart(2, "0")}.example`);
    const floorDomains = ["floor1.example", "floor2.example", "floor3.example"];
    const reading = await buildFlowBaseline({
      ...source,
      loadRequests: async () => waitingDomains.map((domain, index) => ({ id: index + 1, companyDomain: domain, status: "pending", referrerId: null, createdAt: new Date(MONDAY - 6 * DAY) })),
      loadPassedRequestIds: async () => [],
      loadTransitionsSince: async () => [],
      loadReferrerProfiles: async () => [
        ...waitingDomains.map((domain, index) => referrer(100 + index, domain)),
        ...floorDomains.flatMap((domain, company) => [1, 2, 3].map(slot => referrer(200 + company * 10 + slot, domain))),
      ],
      loadAllocatedSlotCounts: async () => new Map(),
      loadCompanyDomains: async () => [],
    }, { nowMs: MONDAY, operatorDomains: [] });
    expect(reading.coverage).toHaveLength(12);
    expect(reading.coverageSummary).toMatchObject({ totalCompanies: 15, shownCompanies: 12, totalVerifiedReferrers: 21, totalAvailableReferrers: 21, totalPausedOrFull: 0 });
    const text = formatSupplyReadingEmail(reading);
    expect(text).toContain("Verified referrers: 21");
    expect(text).toContain("Available now: 21");
    expect(text).toContain("Paused or full: 0");
  });

  it("prints not reported for referrer totals the baseline did not send, never zero (D-1335)", async () => {
    const reading = await baseline();
    const text = formatSupplyReadingEmail({ ...reading, coverageSummary: { totalCompanies: 2, shownCompanies: 2, atOrAboveThreeAvailable: 0 } });
    expect(text).toContain("Verified referrers: not reported");
    expect(text).toContain("Available now: not reported");
    expect(text).toContain("Paused or full: not reported");
  });

  it("names the top-N slice when the demand list is shorter than the companies waiting", async () => {
    const reading = await baseline();
    const text = formatSupplyReadingEmail({ ...reading, demand: reading.demand.slice(0, 1), demandSummary: { totalCompanies: 14, shownCompanies: 1 } });
    expect(text).toContain("Companies with waiting demand: 14 (showing the top 1 by waiting requests; 13 more are on the live panel)");
    expect(text).toContain("- acme.com: 2 waiting");
    expect(text).not.toContain("beta.com");
  });

  it("prints not reported for 1+ and 2+ counts the baseline did not send, never zero", async () => {
    const reading = await baseline();
    const text = formatSupplyReadingEmail({ ...reading, coverageSummary: { totalCompanies: 2, shownCompanies: 2, atOrAboveThreeAvailable: 0 } });
    expect(text).toContain("Companies with 1+ / 2+ / 3+ available referrers: not reported / not reported / 0");
  });

  it("never invents a full count when the summaries are missing", async () => {
    const { coverageSummary: _coverage, demandSummary: _demand, ...reading } = await baseline();
    const text = formatSupplyReadingEmail(reading);
    expect(text).toContain("Verified companies: 2 listed; the full count was not reported");
    expect(text).toContain("Verified referrers: not reported");
    expect(text).toContain("Available now: not reported");
    expect(text).toContain("Paused or full: not reported");
    expect(text).toContain("Companies with 1+ / 2+ / 3+ available referrers: not reported / not reported / not reported");
    expect(text).toContain("Companies with waiting demand: 2 listed; the full count was not reported");
  });

  it("reports recent activity but no first decisions when a colleague accepts an older passed ask (D-50000001)", async () => {
    const decisions = [
      { requestId: 2, actorUserId: 12, action: "pass", createdAt: new Date(MONDAY - 39 * DAY), resultingStatus: "pending" },
      { requestId: 2, actorUserId: 11, action: "approve", createdAt: new Date(MONDAY - DAY), resultingStatus: "approved" },
    ];
    const reading = await buildFlowBaseline({
      ...source,
      loadRequests: async () => [{ id: 2, companyDomain: "acme.com", status: "approved", referrerId: 11, createdAt: new Date(MONDAY - 40 * DAY) }],
      loadTransitionsSince: async sinceMs => decisions.filter(row => row.createdAt.getTime() >= sinceMs),
      loadPriorDecisionRequestIds: async (requestIds, beforeMs) => new Set(decisions
        .filter(row => requestIds.includes(row.requestId) && row.createdAt.getTime() < beforeMs)
        .map(row => row.requestId)),
    }, { nowMs: MONDAY, operatorDomains: ["skipwait.me"] });
    const lines = formatSupplyReadingEmail(reading).split("\n");
    expect(lines).toContain("External referrers active: 1 in the last 7 days, 1 in the window");
    expect(lines).toContain("Median time to first decision: no first decisions in the window yet.");
  });

  it("prints zeros, no demand lines and the no-first-decision sentence for an empty baseline", () => {
    const text = formatSupplyReadingEmail(emptyFlowBaseline(MONDAY, ["skipwait.me"]));
    expect(text).toContain("Verified companies: 0");
    expect(text).toContain("Verified referrers: 0");
    expect(text).toContain("Available now: 0");
    expect(text).toContain("Paused or full: 0");
    expect(text).toContain("Companies with 1+ / 2+ / 3+ available referrers: 0 / 0 / 0");
    expect(text).toContain("Waiting demand: none.");
    expect(text).not.toMatch(/^- /m);
    expect(text).toContain("External referrers active: 0 in the last 7 days, 0 in the window");
    expect(text).toContain("Median time to first decision: no first decisions in the window yet.");
  });

  it.each([
    ["missing", undefined],
    ["a wrong shape", { generatedAt: "2026-12-21T12:00:00.000Z", demand: "acme.com" }],
    ["a negative count", { ...emptyFlowBaseline(MONDAY), coverage: [{ companyDomain: "acme.com", verifiedReferrers: -1, availableReferrers: 0, pausedOrFull: 0, waitingAsks: 0 }] }],
  ])("prints only the unavailable sentence for %s input", (_label, input) => {
    expect(formatSupplyReadingEmail(input as object | undefined)).toBe(UNAVAILABLE);
  });

  it("carries company domains and counts only, never a person's name, email, id or request text", async () => {
    const reading: FlowBaseline = { ...(await baseline()), dataQuality: [{ id: "canary", label: "private-canary@example.test", count: 7, hint: "Synthetic private pitch" }], subscribers: { paid: 9, trialing: 1, byPlan: [{ plan: "canary-plan", count: 9 }] } };
    const text = formatSupplyReadingEmail(reading);
    expect(text).not.toMatch(/@|canary|Synthetic private pitch|userId|referrer 1[123]\b/);
    expect(text).not.toMatch(/subscriber|paid/i);
  });
});
