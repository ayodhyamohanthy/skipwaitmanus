import { afterEach, describe, expect, it, vi } from "vitest";
import { BASELINE_WINDOW_DAYS, baselineWeekStarts, decisionLatencyHours, daysSince, emptyFlowBaseline, isExternalReferrerDomain, utcWeekStartMs, weekKeyFor } from "../shared/flowBaseline";
import { REFERRAL_DECISION_ACTIONS } from "../shared/referral";
import { buildFlowBaseline, operatorDomains } from "./flowBaseline";
import type { BaselineRequestRow, FlowBaselineSource } from "./flowBaselineSource";

// Fixed clock: Friday 2026-10-16 12:00 UTC. Weeks in the window are
// 2026-09-21, 2026-09-28, 2026-10-05 and 2026-10-12 (UTC Mondays).
const NOW = Date.UTC(2026, 9, 16, 12, 0, 0);
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

const fixture = (overrides: Partial<FlowBaselineSource> = {}): FlowBaselineSource => ({
  loadRequests: async () => [],
  loadPassedRequestIds: async () => [],
  loadTransitionsSince: async () => [],
  loadPriorDecisionRequestIds: async () => new Set<number>(),
  loadReferrerProfiles: async () => [],
  loadAllocatedSlotCounts: async () => new Map<number, number>(),
  loadCompanyDomains: async () => [],
  loadSubscriberWallets: async () => [],
  ...overrides,
});

const request = (id: number, companyDomain: string, status: string, createdAt: number, referrerId: number | null = null) => ({ id, companyDomain, status, referrerId, createdAt: new Date(createdAt) });
const referrer = (userId: number, domain: string | null, overrides: Partial<{ paused: boolean; referralCapacity: number | null; verified: boolean; userSuspended: boolean; personSuspended: boolean | null; workEmailVerifiedAt: Date | null; workEmailBouncedAt: Date | null }> = {}) => ({
  userId,
  accountType: "referrer",
  workEmailDomain: domain,
  workEmailVerifiedAt: overrides.workEmailVerifiedAt !== undefined ? overrides.workEmailVerifiedAt : overrides.verified === false ? null : new Date(NOW - 30 * DAY),
  workEmailBouncedAt: overrides.workEmailBouncedAt ?? null,
  paused: overrides.paused ?? false,
  referralCapacity: overrides.referralCapacity ?? 3,
  userSuspended: overrides.userSuspended ?? false,
  personSuspended: overrides.personSuspended ?? null,
});

describe("first decisions in the reporting window (D-50000001)", () => {
  const nowMs = Date.UTC(2026, 11, 31);
  const decisions: ReadonlySet<string> = new Set(REFERRAL_DECISION_ACTIONS);
  const ask = (id: number, ageDays: number) => request(id, "acme.com", "approved", nowMs - ageDays * DAY);
  const event = (requestId: number, action: string, age: number, actorUserId = 11) => ({
    requestId, action, actorUserId, createdAt: new Date(nowMs - age),
  });
  const old = ask(1, 40);
  const repeat = [event(1, "pass", 39 * DAY, 12), event(1, "approve", DAY)];
  const recent = ask(2, 1);
  const reversed = [event(2, "approve", 21 * HOUR), event(2, "pass", 22 * HOUR, 12)];
  const empty = { sampleSize: 0, medianHours: null, p90Hours: null };
  const single = (hours: number) => ({ sampleSize: 1, medianHours: hours, p90Hours: hours });

  function history(requests: BaselineRequestRow[], events: ReturnType<typeof event>[]) {
    const prior = vi.fn(async (ids: readonly number[], before: number) => new Set(events
      .filter(e => ids.includes(e.requestId) && e.createdAt.getTime() < before && decisions.has(e.action))
      .map(e => e.requestId)));
    const source = fixture({
      loadRequests: async () => requests,
      loadTransitionsSince: async since => events.filter(e => e.createdAt.getTime() >= since),
      loadPriorDecisionRequestIds: prior,
      loadReferrerProfiles: async () => [referrer(11, "acme.com", { workEmailVerifiedAt: new Date(nowMs - DAY) })],
    });
    return { prior, read: (windowDays?: number) => buildFlowBaseline(source, { nowMs, windowDays, operatorDomains: ["operator.test"] }) };
  }

  it("counts a colleague's approval after an old pass as activity only", async () => {
    const baseline = await history([old], repeat).read();
    expect(baseline.externalReferrers).toMatchObject({ activeLast7Days: 1, activeInWindow: 1 });
    expect(baseline.decisionLatency).toEqual(empty);
  });

  it("keeps genuine first decisions on older asks, timed from creation even after a claim or late coverage", async () => {
    const late = history([{ ...old, coverageVisibleAt: new Date(nowMs - 2 * DAY) }], [event(1, "approve", DAY)]);
    expect((await late.read()).decisionLatency).toEqual(single(936));
    expect(late.prior).toHaveBeenCalledWith([1], nowMs - 28 * DAY);
    const claimed = history([ask(1, 42)], [event(1, "claim", 41 * DAY), event(1, "approve", 2 * DAY)]);
    expect((await claimed.read()).decisionLatency).toEqual(single(960));
  });

  it("preserves both percentiles and the weekly outcome when adding a repeat to out-of-order decisions", async () => {
    const control = await history([recent], reversed).read();
    expect(control.decisionLatency).toEqual(single(2));
    const paired = history([old, recent], [...repeat, ...reversed]);
    const baseline = await paired.read();
    expect(baseline.decisionLatency).toEqual(control.decisionLatency);
    expect(baseline.weeks).toEqual(control.weeks);
    expect(paired.prior).toHaveBeenCalledWith([1], nowMs - 28 * DAY);
  });

  it.each(REFERRAL_DECISION_ACTIONS)("includes a first %s at the cutoff, but excludes a repeat in a shorter window", async action => {
    const sample = history([ask(1, 29)], [event(1, action, 28 * DAY), event(1, "approve", DAY)]);
    expect((await sample.read()).decisionLatency).toEqual(single(24));
    expect((await sample.read(7)).decisionLatency).toEqual(empty);
    expect(sample.prior).toHaveBeenLastCalledWith([1], nowMs - 7 * DAY);
  });

  it("checks history only for older real asks with a decision by now", async () => {
    const sample = history([
      old, { ...ask(2, 40), role: "admin" }, { ...ask(3, 40), userSuspended: true },
      { ...ask(4, 40), personSuspended: true }, { ...ask(5, 40), companyDomain: "operator.test" },
      ask(6, 40), ask(7, 40), ask(8, 28), ask(9, 1),
    ], [
      ...repeat, ...[2, 3, 4, 5].map(id => event(id, "approve", DAY)), event(6, "expire", DAY),
      event(7, "pass", -HOUR), event(8, "review", 28 * DAY), event(9, "approve", 2 * DAY),
    ]);
    const baseline = await sample.read();
    expect(sample.prior).toHaveBeenCalledExactlyOnceWith([1], nowMs - 28 * DAY);
    expect(baseline.decisionLatency).toEqual(single(0));
    expect(baseline.expiries).toEqual({ total: 1, last7Days: 1 });
  });
});

describe("D-018 baseline aggregation", () => {
  it("buckets asks by week and outcome, counts expiries from the sweep, and measures decision latency", async () => {
    const baseline = await buildFlowBaseline(fixture({
      loadRequests: async () => [
        request(1, "acme.com", "approved", Date.UTC(2026, 9, 12, 9)),
        request(2, "acme.com", "pending", Date.UTC(2026, 9, 13, 9)),   // passed, still waiting for a colleague
        request(3, "acme.com", "closed", Date.UTC(2026, 9, 14, 9)),
        request(4, "beta.com", "withdrawn", Date.UTC(2026, 8, 29, 9)),
        request(5, "beta.com", "declined", Date.UTC(2026, 9, 12, 9)),  // historic terminal decline
        request(6, "unknown.example", "pending", Date.UTC(2026, 9, 12, 9)),
        request(7, "acme.com", "pending", Date.UTC(2026, 8, 18, 9)),   // before the first bucket
      ],
      loadPassedRequestIds: async () => [2],
      loadTransitionsSince: async () => [
        { requestId: 1, actorUserId: 11, action: "claim", createdAt: new Date(Date.UTC(2026, 9, 12, 11)) },
        { requestId: 1, actorUserId: 11, action: "approve", createdAt: new Date(Date.UTC(2026, 9, 13, 15)) }, // +30 h
        { requestId: 2, actorUserId: 11, action: "pass", createdAt: new Date(Date.UTC(2026, 9, 15, 11)) },    // +50 h
        { requestId: 3, actorUserId: 11, action: "expire", createdAt: new Date(Date.UTC(2026, 9, 15, 9)) },
      ],
      loadCompanyDomains: async () => [{ companyId: 1, domain: "acme.com" }, { companyId: 2, domain: "beta.com" }],
      loadReferrerProfiles: async () => [referrer(11, "acme.com"), referrer(12, "acme.com", { paused: true }), referrer(13, "beta.com", { referralCapacity: 1 }), referrer(14, "skipwait.me")],
      loadAllocatedSlotCounts: async () => new Map([[13, 1]]),
    }), { nowMs: NOW, operatorDomains: ["skipwait.me"] });

    expect(baseline.weeks.map(week => week.weekStart)).toEqual(["2026-09-21", "2026-09-28", "2026-10-05", "2026-10-12"]);
    const [first, second, third, current] = baseline.weeks;
    expect(first).toEqual({ weekStart: "2026-09-21", asks: 0, accepted: 0, passed: 0, expired: 0, declined: 0, withdrawn: 0, waiting: 0, uncovered: 0, referredWithin7Days: 0 });
    expect(second).toMatchObject({ weekStart: "2026-09-28", asks: 1, withdrawn: 1 });
    expect(third).toEqual({ weekStart: "2026-10-05", asks: 0, accepted: 0, passed: 0, expired: 0, declined: 0, withdrawn: 0, waiting: 0, uncovered: 0, referredWithin7Days: 0 });
    // Week of Oct 12: accepted, passed, expired, declined and one ask nobody has decided yet —
    // the ask written on Sep 18 falls outside every bucket, and a passed ask is its own outcome,
    // not "waiting" (it does still show up in waiting demand below).
    expect(current).toMatchObject({ weekStart: "2026-10-12", asks: 5, accepted: 1, passed: 1, expired: 1, declined: 1, withdrawn: 0, waiting: 1 });
    expect(baseline.expiries).toEqual({ total: 1, last7Days: 1 });
    // 30 h and 50 h: the median averages the middle pair, p90 is nearest-rank.
    expect(baseline.decisionLatency).toEqual({ sampleSize: 2, medianHours: 40, p90Hours: 50 });
  });

  it("counts a Hired ask closed by a progress transition as accepted, not expired (D-736)", async () => {
    const created = Date.UTC(2026, 9, 12, 9);
    const baseline = await buildFlowBaseline(fixture({
      loadRequests: async () => [
        request(1, "acme.com", "closed", created),   // Hired: approved, then progress intro_made -> interview -> closed
        request(2, "acme.com", "closed", created),   // expired by the sweep
        request(3, "acme.com", "closed", created),   // legacy closed row with no transition
      ],
      loadTransitionsSince: async () => [
        { requestId: 1, actorUserId: 11, action: "approve", createdAt: new Date(created + HOUR), resultingStatus: "approved" },
        { requestId: 1, actorUserId: 11, action: "progress", createdAt: new Date(created + 2 * HOUR), resultingStatus: "intro_made" },
        { requestId: 1, actorUserId: 11, action: "progress", createdAt: new Date(created + 3 * HOUR), resultingStatus: "interview" },
        { requestId: 1, actorUserId: 11, action: "progress", createdAt: new Date(created + 4 * HOUR), resultingStatus: "closed" },
        { requestId: 2, actorUserId: 11, action: "expire", createdAt: new Date(created + 2 * HOUR), resultingStatus: "closed" },
      ],
      loadReferrerProfiles: async () => [referrer(11, "acme.com")],
    }), { nowMs: NOW, operatorDomains: [] });

    const current = baseline.weeks[3];
    expect(current).toMatchObject({ weekStart: "2026-10-12", asks: 3, accepted: 1, expired: 2 });
    // Every closed/decided ask lands in exactly one of Accepted or Expired.
    expect(current.accepted + current.expired).toBe(current.asks);
    // The Expiries card still counts only the sweep's own expire event.
    expect(baseline.expiries).toEqual({ total: 1, last7Days: 1 });
  });

  it("counts a claimed-review approval as a first decision beside approve and pass (D-719)", async () => {
    const baseline = await buildFlowBaseline(fixture({
      loadRequests: async () => [
        request(1, "acme.com", "approved", Date.UTC(2026, 9, 12, 9)),
        request(2, "acme.com", "approved", Date.UTC(2026, 9, 12, 9)),
      ],
      loadTransitionsSince: async () => [
        { requestId: 1, actorUserId: 11, action: "review", createdAt: new Date(Date.UTC(2026, 9, 13, 15)) }, // +30 h
        { requestId: 2, actorUserId: 11, action: "approve", createdAt: new Date(Date.UTC(2026, 9, 13, 15)) }, // +30 h
      ],
      loadCompanyDomains: async () => [{ companyId: 1, domain: "acme.com" }],
      loadReferrerProfiles: async () => [referrer(11, "acme.com")],
    }), { nowMs: NOW, operatorDomains: [] });
    expect(baseline.decisionLatency).toEqual({ sampleSize: 2, medianHours: 30, p90Hours: 30 });
  });

  it("counts a rules-post decline as a first decision beside approve, review and pass (D-757)", async () => {
    const baseline = await buildFlowBaseline(fixture({
      loadRequests: async () => [
        request(1, "acme.com", "declined", Date.UTC(2026, 9, 12, 9)),
        request(2, "acme.com", "approved", Date.UTC(2026, 9, 12, 9)),
      ],
      loadTransitionsSince: async () => [
        { requestId: 1, actorUserId: 11, action: "decline", createdAt: new Date(Date.UTC(2026, 9, 13, 15)) }, // +30 h
        { requestId: 2, actorUserId: 11, action: "approve", createdAt: new Date(Date.UTC(2026, 9, 13, 15)) }, // +30 h
      ],
      loadCompanyDomains: async () => [{ companyId: 1, domain: "acme.com" }],
      loadReferrerProfiles: async () => [referrer(11, "acme.com")],
    }), { nowMs: NOW, operatorDomains: [] });
    expect(baseline.decisionLatency).toEqual({ sampleSize: 2, medianHours: 30, p90Hours: 30 });
  });

  it("counts a rules request closed by a release action as expired, not a referrer decline (D-180000)", async () => {
    for (const action of ["claim_lapse", "step_back", "referred_lapse"] as const) {
      const baseline = await buildFlowBaseline(fixture({
        loadRequests: async () => [request(1, "acme.com", "declined", Date.UTC(2026, 9, 12, 9))],
        loadTransitionsSince: async () => [
          { requestId: 1, actorUserId: 11, action: "claim", createdAt: new Date(Date.UTC(2026, 9, 12, 11)) },
          { requestId: 1, actorUserId: 11, action, createdAt: new Date(Date.UTC(2026, 9, 13, 11)), resultingStatus: "declined" },
        ],
        loadCompanyDomains: async () => [{ companyId: 1, domain: "acme.com" }],
        loadReferrerProfiles: async () => [referrer(11, "acme.com")],
      }), { nowMs: NOW, operatorDomains: [] });
      expect(baseline.weeks[3], action).toMatchObject({ expired: 1, declined: 0 });
    }
    const control = await buildFlowBaseline(fixture({
      loadRequests: async () => [
        request(1, "acme.com", "declined", Date.UTC(2026, 9, 12, 9)),
        request(2, "acme.com", "declined", Date.UTC(2026, 9, 12, 9)),
      ],
      loadTransitionsSince: async () => [
        { requestId: 1, actorUserId: 11, action: "decline", createdAt: new Date(Date.UTC(2026, 9, 13, 11)), resultingStatus: "declined" },
      ],
      loadCompanyDomains: async () => [{ companyId: 1, domain: "acme.com" }],
      loadReferrerProfiles: async () => [referrer(11, "acme.com")],
    }), { nowMs: NOW, operatorDomains: [] });
    expect(control.weeks[3]).toMatchObject({ expired: 0, declined: 2 });
  });

  it("counts uncovered asks from current coverage, and only asks inside the window", async () => {
    const baseline = await buildFlowBaseline(fixture({
      loadRequests: async () => [
        request(1, "acme.com", "pending", Date.UTC(2026, 9, 12, 9)),
        request(2, "unknown.example", "pending", Date.UTC(2026, 9, 12, 9)),
      ],
      loadReferrerProfiles: async () => [referrer(11, "acme.com")],
    }), { nowMs: NOW, operatorDomains: ["skipwait.me"] });

    const current = baseline.weeks[3];
    expect(current.asks).toBe(2);
    expect(current.uncovered).toBe(1); // unknown.example has no verified referrer at all
  });

  it("reports verified referrers per company including paused and at-capacity ones", async () => {
    const baseline = await buildFlowBaseline(fixture({
      loadRequests: async () => [request(1, "beta.com", "pending", Date.UTC(2026, 9, 12, 9)), request(2, "acme.com", "pending", Date.UTC(2026, 9, 13, 9))],
      loadReferrerProfiles: async () => [
        referrer(11, "acme.com"),
        referrer(12, "acme.com", { paused: true }),
        referrer(13, "acme.com", { verified: false }),
        referrer(14, "acme.com", { userSuspended: true }),
        referrer(15, "beta.com", { referralCapacity: 1 }),
        referrer(16, "gamma.com"),
      ],
      loadAllocatedSlotCounts: async () => new Map([[15, 1]]),
    }), { nowMs: NOW, operatorDomains: ["skipwait.me"] });

    // acme.com: two verified accounts (one paused, one free), plus an unverified and a suspended one — neither is a referrer.
    const acme = baseline.coverage.find(row => row.companyDomain === "acme.com");
    expect(acme).toEqual({ companyDomain: "acme.com", verifiedReferrers: 2, availableReferrers: 1, pausedOrFull: 1, waitingAsks: 1 });
    const beta = baseline.coverage.find(row => row.companyDomain === "beta.com");
    expect(beta).toMatchObject({ verifiedReferrers: 1, availableReferrers: 0, pausedOrFull: 1, waitingAsks: 1 });
    expect(baseline.coverage.find(row => row.companyDomain === "gamma.com")).toMatchObject({ verifiedReferrers: 1, availableReferrers: 1, waitingAsks: 0 });
    // Most waiting demand first: both have one ask, so the freer company leads.
    expect(baseline.coverage[0].companyDomain).toBe("acme.com");
  });

  it("counts every verified company and the D-064 3×3 supply count across the full list before the top-12 slice (D-729)", async () => {
    // 12 companies with one waiting ask and one available referrer, plus 3 companies with three
    // available referrers and no waiting ask. Sorting by waiting asks puts all 12 waiting companies
    // first, so the 3-referrer companies fall below MAX_COMPANY_ROWS = 12.
    const waitingDomains = Array.from({ length: 12 }, (_, index) => `waiting${String(index + 1).padStart(2, "0")}.example`);
    const floorDomains = ["floor1.example", "floor2.example", "floor3.example"];
    const waitingReferrers = waitingDomains.map((domain, index) => referrer(100 + index, domain));
    const floorReferrers = floorDomains.flatMap((domain, company) => [1, 2, 3].map(slot => referrer(200 + company * 10 + slot, domain)));
    const baseline = await buildFlowBaseline(fixture({
      loadRequests: async () => waitingDomains.map((domain, index) => request(index + 1, domain, "pending", Date.UTC(2026, 9, 12, 9))),
      loadReferrerProfiles: async () => [...waitingReferrers, ...floorReferrers],
    }), { nowMs: NOW, operatorDomains: [] });

    // The table stays the same top 12 waiting companies; no 3-referrer company is visible in it,
    // so counting only those rows reads 0 while the D-064 3×3 supply count is met by 3 companies.
    expect(baseline.coverage.map(row => row.companyDomain)).toEqual(waitingDomains);
    expect(baseline.coverage.filter(row => row.availableReferrers >= 3)).toHaveLength(0);
    expect(baseline.coverageSummary).toEqual({ totalCompanies: 15, shownCompanies: 12, atOrAboveOneAvailable: 15, atOrAboveTwoAvailable: 3, atOrAboveThreeAvailable: 3, totalVerifiedReferrers: 21, totalAvailableReferrers: 21, totalPausedOrFull: 0 });

    // An empty baseline reports zeros, never a missing count.
    const none = await buildFlowBaseline(fixture(), { nowMs: NOW, operatorDomains: [] });
    expect(none.coverageSummary).toEqual({ totalCompanies: 0, shownCompanies: 0, atOrAboveOneAvailable: 0, atOrAboveTwoAvailable: 0, atOrAboveThreeAvailable: 0, totalVerifiedReferrers: 0, totalAvailableReferrers: 0, totalPausedOrFull: 0 });
  });

  it("returns the full sorted coverage list as coverageAll beside the unchanged top-12 coverage (D-1480)", async () => {
    // Same 15-company fixture as D-729: 12 companies with one waiting ask and one available
    // referrer, plus 3 companies with three available referrers and no waiting ask.
    const waitingDomains = Array.from({ length: 12 }, (_, index) => `waiting${String(index + 1).padStart(2, "0")}.example`);
    const floorDomains = ["floor1.example", "floor2.example", "floor3.example"];
    const waitingReferrers = waitingDomains.map((domain, index) => referrer(100 + index, domain));
    const floorReferrers = floorDomains.flatMap((domain, company) => [1, 2, 3].map(slot => referrer(200 + company * 10 + slot, domain)));
    const baseline = await buildFlowBaseline(fixture({
      loadRequests: async () => waitingDomains.map((domain, index) => request(index + 1, domain, "pending", Date.UTC(2026, 9, 12, 9))),
      loadReferrerProfiles: async () => [...waitingReferrers, ...floorReferrers],
    }), { nowMs: NOW, operatorDomains: [] });

    // The top-12 slice and its summary are unchanged; coverageAll lists all 15 verified
    // companies in the same sort order (the 12 waiting companies, then the three floor companies).
    expect(baseline.coverage.map(row => row.companyDomain)).toEqual(waitingDomains);
    expect(baseline.coverageAll?.map(row => row.companyDomain)).toEqual([...waitingDomains, ...floorDomains]);
    expect(baseline.coverageAll).toHaveLength(15);
    expect(baseline.coverageAll?.find(row => row.companyDomain === "floor1.example")).toEqual({
      companyDomain: "floor1.example", verifiedReferrers: 3, availableReferrers: 3, pausedOrFull: 0, waitingAsks: 0,
    });
    expect(baseline.coverageSummary).toEqual({ totalCompanies: 15, shownCompanies: 12, atOrAboveOneAvailable: 15, atOrAboveTwoAvailable: 3, atOrAboveThreeAvailable: 3, totalVerifiedReferrers: 21, totalAvailableReferrers: 21, totalPausedOrFull: 0 });

    // The zero baseline carries the additive field as an empty list.
    expect(emptyFlowBaseline(NOW, []).coverageAll).toEqual([]);
  });

  it("reports the D-064 1+ and 2+ available counts beside the 3+ bar across the full list before the top-12 slice (D-805)", async () => {
    // 18 external companies: 12 with one available referrer and one waiting ask each, 3 with one
    // available referrer and no waiting ask, 2 with two available and 1 with three available.
    // The waiting-ask sort puts the 12 waiting companies first, so every 2+ company falls below
    // MAX_COMPANY_ROWS = 12 and only the full-list counts can report the pipeline.
    const waitingDomains = Array.from({ length: 12 }, (_, index) => `waiting${String(index + 1).padStart(2, "0")}.example`);
    const oneDomains = ["one1.example", "one2.example", "one3.example"];
    const twoDomains = ["two1.example", "two2.example"];
    const threeDomains = ["three1.example"];
    const referrers = [
      ...waitingDomains.map((domain, index) => referrer(100 + index, domain)),
      ...oneDomains.map((domain, index) => referrer(200 + index, domain)),
      ...twoDomains.flatMap((domain, company) => [1, 2].map(slot => referrer(300 + company * 10 + slot, domain))),
      ...threeDomains.flatMap((domain, company) => [1, 2, 3].map(slot => referrer(400 + company * 10 + slot, domain))),
    ];
    const baseline = await buildFlowBaseline(fixture({
      loadRequests: async () => waitingDomains.map((domain, index) => request(index + 1, domain, "pending", Date.UTC(2026, 9, 12, 9))),
      loadReferrerProfiles: async () => referrers,
    }), { nowMs: NOW, operatorDomains: [] });

    // The table stays the same top 12 waiting companies, all at one available referrer; the
    // 2+ and 3+ companies are below the slice and appear only in the full-list summary.
    expect(baseline.coverage.map(row => row.companyDomain)).toEqual(waitingDomains);
    expect(baseline.coverage.every(row => row.availableReferrers === 1)).toBe(true);
    expect(baseline.coverageSummary).toEqual({
      totalCompanies: 18,
      shownCompanies: 12,
      atOrAboveOneAvailable: 18,
      atOrAboveTwoAvailable: 3,
      atOrAboveThreeAvailable: 1,
      totalVerifiedReferrers: 22,
      totalAvailableReferrers: 22,
      totalPausedOrFull: 0,
    });
  });

  it("counts a company at three available referrers the same inside and outside the top-12 slice (D-729)", async () => {
    const waitingDomains = Array.from({ length: 12 }, (_, index) => `waiting${String(index + 1).padStart(2, "0")}.example`);
    // waiting01 has three available referrers and stays in the table (it has a waiting ask);
    // the three floor companies have three available referrers each and are sliced out.
    const referrers = [
      ...[1, 2, 3].map(slot => referrer(300 + slot, waitingDomains[0])),
      ...waitingDomains.slice(1).map((domain, index) => referrer(400 + index, domain)),
      ...["floor1.example", "floor2.example", "floor3.example"].flatMap((domain, company) => [1, 2, 3].map(slot => referrer(500 + company * 10 + slot, domain))),
    ];
    const baseline = await buildFlowBaseline(fixture({
      loadRequests: async () => waitingDomains.map((domain, index) => request(index + 1, domain, "pending", Date.UTC(2026, 9, 12, 9))),
      loadReferrerProfiles: async () => referrers,
    }), { nowMs: NOW, operatorDomains: [] });

    expect(baseline.coverage[0]).toMatchObject({ companyDomain: "waiting01.example", availableReferrers: 3 });
    expect(baseline.coverageSummary).toEqual({ totalCompanies: 15, shownCompanies: 12, atOrAboveOneAvailable: 15, atOrAboveTwoAvailable: 4, atOrAboveThreeAvailable: 4, totalVerifiedReferrers: 23, totalAvailableReferrers: 23, totalPausedOrFull: 0 });
  });

  it("reports waiting demand with the age of the oldest ask", async () => {
    const baseline = await buildFlowBaseline(fixture({
      loadRequests: async () => [
        request(1, "acme.com", "pending", NOW - 5 * DAY),
        request(2, "acme.com", "pending", NOW - 2 * DAY),
        request(3, "acme.com", "approved", NOW - 3 * DAY, 11), // claimed: not waiting
        request(4, "beta.com", "pending", NOW - 1 * DAY),
      ],
      loadReferrerProfiles: async () => [referrer(11, "acme.com")],
    }), { nowMs: NOW, operatorDomains: ["skipwait.me"] });

    expect(baseline.demand[0]).toEqual({ companyDomain: "acme.com", waitingAsks: 2, oldestWaitingDays: 5, verifiedReferrers: 1, availableReferrers: 1, pausedOrFull: 0 });
    expect(baseline.demand[1]).toEqual({ companyDomain: "beta.com", waitingAsks: 1, oldestWaitingDays: 1, verifiedReferrers: 0, availableReferrers: 0, pausedOrFull: 0 });
  });

  it("shows available and paused-or-full referrers in the waiting demand row (D-1092)", async () => {
    const baseline = await buildFlowBaseline(fixture({
      loadRequests: async () => [
        request(1, "beta.com", "pending", NOW - 2 * DAY),
        request(2, "acme.com", "pending", NOW - 2 * DAY),
      ],
      loadReferrerProfiles: async () => [
        referrer(11, "acme.com"),
        referrer(15, "beta.com", { referralCapacity: 1 }),
        referrer(16, "beta.com", { paused: true }),
      ],
      loadAllocatedSlotCounts: async () => new Map([[15, 1]]),
    }), { nowMs: NOW, operatorDomains: ["skipwait.me"] });

    // beta.com's two verified referrers are paused or at capacity: it is not covered.
    expect(baseline.demand.find(row => row.companyDomain === "beta.com")).toEqual({
      companyDomain: "beta.com", waitingAsks: 1, oldestWaitingDays: 2, verifiedReferrers: 2, availableReferrers: 0, pausedOrFull: 2,
    });
    expect(baseline.demand.find(row => row.companyDomain === "acme.com")).toEqual({
      companyDomain: "acme.com", waitingAsks: 1, oldestWaitingDays: 2, verifiedReferrers: 1, availableReferrers: 1, pausedOrFull: 0,
    });
  });

  it("reports the full waiting-demand company count before the top-12 slice (D-799)", async () => {
    const domains = Array.from({ length: 15 }, (_, index) => `demand${String(index + 1).padStart(2, "0")}.example`);
    // One pending ask each, oldest first: demand15 (15 days) down to demand01 (1 day).
    const baseline = await buildFlowBaseline(fixture({
      loadRequests: async () => domains.map((domain, index) => request(index + 1, domain, "pending", NOW - (index + 1) * DAY)),
    }), { nowMs: NOW, operatorDomains: [] });

    expect(baseline.demand).toHaveLength(12);
    expect(baseline.demand.map(row => row.companyDomain)).toEqual(domains.slice(3).reverse());
    expect(baseline.demandSummary).toEqual({ totalCompanies: 15, shownCompanies: 12 });
    expect(baseline.demandAll).toHaveLength(15);
    expect(baseline.demandAll.map(row => row.companyDomain)).toEqual(domains.slice().reverse());
    expect(baseline.demandAll.map(row => row.companyDomain)).toEqual(expect.arrayContaining(["demand01.example", "demand02.example", "demand03.example"]));

    const none = await buildFlowBaseline(fixture(), { nowMs: NOW, operatorDomains: [] });
    expect(none.demandSummary).toEqual({ totalCompanies: 0, shownCompanies: 0 });
    expect(none.demandAll).toEqual([]);
    expect(emptyFlowBaseline(NOW).demandSummary).toEqual({ totalCompanies: 0, shownCompanies: 0 });
    expect(emptyFlowBaseline(NOW).demandAll).toEqual([]);
  });

  it("excludes operator-domain waiting asks from demand and coverage waitingAsks (D-704)", async () => {
    const operator = operatorDomains("ops@skipwait.me");
    const baseline = await buildFlowBaseline(fixture({
      loadRequests: async () => [
        request(1, "skipwait.me", "pending", NOW - 2 * DAY),
        request(2, "reviewer.skipwait.me", "pending", NOW - 2 * DAY),
        request(3, "acme.com", "pending", NOW - 2 * DAY),
      ],
      loadReferrerProfiles: async () => [referrer(99, "skipwait.me"), referrer(20, "acme.com")],
    }), { nowMs: NOW, operatorDomains: operator });

    expect(baseline.demand).toEqual([{ companyDomain: "acme.com", waitingAsks: 1, oldestWaitingDays: 2, verifiedReferrers: 1, availableReferrers: 1, pausedOrFull: 0 }]);
    expect(baseline.coverage.find(row => row.companyDomain === "acme.com")).toMatchObject({ waitingAsks: 1 });
    // D-800: weekly history counts only real asks; operator-domain asks are excluded.
    const current = baseline.weeks[baseline.weeks.length - 1];
    expect(current.asks).toBe(1);
    expect(current.uncovered).toBe(0);
  });

  it("treats a verified referrer on an operator-domain subdomain as internal supply, like an operator domain", async () => {
    const operator = ["skipwait.me", "reviewer.skipwait.me"];
    const build = (profiles: ReturnType<typeof referrer>[]) => buildFlowBaseline(fixture({
      loadRequests: async () => [request(1, "careers.skipwait.me", "pending", NOW - 2 * DAY)],
      loadTransitionsSince: async () => [{ requestId: 1, actorUserId: 30, action: "claim", createdAt: new Date(NOW - DAY) }],
      loadReferrerProfiles: async () => profiles,
    }), { nowMs: NOW, operatorDomains: operator });

    const control = await build([]);
    const withSubdomainReferrer = await build([referrer(30, "careers.skipwait.me")]);

    // Not external: no coverage row, no external-referrer activity, and the ask stays uncovered as with no referrer.
    expect(withSubdomainReferrer.coverage).toEqual(control.coverage);
    expect(withSubdomainReferrer.externalReferrers).toMatchObject({ activeLast7Days: 0, activeInWindow: 0 });
    expect(withSubdomainReferrer.weeks[withSubdomainReferrer.weeks.length - 1].uncovered)
      .toBe(control.weeks[control.weeks.length - 1].uncovered);
    expect(control.weeks[control.weeks.length - 1].uncovered).toBe(1);
  });

  it("excludes admin and suspended seekers' waiting asks from demand and coverage waitingAsks (D-710)", async () => {
    const baseline = await buildFlowBaseline(fixture({
      loadRequests: async () => [
        { ...request(1, "admin.example", "pending", NOW - 2 * DAY), role: "admin", userSuspended: false, personSuspended: false },
        { ...request(2, "suspended-user.example", "pending", NOW - 2 * DAY), role: "user", userSuspended: true, personSuspended: false },
        { ...request(3, "suspended-person.example", "pending", NOW - 2 * DAY), role: "user", userSuspended: false, personSuspended: true },
        { ...request(4, "acme.com", "pending", NOW - 2 * DAY), role: "user", userSuspended: false, personSuspended: false },
      ],
      loadReferrerProfiles: async () => [referrer(20, "admin.example"), referrer(21, "acme.com")],
    }), { nowMs: NOW, operatorDomains: [] });

    expect(baseline.demand).toEqual([{ companyDomain: "acme.com", waitingAsks: 1, oldestWaitingDays: 2, verifiedReferrers: 1, availableReferrers: 1, pausedOrFull: 0 }]);
    expect(baseline.coverage.find(row => row.companyDomain === "admin.example")).toMatchObject({ waitingAsks: 0 });
    expect(baseline.coverage.find(row => row.companyDomain === "acme.com")).toMatchObject({ waitingAsks: 1 });
    // D-800: weekly history counts only real asks; admin and suspended seekers' asks are excluded.
    const current = baseline.weeks[baseline.weeks.length - 1];
    expect(current.asks).toBe(1);
    expect(current.uncovered).toBe(0);
  });

  it("excludes operator-domain seeker accounts from demand, coverage waitingAsks and weekly asks (D-900000000000)", async () => {
    const operator = operatorDomains("ops@skipwait.me");
    const baseline = await buildFlowBaseline(fixture({
      loadRequests: async () => [
        { ...request(1, "acme.com", "pending", NOW - 2 * DAY), role: "user", userSuspended: false, personSuspended: false, email: "seeker@acme.com" },
        { ...request(2, "acme.com", "pending", NOW - 2 * DAY), role: "user", userSuspended: false, personSuspended: false, email: "ops@skipwait.me" },
        { ...request(3, "acme.com", "pending", NOW - 2 * DAY), role: "user", userSuspended: false, personSuspended: false, email: "qa@reviewer.skipwait.me" },
        { ...request(4, "acme.com", "pending", NOW - 2 * DAY), role: "user", userSuspended: false, personSuspended: false, email: "sub@careers.skipwait.me" },
        { ...request(5, "acme.com", "pending", NOW - 2 * DAY), role: "user", userSuspended: false, personSuspended: false },
      ],
      loadReferrerProfiles: async () => [referrer(20, "acme.com")],
    }), { nowMs: NOW, operatorDomains: operator });

    expect(baseline.demand).toEqual([{ companyDomain: "acme.com", waitingAsks: 2, oldestWaitingDays: 2, verifiedReferrers: 1, availableReferrers: 1, pausedOrFull: 0 }]);
    expect(baseline.coverage.find(row => row.companyDomain === "acme.com")).toMatchObject({ waitingAsks: 2 });
    const current = baseline.weeks[baseline.weeks.length - 1];
    expect(current.asks).toBe(2);
    expect(current.uncovered).toBe(0);
  });

  it("counts only real asks in the weekly table and the north-star share (D-800)", async () => {
    const DEC20 = Date.UTC(2026, 11, 20, 12, 0, 0);
    const created = Date.UTC(2026, 11, 15, 9, 0, 0);
    const operator = operatorDomains("ops@skipwait.me");
    const baseline = await buildFlowBaseline(fixture({
      loadRequests: async () => [
        { ...request(1, "acme.com", "pending", created), role: "user", userSuspended: false, personSuspended: false },
        { ...request(2, "skipwait.me", "pending", created), role: "user", userSuspended: false, personSuspended: false },
        { ...request(3, "acme.com", "pending", created), role: "admin", userSuspended: false, personSuspended: false },
        { ...request(4, "acme.com", "approved", created), role: "user", userSuspended: true, personSuspended: false },
        { ...request(5, "acme.com", "pending", created), role: "user", userSuspended: false, personSuspended: true },
      ],
      loadReferrerProfiles: async () => [referrer(11, "acme.com")],
    }), { nowMs: DEC20, operatorDomains: operator });

    expect(baseline.demand).toEqual([{ companyDomain: "acme.com", waitingAsks: 1, oldestWaitingDays: 5, verifiedReferrers: 1, availableReferrers: 1, pausedOrFull: 0 }]);
    const current = baseline.weeks[baseline.weeks.length - 1];
    expect(current).toMatchObject({ weekStart: "2026-12-14", asks: 1, accepted: 0, waiting: 1, uncovered: 0 });
  });

  it("computes the referred-within-7-days share over real asks only (D-800)", async () => {
    const DEC20 = Date.UTC(2026, 11, 20, 12, 0, 0);
    const created = Date.UTC(2026, 11, 15, 9, 0, 0);
    const operator = operatorDomains("ops@skipwait.me");
    const mark = (requestId: number) => ({ requestId, actorUserId: 11, action: "progress", resultingStatus: "intro_made", createdAt: new Date(created + 2 * DAY) });
    const baseline = await buildFlowBaseline(fixture({
      loadRequests: async () => [
        { ...request(1, "acme.com", "approved", created, 11), role: "user", userSuspended: false, personSuspended: false }, // real, referred
        { ...request(2, "acme.com", "pending", created), role: "user", userSuspended: false, personSuspended: false }, // real, not referred
        { ...request(3, "skipwait.me", "approved", created, 11), role: "user", userSuspended: false, personSuspended: false }, // operator, referred
        { ...request(4, "acme.com", "approved", created, 11), role: "admin", userSuspended: false, personSuspended: false }, // admin, referred
      ],
      loadTransitionsSince: async () => [mark(1), mark(3), mark(4)],
      loadReferrerProfiles: async () => [referrer(11, "acme.com")],
    }), { nowMs: DEC20, operatorDomains: operator });

    expect(baseline.referredWithin7DaysPct).toBe(50); // 1 referred real ask / 2 real asks, not 3 / 4 = 75
    expect(baseline.weeks[baseline.weeks.length - 1]).toMatchObject({ weekStart: "2026-12-14", asks: 2, referredWithin7Days: 1 });
  });

  it("counts an expire transition only for a real ask, not operator, admin, suspended or sandbox asks (D-907)", async () => {
    const DEC20 = Date.UTC(2026, 11, 20, 12, 0, 0);
    const created = Date.UTC(2026, 11, 15, 9, 0, 0);
    const expired = Date.UTC(2026, 11, 18, 9, 0, 0);
    const expire = (requestId: number) => ({ requestId, actorUserId: 11, action: "expire", createdAt: new Date(expired) });
    const baseline = await buildFlowBaseline(fixture({
      loadRequests: async () => [
        { ...request(1, "acme.com", "closed", created), role: "user", userSuspended: false, personSuspended: false }, // real ask
        { ...request(2, "skipwait.me", "closed", created), role: "user", userSuspended: false, personSuspended: false }, // operator domain
        { ...request(3, "acme.com", "closed", created), role: "admin", userSuspended: false, personSuspended: false }, // admin account
        { ...request(4, "acme.com", "closed", created), role: "user", userSuspended: true, personSuspended: false }, // suspended user
        { ...request(5, "acme.com", "closed", created), role: "user", userSuspended: false, personSuspended: true }, // suspended person
      ],
      // Request 99 is a sandbox request absent from loadRequests: its expire event must not count either.
      loadTransitionsSince: async () => [expire(1), expire(2), expire(3), expire(4), expire(5), expire(99)],
    }), { nowMs: DEC20, operatorDomains: ["skipwait.me"] });

    expect(baseline.expiries).toEqual({ total: 1, last7Days: 1 });
    expect(baseline.weeks[baseline.weeks.length - 1]).toMatchObject({ weekStart: "2026-12-14", asks: 1, expired: 1 });
  });

  it("counts a real ask created before the window when its expire transition is inside the window (D-907)", async () => {
    const DEC20 = Date.UTC(2026, 11, 20, 12, 0, 0);
    const created = Date.UTC(2026, 10, 1, 9, 0, 0); // before the 28-day window
    const expired = Date.UTC(2026, 11, 18, 9, 0, 0); // inside the last 7 days
    const baseline = await buildFlowBaseline(fixture({
      loadRequests: async () => [
        { ...request(1, "acme.com", "closed", created), role: "user", userSuspended: false, personSuspended: false },
      ],
      loadTransitionsSince: async () => [
        { requestId: 1, actorUserId: 11, action: "expire", createdAt: new Date(expired) },
      ],
    }), { nowMs: DEC20, operatorDomains: ["skipwait.me"] });

    expect(baseline.expiries).toEqual({ total: 1, last7Days: 1 });
    expect(baseline.weeks.every(week => week.asks === 0)).toBe(true);
  });

  it("counts a pending unassigned ask older than the 28-day window in demand and coverage", async () => {
    const baseline = await buildFlowBaseline(fixture({
      loadRequests: async () => [
        request(1, "old.example", "pending", NOW - 40 * DAY),
        request(2, "new.example", "pending", NOW - 2 * DAY),
      ],
      loadReferrerProfiles: async () => [referrer(11, "old.example")],
    }), { nowMs: NOW, operatorDomains: [] });

    expect(baseline.demand).toEqual([
      { companyDomain: "old.example", waitingAsks: 1, oldestWaitingDays: 40, verifiedReferrers: 1, availableReferrers: 1, pausedOrFull: 0 },
      { companyDomain: "new.example", waitingAsks: 1, oldestWaitingDays: 2, verifiedReferrers: 0, availableReferrers: 0, pausedOrFull: 0 },
    ]);
    // Coverage's waitingAsks reads the same all-time waiting map.
    expect(baseline.coverage.find(row => row.companyDomain === "old.example")).toMatchObject({ waitingAsks: 1 });
  });

  it("counts an old and a recent waiting ask at one company and reports the old age", async () => {
    const baseline = await buildFlowBaseline(fixture({
      loadRequests: async () => [
        request(1, "acme.com", "pending", NOW - 40 * DAY),
        request(2, "acme.com", "pending", NOW - 2 * DAY),
      ],
      loadReferrerProfiles: async () => [referrer(11, "acme.com")],
    }), { nowMs: NOW, operatorDomains: [] });

    expect(baseline.demand).toEqual([{ companyDomain: "acme.com", waitingAsks: 2, oldestWaitingDays: 40, verifiedReferrers: 1, availableReferrers: 1, pausedOrFull: 0 }]);
    expect(baseline.coverage.find(row => row.companyDomain === "acme.com")).toEqual({
      companyDomain: "acme.com", verifiedReferrers: 1, availableReferrers: 1, pausedOrFull: 0, waitingAsks: 2,
    });
  });

  it("keeps out-of-window non-waiting asks out of demand, weekly buckets and uncovered", async () => {
    const baseline = await buildFlowBaseline(fixture({
      loadRequests: async () => [
        request(1, "acme.com", "approved", NOW - 40 * DAY, 11), // accepted
        request(2, "acme.com", "pending", NOW - 40 * DAY, 11),  // claimed by a referrer
        request(3, "acme.com", "withdrawn", NOW - 40 * DAY),    // withdrawn
      ],
      loadReferrerProfiles: async () => [referrer(11, "acme.com")],
      loadCompanyDomains: async () => [{ companyId: 1, domain: "acme.com" }],
    }), { nowMs: NOW, operatorDomains: [] });

    expect(baseline.demand).toEqual([]);
    expect(baseline.weeks.every(week => week.asks === 0 && week.uncovered === 0)).toBe(true);
    expect(baseline.coverage.find(row => row.companyDomain === "acme.com")).toMatchObject({ waitingAsks: 0 });
  });

  it("counts only external verified referrers as active supply, excluding operator domains", async () => {
    const baseline = await buildFlowBaseline(fixture({
      loadTransitionsSince: async () => [
        { requestId: 1, actorUserId: 11, action: "approve", createdAt: new Date(NOW - 2 * HOUR) },
        { requestId: 2, actorUserId: 12, action: "pass", createdAt: new Date(NOW - 9 * DAY) },
        { requestId: 3, actorUserId: 13, action: "claim", createdAt: new Date(NOW - 3 * HOUR) }, // operator: excluded
        { requestId: 4, actorUserId: 14, action: "expire", createdAt: new Date(NOW - HOUR) },   // no actor activity
        { requestId: 5, actorUserId: 15, action: "approve", createdAt: new Date(NOW - HOUR) },  // unverified: not supply
      ],
      loadReferrerProfiles: async () => [referrer(11, "acme.com"), referrer(12, "beta.com"), referrer(13, "skipwait.me"), referrer(15, "delta.com", { verified: false })],
    }), { nowMs: NOW, operatorDomains: ["skipwait.me"] });

    expect(baseline.externalReferrers).toEqual({ activeLast7Days: 1, activeInWindow: 2, excludedOperatorDomains: ["skipwait.me"] });
  });

  it("counts a rules-post decline as external referrer activity beside approve and pass (D-859)", async () => {
    const baseline = await buildFlowBaseline(fixture({
      loadTransitionsSince: async () => [
        { requestId: 1, actorUserId: 11, action: "decline", createdAt: new Date(NOW - 2 * HOUR) },
        { requestId: 2, actorUserId: 12, action: "approve", createdAt: new Date(NOW - 2 * HOUR) },
        { requestId: 3, actorUserId: 13, action: "pass", createdAt: new Date(NOW - 9 * DAY) },
      ],
      loadReferrerProfiles: async () => [referrer(11, "acme.com"), referrer(12, "beta.com"), referrer(13, "gamma.com")],
    }), { nowMs: NOW, operatorDomains: [] });

    expect(baseline.externalReferrers).toEqual({ activeLast7Days: 2, activeInWindow: 3, excludedOperatorDomains: [] });
  });

  it("reports paying subscribers by plan and Free wallets inside the reverse trial", async () => {
    const baseline = await buildFlowBaseline(fixture({
      loadSubscriberWallets: async () => [
        { plan: "momentum", trialEndsAt: null, subscriptionStatus: "active", subscriptionCurrentTermStart: new Date(NOW - 20 * DAY), subscriptionCurrentTermEnd: new Date(NOW + 10 * DAY) },
        { plan: "start", trialEndsAt: null, subscriptionStatus: "active", subscriptionCurrentTermStart: new Date(NOW - 20 * DAY), subscriptionCurrentTermEnd: null },
        { plan: "keep_warm", trialEndsAt: null, subscriptionStatus: "active", subscriptionCurrentTermStart: new Date(NOW - 20 * DAY), subscriptionCurrentTermEnd: new Date(NOW + 200 * DAY) },
        { plan: "free", trialEndsAt: new Date(NOW + 5 * DAY), subscriptionStatus: null, subscriptionCurrentTermStart: null, subscriptionCurrentTermEnd: null },
        { plan: "free", trialEndsAt: new Date(NOW - DAY), subscriptionStatus: null, subscriptionCurrentTermStart: null, subscriptionCurrentTermEnd: null },
        { plan: "free", trialEndsAt: null, subscriptionStatus: null, subscriptionCurrentTermStart: null, subscriptionCurrentTermEnd: null },
      ],
    }), { nowMs: NOW, operatorDomains: [] });

    expect(baseline.subscribers.paid).toBe(2); // start has no term end, so it is not in force and is flagged below
    expect(baseline.subscribers.trialing).toBe(1); // the expired trial and the plain Free wallet are not trialing
    expect(baseline.subscribers.byPlan).toEqual([{ plan: "keep_warm", count: 1 }, { plan: "momentum", count: 1 }]);
    expect(baseline.dataQuality).toEqual([{ id: "paid_wallet_without_term", label: "Paid wallets with no term end", count: 1, hint: expect.any(String) }]);
  });

  it("counts a paying subscriber only while the paid plan is in force (D-018, D-153)", async () => {
    const baseline = await buildFlowBaseline(fixture({
      loadSubscriberWallets: async () => [
        // Active banded inside its term: counted.
        { plan: "mid_to_senior", trialEndsAt: null, subscriptionStatus: "active", subscriptionCurrentTermStart: new Date(NOW - 10 * DAY), subscriptionCurrentTermEnd: new Date(NOW + 20 * DAY) },
        // Cancelled banded inside its term (PAY-cancel-keeps-term): counted.
        { plan: "early_to_mid", trialEndsAt: null, subscriptionStatus: "cancelled", subscriptionCurrentTermStart: new Date(NOW - 20 * DAY), subscriptionCurrentTermEnd: new Date(NOW + 10 * DAY) },
        // Active catalog plan inside its term: counted.
        { plan: "keep_warm", trialEndsAt: null, subscriptionStatus: "non_renewing", subscriptionCurrentTermStart: new Date(NOW - 10 * DAY), subscriptionCurrentTermEnd: new Date(NOW + 10 * DAY) },
        // Cancelled banded past its term end: not counted.
        { plan: "early_to_mid", trialEndsAt: null, subscriptionStatus: "cancelled", subscriptionCurrentTermStart: new Date(NOW - 40 * DAY), subscriptionCurrentTermEnd: new Date(NOW - 5 * DAY) },
        // Active banded past its term end (lapsed): not counted.
        { plan: "senior_to_executive", trialEndsAt: null, subscriptionStatus: "active", subscriptionCurrentTermStart: new Date(NOW - 40 * DAY), subscriptionCurrentTermEnd: new Date(NOW - 5 * DAY) },
        // Banded wallet missing its term start: not counted.
        { plan: "mid_to_senior", trialEndsAt: null, subscriptionStatus: "active", subscriptionCurrentTermStart: null, subscriptionCurrentTermEnd: new Date(NOW + 10 * DAY) },
        // Lapsed catalog wallet: not counted.
        { plan: "momentum", trialEndsAt: null, subscriptionStatus: "active", subscriptionCurrentTermStart: new Date(NOW - 40 * DAY), subscriptionCurrentTermEnd: new Date(NOW - 5 * DAY) },
        // A stored plan outside the catalog and bands: not counted.
        { plan: "pro", trialEndsAt: null, subscriptionStatus: "active", subscriptionCurrentTermStart: new Date(NOW - 10 * DAY), subscriptionCurrentTermEnd: new Date(NOW + 10 * DAY) },
        // A stored non-free plan with no term end: flagged by data quality and not counted.
        { plan: "start", trialEndsAt: null, subscriptionStatus: "active", subscriptionCurrentTermStart: new Date(NOW - 10 * DAY), subscriptionCurrentTermEnd: null },
      ],
    }), { nowMs: NOW, operatorDomains: [] });

    expect(baseline.subscribers.paid).toBe(3);
    expect(baseline.subscribers.byPlan).toEqual([{ plan: "early_to_mid", count: 1 }, { plan: "keep_warm", count: 1 }, { plan: "mid_to_senior", count: 1 }]);
    expect(baseline.dataQuality).toEqual([{ id: "paid_wallet_without_term", label: "Paid wallets with no term end", count: 1, hint: expect.any(String) }]);
  });

  it("counts unrecorded asks for the baseline window and says so in the hint", async () => {
    const baseline = await buildFlowBaseline(fixture({
      loadRequests: async () => [
        request(1, "acme.com", "pending", Date.UTC(2026, 9, 12, 9)), // real, in window, no transition
        request(2, "acme.com", "pending", Date.UTC(2026, 8, 1, 9)), // outside the window
      ],
    }), { nowMs: NOW, operatorDomains: [] });

    expect(baseline.windowDays).toBe(BASELINE_WINDOW_DAYS);
    const row = baseline.dataQuality.find(item => item.id === "asks_without_transition");
    expect(row?.count).toBe(1);
    expect(row?.hint).toContain("in this window");
    expect(row?.hint).toContain("operator, admin, suspended and sandbox asks excluded");
  });

  it("surfaces data-quality rows and stays empty when every check passes", async () => {
    const baseline = await buildFlowBaseline(fixture({
      loadRequests: async () => [
        request(1, "gone.example", "pending", Date.UTC(2026, 9, 12, 9)),
        request(2, "gone.example", "pending", Date.UTC(2026, 9, 12, 9)),
      ],
      loadCompanyDomains: async () => [{ companyId: 1, domain: "acme.com" }],
    }), { nowMs: NOW, operatorDomains: [] });

    expect(baseline.dataQuality.map(row => [row.id, row.count])).toEqual([["asks_without_transition", 2], ["companies_off_directory", 1]]);

    const clean = await buildFlowBaseline(fixture(), { nowMs: NOW, operatorDomains: [] });
    expect(clean.dataQuality).toEqual([]);
    expect(clean.weeks).toHaveLength(4);
    expect(clean.decisionLatency).toEqual({ sampleSize: 0, medianHours: null, p90Hours: null });
  });

  it("counts company domains off the directory only for real asks inside the window (D-910)", async () => {
    const baseline = await buildFlowBaseline(fixture({
      loadRequests: async () => [
        request(1, "acme.com", "pending", Date.UTC(2026, 9, 12, 9)),                        // real ask, listed
        request(2, "unlisted.example", "pending", Date.UTC(2026, 9, 12, 9)),               // real ask, unlisted
        { ...request(3, "admin-unlisted.example", "pending", Date.UTC(2026, 9, 12, 9)), role: "admin" },
        { ...request(4, "suspended-unlisted.example", "pending", Date.UTC(2026, 9, 12, 9)), userSuspended: true },
        { ...request(5, "person-unlisted.example", "pending", Date.UTC(2026, 9, 12, 9)), personSuspended: true },
        request(6, "old-unlisted.example", "pending", Date.UTC(2026, 7, 1, 9)),            // real ask, outside the window
      ],
      // Both real in-window asks already have a transition event, so only the D-910 row is under test here.
      loadTransitionsSince: async () => [
        { requestId: 1, actorUserId: 11, action: "claim", createdAt: new Date(Date.UTC(2026, 9, 12, 10)), resultingStatus: "pending" },
        { requestId: 2, actorUserId: 11, action: "claim", createdAt: new Date(Date.UTC(2026, 9, 12, 10)), resultingStatus: "pending" },
      ],
      loadCompanyDomains: async () => [{ companyId: 1, domain: "acme.com" }],
    }), { nowMs: NOW, operatorDomains: ["skipwait.me"] });

    expect(baseline.dataQuality.map(row => [row.id, row.count])).toEqual([["companies_off_directory", 1]]);
  });

  it("carries counts only: the payload has no identity, address or request text", async () => {
    const baseline = await buildFlowBaseline(fixture({
      loadRequests: async () => [request(1, "acme.com", "approved", Date.UTC(2026, 9, 12, 9), 11)],
      loadReferrerProfiles: async () => [referrer(11, "acme.com")],
      loadTransitionsSince: async () => [{ requestId: 1, actorUserId: 11, action: "approve", createdAt: new Date(Date.UTC(2026, 9, 13, 9)) }],
    }), { nowMs: NOW, operatorDomains: ["skipwait.me"] });

    const serialized = JSON.stringify(baseline);
    expect(serialized).not.toContain("@");
    expect(serialized).not.toMatch(/userId|actorUserId|referrerId|jobSeekerId|email|candidateName|personalPitch/);
    expect(Object.keys(baseline.coverage[0])).not.toContain("userId");
  });

  it("derives operator domains from skipwait.me's own page, the sandbox demo domain and the admin mailbox", () => {
    expect(operatorDomains(undefined)).toEqual(expect.arrayContaining(["skipwait.me", "reviewer.skipwait.me"]));
    expect(operatorDomains("ops@example-team.com")).toEqual(expect.arrayContaining(["skipwait.me", "reviewer.skipwait.me", "example-team.com"]));
    expect(operatorDomains("ops@skipwait.me")).toEqual(["skipwait.me", "reviewer.skipwait.me"]);
  });

  it("excludes the sandbox demo referrer and operator domains from coverage and active external supply (D-393)", async () => {
    const operator = operatorDomains("ops@skipwait.me");
    const baseline = await buildFlowBaseline(fixture({
      loadTransitionsSince: async () => [
        { requestId: 1, actorUserId: 99, action: "claim", createdAt: new Date(NOW - 2 * HOUR) },
        { requestId: 2, actorUserId: 99, action: "approve", createdAt: new Date(NOW - HOUR) },
        { requestId: 3, actorUserId: 99, action: "pass", createdAt: new Date(NOW - HOUR) },
        { requestId: 4, actorUserId: 99, action: "step_back", createdAt: new Date(NOW - HOUR) },
        { requestId: 5, actorUserId: 98, action: "review", createdAt: new Date(NOW - HOUR) },
      ],
      loadReferrerProfiles: async () => [referrer(99, "reviewer.skipwait.me"), referrer(98, "skipwait.me")],
    }), { nowMs: NOW, operatorDomains: operator });

    // No demo/operator "Verified coverage by company" row: with only sandbox supply the coverage table is empty.
    expect(baseline.coverage).toEqual([]);
    expect(baseline.externalReferrers).toEqual({
      activeLast7Days: 0,
      activeInWindow: 0,
      excludedOperatorDomains: ["skipwait.me", "reviewer.skipwait.me"],
    });
  });

  it("still counts real external referrers and their coverage beside the sandbox demo account", async () => {
    const operator = operatorDomains("ops@skipwait.me");
    const baseline = await buildFlowBaseline(fixture({
      loadTransitionsSince: async () => [
        { requestId: 1, actorUserId: 20, action: "approve", createdAt: new Date(NOW - HOUR) },
        { requestId: 2, actorUserId: 99, action: "pass", createdAt: new Date(NOW - HOUR) },
      ],
      loadReferrerProfiles: async () => [referrer(20, "acme.com"), referrer(99, "reviewer.skipwait.me")],
    }), { nowMs: NOW, operatorDomains: operator });

    expect(baseline.coverage.map(row => row.companyDomain)).toEqual(["acme.com"]);
    expect(baseline.externalReferrers.activeLast7Days).toBe(1);
    expect(baseline.externalReferrers.activeInWindow).toBe(1);
  });

  describe("D-494 freshness on active external supply (D-794)", () => {
    // After the 2026-10-16 grandfather epoch plus 30 days, so the 30-day rule is live.
    const LATE = Date.UTC(2026, 11, 20, 12, 0, 0);
    const stale = () => referrer(11, "acme.com", { workEmailVerifiedAt: new Date(LATE - 40 * DAY) });
    const bounced = () => referrer(12, "beta.com", { workEmailVerifiedAt: new Date(LATE - 2 * DAY), workEmailBouncedAt: new Date(LATE - DAY) });
    const fresh = () => referrer(13, "gamma.com", { workEmailVerifiedAt: new Date(LATE - 2 * DAY) });
    const transitions = async () => [
      { requestId: 1, actorUserId: 11, action: "claim", createdAt: new Date(LATE - HOUR) },
      { requestId: 2, actorUserId: 12, action: "approve", createdAt: new Date(LATE - HOUR) },
      { requestId: 3, actorUserId: 13, action: "claim", createdAt: new Date(LATE - HOUR) },
    ];
    afterEach(() => { vi.unstubAllEnvs(); });

    it("excludes stale and bounced referrers from active external supply under REVERIFY_ENFORCE=true", async () => {
      vi.stubEnv("REVERIFY_ENFORCE", "true");
      const baseline = await buildFlowBaseline(fixture({
        loadTransitionsSince: transitions,
        loadReferrerProfiles: async () => [stale(), bounced(), fresh()],
      }), { nowMs: LATE, operatorDomains: [] });

      expect(baseline.coverage.map(row => row.companyDomain)).toEqual(["gamma.com"]);
      expect(baseline.externalReferrers).toEqual({ activeLast7Days: 1, activeInWindow: 1, excludedOperatorDomains: [] });
    });

    it("keeps counting every verified external referrer when REVERIFY_ENFORCE is off", async () => {
      vi.stubEnv("REVERIFY_ENFORCE", "");
      const baseline = await buildFlowBaseline(fixture({
        loadTransitionsSince: transitions,
        loadReferrerProfiles: async () => [stale(), bounced(), fresh()],
      }), { nowMs: LATE, operatorDomains: [] });

      expect(baseline.externalReferrers).toEqual({ activeLast7Days: 3, activeInWindow: 3, excludedOperatorDomains: [] });
    });

    it("keeps a rules-post decline from stale, bounced and operator referrers out of active external supply (D-859)", async () => {
      vi.stubEnv("REVERIFY_ENFORCE", "true");
      const baseline = await buildFlowBaseline(fixture({
        loadTransitionsSince: async () => [
          { requestId: 1, actorUserId: 11, action: "decline", createdAt: new Date(LATE - HOUR) },
          { requestId: 2, actorUserId: 12, action: "decline", createdAt: new Date(LATE - HOUR) },
          { requestId: 3, actorUserId: 13, action: "decline", createdAt: new Date(LATE - HOUR) },
          { requestId: 4, actorUserId: 14, action: "decline", createdAt: new Date(LATE - HOUR) },
        ],
        loadReferrerProfiles: async () => [stale(), bounced(), fresh(), referrer(14, "skipwait.me")],
      }), { nowMs: LATE, operatorDomains: ["skipwait.me"] });

      expect(baseline.externalReferrers).toEqual({ activeLast7Days: 1, activeInWindow: 1, excludedOperatorDomains: ["skipwait.me"] });
    });
  });

  describe("referred within 7 days share (D-038-B north star)", () => {
    const CREATED = NOW - 10 * DAY; // 2026-10-06 12:00 UTC, inside the window
    const mkAsk = (id: number, createdAtMs: number = CREATED, coverageVisibleAtMs: number | null = null) => ({
      id, companyDomain: "acme.com", status: "approved", referrerId: 11, createdAt: new Date(createdAtMs),
      coverageVisibleAt: coverageVisibleAtMs === null ? null : new Date(coverageVisibleAtMs),
    });
    const mark = (requestId: number, atMs: number) => ({ requestId, actorUserId: 11, action: "progress", resultingStatus: "intro_made", createdAt: new Date(atMs) });

    it("divides by every ask in the window, not only the asks that were referred", async () => {
      // 10 window asks: 2 referred within 7 days, 1 after 9 days, 7 never referred.
      const baseline = await buildFlowBaseline(fixture({
        loadRequests: async () => Array.from({ length: 10 }, (_, index) => mkAsk(index + 1)),
        loadTransitionsSince: async () => [
          mark(1, CREATED + 5 * DAY),
          mark(2, CREATED + 5 * DAY),
          mark(3, CREATED + 9 * DAY),
        ],
      }), { nowMs: NOW, operatorDomains: [] });

      expect(baseline.weeks.find(item => item.weekStart === "2026-10-05")).toMatchObject({ asks: 10, referredWithin7Days: 2 });
      expect(baseline.referredWithin7DaysPct).toBe(20); // old formula: 2 / 3 referred asks = 67
    });

    it("reports the share of asks when most asks were never referred", async () => {
      const baseline = await buildFlowBaseline(fixture({
        loadRequests: async () => Array.from({ length: 10 }, (_, index) => mkAsk(index + 1)),
        loadTransitionsSince: async () => [mark(1, CREATED + 5 * DAY), mark(2, CREATED + 5 * DAY)],
      }), { nowMs: NOW, operatorDomains: [] });

      expect(baseline.referredWithin7DaysPct).toBe(20); // old formula: 2 / 2 referred asks = 100
    });

    it("keeps asks created before the window out of both the numerator and the denominator", async () => {
      const oldAsk = mkAsk(99, NOW - 60 * DAY, NOW - 8 * DAY); // became visible inside the window
      const baseline = await buildFlowBaseline(fixture({
        loadRequests: async () => [...Array.from({ length: 10 }, (_, index) => mkAsk(index + 1)), oldAsk],
        loadTransitionsSince: async () => [
          mark(1, CREATED + 5 * DAY),
          mark(2, CREATED + 5 * DAY),
          mark(99, NOW - 3 * DAY), // within 7 days of its in-window visibility, but the ask predates the window
        ],
      }), { nowMs: NOW, operatorDomains: [] });

      expect(baseline.weeks.find(item => item.weekStart === "2026-10-05")).toMatchObject({ asks: 10, referredWithin7Days: 2 });
      expect(baseline.referredWithin7DaysPct).toBe(20); // old formula: 3 / 4 referred asks = 75
    });

    it("counts 7 days from first visibility when the ask became visible after it was created", async () => {
      const created = NOW - 15 * DAY;
      const baseline = await buildFlowBaseline(fixture({
        loadRequests: async () => [mkAsk(1, created, created + 10 * DAY), mkAsk(2, created, created + 10 * DAY)],
        // 12 days after creation, 2 days after first visibility: within 7 days of visibility.
        loadTransitionsSince: async () => [mark(1, created + 12 * DAY)],
      }), { nowMs: NOW, operatorDomains: [] });

      expect(baseline.referredWithin7DaysPct).toBe(50);
    });

    it("returns 100 when every window ask was referred within 7 days, 0 for only late referrals, and 0 with no asks", async () => {
      const all = await buildFlowBaseline(fixture({
        loadRequests: async () => [mkAsk(1), mkAsk(2)],
        loadTransitionsSince: async () => [mark(1, CREATED + DAY), mark(2, CREATED + 6 * DAY)],
      }), { nowMs: NOW, operatorDomains: [] });
      expect(all.referredWithin7DaysPct).toBe(100);

      const late = await buildFlowBaseline(fixture({
        loadRequests: async () => [mkAsk(1)],
        loadTransitionsSince: async () => [mark(1, CREATED + 9 * DAY)],
      }), { nowMs: NOW, operatorDomains: [] });
      expect(late.referredWithin7DaysPct).toBe(0);

      const none = await buildFlowBaseline(fixture(), { nowMs: NOW, operatorDomains: [] });
      expect(none.referredWithin7DaysPct).toBe(0);
    });

    it("reports a measured zero for a week with real asks and no timely referral, and keeps a one-referral week at 1", async () => {
      const zeroWeek = await buildFlowBaseline(fixture({
        loadRequests: async () => [mkAsk(1)],
      }), { nowMs: NOW, operatorDomains: [] });
      const week = zeroWeek.weeks.find(item => item.weekStart === "2026-10-05");
      expect(week?.asks).toBe(1);
      expect(week?.referredWithin7Days).toBe(0);

      const oneReferred = await buildFlowBaseline(fixture({
        loadRequests: async () => [mkAsk(1), mkAsk(2)],
        loadTransitionsSince: async () => [mark(1, CREATED + 5 * DAY)],
      }), { nowMs: NOW, operatorDomains: [] });
      expect(oneReferred.weeks.find(item => item.weekStart === "2026-10-05")?.referredWithin7Days).toBe(1);
    });
  });
});

describe("D-828 listed company domain family", () => {
  const DEC20 = Date.UTC(2026, 11, 20, 12, 0, 0);
  const created = Date.UTC(2026, 11, 18, 9, 0, 0); // 2 days before, inside the 2026-12-14 week
  const ask = (id: number, domain: string) => ({ ...request(id, domain, "pending", created), role: "user", userSuspended: false, personSuspended: false });
  const fresh = (userId: number, domain: string) => referrer(userId, domain, { workEmailVerifiedAt: new Date(DEC20 - 2 * DAY) });
  const neutrinosDomains = [
    { companyId: 3, domain: "neutrinos.com", isPrimary: true },
    { companyId: 3, domain: "goneutrinos.com", isPrimary: false },
  ];

  it("groups a listed company's domains into one demand row, one coverage row, one uncovered test and one company count", async () => {
    const baseline = await buildFlowBaseline(fixture({
      loadRequests: async () => [ask(1, "goneutrinos.com"), ask(2, "goneutrinos.com"), ask(3, "neutrinos.com")],
      loadReferrerProfiles: async () => [fresh(11, "neutrinos.com")],
      loadCompanyDomains: async () => neutrinosDomains,
    }), { nowMs: DEC20, operatorDomains: [] });

    expect(baseline.demand).toEqual([{ companyDomain: "neutrinos.com", waitingAsks: 3, oldestWaitingDays: 2, verifiedReferrers: 1, availableReferrers: 1, pausedOrFull: 0 }]);
    expect(baseline.coverage).toEqual([{ companyDomain: "neutrinos.com", verifiedReferrers: 1, availableReferrers: 1, pausedOrFull: 0, waitingAsks: 3 }]);
    expect(baseline.coverageSummary).toEqual({ totalCompanies: 1, shownCompanies: 1, atOrAboveOneAvailable: 1, atOrAboveTwoAvailable: 0, atOrAboveThreeAvailable: 0, totalVerifiedReferrers: 1, totalAvailableReferrers: 1, totalPausedOrFull: 0 });
    expect(baseline.demandSummary).toEqual({ totalCompanies: 1, shownCompanies: 1 });
    expect(baseline.weeks[baseline.weeks.length - 1]).toMatchObject({ weekStart: "2026-12-14", asks: 3, waiting: 3, uncovered: 0 });
  });

  it("keeps an unlisted or hidden company's domains as exact singletons", async () => {
    // No listed family row: the same fixture keeps two demand rows and the alias's false zero-coverage gap.
    const exact = await buildFlowBaseline(fixture({
      loadRequests: async () => [ask(1, "goneutrinos.com"), ask(2, "goneutrinos.com"), ask(3, "neutrinos.com")],
      loadReferrerProfiles: async () => [fresh(11, "neutrinos.com")],
      loadCompanyDomains: async () => [],
    }), { nowMs: DEC20, operatorDomains: [] });
    expect(exact.demand.map(row => row.companyDomain)).toEqual(["goneutrinos.com", "neutrinos.com"]);
    expect(exact.demand[0]).toMatchObject({ companyDomain: "goneutrinos.com", waitingAsks: 2, verifiedReferrers: 0 });
    expect(exact.weeks[exact.weeks.length - 1]).toMatchObject({ uncovered: 2 });
    expect(exact.coverageSummary?.totalCompanies).toBe(1);

    // A row for an unrelated listed company never pulls an unregistered domain into its family.
    const unrelated = await buildFlowBaseline(fixture({
      loadRequests: async () => [ask(1, "goneutrinos.com")],
      loadReferrerProfiles: async () => [fresh(11, "neutrinos.com")],
      loadCompanyDomains: async () => [{ companyId: 9, domain: "acme.example", isPrimary: true }, { companyId: 9, domain: "acme-old.example", isPrimary: false }],
    }), { nowMs: DEC20, operatorDomains: [] });
    expect(unrelated.demand).toEqual([{ companyDomain: "goneutrinos.com", waitingAsks: 1, oldestWaitingDays: 2, verifiedReferrers: 0, availableReferrers: 0, pausedOrFull: 0 }]);
    expect(unrelated.weeks[unrelated.weeks.length - 1]).toMatchObject({ uncovered: 1 });
  });

  it("keeps operator-domain waiting asks and referrers excluded when a listed family exists", async () => {
    const operator = operatorDomains("ops@skipwait.me");
    const baseline = await buildFlowBaseline(fixture({
      loadRequests: async () => [ask(1, "skipwait.me"), ask(2, "acme.example"), ask(3, "acme-old.example")],
      loadReferrerProfiles: async () => [fresh(99, "skipwait.me"), fresh(20, "acme.example")],
      loadCompanyDomains: async () => [
        { companyId: 1, domain: "skipwait.me", isPrimary: true },
        { companyId: 2, domain: "acme.example", isPrimary: true },
        { companyId: 2, domain: "acme-old.example", isPrimary: false },
      ],
    }), { nowMs: DEC20, operatorDomains: operator });

    expect(baseline.demand).toEqual([{ companyDomain: "acme.example", waitingAsks: 2, oldestWaitingDays: 2, verifiedReferrers: 1, availableReferrers: 1, pausedOrFull: 0 }]);
    expect(baseline.coverage.map(row => row.companyDomain)).toEqual(["acme.example"]);
    expect(baseline.weeks[baseline.weeks.length - 1]).toMatchObject({ asks: 2, uncovered: 0 });
  });
});

describe("baseline maths (shared contract)", () => {
  it("buckets by the UTC Monday, four whole weeks oldest first", () => {
    expect(baselineWeekStarts(NOW)).toEqual(["2026-09-21", "2026-09-28", "2026-10-05", "2026-10-12"]);
    expect(new Date(utcWeekStartMs(NOW)).toISOString()).toBe("2026-10-12T00:00:00.000Z");
    // Sunday belongs to the week that started six days earlier, never to the next one.
    expect(new Date(utcWeekStartMs(Date.UTC(2026, 9, 18, 23, 59))).toISOString()).toBe("2026-10-12T00:00:00.000Z");
    expect(new Date(utcWeekStartMs(Date.UTC(2026, 9, 19, 0, 0))).toISOString()).toBe("2026-10-19T00:00:00.000Z");
  });

  it("drops a timestamp outside the window instead of folding it into a bucket", () => {
    const weeks = baselineWeekStarts(NOW);
    expect(weekKeyFor(Date.UTC(2026, 9, 13), weeks)).toBe("2026-10-12");
    expect(weekKeyFor(Date.UTC(2026, 8, 18), weeks)).toBeNull();
    expect(weekKeyFor(Date.UTC(2026, 10, 1), weeks)).toBeNull();
  });

  it("averages the middle pair for the median, uses nearest-rank for p90, and nulls an empty sample", () => {
    expect(decisionLatencyHours([])).toEqual({ medianHours: null, p90Hours: null });
    expect(decisionLatencyHours([-1, Number.NaN])).toEqual({ medianHours: null, p90Hours: null });
    expect(decisionLatencyHours([1, 2, 3, 4].map(value => value * HOUR))).toEqual({ medianHours: 2.5, p90Hours: 4 });
    expect(decisionLatencyHours([90 * 60 * 1000, 30 * 60 * 1000])).toEqual({ medianHours: 1, p90Hours: 1.5 });
    expect(decisionLatencyHours([5 * HOUR])).toEqual({ medianHours: 5, p90Hours: 5 });
  });

  it("excludes operator domains and blank domains from external counting", () => {
    expect(isExternalReferrerDomain("acme.com", ["skipwait.me"])).toBe(true);
    // A case difference is still the same domain: the comparison is normalized.
    expect(isExternalReferrerDomain("SkipWait.ME", ["skipwait.me"])).toBe(false);
    expect(isExternalReferrerDomain("", ["skipwait.me"])).toBe(false);
    expect(isExternalReferrerDomain(null, ["skipwait.me"])).toBe(false);
    expect(isExternalReferrerDomain("acme.com", ["acme.com", "skipwait.me"])).toBe(false);
  });

  it("excludes operator-domain subdomains from external counting and keeps lookalikes external", () => {
    // D-900000000000000000000000000000000000000000000000000000000000000000000000000000000:
    // the platform's shared account scope excludes subdomains of an operator domain; this predicate must match.
    expect(isExternalReferrerDomain("careers.skipwait.me", ["skipwait.me", "reviewer.skipwait.me"])).toBe(false);
    expect(isExternalReferrerDomain("team.skipwait.me", ["skipwait.me"])).toBe(false);
    expect(isExternalReferrerDomain("qa.reviewer.skipwait.me", ["skipwait.me", "reviewer.skipwait.me"])).toBe(false);
    // Case and surrounding whitespace normalize the same way as an exact operator domain.
    expect(isExternalReferrerDomain(" QA.Reviewer.SkipWait.ME ", ["skipwait.me", "reviewer.skipwait.me"])).toBe(false);
    // Lookalikes that are not subdomains, and another company's subdomain, stay external supply.
    expect(isExternalReferrerDomain("notskipwait.me", ["skipwait.me"])).toBe(true);
    expect(isExternalReferrerDomain("skipwait.me.evil.com", ["skipwait.me"])).toBe(true);
    expect(isExternalReferrerDomain("jobs.acme.com", ["skipwait.me"])).toBe(true);
  });

  it("counts waiting days from the oldest ask and never goes negative", () => {
    expect(daysSince(NOW - 3 * DAY, NOW)).toBe(3);
    expect(daysSince(NOW + DAY, NOW)).toBe(0);
  });

  it("builds a zero baseline with the real week buckets and no invented numbers", () => {
    const baseline = emptyFlowBaseline(NOW, ["skipwait.me"]);
    expect(baseline.windowDays).toBe(BASELINE_WINDOW_DAYS);
    expect(baseline.weeks).toHaveLength(4);
    expect(baseline.weeks.every(week => week.asks === 0 && week.uncovered === 0)).toBe(true);
    expect(baseline.decisionLatency).toEqual({ sampleSize: 0, medianHours: null, p90Hours: null });
    expect(baseline.subscribers).toEqual({ paid: 0, trialing: 0, byPlan: [] });
    expect(baseline.externalReferrers).toEqual({ activeLast7Days: 0, activeInWindow: 0, excludedOperatorDomains: ["skipwait.me"] });
    expect(baseline.dataQuality).toEqual([]);
  });
});
