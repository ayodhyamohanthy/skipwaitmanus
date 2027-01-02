// @vitest-environment jsdom
// D-048-p3-admin-ops /admin/flow-health (D-048-admin.md §3): the ops surface is
// read-mostly, so the one next step is the re-check; the two GETs, their
// headers, every section and every figure keep the kit page's behaviour
// (guardrail 1), with waiting coverage and refunds as dot + text. An unparseable
// baseline still reads as unavailable, never estimated. Fixtures are synthetic.
import React from "react";
import { onlineManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { assertGoalPage } from "@/test/goalPageContract";
import { activationFunnelSchema as adminFunnel } from "@/components/admin/adminApi";
import { activationFunnelSchema as opsFunnel } from "./adminOpsApi";
import GoalAdminFlowHealth, { GOAL_PAGE } from "./GoalAdminFlowHealth";
import GoalAdminActivity from "./GoalAdminActivity";
import GoalAdminPartners from "./GoalAdminPartners";
import GoalAdminSchema from "./GoalAdminSchema";
import type * as ReachModule from "@shared/reach";

const { authState, reachSwitch } = vi.hoisted(() => ({
  authState: { isLoaded: true, isSignedIn: true, userId: "admin-a", getToken: vi.fn().mockResolvedValue("test-token"), openSignIn: vi.fn() },
  reachSwitch: { enabled: false },
}));
vi.mock("@shared/reach", async importOriginal => ({
  ...await importOriginal<typeof ReachModule>(),
  get REACH_TELEMETRY_ENABLED() { return reachSwitch.enabled; },
}));

// SEEKER-wait-ui (D-438): the answer-time switch is on (COMPANY_RESPONSE_TIME_ENABLED = true, shared/companyResponseTime.ts:5); these suites toggle it per test.
const waitTime = vi.hoisted(() => ({ on: false }));
vi.mock("@shared/companyResponseTime", async importOriginal => {
  const actual = await importOriginal<typeof import("@shared/companyResponseTime")>();
  return { ...actual, get COMPANY_RESPONSE_TIME_ENABLED() { return waitTime.on; } };
});

// ADMIN-baseline-expiries-suspended-card (D-1000000000007): ASK_NO_EXPIRY_ENABLED is the shipped constant true
// (shared/askNoExpiry.ts:15); these suites toggle it per test to prove the Baseline Expiries card hides while
// expiry is suspended and returns unchanged when expiry is turned back on.
const noExpiry = vi.hoisted(() => ({ on: true }));
vi.mock("@shared/askNoExpiry", async importOriginal => {
  const actual = await importOriginal<typeof import("@shared/askNoExpiry")>();
  return { ...actual, get ASK_NO_EXPIRY_ENABLED() { return noExpiry.on; } };
});


// SignInButton is deliberately absent: a page that wraps GoalButton in it nests
// one <button> inside another, which only a real browser reports.
vi.mock("@/_core/auth", () => ({ useAuth: () => ({ ...authState }) }));
vi.mock("wouter", () => ({
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
  useLocation: () => ["/admin-flow-health", vi.fn()],
  useSearch: () => "",
}));

beforeEach(() => { reachSwitch.enabled = false; authState.isLoaded = true; authState.isSignedIn = true; authState.getToken.mockResolvedValue("test-token"); noExpiry.on = true; });
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); onlineManager.setOnline(true); waitTime.on = false; noExpiry.on = true; });

type Reply = { ok: boolean; status: number; url: string; json: () => Promise<unknown> };
const reply = (body: unknown, status = 200): Reply => ({ ok: status < 400, status, url: "http://localhost/api", json: async () => body });

const HEALTH = {
  funnel: { requestsCreated: 128, requestsClaimed: 74, decisionsRecorded: 61, waitingForCoverage: 17 },
  coverageGaps: [{ companyDomain: "acme.example", waitingRequests: 11, verifiedCoverage: 1 }, { companyDomain: "wipro.example", waitingRequests: 6, verifiedCoverage: 0 }],
  instrumentation: { uploadedDocuments: 340, recordedFailures: 9 },
};
const ACTIVATION = {
  windowDays: 30,
  generatedAt: "2026-09-02T06:15:00.000Z",
  steps: [
    { key: "visit", label: "Visited the site", measured: false, count: null, conversionPct: null },
    { key: "sign_in", label: "Signed in", measured: true, count: 5, conversionPct: null },
    { key: "ask_drafted", label: "Drafted a request", measured: false, count: null, conversionPct: null },
    { key: "request_sent", label: "Request sent", measured: true, count: 4, conversionPct: 80 },
    { key: "seen_by_referrer", label: "Seen by a verified referrer", measured: true, count: 3, conversionPct: 75 },
    { key: "accepted", label: "Accepted", measured: true, count: 2, conversionPct: 67 },
    { key: "referred", label: "Referred", measured: true, count: 1, conversionPct: 50 },
  ],
};
const OBSERVED = {
  ...ACTIVATION,
  steps: ACTIVATION.steps.map(step => step.key === "request_sent" ? { ...step, conversionPct: null } : step),
  requestConversion: { signedInAccounts: 2, sendingAccounts: 1, conversionPct: 50 },
};
const BASELINE = {
  windowDays: 28,
  generatedAt: "2026-09-02T06:15:00.000Z",
  weeks: [{ weekStart: "2026-08-24", asks: 40, accepted: 12, passed: 9, expired: 5, declined: 0, withdrawn: 2, waiting: 12, uncovered: 4, referredWithin7Days: 6 }],
  expiries: { total: 21, last7Days: 5 },
  decisionLatency: { sampleSize: 18, medianHours: 6, p90Hours: 100 },
  coverage: [{ companyDomain: "acme.example", verifiedReferrers: 4, availableReferrers: 3, pausedOrFull: 1, waitingAsks: 11 }],
  demand: [{ companyDomain: "acme.example", waitingAsks: 11, oldestWaitingDays: 3, verifiedReferrers: 4, availableReferrers: 3, pausedOrFull: 1 }],
  externalReferrers: { activeLast7Days: 7, activeInWindow: 14, excludedOperatorDomains: ["skipwait.me"] },
  subscribers: { paid: 3, trialing: 0, byPlan: [{ plan: "momentum", count: 2 }] },
  referredWithin7DaysPct: 15,
  dataQuality: [{ id: "orphan_ledger", label: "Ledger rows with no ask", count: 2, hint: "Reconcile key." }],
};
// ADMIN-revenue-banded (D-604): the live sale is banded, so the panel shows fulfilled
// banded plan and extra-referral purchases beside the legacy credit-pack totals.
const BANDED = {
  totalsByCurrency: [{ currency: "INR", totalAmount: 27800, count: 2 }, { currency: "USD", totalAmount: 549, count: 2 }],
  byKind: [
    { kind: "plan", currency: "INR", totalAmount: 22900, count: 1 },
    { kind: "plan", currency: "USD", totalAmount: 449, count: 1 },
    { kind: "referral", currency: "INR", totalAmount: 4900, count: 1 },
    { kind: "referral", currency: "USD", totalAmount: 100, count: 1 },
  ],
  byPlan: [
    { planId: "early_to_mid", currency: "INR", totalAmount: 22900, count: 1 },
    { planId: "early_to_mid", currency: "USD", totalAmount: 449, count: 1 },
  ],
};
const EMPTY_BANDED = { totalsByCurrency: [], byKind: [], byPlan: [] };
// ADMIN-revenue-employer: credited Razorpay employer unlock-credit payments and their recorded refunds.
const EMPLOYER = {
  totalsByCurrency: [{ currency: "INR", totalAmount: 55700, count: 3 }],
  byPack: [
    { pack: "starter", currency: "INR", totalAmount: 2900, count: 1 },
    { pack: "growth", currency: "INR", totalAmount: 12900, count: 1 },
    { pack: "scale", currency: "INR", totalAmount: 39900, count: 1 },
  ],
  refundedTotalByCurrency: [{ currency: "INR", totalAmount: 39900, count: 1 }],
};
const EMPTY_EMPLOYER = { totalsByCurrency: [], byPack: [], refundedTotalByCurrency: [] };
const REVENUE = {
  byProvider: [{ provider: "chargebee", currency: "INR", totalAmount: 229000, count: 12 }, { provider: "stripe", currency: "USD", totalAmount: 44900, count: 5 }],
  totalsByCurrency: [{ currency: "INR", totalAmount: 229000, count: 12 }, { currency: "USD", totalAmount: 44900, count: 5 }],
  refundedTotalByCurrency: [{ currency: "USD", totalAmount: 4490, count: 1 }],
  banded: BANDED,
  employer: EMPLOYER,
  recordedAt: "2026-09-02T06:00:00.000Z",
};

// D-4000: the Signup attribution split is a real read on this page; stub it with a valid
// split so the panel renders its ready state (total 5 by default, changed per test).
const signupSplit = (total: number) => ({
  from: "2026-11-28", to: "2026-12-28", total,
  experiments: [{ label: "none", signups: total }],
  channels: [{ label: "none", signups: total }],
});

type Key = "health" | "revenue" | "signup" | "domains";
function stub(overrides: Partial<Record<Key, Reply | (() => Reply | Promise<Reply>)>> = {}) {
  const pick = (key: Key, fallback: Reply): Promise<Reply> | Reply => {
    const value = overrides[key];
    return typeof value === "function" ? value() : value ?? fallback;
  };
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    void init;
    if (url.includes("flow-health")) return pick("health", reply({ health: HEALTH, baseline: BASELINE })) as Promise<Reply> | Reply;
    if (url.includes("revenue")) return pick("revenue", reply({ revenue: REVENUE })) as Promise<Reply> | Reply;
    if (url.includes("signup-attribution")) return pick("signup", reply({ split: signupSplit(5) })) as Promise<Reply> | Reply;
    if (url.includes("unmatched-domains")) return pick("domains", reply({ domains: [], secondaryDomainReferrers: 0 })) as Promise<Reply> | Reply;
    return reply({ error: "unexpected" }, 404) as Reply;
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

const renderPage = (ui: React.ReactElement) => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } } })}>{ui}</QueryClientProvider>);
const nextStep = () => screen.getByRole("region", { name: "Your next step" });
const calls = (fetchMock: ReturnType<typeof stub>, part: string) => fetchMock.mock.calls.filter(([url]) => String(url).includes(part));

describe("goal /admin/flow-health (D-048-p3-admin-ops)", () => {
  it("opens with the goal line and the re-check as the one next step", async () => {
    stub();
    const { container } = renderPage(<GoalAdminFlowHealth />);
    expect(await screen.findByText("Requests created")).toBeTruthy();
    assertGoalPage(container, GOAL_PAGE);
    expect(GOAL_PAGE.goalLine).toBe("See where the referral flow needs work.");
    expect(within(nextStep()).getByRole("button", { name: "Re-check the flow" })).toBeTruthy();
    expect(Array.from(container.querySelectorAll("[data-g-primary]")).map(node => node.textContent?.trim())).toEqual(["Re-check the flow"]);
  });

  it("keeps the kit requests: both GETs, bearer header and cookies", async () => {
    const fetchMock = stub();
    renderPage(<GoalAdminFlowHealth />);
    await screen.findByText("Requests created");
    expect(calls(fetchMock, "flow-health").map(call => call[0])).toEqual(["/api/admin/flow-health"]);
    expect(calls(fetchMock, "revenue").map(call => call[0])).toEqual(["/api/admin/revenue"]);
    const init = calls(fetchMock, "flow-health")[0][1] as RequestInit;
    expect(init.headers).toEqual({ Authorization: "Bearer test-token" });
    expect(init.credentials).toBe("include");
  });

  it("shows every kit section with its own figures", async () => {
    stub();
    renderPage(<GoalAdminFlowHealth />);
    expect(await screen.findByText("Requests created")).toBeTruthy();
    expect(screen.getByText("128")).toBeTruthy();
    expect(screen.getByText("17")).toBeTruthy();
    expect(screen.getByText("Pending requests not yet visible to a referrer: waiting for a company with an available verified employee, or held because the seeker had no credit when one was found.")).toBeTruthy();
    expect(screen.queryByText("Pending requests at companies with no available verified employee yet.")).toBeNull();
    expect(screen.queryByText("Pending requests with no employee claim.")).toBeNull();
    expect(screen.getByRole("heading", { level: 2, name: "Baseline" })).toBeTruthy();
    expect(screen.getByRole("heading", { level: 2, name: "Plan and credit-pack payments" })).toBeTruthy();
    expect(screen.getByRole("heading", { level: 2, name: "Company coverage gaps" })).toBeTruthy();
    expect(screen.getByRole("heading", { level: 2, name: "Instrumentation health" })).toBeTruthy();
    // The same corridor repeats across the coverage and demand tables; the
    // point is that every kit table renders it, not that it is unique.
    expect(screen.getAllByText("acme.example").length).toBe(3);
    expect(screen.getByText("wipro.example")).toBeTruthy();
    expect(screen.getAllByText("₹2290")).toHaveLength(2);
  });

  // D-1409 (ADMIN-decision-wording): the Decisions recorded count includes approve,
  // review, pass and decline, so its detail names every action it counts.
  it("names every action the Decisions recorded count includes (D-1409)", async () => {
    stub();
    renderPage(<GoalAdminFlowHealth />);
    await screen.findByText("Requests created");
    expect(screen.getByText("Accepted, passed or declined, factually recorded.")).toBeTruthy();
    expect(screen.queryByText("Approved or declined, factually recorded.")).toBeNull();
  });

  it("shows repeat decisions as activity while first-decision latency is empty (D-50000001)", async () => {
    const repeatOnly = {
      ...BASELINE,
      weeks: [],
      decisionLatency: { sampleSize: 0, medianHours: null, p90Hours: null },
      externalReferrers: { ...BASELINE.externalReferrers, activeLast7Days: 1, activeInWindow: 1 },
    };
    stub({ health: reply({ health: HEALTH, baseline: repeatOnly }) });
    renderPage(<GoalAdminFlowHealth />);
    const metric = async (label: string) => {
      const card = (await screen.findByText(label)).parentElement;
      if (!card) throw new Error("Missing metric card: " + label);
      return within(card);
    };
    const median = await metric("Median time to first decision");
    expect(median.getByText("—")).toBeTruthy();
    expect(median.getByText("No first decisions in the window yet.")).toBeTruthy();
    const activity = await metric("External referrers active, 7 days");
    expect(activity.getByText("1")).toBeTruthy();
    expect(activity.getByText("1 in the whole window. Operator domains excluded.")).toBeTruthy();
  });

  // D-2100 (ADMIN-waiting-coverage-copy): the Waiting for coverage count includes both asks waiting
  // for an available employee and held asks (an employee was found, the seeker had no credit).
  it("states what the Waiting for coverage count covers (D-2100)", async () => {
    stub();
    renderPage(<GoalAdminFlowHealth />);
    await screen.findByText("Requests created");
    expect(screen.getByText("Pending requests not yet visible to a referrer: waiting for a company with an available verified employee, or held because the seeker had no credit when one was found.")).toBeTruthy();
    expect(screen.queryByText("Pending requests at companies with no available verified employee yet.")).toBeNull();
    expect(screen.getByText("17 waiting for coverage")).toBeTruthy();
  });

  // D-1406 (ADMIN-instrumentation-health-window): the panel says what period the three
  // instrumentation counts measured; an older answer without windowDays keeps today's sentence.
  it("states the instrumentation window when the answer carries windowDays (D-1406)", async () => {
    stub({ health: reply({ health: { ...HEALTH, instrumentation: { ...HEALTH.instrumentation, windowDays: 30 } }, baseline: BASELINE }) });
    renderPage(<GoalAdminFlowHealth />);
    await screen.findByText("Requests created");
    expect(screen.getByText("Signal quality behind the numbers above. Last 30 days.")).toBeTruthy();
  });

  it("keeps the current instrumentation sentence on an older answer without windowDays (D-1406)", async () => {
    stub();
    renderPage(<GoalAdminFlowHealth />);
    await screen.findByText("Requests created");
    expect(screen.getByText("Signal quality behind the numbers above.")).toBeTruthy();
  });

  it("counts the 3+ supply bar across all verified companies and discloses the top-12 slice (D-729)", async () => {
    // 12 waiting companies in the table, none with 3 available referrers; the summary counts
    // all 15 verified companies, 3 of which meet the 3-available bar outside the slice.
    const truncated = {
      ...BASELINE,
      coverageSummary: { totalCompanies: 15, shownCompanies: 12, atOrAboveThreeAvailable: 3 },
      coverage: Array.from({ length: 12 }, (_, index) => ({
        companyDomain: `waiting${String(index + 1).padStart(2, "0")}.example`,
        verifiedReferrers: 1, availableReferrers: 1, pausedOrFull: 0, waitingAsks: 1,
      })),
    };
    stub({ health: reply({ health: HEALTH, baseline: truncated }) });
    renderPage(<GoalAdminFlowHealth />);
    expect(await screen.findByText(/Companies at or above 3 available referrers: 3\./)).toBeTruthy();
    expect(screen.getByText(/top 12 of 15 verified companies/)).toBeTruthy();
  });

  // D-50000000000000000000 / ADMIN-supply-bar-copy: the supply line states the current rule - the
  // 3x3 bar is the D-064 supply sprint target, not a pass gate (D-046 removed the supply gate);
  // the superseded D-037 "turning passes on" sentence must not come back.
  it("states the D-064 3x3 supply sprint target instead of the superseded D-037 pass bar", async () => {
    stub();
    renderPage(<GoalAdminFlowHealth />);
    expect(await screen.findByText(/Companies at or above 3 available referrers: 1\./)).toBeTruthy();
    expect(screen.getByText(/The 3×3 bar is the D-064 supply sprint target: three outside companies with at least three available verified referrers each\. It does not gate checkout; what is on sale is decided in the pricing path\./)).toBeTruthy();
    expect(screen.queryByText(/D-037 supply bar/i)).toBeNull();
    expect(screen.queryByText(/turning passes on/i)).toBeNull();
  });

  it("shows the D-064 1+ and 2+ available counts beside the 3+ supply bar when the API provides them (D-805)", async () => {
    const withCounts = {
      ...BASELINE,
      coverageSummary: { totalCompanies: 18, shownCompanies: 12, atOrAboveOneAvailable: 18, atOrAboveTwoAvailable: 3, atOrAboveThreeAvailable: 1 },
      coverage: Array.from({ length: 12 }, (_, index) => ({
        companyDomain: `waiting${String(index + 1).padStart(2, "0")}.example`,
        verifiedReferrers: 1, availableReferrers: 1, pausedOrFull: 0, waitingAsks: 1,
      })),
    };
    stub({ health: reply({ health: HEALTH, baseline: withCounts }) });
    renderPage(<GoalAdminFlowHealth />);
    expect(await screen.findByText(/Companies at or above 3 available referrers: 1\./)).toBeTruthy();
    expect(screen.getByText(/Companies with 1 or more: 18 · 2 or more: 3\./)).toBeTruthy();
    expect(screen.getByText(/top 12 of 18 verified companies/)).toBeTruthy();
  });

  it("shows the all-company referrer totals from coverageSummary (D-1335)", async () => {
    const withTotals = {
      ...BASELINE,
      coverageSummary: { totalCompanies: 18, shownCompanies: 12, atOrAboveOneAvailable: 18, atOrAboveTwoAvailable: 3, atOrAboveThreeAvailable: 1, totalVerifiedReferrers: 42, totalAvailableReferrers: 27, totalPausedOrFull: 15 },
      coverage: Array.from({ length: 12 }, (_, index) => ({
        companyDomain: `waiting${String(index + 1).padStart(2, "0")}.example`,
        verifiedReferrers: 1, availableReferrers: 1, pausedOrFull: 0, waitingAsks: 1,
      })),
    };
    stub({ health: reply({ health: HEALTH, baseline: withTotals }) });
    renderPage(<GoalAdminFlowHealth />);
    expect(await screen.findByText(/Verified referrers: 42 · Available now: 27 · Paused or full: 15/)).toBeTruthy();
  });

  it("prints not reported for referrer totals an older answer omits, never zero (D-1335)", async () => {
    const older = {
      ...BASELINE,
      coverageSummary: { totalCompanies: 15, shownCompanies: 12, atOrAboveThreeAvailable: 3 },
      coverage: Array.from({ length: 12 }, (_, index) => ({
        companyDomain: `waiting${String(index + 1).padStart(2, "0")}.example`,
        verifiedReferrers: 1, availableReferrers: 1, pausedOrFull: 0, waitingAsks: 1,
      })),
    };
    stub({ health: reply({ health: HEALTH, baseline: older }) });
    renderPage(<GoalAdminFlowHealth />);
    expect(await screen.findByText(/Verified referrers: not reported · Available now: not reported · Paused or full: not reported/)).toBeTruthy();
  });

  // D-4100 (ADMIN-baseline-referred-missing-zero): a week whose older answer omits the
  // optional referredWithin7Days field must read as not reported ("—"), never a measured 0.
  it("shows a dash, not zero, for a week without referredWithin7Days (D-4100)", async () => {
    const weekWithout = { weekStart: "2026-08-24", asks: 40, accepted: 12, passed: 9, expired: 5, declined: 0, withdrawn: 2, waiting: 12, uncovered: 4 };
    const older = {
      ...BASELINE,
      weeks: [weekWithout, { ...BASELINE.weeks[0], weekStart: "2026-08-31", referredWithin7Days: 0 }],
    };
    stub({ health: reply({ health: HEALTH, baseline: older }) });
    renderPage(<GoalAdminFlowHealth />);
    const table = await screen.findByRole("table", { name: "Baseline by UTC week" });
    const absentCells = within(within(table).getByRole("row", { name: /2026-08-24/ })).getAllByRole("cell");
    expect(absentCells[absentCells.length - 1].textContent).toBe("—");
    const zeroCells = within(within(table).getByRole("row", { name: /2026-08-31/ })).getAllByRole("cell");
    expect(zeroCells[zeroCells.length - 1].textContent).toBe("0");
  });

  it("renders the 3+ line only when an older answer has no 1+ or 2+ counts (D-805)", async () => {
    const older = {
      ...BASELINE,
      coverageSummary: { totalCompanies: 15, shownCompanies: 12, atOrAboveThreeAvailable: 3 },
    };
    stub({ health: reply({ health: HEALTH, baseline: older }) });
    renderPage(<GoalAdminFlowHealth />);
    expect(await screen.findByText(/Companies at or above 3 available referrers: 3\./)).toBeTruthy();
    expect(screen.queryByText(/Companies with 1 or more/)).toBeNull();
  });

  it("falls back to the shown coverage rows when an older answer has no coverageSummary, with no slice note", async () => {
    stub();
    renderPage(<GoalAdminFlowHealth />);
    expect(await screen.findByText(/Companies at or above 3 available referrers: 1\./)).toBeTruthy();
    expect(screen.queryByText(/top 12 of/)).toBeNull();
  });

  it("shows no slice note when every verified company fits in the coverage table", async () => {
    stub({ health: reply({ health: HEALTH, baseline: { ...BASELINE, coverageSummary: { totalCompanies: 1, shownCompanies: 1, atOrAboveThreeAvailable: 1 } } }) });
    renderPage(<GoalAdminFlowHealth />);
    expect(await screen.findByText(/Companies at or above 3 available referrers: 1\./)).toBeTruthy();
    expect(screen.queryByText(/top 12 of/)).toBeNull();
  });

  it("discloses the top-12 slice of companies with waiting demand (D-799)", async () => {
    const truncated = {
      ...BASELINE,
      demandSummary: { totalCompanies: 15, shownCompanies: 12 },
      demand: Array.from({ length: 12 }, (_, index) => ({
        companyDomain: `demand${String(index + 1).padStart(2, "0")}.example`,
        waitingAsks: 1, oldestWaitingDays: 1, verifiedReferrers: 0, availableReferrers: 0, pausedOrFull: 0,
      })),
    };
    stub({ health: reply({ health: HEALTH, baseline: truncated }) });
    renderPage(<GoalAdminFlowHealth />);
    expect(await screen.findByText(/Showing the top 12 of 15 companies with waiting demand\./)).toBeTruthy();
  });

  it("lists every waiting-demand company when the answer carries the full demandAll list (D-1351)", async () => {
    const fullDemand = Array.from({ length: 15 }, (_, index) => ({
      companyDomain: `demand${String(index + 1).padStart(2, "0")}.example`,
      waitingAsks: 1, oldestWaitingDays: index + 1, verifiedReferrers: 0, availableReferrers: 0, pausedOrFull: 0,
    }));
    const complete = {
      ...BASELINE,
      demandSummary: { totalCompanies: 15, shownCompanies: 12 },
      demand: fullDemand.slice(0, 12),
      demandAll: fullDemand,
    };
    stub({ health: reply({ health: HEALTH, baseline: complete }) });
    renderPage(<GoalAdminFlowHealth />);
    const region = await screen.findByRole("region", { name: "Waiting demand by company" });
    for (const row of fullDemand) expect(within(region).getByText(row.companyDomain)).toBeTruthy();
    expect(screen.queryByText(/Showing the top 12 of 15 companies with waiting demand\./)).toBeNull();
  });

  it("lists every verified company when the answer carries the full coverageAll list (D-1480)", async () => {
    const fullCoverage = Array.from({ length: 15 }, (_, index) => ({
      companyDomain: `covered${String(index + 1).padStart(2, "0")}.example`,
      verifiedReferrers: 3, availableReferrers: 3, pausedOrFull: 0, waitingAsks: index < 12 ? 1 : 0,
    }));
    const complete = {
      ...BASELINE,
      coverageSummary: { totalCompanies: 15, shownCompanies: 12, atOrAboveThreeAvailable: 15 },
      coverage: fullCoverage.slice(0, 12),
      coverageAll: fullCoverage,
    };
    stub({ health: reply({ health: HEALTH, baseline: complete }) });
    renderPage(<GoalAdminFlowHealth />);
    const region = await screen.findByRole("region", { name: "Verified coverage by company" });
    for (const row of fullCoverage) expect(within(region).getByText(row.companyDomain)).toBeTruthy();
    expect(screen.queryByText(/Showing the top 12 of 15 verified companies/)).toBeNull();
  });

  it("shows Available now and Paused or full in the Waiting demand by company table (D-1092)", async () => {
    const paused = {
      ...BASELINE,
      demand: [
        { companyDomain: "beta.example", waitingAsks: 2, oldestWaitingDays: 4, verifiedReferrers: 1, availableReferrers: 0, pausedOrFull: 1 },
        { companyDomain: "acme.example", waitingAsks: 1, oldestWaitingDays: 3, verifiedReferrers: 4, availableReferrers: 3, pausedOrFull: 1 },
      ],
    };
    stub({ health: reply({ health: HEALTH, baseline: paused }) });
    renderPage(<GoalAdminFlowHealth />);
    const region = await screen.findByRole("region", { name: "Waiting demand by company" });
    const table = within(region).getByRole("table", { name: "Waiting demand by company" });
    expect(within(table).getByRole("columnheader", { name: "Available now" })).toBeTruthy();
    expect(within(table).getByRole("columnheader", { name: "Paused or full" })).toBeTruthy();
    const betaRow = within(table).getByText("beta.example").closest("tr")!;
    expect(within(betaRow).getAllByRole("cell").map(cell => cell.textContent)).toEqual(["beta.example", "2", "4 d", "1", "0", "1"]);
    const acmeRow = within(table).getByText("acme.example").closest("tr")!;
    expect(within(acmeRow).getAllByRole("cell").map(cell => cell.textContent)).toEqual(["acme.example", "1", "3 d", "4", "3", "1"]);
  });

  it("shows no demand slice note when every waiting-demand company fits", async () => {
    stub({ health: reply({ health: HEALTH, baseline: { ...BASELINE, demandSummary: { totalCompanies: 1, shownCompanies: 1 } } }) });
    renderPage(<GoalAdminFlowHealth />);
    expect(await screen.findByText("Requests created")).toBeTruthy();
    expect(screen.queryByText(/companies with waiting demand/)).toBeNull();
  });

  it("shows no demand slice note when an older answer has no demandSummary", async () => {
    stub();
    renderPage(<GoalAdminFlowHealth />);
    expect(await screen.findByText("Requests created")).toBeTruthy();
    expect(screen.queryByText(/companies with waiting demand/)).toBeNull();
  });

  it("explains under the coverage and demand tables that a listed company's email domains count as one company (D-828)", async () => {
    stub();
    renderPage(<GoalAdminFlowHealth />);
    const notes = await screen.findAllByText(/A listed company.s email domains count as one company\./);
    expect(notes).toHaveLength(2);
    expect(notes.every(note => note.className.includes("text-g-meta") && note.className.includes("text-g-ink-2"))).toBe(true);
  });

  it("discloses the top-12 slice of uncovered companies (D-820)", async () => {
    const truncated = {
      ...HEALTH,
      coverageGapsSummary: { totalCompanies: 15, shownCompanies: 12 },
      coverageGaps: Array.from({ length: 12 }, (_, index) => ({ companyDomain: `gap${String(index + 1).padStart(2, "0")}.example`, waitingRequests: 1, verifiedCoverage: 0 })),
    };
    stub({ health: reply({ health: truncated, baseline: BASELINE }) });
    renderPage(<GoalAdminFlowHealth />);
    expect(await screen.findByText(/Showing the top 12 of 15 uncovered companies by waiting requests\./)).toBeTruthy();
  });

  // ADMIN-coverage-gaps-full-list (D-11000000001): an answer carrying the full uncovered list shows every
  // company, rows 13-15 included, and no top-12 note; the 12-row slice stays for older readers.
  it("lists every uncovered company when the answer carries the full list", async () => {
    const all = Array.from({ length: 15 }, (_, index) => ({ companyDomain: `gap${String(index + 1).padStart(2, "0")}.example`, waitingRequests: 15 - index, verifiedCoverage: 0 }));
    const full = { ...HEALTH, coverageGapsSummary: { totalCompanies: 15, shownCompanies: 12 }, coverageGaps: all.slice(0, 12), coverageGapsAll: all };
    stub({ health: reply({ health: full, baseline: BASELINE }) });
    renderPage(<GoalAdminFlowHealth />);
    const table = await screen.findByRole("table", { name: "Company coverage gaps" });
    const rows = within(table).getAllByRole("row").slice(1).map(row => within(row).getAllByRole("cell").map(cell => cell.textContent?.trim()));
    expect(rows).toEqual(all.map(gap => [gap.companyDomain, String(gap.waitingRequests)]));
    expect(within(table).getByText("gap15.example")).toBeTruthy();
    expect(table.textContent).not.toMatch(/@/);
    expect(screen.queryByText(/uncovered companies by waiting requests/)).toBeNull();
  });

  it("shows no coverage-gaps slice note when every uncovered company fits", async () => {
    stub({ health: reply({ health: { ...HEALTH, coverageGapsSummary: { totalCompanies: 2, shownCompanies: 2 } }, baseline: BASELINE }) });
    renderPage(<GoalAdminFlowHealth />);
    expect(await screen.findByText("Requests created")).toBeTruthy();
    expect(screen.queryByText(/uncovered companies by waiting requests/)).toBeNull();
  });

  it("shows no coverage-gaps slice note when an older answer has no coverageGapsSummary", async () => {
    stub();
    renderPage(<GoalAdminFlowHealth />);
    expect(await screen.findByText("Requests created")).toBeTruthy();
    expect(screen.queryByText(/uncovered companies by waiting requests/)).toBeNull();
  });

  // ADMIN-coverage-gaps-zero-column (D-11000000000): every gap row is zero-coverage by construction
  // (listCoverageGaps keeps only verifiedCoverage === 0), so the table shows only the columns that vary.
  it("shows the coverage-gaps table with only the company corridor and waiting requests columns", async () => {
    stub();
    renderPage(<GoalAdminFlowHealth />);
    const table = await screen.findByRole("table", { name: "Company coverage gaps" });
    const headers = within(table).getAllByRole("columnheader").map(header => header.textContent?.trim());
    expect(headers).toEqual(["Company corridor", "Private requests waiting"]);
    expect(within(table).queryByRole("columnheader", { name: "Verified coverage" })).toBeNull();
    const rows = within(table).getAllByRole("row").slice(1).map(row => within(row).getAllByRole("cell").map(cell => cell.textContent?.trim()));
    expect(rows).toEqual([["acme.example", "11"], ["wipro.example", "6"]]);
  });

  it("shows the live banded plan and extra-referral revenue beside legacy credit-pack payments", async () => {
    stub();
    renderPage(<GoalAdminFlowHealth />);
    const heading = await screen.findByRole("heading", { level: 2, name: "Plan and credit-pack payments" });
    const panel = within(heading.closest("section") as HTMLElement);
    expect(panel.getByRole("heading", { level: 3, name: "Banded plans and extra referrals" })).toBeTruthy();
    expect(panel.getByRole("heading", { level: 3, name: "Legacy credit-pack payments" })).toBeTruthy();
    // Every kind and currency carries its currency total and count.
    expect(panel.getByText("INR plan purchases")).toBeTruthy();
    expect(panel.getAllByText("₹229")).toHaveLength(2);
    expect(panel.getByText("USD plan purchases")).toBeTruthy();
    expect(panel.getAllByText("$4.49")).toHaveLength(2);
    expect(panel.getByText("INR extra-referral purchases")).toBeTruthy();
    expect(panel.getByText("₹49")).toBeTruthy();
    expect(panel.getByText("USD extra-referral purchases")).toBeTruthy();
    expect(panel.getByText("$1")).toBeTruthy();
    expect(panel.getAllByText("1 purchase")).toHaveLength(4);
    // The banded plan table names each plan and its currency total.
    const planTable = panel.getByRole("region", { name: "Banded plan purchases by plan" });
    expect(within(planTable).getAllByText("Early to Mid")).toHaveLength(2);
    expect(within(planTable).getAllByText("₹229")).toHaveLength(1);
    // Legacy credit-pack totals keep their own figures and provider table.
    expect(panel.getAllByText("INR settled")).toHaveLength(2);
    expect(panel.getByText("USD settled")).toBeTruthy();
    expect(panel.getAllByText("₹2290").length).toBeGreaterThan(0);
    expect(panel.getByRole("region", { name: "Credit-pack payments by provider" })).toBeTruthy();
    // ADMIN-revenue-employer: the employer unlock-credit block sits in the same panel, with its pack table and refunds.
    expect(panel.getByRole("heading", { level: 3, name: "Employer unlock-credit payments" })).toBeTruthy();
    expect(panel.getByText("₹557")).toBeTruthy();
    const packTable = panel.getByRole("region", { name: "Employer unlock-credit payments by pack" });
    expect(within(packTable).getByText("Starter pack")).toBeTruthy();
    expect(within(packTable).getByText("₹29")).toBeTruthy();
    expect(within(packTable).getByText("Growth pack")).toBeTruthy();
    expect(within(packTable).getByText("₹129")).toBeTruthy();
    expect(within(packTable).getByText("Scale pack")).toBeTruthy();
    expect(within(packTable).getByText("₹399")).toBeTruthy();
    expect(panel.getByText(/Recorded employer refunds/)).toBeTruthy();
    // The refund line names legacy-pack refunds only; no banded refund total is invented.
    expect(panel.getByText(/Legacy credit-pack refunds only/)).toBeTruthy();
    expect(panel.getByText(/^Refunded \$44\.90 · 1 payment$/)).toBeTruthy();
    expect(panel.getByText(/^Refunded ₹399 · 1 payment$/)).toBeTruthy();
  });

  // D-2301 (ADMIN-baseline-plan-mix-labels): the plan mix names each paid plan the way
  // /plans and /billing do, never the raw stored plan id with underscores turned into spaces.
  it("names the paid plans in the Paying subscribers plan mix (D-2301)", async () => {
    stub({ health: reply({ health: HEALTH, baseline: { ...BASELINE, subscribers: { paid: 3, trialing: 0, byPlan: [{ plan: "momentum", count: 2 }, { plan: "early_to_mid", count: 1 }] } } }) });
    renderPage(<GoalAdminFlowHealth />);
    const heading = await screen.findByRole("heading", { level: 2, name: "Paying subscribers" });
    const panel = within(heading.closest("section") as HTMLElement);
    expect(panel.getByText("Momentum")).toBeTruthy();
    expect(panel.getByText("Early to Mid")).toBeTruthy();
    expect(panel.queryByText("momentum")).toBeNull();
    expect(panel.queryByText("early to mid")).toBeNull();
  });

  // D-11000000000000000000 (ADMIN-baseline-subscribers-excluded-note): the Paying
  // subscribers figures count market wallets only (D-1300000000), so the panel names
  // the accounts it excludes, with the plan mix and with the empty plan-mix line.
  it("says on the Paying subscribers panel which accounts are excluded (D-11000000000000000000)", async () => {
    stub();
    renderPage(<GoalAdminFlowHealth />);
    const heading = await screen.findByRole("heading", { level: 2, name: "Paying subscribers" });
    const panel = within(heading.closest("section") as HTMLElement);
    expect(panel.getByText("Sandbox, operator, admin and suspended accounts are excluded.")).toBeTruthy();
  });

  it("keeps the Paying subscribers exclusion note over the empty plan-mix line", async () => {
    stub({ health: reply({ health: HEALTH, baseline: { ...BASELINE, subscribers: { paid: 0, trialing: 0, byPlan: [] } } }) });
    renderPage(<GoalAdminFlowHealth />);
    const heading = await screen.findByRole("heading", { level: 2, name: "Paying subscribers" });
    const panel = within(heading.closest("section") as HTMLElement);
    expect(panel.getByText("No paid plan is active yet.")).toBeTruthy();
    expect(panel.getByText("Sandbox, operator, admin and suspended accounts are excluded.")).toBeTruthy();
  });

  // A11Y-admin-ops-scroll-region: at 390 the 520 px tables scroll sideways, so keyboard and
  // screen-reader users need to reach each scroll wrapper and hear which table it is
  // (axe scrollable-region-focusable).
  it("makes every table scroll wrapper keyboard-reachable and named", async () => {
    stub();
    renderPage(<GoalAdminFlowHealth />);
    await screen.findByText("Requests created");
    const labels = [
      "Baseline by UTC week",
      "Verified coverage by company",
      "Waiting demand by company",
      "Banded plan purchases by plan",
      "Credit-pack payments by provider",
      "Company coverage gaps",
    ];
    for (const name of labels) {
      const region = screen.getByRole("region", { name });
      expect(region.tagName).toBe("DIV");
      expect(region.getAttribute("tabindex")).toBe("0");
      expect(region.getAttribute("data-testid")).toBe("ops-table-scroll");
      expect(region.className).toContain("overflow-x-auto");
      expect(region.className).toContain("focus-visible:shadow-g-focus");
      const table = within(region).getByRole("table", { name });
      expect(table.getAttribute("aria-label")).toBe(name);
    }
  });

  it("states coverage pressure as dot + text, and refunds the same way", async () => {
    stub();
    const { container } = renderPage(<GoalAdminFlowHealth />);
    expect(await screen.findByText("17 waiting for coverage")).toBeTruthy();
    expect(screen.getByText(/^Refunded \$44\.90 · 1 payment$/)).toBeTruthy();
    const marks = Array.from(container.querySelectorAll("[data-testid='goal-status']"));
    expect(marks.length).toBeGreaterThan(1);
    for (const mark of marks) expect(mark.querySelector("span[aria-hidden='true']")).toBeTruthy();
  });

  it("says there is no coverage pressure when the server reports none", async () => {
    stub({ health: reply({ health: { ...HEALTH, funnel: { ...HEALTH.funnel, waitingForCoverage: 0 } }, baseline: BASELINE }) });
    renderPage(<GoalAdminFlowHealth />);
    expect(await screen.findByText("No request waiting for coverage")).toBeTruthy();
  });

  it("keeps an unparseable baseline unavailable rather than estimated", async () => {
    stub({ health: reply({ health: HEALTH, baseline: { windowDays: 1 } }) });
    renderPage(<GoalAdminFlowHealth />);
    expect(await screen.findByText(/The baseline is unavailable in this session/)).toBeTruthy();
  });

  it("re-checks the page's four aggregate reads", async () => {
    const fetchMock = stub();
    renderPage(<GoalAdminFlowHealth />);
    await screen.findByText("Requests created");
    await waitFor(() => expect(calls(fetchMock, "signup-attribution")).toHaveLength(1));
    await waitFor(() => expect(calls(fetchMock, "unmatched-domains")).toHaveLength(1));
    const before = fetchMock.mock.calls.length;
    fireEvent.click(within(nextStep()).getByRole("button", { name: "Re-check the flow" }));
    await waitFor(() => expect(fetchMock.mock.calls.length).toBe(before + 4));
    expect(calls(fetchMock, "flow-health")).toHaveLength(2);
    expect(calls(fetchMock, "revenue")).toHaveLength(2);
    expect(calls(fetchMock, "signup-attribution")).toHaveLength(2);
    expect(calls(fetchMock, "unmatched-domains")).toHaveLength(2);
  });

  it("shows a loading state without claiming zero figures", async () => {
    stub({ health: () => new Promise<Reply>(() => {}), revenue: () => new Promise<Reply>(() => {}) });
    const { container } = renderPage(<GoalAdminFlowHealth />);
    await waitFor(() => expect(container.querySelector("[aria-busy='true']")).toBeTruthy());
    expect(screen.queryByText("Requests created")).toBeNull();
    expect(screen.queryByRole("heading", { name: "Activation funnel" })).toBeNull();
    expect(screen.queryByText("No revenue recorded yet")).toBeNull();
  });

  it("shows a failed load with a retry instead of an all-zero dashboard", async () => {
    const fetchMock = stub({ health: reply({ error: "We could not load referral flow health" }, 500) });
    renderPage(<GoalAdminFlowHealth />);
    const retry = await screen.findByRole("button", { name: "Try again" });
    expect(screen.queryByText("Requests created")).toBeNull();
    const before = fetchMock.mock.calls.length;
    fireEvent.click(retry);
    await waitFor(() => expect(fetchMock.mock.calls.length).toBeGreaterThan(before));
    expect(screen.getByRole("alert").textContent).toContain("We could not load referral flow health");
  });

  // ADMIN-flow-health-malformed-zero (D-2210): a 200 answer that fails schema validation is a failed read, not zeros.
  it("shows the failed load state for a 200 flow-health answer that fails schema validation, never a zero funnel", async () => {
    stub({ health: reply({ health: { ...HEALTH, instrumentation: {} }, baseline: BASELINE }) });
    renderPage(<GoalAdminFlowHealth />);
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("We could not load referral flow health");
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
    expect(screen.queryByText("Requests created")).toBeNull();
    expect(screen.queryByText("No request waiting for coverage")).toBeNull();
  });

  it("shows the revenue error state for a 200 revenue answer that fails schema validation, never 'No revenue recorded yet'", async () => {
    stub({ revenue: reply({ revenue: { ...REVENUE, totalsByCurrency: "bad" } }) });
    renderPage(<GoalAdminFlowHealth />);
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("We could not load revenue");
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
    expect(screen.queryByText("No revenue recorded yet")).toBeNull();
    expect(screen.queryByRole("heading", { level: 2, name: "Plan and credit-pack payments" })).toBeNull();
  });

  it("still renders a valid earlier-generation answer without the optional sections", async () => {
    stub();
    renderPage(<GoalAdminFlowHealth />);
    expect(await screen.findByText("Requests created")).toBeTruthy();
    expect(screen.getByText("128")).toBeTruthy();
  });

  it("shows the denied wording without any metrics", async () => {
    stub({ health: reply({ error: "Administrator access is required" }, 403), revenue: reply({ error: "Administrator access is required" }, 403) });
    renderPage(<GoalAdminFlowHealth />);
    expect(await screen.findByText("Administrator access is required")).toBeTruthy();
    expect(screen.queryByText("Requests created")).toBeNull();
  });

  it("shows the honest empties: no revenue, no uncovered corridor", async () => {
    stub({
      health: reply({ health: { ...HEALTH, coverageGaps: [] }, baseline: { ...BASELINE, weeks: [] } }),
      revenue: reply({ revenue: { ...REVENUE, byProvider: [], totalsByCurrency: [], refundedTotalByCurrency: [], banded: EMPTY_BANDED, employer: EMPTY_EMPLOYER } }),
    });
    renderPage(<GoalAdminFlowHealth />);
    expect(await screen.findByText("No revenue recorded yet")).toBeTruthy();
    expect(screen.getByText(/No uncovered pending company corridors/)).toBeTruthy();
    expect(screen.getByText(/No asks were recorded in this window yet/)).toBeTruthy();
  });

  it("names each side honestly when only banded or only legacy revenue is recorded", async () => {
    stub({ revenue: reply({ revenue: { ...REVENUE, banded: EMPTY_BANDED, employer: EMPTY_EMPLOYER } }) });
    renderPage(<GoalAdminFlowHealth />);
    const heading = await screen.findByRole("heading", { level: 2, name: "Plan and credit-pack payments" });
    let panel = within(heading.closest("section") as HTMLElement);
    expect(panel.getByText("No banded plan or extra-referral purchases recorded yet")).toBeTruthy();
    expect(panel.queryByText("INR plan purchases")).toBeNull();
    expect(panel.getByText("INR settled")).toBeTruthy();
    cleanup();

    stub({ revenue: reply({ revenue: { ...REVENUE, byProvider: [], totalsByCurrency: [], refundedTotalByCurrency: [], banded: BANDED, employer: EMPTY_EMPLOYER } }) });
    renderPage(<GoalAdminFlowHealth />);
    const second = await screen.findByRole("heading", { level: 2, name: "Plan and credit-pack payments" });
    panel = within(second.closest("section") as HTMLElement);
    expect(panel.getByText("No legacy credit-pack payments recorded yet")).toBeTruthy();
    expect(panel.queryByText("INR settled")).toBeNull();
    expect(panel.getByText("INR plan purchases")).toBeTruthy();
  });

  it("shows the panel, never 'No revenue recorded yet', when employer unlock-credit payments are the only revenue", async () => {
    stub({
      revenue: reply({ revenue: { ...REVENUE, byProvider: [], totalsByCurrency: [], refundedTotalByCurrency: [], banded: EMPTY_BANDED, employer: EMPLOYER } }),
    });
    renderPage(<GoalAdminFlowHealth />);
    const heading = await screen.findByRole("heading", { level: 2, name: "Plan and credit-pack payments" });
    const panel = within(heading.closest("section") as HTMLElement);
    expect(panel.queryByText("No revenue recorded yet")).toBeNull();
    expect(screen.queryByText("No revenue recorded yet")).toBeNull();
    expect(panel.getByText("No banded plan or extra-referral purchases recorded yet")).toBeTruthy();
    expect(panel.getByText("No legacy credit-pack payments recorded yet")).toBeTruthy();
    expect(panel.getByRole("heading", { level: 3, name: "Employer unlock-credit payments" })).toBeTruthy();
    expect(panel.getByRole("region", { name: "Employer unlock-credit payments by pack" })).toBeTruthy();
    expect(panel.getByText("₹557")).toBeTruthy();
  });

  it("reads an older revenue answer without an employer block as no employer payments and fails a malformed employer block", async () => {
    const older = { ...REVENUE } as Record<string, unknown>;
    delete older.employer;
    stub({ revenue: reply({ revenue: older }) });
    renderPage(<GoalAdminFlowHealth />);
    const heading = await screen.findByRole("heading", { level: 2, name: "Plan and credit-pack payments" });
    const panel = within(heading.closest("section") as HTMLElement);
    expect(panel.getByText("No employer unlock-credit payments recorded yet")).toBeTruthy();
    expect(panel.queryByRole("heading", { level: 3, name: "Employer unlock-credit payments" })).toBeNull();
    cleanup();

    stub({ revenue: reply({ revenue: { ...REVENUE, employer: { totalsByCurrency: "bad" } } }) });
    renderPage(<GoalAdminFlowHealth />);
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("We could not load revenue");
    expect(screen.queryByText("No revenue recorded yet")).toBeNull();
    expect(screen.queryByRole("heading", { level: 2, name: "Plan and credit-pack payments" })).toBeNull();
  });

  it("shows the revenue error state with no figures or zeros when the revenue read fails", async () => {
    stub({ revenue: reply({ error: "We could not load revenue" }, 503) });
    renderPage(<GoalAdminFlowHealth />);
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("We could not load revenue");
    expect(screen.queryByRole("heading", { level: 2, name: "Plan and credit-pack payments" })).toBeNull();
    expect(screen.queryByText("No revenue recorded yet")).toBeNull();
    expect(screen.queryByText("INR settled")).toBeNull();
  });

  it("asks a signed-out visitor to sign in and loads nothing", () => {
    authState.isSignedIn = false;
    const fetchMock = stub();
    const { container } = renderPage(<GoalAdminFlowHealth />);
    const signIn = screen.getByRole("button", { name: /Sign in/ });
    expect(signIn).toBeTruthy();
    expect(signIn.closest("button")).toBe(signIn);
    expect(container.querySelector("button button")).toBeNull();
    authState.openSignIn.mockClear();
    fireEvent.click(signIn);
    expect(authState.openSignIn).toHaveBeenCalledTimes(1);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("keeps legacy counts and downstream rates, not a mixed-unit conversion", async () => {
    stub({ health: reply({ health: { ...HEALTH, activationFunnel: ACTIVATION }, baseline: BASELINE }) });
    renderPage(<GoalAdminFlowHealth />);
    const heading = await screen.findByRole("heading", { level: 2, name: "Activation funnel" });
    const section = within(heading.closest("section") as HTMLElement);
    expect(section.getByText(/Last 30 days, counted from existing server rows and auth events/)).toBeTruthy();
    const table = within(section.getByRole("region", { name: "Activation funnel" }));
    for (const step of ACTIVATION.steps.filter(step => step.measured)) {
      const row = table.getByRole("row", { name: new RegExp(`^${step.label} `) });
      expect(within(row).getByRole("cell", { name: String(step.count) })).toBeTruthy();
      if (step.key === "sign_in" || step.key === "request_sent") expect(row.textContent).not.toContain("%");
      else expect(within(row).getByRole("cell", { name: `${step.conversionPct}%` })).toBeTruthy();
    }
    expect(table.getAllByText("Not measured")).toHaveLength(2);
    expect(table.getAllByText("Not measured server-side")).toHaveLength(2);
    expect(section.getByText(/previous (?:measured )?(?:request )?step/i)).toBeTruthy();
    expect(section.getByText(/unavailable|not available/i)).toBeTruthy();
    expect(section.queryByText(/\b0%|\d+ of \d+ observed/i)).toBeNull();
  });

  it("shows the honest empty activation funnel and hides the panel when the server did not measure it", async () => {
    const empty = {
      ...ACTIVATION,
      steps: ACTIVATION.steps.map(step => step.measured ? { ...step, count: 0, conversionPct: null } : step),
    };
    stub({ health: reply({ health: { ...HEALTH, activationFunnel: empty }, baseline: BASELINE }) });
    renderPage(<GoalAdminFlowHealth />);
    expect(await screen.findByText(/No sign-in or request was recorded in this window yet/)).toBeTruthy();
    cleanup();
    stub();
    renderPage(<GoalAdminFlowHealth />);
    await screen.findByText("Requests created");
    expect(screen.queryByRole("heading", { name: "Activation funnel" })).toBeNull();
  });

  it("shows the sign-in code step counts when the server measured them, and hides the panel when absent", async () => {
    stub({ health: reply({ health: { ...HEALTH, signInCodes: { windowDays: 30, sent: 20, resent: 3, verified: 9, peopleSent: 14, peopleFinished: 8, completionPct: 57 } }, baseline: BASELINE }) });
    renderPage(<GoalAdminFlowHealth />);
    const panel = await screen.findByRole("heading", { level: 2, name: "Sign-in code step" });
    expect(panel).toBeTruthy();
    const section = within(panel.closest("section") as HTMLElement);
    expect(section.getByText("20")).toBeTruthy();
    expect(section.getByText("3")).toBeTruthy();
    expect(section.getByText("9")).toBeTruthy();
    expect(section.getByText("57%")).toBeTruthy();
    expect(section.getByText("8 of 14 people who were sent a code.")).toBeTruthy();
    cleanup();
    stub();
    renderPage(<GoalAdminFlowHealth />);
    await screen.findByText("Requests created");
    expect(screen.queryByRole("heading", { name: "Sign-in code step" })).toBeNull();
  });
});

// ADMIN-baseline-expiries-suspended-card (D-1000000000007): ask expiry is suspended (ASK_NO_EXPIRY_ENABLED = true),
// so no expire transition can be written and the card would read 0 on every load. It is hidden while expiry is
// suspended and returns unchanged when expiry is turned back on; the other four cards stay.
describe("goal /admin/flow-health Baseline Expiries card while expiry is suspended (D-1000000000007)", () => {
  const otherCardLabels = [
    "Median time to first decision",
    "90th percentile decision",
    "External referrers active, 7 days",
    "Referred within 7 days",
  ];

  it("hides the Expiries, last 7 days card while ASK_NO_EXPIRY_ENABLED is true and keeps the other four cards", async () => {
    stub();
    renderPage(<GoalAdminFlowHealth />);
    await screen.findByText("Requests created");
    expect(screen.getByRole("heading", { level: 2, name: "Baseline" })).toBeTruthy();
    expect(screen.queryByText("Expiries, last 7 days")).toBeNull();
    expect(screen.queryByText(`${BASELINE.expiries.total} unclaimed asks expired in the window.`)).toBeNull();
    for (const label of otherCardLabels) expect(screen.getByText(label)).toBeTruthy();
    // Four cards fill four desktop columns; a fifth empty column would read as a missing number.
    expect(screen.getByTestId("baseline-cards").className).toContain("gdesk:grid-cols-4");
    expect(screen.getByTestId("baseline-cards").className).not.toContain("gdesk:grid-cols-5");
  });

  it("shows the Expiries, last 7 days card with its value and detail when the switch is off", async () => {
    noExpiry.on = false;
    stub();
    renderPage(<GoalAdminFlowHealth />);
    await screen.findByText("Requests created");
    const card = screen.getByText("Expiries, last 7 days").parentElement;
    expect(card).toBeTruthy();
    expect(within(card as HTMLElement).getByText(String(BASELINE.expiries.last7Days))).toBeTruthy();
    expect(within(card as HTMLElement).getByText(`${BASELINE.expiries.total} unclaimed asks expired in the window.`)).toBeTruthy();
    for (const label of otherCardLabels) expect(screen.getByText(label)).toBeTruthy();
    expect(screen.getByTestId("baseline-cards").className).toContain("gdesk:grid-cols-5");
  });
});

describe("observed request conversion (D-1154)", () => {
  it.each([["adminApi", adminFunnel], ["adminOpsApi", opsFunnel]] as const)("%s preserves both generations and rejects invalid cohorts", (_, schema) => {
    expect(schema.parse(ACTIVATION)).toEqual(ACTIVATION);
    expect(schema.parse(OBSERVED)).toEqual(OBSERVED);
    for (const invalid of [{ actorUserId: 1 }, { conversionPct: 51 }, { signedInAccounts: 6, conversionPct: 17 }]) {
      expect(schema.safeParse({ ...OBSERVED, requestConversion: { ...OBSERVED.requestConversion, ...invalid } }).success).toBe(false);
    }
  });

  it.each([
    { requestConversion: OBSERVED.requestConversion, sentence: /1 of 2 observed signed-in accounts sent a request/i },
    { requestConversion: { signedInAccounts: 2, sendingAccounts: 0, conversionPct: 0 }, sentence: /0 of 2 observed signed-in accounts sent a request/i },
    { requestConversion: { signedInAccounts: 0, sendingAccounts: 0, conversionPct: null }, sentence: /\bno\b[^.]*\b(?:accounts?|linked|matched)\b/i },
  ])("explains $requestConversion separately from request counts", async ({ requestConversion, sentence }) => {
    const activationFunnel = { ...OBSERVED, requestConversion };
    stub({ health: reply({ health: { ...HEALTH, activationFunnel }, baseline: BASELINE }) });
    renderPage(<GoalAdminFlowHealth />);
    const table = await screen.findByRole("table", { name: "Activation funnel" });
    // The last request step also says 50%; it must not satisfy the separate account-rate assertion.
    const summary = table.closest("section")?.textContent?.replace(table.textContent ?? "", "") ?? "";
    expect(summary).toMatch(sentence);
    expect(summary.match(/\d+%/g)).toEqual(requestConversion.conversionPct === null ? null : [`${requestConversion.conversionPct}%`]);
    expect(summary).not.toMatch(/0 of 0/i);
    expect(summary).toMatch(/30[ -]days?/i);
    expect(summary).toMatch(/without an account id|no account id/i);
    expect(summary).toMatch(/email-only|anonymous/i);
    expect(summary).toMatch(/counts? in Signed in/i);
    expect(summary).toMatch(/cannot be matched|can't be matched/i);
    expect(summary).toMatch(/partial|incomplete|may miss/i);
    expect(summary).not.toMatch(/5,000/i);
    expect(summary).not.toMatch(/newest|latest|most recent/i);
    expect(summary).not.toMatch(/before filtering for seekers/i);
    expect(within(table).getByRole("row", { name: /^Signed in 5 / }).textContent).not.toContain("%");
    expect(within(table).getByRole("row", { name: /^Request sent 4 / }).textContent).not.toContain("%");
  });

  it("never substitutes an all-zero dashboard for a contradictory conversion", async () => {
    const activationFunnel = { ...OBSERVED, requestConversion: { ...OBSERVED.requestConversion, conversionPct: 99 } };
    stub({ health: reply({ health: { ...HEALTH, activationFunnel }, baseline: BASELINE }) });
    renderPage(<GoalAdminFlowHealth />);
    await waitFor(() => expect(screen.queryByRole("alert") ?? screen.queryByText(/conversion.*unavailable/i)).toBeTruthy());
    expect(screen.queryByText(/99%/)).toBeNull();
    const metrics = screen.queryByRole("region", { name: "Referral funnel" });
    if (metrics) expect(within(metrics).getByText("128")).toBeTruthy();
    else expect(screen.getByRole("button", { name: /try again|retry/i })).toBeTruthy();
  });

  it("withholds the cohort offline and recovers through retry after a failed reconnect", async () => {
    const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
    const success = reply({ health: { ...HEALTH, activationFunnel: OBSERVED }, baseline: BASELINE });
    let result = success;
    stub({ health: async () => result });
    renderPage(<GoalAdminFlowHealth />);
    await screen.findByRole("table", { name: "Activation funnel" });
    online.mockReturnValue(false);
    fireEvent(window, new Event("offline"));
    expect(screen.getByText(/offline/i).closest('[role="alert"], [role="status"]')).toBeTruthy();
    expect(screen.queryByRole("table", { name: "Activation funnel" })).toBeNull();
    result = reply({ error: "Report unavailable" }, 503);
    online.mockReturnValue(true);
    fireEvent(window, new Event("online"));
    const retry = await screen.findByRole("button", { name: /try again|retry/i });
    expect(screen.queryByRole("table", { name: "Activation funnel" })).toBeNull();
    result = success;
    fireEvent.click(retry);
    const table = await screen.findByRole("table", { name: "Activation funnel" });
    expect(table.closest("section")?.textContent).toMatch(/1 of 2 observed signed-in accounts sent a request/i);
  });
});

describe("independent search reach report", () => {
  const start = new Date();
  start.setUTCDate(start.getUTCDate() - (start.getUTCDay() + 6) % 7);
  start.setUTCHours(0, 0, 0, 0);
  const generatedAt = new Date(start.getTime() + 86_400_000).toISOString();
  const reachReport = {
    version: 1, generatedAt, weekStart: start.toISOString().slice(0, 10), weekEndExclusive: generatedAt,
    collectionStartedAt: start.toISOString(), resolvedSearches: 4, reachableSearches: 1,
    presentUnavailableSearches: 1, noReferrerSearches: 2, unknownSearches: 0,
    reach: 0.25, reachLowerBound: 0.25, reachUpperBound: 0.25,
    dailySignedInSearchers: [], outreachState: "ok", topCompaniesWithoutReferrers: [],
  };

  it.each(["health", "revenue"] as const)("still renders valid reach when %s fails, and shares re-check and retry", async failed => {
    reachSwitch.enabled = true;
    const fetchMock = vi.fn(async (url: string) => {
      if (url.includes("/reach?")) return reply(reachReport);
      if (url.includes(failed === "health" ? "flow-health" : "revenue")) return reply({ error: "Other report unavailable" }, 503);
      return reply(url.includes("flow-health") ? { health: HEALTH, baseline: BASELINE } : { revenue: REVENUE });
    });
    vi.stubGlobal("fetch", fetchMock);
    const { container } = renderPage(<GoalAdminFlowHealth />);
    expect(await screen.findByText("1 / 4")).toBeTruthy();
    expect(screen.getByText("25%")).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toMatch(/Other report unavailable/);
    expect(container.querySelectorAll("[data-g-primary]")).toHaveLength(1);
    const invitations = screen.getByRole("region", { name: "Weekly invitation arrivals" });
    expect(within(invitations).getAllByText("Unavailable")).toHaveLength(2);
    fireEvent.click(within(nextStep()).getByRole("button", { name: "Re-check the flow" }));
    await waitFor(() => expect(fetchMock.mock.calls.filter(([url]) => url.includes("/reach?"))).toHaveLength(2));
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(fetchMock.mock.calls.filter(([url]) => url.includes("/reach?"))).toHaveLength(3));
  });

  it("keeps the single re-check busy until reach finishes after health", async () => {
    reachSwitch.enabled = true;
    const pending = Promise.withResolvers<Reply>();
    const fetchMock = vi.fn(async (url: string) => url.includes("/reach?") ? pending.promise
      : reply(url.includes("flow-health") ? { health: HEALTH, baseline: BASELINE } : { revenue: REVENUE }));
    vi.stubGlobal("fetch", fetchMock);
    renderPage(<GoalAdminFlowHealth />);
    await screen.findByText("Requests created");
    expect(within(nextStep()).getByRole("button", { name: "Re-checking…" }).getAttribute("aria-busy")).toBe("true");
    await act(async () => pending.resolve(reply(reachReport)));
    await screen.findByText("1 / 4");
    expect(within(nextStep()).getByRole("button", { name: "Re-check the flow" }).getAttribute("aria-busy")).not.toBe("true");
  });

  it("shows both weekly invitation counts with their coverage and refreshes them with the same re-check", async () => {
    reachSwitch.enabled = true;
    let referrers = 2;
    const fetchMock = vi.fn(async (url: string) => {
      if (url.includes("/reach?")) return reply({
        ...reachReport,
        invitationArrivals: {
          weekStart: reachReport.weekStart, weekEndExclusive: reachReport.weekEndExclusive, state: "partial",
          channels: [
            { channel: "company_coverage_invite", covered: true, coveredFrom: start.toISOString() },
            { channel: "personal_referral_invite", covered: false, coveredFrom: null },
          ],
          verifiedReferrersArrivedThroughInvite: referrers, seekersArrivedThroughInvite: null,
        },
      });
      return reply(url.includes("flow-health") ? { health: HEALTH, baseline: BASELINE } : { revenue: REVENUE });
    });
    vi.stubGlobal("fetch", fetchMock);
    const { container } = renderPage(<GoalAdminFlowHealth />);
    const invitations = await screen.findByRole("region", { name: "Weekly invitation arrivals" });
    expect(within(invitations).getByText("Verified referrers arrived through an invite")).toBeTruthy();
    expect(within(invitations).getByText("2")).toBeTruthy();
    expect(within(invitations).getByText("Seekers arrived through an invite")).toBeTruthy();
    expect(within(invitations).getByText("Unavailable")).toBeTruthy();
    expect(within(invitations).queryByText("0")).toBeNull();
    expect(within(invitations).getByText(/Partial coverage/)).toBeTruthy();
    expect(invitations.textContent).toMatch(/Company coverage invite: covered since /);
    expect(invitations.textContent).toMatch(/Personal referral invite: not covered/);
    expect(container.querySelectorAll("[data-g-primary]")).toHaveLength(1);
    referrers = 5;
    fireEvent.click(within(nextStep()).getByRole("button", { name: "Re-check the flow" }));
    await waitFor(() => expect(within(invitations).getByText("5")).toBeTruthy());
    expect(fetchMock.mock.calls.filter(([url]) => url.includes("/reach?"))).toHaveLength(2);
    expect(screen.getByText("1 / 4")).toBeTruthy();
  });
});

describe("goal /admin/flow-health first answers after delivery (D-438, switch off)", () => {
  const TITLE = "First answers after delivery — last 90 days";
  const ADMIN = {
    version: 1, windowDays: 90, generatedAt: "2026-12-09T10:00:00.000Z",
    answered: { sampleSize: 12, medianHours: 30 },
    matured: { visibleRequests: 40, answeredWithin72Hours: 10, shareWithin72Hours: 0.25 },
    excluded: { missingVisibility: 3, invalidClock: 1, unresolvedActor: 2 },
  };
  function stubWithAnswers(answer: () => Reply) {
    const fetchMock = stub();
    const rest = fetchMock.getMockImplementation();
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (url.includes("company-response-time")) return answer();
      const other = await rest?.(url, init);
      if (!other) throw new Error("the suite's own stub is missing");
      return other;
    });
    return fetchMock;
  }

  it("off: the page makes its two requests only and shows no first-answer section", async () => {
    const fetchMock = stubWithAnswers(() => reply(ADMIN));
    renderPage(<GoalAdminFlowHealth />);
    await screen.findByText("Requests created");
    expect(screen.queryByRole("heading", { name: TITLE })).toBeNull();
    expect(screen.queryByRole("region", { name: "Weekly invitation arrivals" })).toBeNull();
    fireEvent.click(within(nextStep()).getByRole("button", { name: "Re-check the flow" }));
    await waitFor(() => expect(calls(fetchMock, "flow-health").length).toBe(2));
    expect(calls(fetchMock, "company-response-time")).toHaveLength(0);
  });

  it("on: the section sits after the baseline with both cohorts labelled, and the baseline keeps its own figures", async () => {
    waitTime.on = true;
    const fetchMock = stubWithAnswers(() => reply(ADMIN));
    const { container } = renderPage(<GoalAdminFlowHealth />);
    const section = await screen.findByRole("region", { name: TITLE });
    expect(await within(section).findByText("30 h")).toBeTruthy();
    expect(within(section).getByText("25%")).toBeTruthy();
    expect(section.textContent).toContain("Answered cohort: 12 requests");
    expect(section.textContent).toContain("Matured cohort: 10 of 40 requests");
    // The 28-day baseline is still there with its own median, untouched.
    const baseline = screen.getByRole("heading", { level: 2, name: "Baseline" });
    expect(screen.getByText("Median time to first decision")).toBeTruthy();
    expect(screen.getByText("18 asks with an accept, pass or decline.")).toBeTruthy();
    expect(baseline.compareDocumentPosition(section) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(calls(fetchMock, "company-response-time").map(call => call[0])).toEqual(["/api/admin/company-response-time"]);
    expect(new Headers((calls(fetchMock, "company-response-time")[0][1] as RequestInit).headers).get("authorization")).toBe("Bearer test-token");
    // Still one black commit on the page.
    expect(Array.from(container.querySelectorAll("[data-g-primary]")).map(node => node.textContent?.trim())).toEqual(["Re-check the flow"]);
  });

  it("on: one Re-check refreshes the page's reports and the first-answer figures together", async () => {
    waitTime.on = true;
    let median = 30;
    const fetchMock = stubWithAnswers(() => reply({ ...ADMIN, answered: { sampleSize: 12, medianHours: median } }));
    renderPage(<GoalAdminFlowHealth />);
    const section = await screen.findByRole("region", { name: TITLE });
    await within(section).findByText("30 h");
    median = 20;
    fireEvent.click(within(nextStep()).getByRole("button", { name: "Re-check the flow" }));
    await within(section).findByText("20 h");
    expect(calls(fetchMock, "flow-health")).toHaveLength(2);
    expect(calls(fetchMock, "revenue")).toHaveLength(2);
    expect(calls(fetchMock, "company-response-time")).toHaveLength(2);
    expect(screen.getByRole("heading", { level: 2, name: "Baseline" })).toBeTruthy();
  });

  it("on: a failed or contradictory first-answer read is unknown in its own section and the rest of the page stays", async () => {
    waitTime.on = true;
    for (const answer of [reply({ error: "unavailable" }, 503), reply({ error: "forbidden" }, 403), reply({ ...ADMIN, answered: { sampleSize: 0, medianHours: 30 } })]) {
      stubWithAnswers(() => answer);
      renderPage(<GoalAdminFlowHealth />);
      const section = await screen.findByRole("region", { name: TITLE });
      expect((await within(section).findByRole("status")).textContent).toBe("First-answer figures are unavailable. Nothing is shown as zero. Use Re-check the flow to try again.");
      expect(section.textContent).not.toContain("30 h");
      expect(screen.getByText("Requests created")).toBeTruthy();
      expect(screen.getByRole("heading", { level: 2, name: "Baseline" })).toBeTruthy();
      expect(screen.getByRole("heading", { level: 2, name: "Plan and credit-pack payments" })).toBeTruthy();
      cleanup();
    }
  });

  it("on: an empty window reads as empty, not as a failure", async () => {
    waitTime.on = true;
    stubWithAnswers(() => reply({ ...ADMIN, answered: { sampleSize: 0, medianHours: null }, matured: { visibleRequests: 0, answeredWithin72Hours: 0, shareWithin72Hours: null }, excluded: { missingVisibility: 0, invalidClock: 0, unresolvedActor: 0 } }));
    renderPage(<GoalAdminFlowHealth />);
    const section = await screen.findByRole("region", { name: TITLE });
    expect(await within(section).findByText("No first answer in the last 90 days yet.")).toBeTruthy();
    expect(within(section).queryByRole("status")).toBeNull();
  });
});

describe("activation funnel visit counts (D-937)", () => {
  const MEASURED_VISIT = {
    ...ACTIVATION,
    steps: ACTIVATION.steps.map(step => step.key === "visit" ? { ...step, label: "Valid job-link previews", measured: true, count: 7, conversionPct: null }
      : step.key === "sign_in" ? { ...step, conversionPct: 71 } : step),
    visitCounts: {
      total: 7,
      bySource: [{ source: "direct", count: 2 }, { source: "search", count: 5 }],
      byDevice: [{ device: "desktop", count: 2 }, { device: "mobile", count: 5 }],
    },
  };

  it("shows the visit total, the source/device breakdown and the honest limits", async () => {
    stub({ health: reply({ health: { ...HEALTH, activationFunnel: MEASURED_VISIT }, baseline: BASELINE }) });
    renderPage(<GoalAdminFlowHealth />);
    const heading = await screen.findByRole("heading", { level: 2, name: "Activation funnel" });
    const section = within(heading.closest("section") as HTMLElement);
    expect(section.getByText(/Visit counts valid job-link previews; drafted counts signed-in accounts that saved an ask draft in the window/)).toBeTruthy();
    const funnelTable = within(section.getByRole("region", { name: "Activation funnel" }));
    expect(funnelTable.getByText("Valid job-link previews")).toBeTruthy();
    expect(funnelTable.getByText("7")).toBeTruthy();
    expect(funnelTable.queryByText(/^(71|80)%$/)).toBeNull();
    expect(funnelTable.getAllByText("Not measured")).toHaveLength(1);
    expect(funnelTable.getAllByText("Not measured server-side")).toHaveLength(1);
    expect(section.getByText("Total 7 valid preview calls in the last 30 days.")).toBeTruthy();
    const bySource = within(section.getByRole("region", { name: "Valid job-link previews by source" }));
    expect(bySource.getByText("Direct (no referrer)")).toBeTruthy();
    expect(bySource.getByText("Search")).toBeTruthy();
    expect(bySource.getByText("5")).toBeTruthy();
    const byDevice = within(section.getByRole("region", { name: "Valid job-link previews by device" }));
    expect(byDevice.getByText("Mobile")).toBeTruthy();
    expect(byDevice.getByText("Desktop")).toBeTruthy();
    expect(section.getByText(/Counts valid job-link preview calls that reach the server, not people or page views/)).toBeTruthy();
    expect(section.getByText(/direct never means typed the URL/)).toBeTruthy();
    expect(section.getByText(/obvious crawlers are dropped/)).toBeTruthy();
  });

  it("renders the measured drafted count and its source line (ADMIN-funnel-ask-drafted, D-1325)", async () => {
    const drafted = {
      ...MEASURED_VISIT,
      steps: MEASURED_VISIT.steps.map(step => step.key === "sign_in" ? { ...step, conversionPct: null }
        : step.key === "ask_drafted" ? { ...step, measured: true, count: 4, conversionPct: 80 }
          : step.key === "request_sent" ? { ...step, conversionPct: 100 } : step),
    };
    stub({ health: reply({ health: { ...HEALTH, activationFunnel: drafted }, baseline: BASELINE }) });
    renderPage(<GoalAdminFlowHealth />);
    const heading = await screen.findByRole("heading", { level: 2, name: "Activation funnel" });
    const section = within(heading.closest("section") as HTMLElement);
    expect(section.getByText(/Visit counts valid job-link previews; drafted counts signed-in accounts that saved an ask draft in the window/)).toBeTruthy();
    const funnelTable = within(section.getByRole("region", { name: "Activation funnel" }));
    const row = funnelTable.getByRole("row", { name: /^Drafted a request / });
    expect(within(row).getByRole("cell", { name: "4" })).toBeTruthy();
    expect(within(row).getByRole("cell", { name: "80%" })).toBeTruthy();
    expect(funnelTable.queryByText("Not measured")).toBeNull();
  });

  // ADMIN-funnel-drafted-share-copy (D-1409): the footnote must name the drafted percentage's denominator
  // ("Signed in") and keep the previous-request-step rule for the request steps from "Seen" onward.
  it("states the drafted percentage is a share of Signed in and keeps the previous-step rule from Seen onward", async () => {
    const drafted = {
      ...MEASURED_VISIT,
      steps: MEASURED_VISIT.steps.map(step => step.key === "sign_in" ? { ...step, conversionPct: null }
        : step.key === "ask_drafted" ? { ...step, measured: true, count: 4, conversionPct: 80 }
          : step.key === "request_sent" ? { ...step, conversionPct: 100 } : step),
    };
    stub({ health: reply({ health: { ...HEALTH, activationFunnel: drafted }, baseline: BASELINE }) });
    renderPage(<GoalAdminFlowHealth />);
    const heading = await screen.findByRole("heading", { level: 2, name: "Activation funnel" });
    const section = within(heading.closest("section") as HTMLElement);
    expect(section.getByText("The “Drafted a request” percentage is a share of the “Signed in” count. From “Seen” onward, each percentage is a share of the previous request step.")).toBeTruthy();
    expect(section.queryByText(/^From “Seen” onward, each percentage is a share of the previous request step\.$/)).toBeNull();
    const funnelTable = within(section.getByRole("region", { name: "Activation funnel" }));
    expect(within(funnelTable.getByRole("row", { name: /^Drafted a request / })).getByRole("cell", { name: "80%" })).toBeTruthy();
  });

  it("keeps the not-measured visit label when an older API answer has no visitCounts", async () => {
    stub({ health: reply({ health: { ...HEALTH, activationFunnel: ACTIVATION }, baseline: BASELINE }) });
    renderPage(<GoalAdminFlowHealth />);
    const heading = await screen.findByRole("heading", { level: 2, name: "Activation funnel" });
    const section = within(heading.closest("section") as HTMLElement);
    const funnelTable = within(section.getByRole("region", { name: "Activation funnel" }));
    expect(funnelTable.getAllByText("Not measured")).toHaveLength(2);
    expect(section.queryByRole("region", { name: "Valid job-link previews by source" })).toBeNull();
  });
});

// ADMIN-funnel-drawer-counters (D-1365): the three FUNNEL-drawer-open counter steps the server
// already stores are shown beside the funnel with their honest limits, or as Not measured.
describe("activation funnel drawer counter steps (ADMIN-funnel-drawer-counters, D-1365)", () => {
  const DRAWER = {
    measured: true,
    steps: [
      { key: "search_executed", count: 9, bySource: [{ source: "search", count: 9 }], byDevice: [{ device: "mobile", count: 9 }] },
      { key: "ask_drawer_opened", count: 5, bySource: [{ source: "search", count: 5 }], byDevice: [{ device: "mobile", count: 5 }] },
      { key: "ask_drafted_from_search", count: 2, bySource: [{ source: "search", count: 2 }], byDevice: [{ device: "mobile", count: 2 }] },
      { key: "demand_saved", count: 4, bySource: [{ source: "direct", count: 4 }], byDevice: [{ device: "desktop", count: 4 }] },
    ],
  };

  it("shows the four drawer counts with plain labels and the honest limits", async () => {
    stub({ health: reply({ health: { ...HEALTH, activationFunnel: { ...OBSERVED, drawerCounts: DRAWER } }, baseline: BASELINE }) });
    renderPage(<GoalAdminFlowHealth />);
    const heading = await screen.findByRole("heading", { level: 2, name: "Activation funnel" });
    const section = within(heading.closest("section") as HTMLElement);
    const table = within(section.getByRole("region", { name: "Searches, drawer opens and drafts saved" }));
    expect(within(table.getByRole("row", { name: /^Searches run / })).getByRole("cell", { name: "9" })).toBeTruthy();
    expect(within(table.getByRole("row", { name: /^Ask drawer opened \(search or company page\) / })).getByRole("cell", { name: "5" })).toBeTruthy();
    expect(within(table.getByRole("row", { name: /^Drafts saved \(search, company page or \/ask\) / })).getByRole("cell", { name: "2" })).toBeTruthy();
    expect(within(table.getByRole("row", { name: /^Refer me here saves / })).getByRole("cell", { name: "4" })).toBeTruthy();
    expect(section.getByText(/Searches run counts each admitted search once: searches on \/api\/search and first-page searches on \/api\/jobs\/results/i)).toBeTruthy();
    expect(section.getByText(/continuation pages and the bare \/jobs browse are not counted/i)).toBeTruthy();
    expect(section.queryByText(/admitted \/api\/jobs\/results calls before the store read/i)).toBeNull();
    expect(section.getByText(/Ask drawer opened is browser-reported whenever the shared ask drawer opens on search results or a company page, and Drafts saved whenever the shared composer's Save draft succeeds in that drawer or on \/ask, so a missed report is not counted/i)).toBeTruthy();
    expect(section.getByText(/Refer me here saves is browser-reported whenever the Refer me here control saves a first wish, so a replay or failure is not counted/i)).toBeTruthy();
    expect(section.getByText(/no person or query text/i)).toBeTruthy();
    const funnelTable = within(section.getByRole("region", { name: "Activation funnel" }));
    expect(funnelTable.getByRole("row", { name: /^Signed in 5 / })).toBeTruthy();
    expect(funnelTable.queryByText("Searches run")).toBeNull();
  });

  it("renders Not measured, never zero, when drawerCounts is absent or null", async () => {
    for (const drawerCounts of [undefined, null]) {
      const activationFunnel = drawerCounts === undefined ? OBSERVED : { ...OBSERVED, drawerCounts };
      stub({ health: reply({ health: { ...HEALTH, activationFunnel }, baseline: BASELINE }) });
      renderPage(<GoalAdminFlowHealth />);
      const heading = await screen.findByRole("heading", { level: 2, name: "Activation funnel" });
      const section = within(heading.closest("section") as HTMLElement);
      const table = within(section.getByRole("region", { name: "Searches, drawer opens and drafts saved" }));
      expect(table.getAllByText("Not measured")).toHaveLength(4);
      expect(within(table.getByRole("row", { name: /^Refer me here saves / })).getByRole("cell", { name: "Not measured" })).toBeTruthy();
      expect(table.queryByRole("cell", { name: "0" })).toBeNull();
      cleanup();
    }
  });
});

describe("goal /admin/flow-health Signup attribution re-check (D-4000)", () => {
  const signupRegions = () => screen.queryAllByRole("region", { name: "Signup attribution" });

  it("keeps one Signup attribution region and shows the refreshed total after each Re-check", async () => {
    let total = 5;
    const fetchMock = stub({ signup: () => reply({ split: signupSplit(total) }) });
    renderPage(<GoalAdminFlowHealth />);
    await screen.findByText("Requests created");
    await waitFor(() => expect(signupRegions()).toHaveLength(1));
    expect(await within(signupRegions()[0]).findByText(/both equal the 5 signups in this range/)).toBeTruthy();

    total = 9;
    fireEvent.click(within(nextStep()).getByRole("button", { name: "Re-check the flow" }));
    await waitFor(() => expect(screen.getByText(/both equal the 9 signups in this range/)).toBeTruthy());
    expect(signupRegions()).toHaveLength(1);
    expect(within(signupRegions()[0]).queryByText(/both equal the 5 signups in this range/)).toBeNull();

    total = 13;
    fireEvent.click(within(nextStep()).getByRole("button", { name: "Re-check the flow" }));
    await waitFor(() => expect(screen.getByText(/both equal the 13 signups in this range/)).toBeTruthy());
    expect(signupRegions()).toHaveLength(1);
    expect(within(signupRegions()[0]).queryByText(/both equal the 9 signups in this range/)).toBeNull();
    expect(calls(fetchMock, "signup-attribution")).toHaveLength(3);
  });

  it("refreshes the Unmatched work domains read on Re-check and keeps one region", async () => {
    let referrers = 0;
    const fetchMock = stub({ domains: () => reply({ domains: [], secondaryDomainReferrers: referrers }) });
    renderPage(<GoalAdminFlowHealth />);
    const region = await screen.findByRole("region", { name: "Unmatched work domains" });
    await waitFor(() => expect(region.textContent).toContain("0 verified referrers"));
    referrers = 4;
    fireEvent.click(within(nextStep()).getByRole("button", { name: "Re-check the flow" }));
    await waitFor(() => expect(screen.getByRole("region", { name: "Unmatched work domains" }).textContent).toContain("4 verified referrers"));
    expect(screen.queryAllByRole("region", { name: "Unmatched work domains" })).toHaveLength(1);
    expect(calls(fetchMock, "unmatched-domains")).toHaveLength(2);
  });
});

// ADMIN-auth-loading-gate: while trpc.auth.me is in flight `useAuth()` has isLoaded false and
// isSignedIn false, so the four admin ops pages must wait with a neutral loading frame — never
// the sign-in prompt (the admin-flow-health Live QA reads that sentence as signed_out).
describe("admin ops auth loading gate (ADMIN-auth-loading-gate)", () => {
  const pages = [
    { path: "/admin/flow-health", Page: GoalAdminFlowHealth, screen: "admin-flow-health-loading", prompt: /Sign in with the designated administrator account/i },
    { path: "/admin/activity", Page: GoalAdminActivity, screen: "admin-activity-loading", prompt: /Sign in with an administrator account/i },
    { path: "/admin/partners", Page: GoalAdminPartners, screen: "admin-partners-loading", prompt: /Sign in with an administrator account/i },
    { path: "/admin/schema", Page: GoalAdminSchema, screen: "admin-schema-loading", prompt: /Sign in with the designated administrator account/i },
  ] as const;

  it.each(pages)("$path waits with a neutral loading frame, no sign-in prompt and no admin GET while auth loads", ({ Page, screen: screenName, prompt }) => {
    authState.isLoaded = false;
    authState.isSignedIn = false;
    const fetchMock = stub();
    const { container } = renderPage(<Page />);
    expect(container.querySelector(`[data-skipwait-screen="${screenName}"]`)).toBeTruthy();
    expect(screen.getByRole("status").textContent).toContain("Checking your sign-in");
    expect(screen.queryByRole("button", { name: /Sign in/ })).toBeNull();
    expect(screen.queryByText(prompt)).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each(pages)("$path still asks a signed-out visitor to sign in once auth has loaded", ({ Page, prompt }) => {
    authState.isLoaded = true;
    authState.isSignedIn = false;
    const fetchMock = stub();
    renderPage(<Page />);
    expect(screen.getByText(prompt)).toBeTruthy();
    const signIn = screen.getByRole("button", { name: /Sign in/ });
    expect(signIn.closest("button")).toBe(signIn);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

// ADMIN-supply-reward-share (D-457 (3)(c), D-473 (e)): the supply-reward guardrail panel
// states the month's reward sends against paid extra-referral sends and whether the 10%
// review trigger has been met; absent or null reads as not measured, never zero.
describe("supply-reward guardrail panel (ADMIN-supply-reward-share)", () => {
  const SHARE = { monthKey: "2026-12", supplyRewardSends: 2, paidExtraSends: 10, ratio: 0.2, exceedsTenPercent: true };
  const panel = async () => {
    const heading = await screen.findByRole("heading", { level: 2, name: "Supply-reward guardrail" });
    return within(heading.closest("section") as HTMLElement);
  };
  const NOTE = "Counts are sends, from the ledger; a month with no paid extra-referral sends with a reward send counts as over.";

  it("shows the review-trigger copy when reward sends exceeded 10% of paid extra-referral sends", async () => {
    stub({ health: reply({ health: { ...HEALTH, supplyRewardShare: SHARE }, baseline: BASELINE }) });
    renderPage(<GoalAdminFlowHealth />);
    const section = await panel();
    expect(section.getByText(/2026-12/)).toBeTruthy();
    expect(section.getByText("2")).toBeTruthy();
    expect(section.getByText("10")).toBeTruthy();
    expect(section.getByText("20%")).toBeTruthy();
    expect(section.getByText(/exceeded 10% of paid extra-referral sends/)).toBeTruthy();
    expect(section.getByText(/switch goes back for review/)).toBeTruthy();
    expect(section.getByText(NOTE)).toBeTruthy();
    // The existing panels stay on the page with the new block present.
    expect(screen.getByText("Requests created")).toBeTruthy();
    expect(screen.getByRole("heading", { level: 2, name: "Baseline" })).toBeTruthy();
  });

  it("shows the inside-guardrail copy at or under 10%", async () => {
    stub({ health: reply({ health: { ...HEALTH, supplyRewardShare: { ...SHARE, supplyRewardSends: 1, ratio: 0.1, exceedsTenPercent: false } }, baseline: BASELINE }) });
    renderPage(<GoalAdminFlowHealth />);
    const section = await panel();
    expect(section.getByText("10%")).toBeTruthy();
    expect(section.getByText(/inside the 10% guardrail/i)).toBeTruthy();
    expect(section.queryByText(/switch goes back for review/i)).toBeNull();
  });

  it("shows the review trigger and Not computable share when paid sends are zero and a reward send exists", async () => {
    stub({ health: reply({ health: { ...HEALTH, supplyRewardShare: { ...SHARE, supplyRewardSends: 1, paidExtraSends: 0, ratio: null, exceedsTenPercent: true } }, baseline: BASELINE }) });
    renderPage(<GoalAdminFlowHealth />);
    const section = await panel();
    expect(section.getByText("Not computable")).toBeTruthy();
    expect(section.getByText(/switch goes back for review/i)).toBeTruthy();
  });

  it("shows not measured, never a zero, when the block is absent or null", async () => {
    for (const supplyRewardShare of [undefined, null]) {
      const health = supplyRewardShare === undefined ? HEALTH : { ...HEALTH, supplyRewardShare };
      stub({ health: reply({ health, baseline: BASELINE }) });
      renderPage(<GoalAdminFlowHealth />);
      const section = await panel();
      expect(section.getByText(/Not measured/)).toBeTruthy();
      expect(section.queryByText("0")).toBeNull();
      expect(section.queryByText(/switch goes back for review/i)).toBeNull();
      expect(screen.getByText("Requests created")).toBeTruthy();
      cleanup();
    }
  });
});
