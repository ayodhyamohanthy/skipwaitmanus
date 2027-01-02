import { afterEach, describe, expect, it, vi } from "vitest";
import { getTableColumns } from "drizzle-orm";
import type { MySqlTable } from "drizzle-orm/mysql-core";
import { canonicalPeople, jobs, referralRequests, referralTransitionEvents, tokenTransactions, users } from "../drizzle/schema";
import { computeCoverageGaps, countVerifiedCoverageByDomain, isVerifiedReferrerProfile, type CoverageReferrerCandidate } from "../shared/flowBaseline";
import { supplyRewardMonthKey } from "../shared/supplyReward";
import { getReferralFlowHealth } from "./db";
import { buildFlowBaseline, operatorDomains } from "./flowBaseline";
import type { BaselineReferrerRow, BaselineRequestRow, FlowBaselineSource } from "./flowBaselineSource";
import { createInMemoryDrizzle, type Row } from "./inMemoryDrizzle.testkit";

const mocks = vi.hoisted(() => ({ drizzle: vi.fn(), createPool: vi.fn() }));
vi.mock("drizzle-orm/mysql2", () => ({ drizzle: mocks.drizzle }));
vi.mock("mysql2/promise", () => ({ createPool: mocks.createPool }));

// Fixed clock: Wednesday 2026-12-16 12:00 UTC. All requests below fall in that week.
const NOW = Date.UTC(2026, 11, 16, 12, 0, 0);
const DAY = 24 * 60 * 60 * 1000;

const referrer = (userId: number, domain: string | null, overrides: Partial<BaselineReferrerRow> = {}): BaselineReferrerRow => ({
  userId,
  accountType: "referrer",
  workEmailDomain: domain,
  workEmailVerifiedAt: new Date(NOW - 30 * DAY),
  paused: false,
  referralCapacity: 3,
  userSuspended: false,
  personSuspended: null,
  ...overrides,
});

const waiting = (id: number, companyDomain: string): BaselineRequestRow => ({
  id,
  companyDomain,
  status: "pending",
  referrerId: null,
  createdAt: new Date(NOW),
});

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

describe("D-610 verified referrer rule", () => {
  it("counts only referrer profiles with a verified work email and no account or canonical-person suspension", () => {
    expect(isVerifiedReferrerProfile(referrer(1, "acme.com"))).toBe(true);
    expect(isVerifiedReferrerProfile(referrer(2, "acme.com", { accountType: "job_seeker" }))).toBe(false);
    expect(isVerifiedReferrerProfile(referrer(3, "acme.com", { accountType: null }))).toBe(false);
    expect(isVerifiedReferrerProfile(referrer(4, "acme.com", { workEmailVerifiedAt: null }))).toBe(false);
    expect(isVerifiedReferrerProfile(referrer(5, "acme.com", { userSuspended: true }))).toBe(false);
    expect(isVerifiedReferrerProfile(referrer(6, "acme.com", { personSuspended: true }))).toBe(false);
    // Paused or at-capacity referrers are still verified; the baseline reports them separately.
    expect(isVerifiedReferrerProfile(referrer(7, "acme.com", { paused: true, referralCapacity: 1 }))).toBe(true);
  });

  it("excludes demo, operator and admin-mailbox domains, unverified, suspended and non-referrer profiles from coverage", () => {
    const operator = operatorDomains("security@operator-mail.example");
    const counts = countVerifiedCoverageByDomain([
      referrer(1, "acme.com"),
      referrer(2, "Acme.com "), // case and whitespace normalise to the same company
      referrer(3, "acme.com", { paused: true }),
      referrer(4, "acme.com", { workEmailVerifiedAt: null }),
      referrer(5, "acme.com", { userSuspended: true }),
      referrer(6, "acme.com", { personSuspended: true }),
      referrer(7, "acme.com", { accountType: "job_seeker" }),
      referrer(8, "reviewer.skipwait.me"), // the sandbox demo referrer domain
      referrer(9, "skipwait.me"), // skipwait.me's own company page
      referrer(10, "operator-mail.example"), // admin mailbox domain
    ], operator);
    expect(Array.from(counts.entries())).toEqual([["acme.com", 3]]);
  });

  it("reports coverage gaps only for waiting asks at companies with no verified external referrer, largest first", () => {
    const operator = operatorDomains("security@operator-mail.example");
    const referrers: CoverageReferrerCandidate[] = [
      referrer(1, "covered.example"),
      referrer(2, "reviewer.skipwait.me"),
      referrer(3, "unverified.example", { workEmailVerifiedAt: null }),
    ];
    const requests = [
      { companyDomain: "covered.example", status: "pending", referrerId: null },
      { companyDomain: "gap.example", status: "pending", referrerId: null },
      { companyDomain: "gap.example", status: "pending", referrerId: null },
      { companyDomain: "reviewer.skipwait.me", status: "pending", referrerId: null }, // only the demo referrer "covers" it
      { companyDomain: "unverified.example", status: "pending", referrerId: null },
      { companyDomain: "claimed.example", status: "pending", referrerId: 9 }, // already claimed: not waiting
      { companyDomain: "decided.example", status: "approved", referrerId: 9 },
    ];
    expect(computeCoverageGaps(referrers, requests, operator)).toEqual([
      { companyDomain: "gap.example", waitingRequests: 2, verifiedCoverage: 0 },
      { companyDomain: "unverified.example", waitingRequests: 1, verifiedCoverage: 0 },
    ]);
  });

  it("D-710: ignores waiting asks from admin and suspended seekers in coverage gaps", () => {
    const requests = [
      { companyDomain: "admin.example", status: "pending", referrerId: null, role: "admin", userSuspended: false, personSuspended: false },
      { companyDomain: "suspended-user.example", status: "pending", referrerId: null, role: "user", userSuspended: true, personSuspended: false },
      { companyDomain: "suspended-person.example", status: "pending", referrerId: null, role: "user", userSuspended: false, personSuspended: true },
      { companyDomain: "gap.example", status: "pending", referrerId: null, role: "user", userSuspended: false, personSuspended: false },
    ];
    expect(computeCoverageGaps([], requests, [])).toEqual([
      { companyDomain: "gap.example", waitingRequests: 1, verifiedCoverage: 0 },
    ]);
  });

  it("excludes operator-domain waiting requests from coverage gaps (D-704)", () => {
    const operator = operatorDomains("ops@skipwait.me");
    const referrers: CoverageReferrerCandidate[] = [referrer(1, "covered.example"), referrer(2, "skipwait.me"), referrer(3, "reviewer.skipwait.me")];
    const requests = [
      { companyDomain: "skipwait.me", status: "pending", referrerId: null },
      { companyDomain: "reviewer.skipwait.me", status: "pending", referrerId: null },
      { companyDomain: "gap.example", status: "pending", referrerId: null },
      { companyDomain: "gap.example", status: "pending", referrerId: null },
      { companyDomain: "covered.example", status: "pending", referrerId: null },
    ];
    expect(computeCoverageGaps(referrers, requests, operator)).toEqual([
      { companyDomain: "gap.example", waitingRequests: 2, verifiedCoverage: 0 },
    ]);
    // Largest-first and limit stay unchanged for external companies.
    const many = Array.from({ length: 14 }, (_, index) => ({ companyDomain: `company${index}.example`, status: "pending", referrerId: null, count: 14 - index }))
      .flatMap(row => Array.from({ length: row.count }, () => ({ companyDomain: row.companyDomain, status: row.status, referrerId: row.referrerId })));
    const gaps = computeCoverageGaps([], [...many, { companyDomain: "skipwait.me", status: "pending", referrerId: null }], operator);
    expect(gaps).toHaveLength(12);
    expect(gaps[0]).toEqual({ companyDomain: "company0.example", waitingRequests: 14, verifiedCoverage: 0 });
    expect(gaps.map(gap => gap.companyDomain)).not.toContain("skipwait.me");
  });

  it("excludes waiting asks from operator-domain seeker accounts in coverage gaps (D-900000000000)", () => {
    const operator = operatorDomains("ops@skipwait.me");
    const requests = [
      { companyDomain: "gap.example", status: "pending", referrerId: null, role: "user", userSuspended: false, personSuspended: false, email: "seeker@acme.com" },
      { companyDomain: "gap.example", status: "pending", referrerId: null, role: "user", userSuspended: false, personSuspended: false, email: "ops@skipwait.me" },
      { companyDomain: "gap.example", status: "pending", referrerId: null, role: "user", userSuspended: false, personSuspended: false, email: "qa@reviewer.skipwait.me" },
      { companyDomain: "gap.example", status: "pending", referrerId: null, role: "user", userSuspended: false, personSuspended: false },
    ];
    expect(computeCoverageGaps([], requests, operator)).toEqual([
      { companyDomain: "gap.example", waitingRequests: 2, verifiedCoverage: 0 },
    ]);
  });

  it("keeps the largest 12 gaps by waiting asks", () => {
    const requests = Array.from({ length: 14 }, (_, index) => ({ companyDomain: `company${index}.example`, status: "pending", referrerId: null, count: 14 - index }))
      .flatMap(row => Array.from({ length: row.count }, () => ({ companyDomain: row.companyDomain, status: row.status, referrerId: row.referrerId })));
    const gaps = computeCoverageGaps([], requests, []);
    expect(gaps).toHaveLength(12);
    expect(gaps[0]).toEqual({ companyDomain: "company0.example", waitingRequests: 14, verifiedCoverage: 0 });
    expect(gaps[11]).toEqual({ companyDomain: "company11.example", waitingRequests: 3, verifiedCoverage: 0 });
  });

  it("agrees with buildFlowBaseline on one fixture source", async () => {
    const operator = operatorDomains("security@operator-mail.example");
    const referrers: BaselineReferrerRow[] = [
      referrer(1, "acme.com"),
      referrer(2, "acme.com", { paused: true }), // verified, paused: still coverage
      referrer(3, "beta.com"),
      referrer(4, "reviewer.skipwait.me"), // demo referrer
      referrer(5, "skipwait.me"), // operator domain
      referrer(6, "operator-mail.example"), // admin mailbox domain
      referrer(7, "unverified.example", { workEmailVerifiedAt: null }),
      referrer(8, "suspended-user.example", { userSuspended: true }),
      referrer(9, "suspended-person.example", { personSuspended: true }),
      referrer(10, "acme.com", { accountType: "job_seeker" }), // not a referrer profile
    ];
    const requests: BaselineRequestRow[] = [
      waiting(1, "acme.com"),
      waiting(2, "beta.com"),
      waiting(3, "reviewer.skipwait.me"),
      waiting(4, "skipwait.me"),
      waiting(5, "operator-mail.example"),
      waiting(6, "unverified.example"),
      waiting(7, "suspended-user.example"),
      waiting(8, "suspended-person.example"),
      waiting(9, "gap-no-profile.example"),
    ];

    const baseline = await buildFlowBaseline(fixture({ loadRequests: async () => requests, loadReferrerProfiles: async () => referrers }), { nowMs: NOW, operatorDomains: operator });
    const counts = countVerifiedCoverageByDomain(referrers, operator);
    const gaps = computeCoverageGaps(referrers, requests, operator);

    // One rule on the same source: coverage counts and the baseline's coverage rows agree.
    expect(Array.from(counts.entries()).sort()).toEqual([["acme.com", 2], ["beta.com", 1]]);
    expect(baseline.coverage.map(row => [row.companyDomain, row.verifiedReferrers]).sort()).toEqual([["acme.com", 2], ["beta.com", 1]]);

    // Both readings name the same gaps and never count the demo, operator, unverified or suspended profiles.
    const gapDomains = ["gap-no-profile.example", "suspended-person.example", "suspended-user.example", "unverified.example"];
    expect(gaps.map(gap => gap.companyDomain).sort()).toEqual(gapDomains);
    expect(gaps.every(gap => gap.verifiedCoverage === 0 && gap.waitingRequests === 1)).toBe(true);
    for (const domain of gapDomains) {
      expect(baseline.coverage.find(row => row.companyDomain === domain)).toBeUndefined();
      expect(baseline.demand.find(row => row.companyDomain === domain)?.verifiedReferrers).toBe(0);
    }
    // Operator domains are neither coverage gaps nor external waiting demand (D-704).
    for (const domain of ["operator-mail.example", "reviewer.skipwait.me", "skipwait.me"]) {
      expect(gaps.map(gap => gap.companyDomain)).not.toContain(domain);
      expect(baseline.demand.find(row => row.companyDomain === domain)).toBeUndefined();
    }

    // Covered companies are not gaps, and the baseline agrees they are covered.
    expect(gaps.map(gap => gap.companyDomain)).not.toContain("acme.com");
    expect(gaps.map(gap => gap.companyDomain)).not.toContain("beta.com");
    expect(baseline.demand.find(row => row.companyDomain === "acme.com")?.verifiedReferrers).toBe(2);
    expect(baseline.demand.find(row => row.companyDomain === "beta.com")?.verifiedReferrers).toBe(1);

    // D-800: the weekly uncovered count uses the same real-ask scope and verified coverage:
    // 6 real asks (the 3 operator-domain asks excluded), 4 with no verified referrer.
    const current = baseline.weeks[baseline.weeks.length - 1];
    expect(current.asks).toBe(6);
    expect(current.uncovered).toBe(4);
  });
});

describe("D-828 coverage gaps across a listed company's domain family", () => {
  const neutrinosDomains = [
    { companyId: 3, domain: "neutrinos.com", isPrimary: true },
    { companyId: 3, domain: "goneutrinos.com", isPrimary: false },
  ];

  it("returns no gap for an alias-domain ask when the company's referrer is verified on its primary domain", () => {
    const referrers = [referrer(1, "neutrinos.com")];
    const requests = [waiting(1, "goneutrinos.com"), waiting(2, "goneutrinos.com"), waiting(3, "neutrinos.com")];
    expect(computeCoverageGaps(referrers, requests, [], 12, neutrinosDomains)).toEqual([]);
    // Without the family rows the three-argument call keeps today's exact-domain result.
    expect(computeCoverageGaps(referrers, requests, [])).toEqual([
      { companyDomain: "goneutrinos.com", waitingRequests: 2, verifiedCoverage: 0 },
    ]);
  });

  it("keys a real family gap by the primary domain and sums waiting requests across the family", () => {
    const family = [
      { companyId: 7, domain: "acme.example", isPrimary: true },
      { companyId: 7, domain: "acme-old.example", isPrimary: false },
    ];
    const requests = [waiting(1, "acme-old.example"), waiting(2, "acme-old.example"), waiting(3, "acme.example")];
    expect(computeCoverageGaps([], requests, [], 12, family)).toEqual([
      { companyDomain: "acme.example", waitingRequests: 3, verifiedCoverage: 0 },
    ]);
  });

  it("still excludes operator domains when a listed family covers them", () => {
    const operator = operatorDomains("ops@skipwait.me");
    const family = [
      { companyId: 1, domain: "skipwait.me", isPrimary: true },
      { companyId: 2, domain: "acme.example", isPrimary: true },
      { companyId: 2, domain: "acme-old.example", isPrimary: false },
    ];
    const requests = [waiting(1, "skipwait.me"), waiting(2, "acme.example"), waiting(3, "acme-old.example")];
    expect(computeCoverageGaps([], requests, operator, 12, family)).toEqual([
      { companyDomain: "acme.example", waitingRequests: 2, verifiedCoverage: 0 },
    ]);
  });

  it("agrees with buildFlowBaseline on the Neutrinos fixture", async () => {
    const referrers = [referrer(1, "neutrinos.com")];
    const requests = [waiting(1, "goneutrinos.com"), waiting(2, "goneutrinos.com"), waiting(3, "neutrinos.com")];
    const baseline = await buildFlowBaseline(fixture({
      loadRequests: async () => requests,
      loadReferrerProfiles: async () => referrers,
      loadCompanyDomains: async () => neutrinosDomains,
    }), { nowMs: NOW, operatorDomains: [] });
    expect(baseline.demand).toEqual([{ companyDomain: "neutrinos.com", waitingAsks: 3, oldestWaitingDays: 0, verifiedReferrers: 1, availableReferrers: 1, pausedOrFull: 0 }]);
    expect(baseline.coverageSummary?.totalCompanies).toBe(1);
    expect(computeCoverageGaps(referrers, requests, [], 12, neutrinosDomains)).toEqual([]);
  });
});

// ADMIN-funnel-ask-drafted (D-1325): the flow-health read passes `ask_draft.saved` rows to the
// funnel when the database is available; with no database it keeps the zero funnel with the
// drafted step not measured rather than inventing a count.
describe("flow-health drafted step read (ADMIN-funnel-ask-drafted, D-1325)", () => {
  it("keeps ask drafted not measured when no database is configured", async () => {
    const saved = process.env.DATABASE_URL;
    delete process.env.DATABASE_URL;
    try {
      const health = await getReferralFlowHealth();
      const drafted = health.activationFunnel.steps.find(step => step.key === "ask_drafted");
      expect(drafted).toMatchObject({ measured: false, count: null, conversionPct: null });
      expect(health.activationFunnel.requestConversion).toEqual({ signedInAccounts: 0, sendingAccounts: 0, conversionPct: null });
    } finally {
      if (saved !== undefined) process.env.DATABASE_URL = saved;
    }
  });
});

// ADMIN-coverage-gaps-full-list (D-11000000001): the full uncovered list travels beside the
// top-12 slice; with no database both are empty rather than missing.
describe("flow-health full coverage-gap list (ADMIN-coverage-gaps-full-list, D-11000000001)", () => {
  it("carries an empty full list beside the empty slice when no database is configured", async () => {
    const saved = process.env.DATABASE_URL;
    delete process.env.DATABASE_URL;
    try {
      const health = await getReferralFlowHealth();
      expect(health.coverageGaps).toEqual([]);
      expect(health.coverageGapsAll).toEqual([]);
      expect(health.coverageGapsSummary).toEqual({ totalCompanies: 0, shownCompanies: 0 });
    } finally {
      if (saved !== undefined) process.env.DATABASE_URL = saved;
    }
  });
});

// ADMIN-supply-reward-share (D-457 (3)(c), D-473 (e)): the admin flow-health answer exposes
// the current UTC month's supply-reward sends against paid extra-referral sends, from the
// existing ledger reader. Counts only; a failed read is null (not measured), never zero.
describe("flow-health supply-reward share (ADMIN-supply-reward-share, D-457, D-473)", () => {
  const store = createInMemoryDrizzle();
  const db = { ...store.db, execute: async () => [[]], selectDistinct: (projection: Record<string, unknown>) => store.db.select(projection as never) };
  const monthKey = supplyRewardMonthKey(new Date());
  const [year, month] = monthKey.split("-").map(Number);
  const inMonth = (day: number, hour = 0) => new Date(Date.UTC(year, month - 1, day, hour));
  const beforeMonth = new Date(Date.UTC(year, month - 1, 1) - 1);
  const ledger = (id: number, source: string, createdAt: Date): Row => ({ id, userId: 1, role: "job_seeker", tokenCount: -1, kind: "credit_spend", source, createdAt });
  const freshHealth = async () => {
    vi.resetModules();
    const loaded = await import("./db");
    return loaded.getReferralFlowHealth();
  };

  afterEach(() => { vi.unstubAllEnvs(); });

  it("returns the current UTC month's counts, the finite share and the guardrail state", async () => {
    vi.stubEnv("DATABASE_URL", "mysql://fixture:fixture@localhost/fixture");
    mocks.createPool.mockResolvedValue({});
    mocks.drizzle.mockReturnValue(db);
    store.reset([
      [tokenTransactions, [
        ledger(1, "banded:supply_reward:mid", inMonth(2)),
        ledger(2, "banded:supply_reward:early", beforeMonth),
        ...Array.from({ length: 10 }, (_, index) => ledger(index + 3, "banded:purchased:mid", inMonth(5))),
        { ...ledger(13, "banded:purchased:mid", inMonth(6)), kind: "purchase" },
      ]],
    ]);
    const health = await freshHealth();
    expect(health.supplyRewardShare).toEqual({
      monthKey, supplyRewardSends: 1, paidExtraSends: 10, ratio: 0.1, exceedsTenPercent: false,
    });
    expect(health.funnel).toEqual({ requestsCreated: 0, requestsClaimed: 0, decisionsRecorded: 0, waitingForCoverage: 0 });
    expect(health.coverageGaps).toEqual([]);
  });

  it("returns a zero/zero month as not over, and a reward send with no paid send as over with a null ratio", async () => {
    vi.stubEnv("DATABASE_URL", "mysql://fixture:fixture@localhost/fixture");
    mocks.createPool.mockResolvedValue({});
    mocks.drizzle.mockReturnValue(db);
    store.reset([]);
    expect((await freshHealth()).supplyRewardShare).toEqual({
      monthKey, supplyRewardSends: 0, paidExtraSends: 0, ratio: 0, exceedsTenPercent: false,
    });
    store.reset([[tokenTransactions, [ledger(1, "banded:supply_reward:mid", inMonth(2))]]]);
    expect((await freshHealth()).supplyRewardShare).toEqual({
      monthKey, supplyRewardSends: 1, paidExtraSends: 0, ratio: null, exceedsTenPercent: true,
    });
  });

  it("falls back to null without failing the rest of the health answer when the share read fails", async () => {
    vi.stubEnv("DATABASE_URL", "mysql://fixture:fixture@localhost/fixture");
    mocks.createPool.mockResolvedValue({});
    mocks.drizzle.mockReturnValue(db);
    store.reset([]);
    store.failReads(tokenTransactions);
    const health = await freshHealth();
    expect(health.supplyRewardShare).toBeNull();
    expect(health.funnel).toEqual({ requestsCreated: 0, requestsClaimed: 0, decisionsRecorded: 0, waitingForCoverage: 0 });
    expect(health.activationFunnel.steps.length).toBeGreaterThan(0);
  });

  it("returns supplyRewardShare null when no database is configured", async () => {
    const saved = process.env.DATABASE_URL;
    delete process.env.DATABASE_URL;
    try {
      const health = await getReferralFlowHealth();
      expect(health.supplyRewardShare).toBeNull();
    } finally {
      if (saved !== undefined) process.env.DATABASE_URL = saved;
    }
  });
});

// BUG-8387: exercise the lifetime read's actual joins and projection, rather than passing
// already-scoped events directly to the pure builder. These events predate the activation
// window: repairing that separate 30-day funnel cannot make this lifetime regression pass.
describe("flow-health lifetime transition actor scope (BUG-8387)", () => {
  const store = createInMemoryDrizzle();
  const oldAt = new Date(NOW - 90 * DAY);
  const full = (table: MySqlTable, values: Row): Row => ({
    ...Object.fromEntries(Object.keys(getTableColumns(table)).map(key => [key, null])),
    ...values,
  });

  // The shared fixture evaluates joins and SQL predicates. Add MySQL's DISTINCT semantics
  // locally: de-duplicate the selected fields, so an insufficient projection can really
  // collapse an excluded actor's event with an allowed actor's same request/action.
  const selectDistinct = (projection: Record<string, unknown>) => {
    const query = store.db.select(projection as never);
    const distinct: typeof query = new Proxy(query, {
      get(target, key) {
        if (key === "then") {
          return (resolve: (rows: unknown[]) => unknown, reject?: (error: unknown) => unknown) => Promise.resolve(target)
            .then(rows => Array.from(new Map(rows.map(row => [JSON.stringify(row), row])).values()))
            .then(resolve, reject);
        }
        const value = Reflect.get(target, key);
        return typeof value === "function"
          ? (...args: unknown[]) => { const result = Reflect.apply(value, target, args); return result === target ? distinct : result; }
          : value;
      },
    });
    return distinct;
  };
  const db = { ...store.db, execute: async () => [[]], selectDistinct };
  const seeker = full(users, { id: 1, role: "user", suspended: false, canonicalPersonId: 1, email: "seeker@market.example", name: "Private seeker name" });
  const actor = (id: number, overrides: Row = {}) => full(users, { id, role: "user", suspended: false, canonicalPersonId: id, email: `employee${id}@market.example`, name: "Private actor name", ...overrides });
  const requestRow = (id: number, status = "pending") => full(referralRequests, {
    id, jobId: 1, jobSeekerId: 1, status, referrerId: null, waitingForCoverage: status === "pending",
    createdAt: oldAt, updatedAt: oldAt, personalPitch: "Private candidate pitch",
  });
  const transition = (id: number, requestId: number, actorUserId: number | null, action = "approve") => full(referralTransitionEvents, {
    id, referralRequestId: requestId, actorUserId, action, createdAt: oldAt,
    fromStatus: "pending", resultingStatus: action === "claim" ? "pending" : "approved",
  });
  const read = async (input: { actors?: Row[]; people?: Row[]; requests?: Row[]; transitions?: Row[] } = {}) => {
    vi.stubEnv("DATABASE_URL", "mysql://fixture:fixture@localhost/fixture");
    vi.stubEnv("SKIPWAIT_ADMIN_EMAIL", "owner@operator-mail.example");
    vi.spyOn(Date, "now").mockReturnValue(NOW);
    mocks.createPool.mockResolvedValue({});
    mocks.drizzle.mockReturnValue(db);
    store.reset([
      [users, [seeker, ...(input.actors ?? [])]],
      [canonicalPeople, [full(canonicalPeople, { id: 1, suspended: false }), ...(input.people ?? [])]],
      [jobs, [full(jobs, { id: 1, company: "market.example", title: "Fixture role" })]],
      [referralRequests, input.requests ?? [requestRow(1)]],
      [referralTransitionEvents, input.transitions ?? []],
    ]);
    vi.resetModules();
    return (await import("./db")).getReferralFlowHealth();
  };
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });

  const excluded = [
    { label: "admin role", user: { role: "admin" }, personSuspended: false },
    { label: "suspended account", user: { suspended: true }, personSuspended: false },
    { label: "suspended canonical person", user: {}, personSuspended: true },
    { label: "operator domain", user: { email: "employee@skipwait.me" }, personSuspended: false },
    { label: "operator subdomain", user: { email: "employee@careers.skipwait.me" }, personSuspended: false },
    { label: "sandbox referrer", user: { email: "referrer@reviewer.skipwait.me" }, personSuspended: false },
    { label: "admin mailbox domain", user: { email: "employee@operator-mail.example" }, personSuspended: false },
    { label: "admin mailbox subdomain", user: { email: "employee@staff.operator-mail.example" }, personSuspended: false },
  ] satisfies Array<{ label: string; user: Row; personSuspended: boolean }>;

  for (const scope of excluded) {
    for (const action of ["claim", "approve", "review", "pass", "decline"]) {
      it(`does not count a ${action} by an actor with ${scope.label}`, async () => {
        const health = await read({
          actors: [actor(20, scope.user)],
          people: [full(canonicalPeople, { id: 20, suspended: scope.personSuspended })],
          transitions: [transition(1, 1, 20, action)],
        });
        expect(health.funnel).toEqual({ requestsCreated: 1, requestsClaimed: 0, decisionsRecorded: 0, waitingForCoverage: 1 });
      });
    }
  }

  for (const action of ["claim", "approve", "review", "pass", "decline"]) {
    it(`keeps an allowed ${action} after an excluded actor emitted the same request/action`, async () => {
      const health = await read({
        actors: [actor(20, { role: "admin" }), actor(21)],
        transitions: [transition(1, 1, 20, action), transition(2, 1, 21, action), transition(3, 1, 21, action)],
      });
      expect(health.funnel).toEqual({ requestsCreated: 1, requestsClaimed: 1, decisionsRecorded: action === "claim" ? 0 : 1, waitingForCoverage: 1 });
    });
  }

  it("keeps null, deleted and legacy null-scope actors compatible with the lifetime counts", async () => {
    const health = await read({
      actors: [full(users, { id: 20, role: null, suspended: null, canonicalPersonId: null, email: null })],
      requests: [requestRow(1), requestRow(2), requestRow(3)],
      transitions: [transition(1, 1, null), transition(2, 2, 999), transition(3, 3, 20)],
    });
    expect(health.funnel).toEqual({ requestsCreated: 3, requestsClaimed: 3, decisionsRecorded: 3, waitingForCoverage: 3 });
  });

  it("keeps event-free legacy decisions without letting excluded history revive through current status", async () => {
    const health = await read({
      actors: [actor(20, { role: "admin" })],
      requests: [requestRow(1, "approved"), requestRow(2, "approved")],
      transitions: [transition(1, 1, 20)],
    });
    expect(health.funnel).toEqual({ requestsCreated: 2, requestsClaimed: 1, decisionsRecorded: 1, waitingForCoverage: 0 });
  });

  it("returns only the four counts after joined actor evidence was used", async () => {
    const health = await read({
      actors: [actor(20)],
      transitions: [transition(1, 1, 20)],
    });
    expect(health.funnel).toEqual({ requestsCreated: 1, requestsClaimed: 1, decisionsRecorded: 1, waitingForCoverage: 1 });
    expect(Object.values(health.funnel).every(value => typeof value === "number")).toBe(true);
    const answer = JSON.stringify(health);
    for (const privateField of ["Private seeker name", "Private actor name", "Private candidate pitch", "seeker@market.example", "employee20@market.example", '"actorUserId"', '"userSuspended"', '"personSuspended"']) {
      expect(answer).not.toContain(privateField);
    }
  });
});
