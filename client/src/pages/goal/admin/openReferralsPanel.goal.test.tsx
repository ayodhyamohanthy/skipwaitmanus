// @vitest-environment jsdom
// OPEN-metrics (D-425, D-531) goal /admin/open-referrals: opens with its goal
// line, chooses an explicit 14-day UTC period and 1 to 5 directory companies,
// and renders supplied-snapshot aggregates with every numerator, denominator,
// timing sample, gap, gate and missing source. Off, signed-out, denied,
// loading, empty, error, offline and invalid-payload states are explicit.
import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { OPEN_TO_REFERRALS_ENABLED } from "@shared/openToReferrals";
import { openReferralMetricsReportSchema } from "@shared/openToReferralsMetrics";
import { assertGoalPage } from "@/test/goalPageContract";
import { GoalAdminOpenReferrals, GOAL_PAGE } from "./GoalAdminOpenReferrals";

const { authState, search } = vi.hoisted(() => ({
  authState: { isSignedIn: true, getToken: vi.fn().mockResolvedValue("test-token"), openSignIn: vi.fn() },
  search: { value: "" },
}));
vi.mock("@/_core/auth", () => ({
  useAuth: () => ({ isLoaded: true, ...authState }),
  SignInButton: ({ children }: { children?: React.ReactNode }) => <>{children}</>,
}));
vi.mock("wouter", () => ({ useSearch: () => search.value }));

const company = (id: number, name: string, slug: string) => ({
  id, slug, name, initials: name.slice(0, 2).toUpperCase(), industry: "", location: "", functions: [], blurb: "",
  domains: [`${slug}.test`], openToReferrals: false, status: "listed" as const, sortOrder: 0,
  primaryDomain: `${slug}.test`, updatedAt: "2026-12-01T00:00:00.000Z",
});
const COMPANIES = [company(1, "Acme", "acme"), company(2, "Beta", "beta"), company(3, "Gamma", "gamma")];

const timing = (origin: "interest_created" | "first_visibility", medianMs: number | null) =>
  ({ origin, samplesCount: medianMs === null ? 0 : 1, gapCount: medianMs === null ? 1 : 0, medianMs });
const REPORT = openReferralMetricsReportSchema.parse({
  version: 1, evidence: "supplied_snapshot",
  query: { startAt: "2026-11-16T00:00:00.000Z", endExclusive: "2026-11-30T00:00:00.000Z", companyIds: [1, 2] },
  verdict: "unavailable", reasons: ["prompt_exposure_unavailable", "privacy_source_unavailable", "pilot_not_recorded"],
  optIn: { state: "measured", reasons: [], gate: "met", numerator: 1, denominator: 2, rate: 0.5, samplesCount: 3, gapCount: 0, optedInSeekers: 4, activeAtEnd: 3, afterRequestGrants: 2 },
  interest: { state: "measured", reasons: [], gate: "below", numerator: 1, denominator: 4, rate: 0.25, samplesCount: 2, gapCount: 0, interests: 5 },
  acceptance: {
    state: "unavailable", reasons: ["timing_gaps", "baseline_empty"], gate: "unavailable",
    numerator: null, denominator: null, rate: null, samplesCount: 1, gapCount: 2, requests: 3, acceptedRequests: 1,
    interestToAcceptance: timing("interest_created", 7_200_000), visibilityToAcceptance: timing("first_visibility", null),
    ordinaryVisibilityToAcceptance: timing("first_visibility", null),
  },
  activity: { state: "measured", reasons: [], gate: "met", numerator: 5, denominator: null, rate: null, samplesCount: 9, gapCount: 0, currentWeek: 5, previousWeek: 3, prePilotWeek: 2, prePilotPreviousWeek: 4, baselineWeeklyMean: 3 },
  optOut: { state: "measured", reasons: [], gate: "met", numerator: 0, denominator: 4, rate: 0, samplesCount: 4, gapCount: 0 },
  privacy: { state: "unavailable", reasons: ["privacy_source_unavailable"], gate: "unavailable", numerator: null, denominator: null, rate: null, samplesCount: 0, gapCount: 0 },
});

type Reply = { ok: boolean; status: number; url: string; json: () => Promise<unknown> };
const reply = (body: unknown, status = 200): Reply => ({ ok: status < 400, status, url: "http://localhost/api", json: async () => body });
type Stub = (url: string) => Reply | Promise<Reply>;
type Call = { url: string; headers: Record<string, string>; credentials?: RequestCredentials };

function stubFetch(overrides: Partial<Record<"companies" | "metrics", Stub>> = {}) {
  const calls: Call[] = [];
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const headers: Record<string, string> = {};
    if (init?.headers) for (const [key, value] of Object.entries(init.headers as Record<string, string>)) headers[key.toLowerCase()] = value;
    calls.push({ url, headers, credentials: init?.credentials });
    if (url === "/api/admin/companies") return overrides.companies?.(url) ?? reply({ companies: COMPANIES });
    if (url.startsWith("/api/admin/open-referrals/metrics?")) return overrides.metrics?.(url) ?? reply(REPORT);
    return reply({ error: "unexpected" }, 404);
  });
  vi.stubGlobal("fetch", fetchMock);
  return { fetchMock, calls };
}

function renderPage(props: { enabled?: boolean; today?: () => Date } = { enabled: true, today: () => new Date("2026-12-17T12:00:00.000Z") }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}><GoalAdminOpenReferrals {...props} /></QueryClientProvider>);
}

async function choosePeriodAndCompanies() {
  fireEvent.change(await screen.findByLabelText("Period start (UTC)"), { target: { value: "2026-11-16" } });
  fireEvent.click(screen.getByRole("checkbox", { name: "Acme (#1)" }));
  fireEvent.click(screen.getByRole("checkbox", { name: "Beta (#2)" }));
  fireEvent.click(screen.getByRole("button", { name: "Load metrics" }));
}

afterEach(() => {
  cleanup();
  authState.isSignedIn = true;
  authState.openSignIn.mockClear();
  search.value = "";
  window.history.replaceState(null, "", "/");
  Object.defineProperty(navigator, "onLine", { configurable: true, value: true });
  vi.unstubAllGlobals();
});

describe("goal /admin/open-referrals (OPEN-metrics)", () => {
  it("ships the OPEN switch on and shows the turned-off rollback state with no request when disabled", () => {
    expect(OPEN_TO_REFERRALS_ENABLED).toBe(true);
    const { fetchMock } = stubFetch();
    renderPage({ enabled: false });
    expect(screen.getByRole("heading", { level: 1, name: GOAL_PAGE.goalLine })).toBeTruthy();
    expect(screen.getByText("Open to referrals is turned off.")).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("asks a signed-out visitor to sign in and makes no request", () => {
    authState.isSignedIn = false;
    const { fetchMock } = stubFetch();
    renderPage();
    expect(screen.getByRole("heading", { level: 1, name: GOAL_PAGE.goalLine })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect(authState.openSignIn).toHaveBeenCalledTimes(1);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("shows the administrator denial state and never reads metrics for a non-admin 403", async () => {
    const { calls } = stubFetch({ companies: () => reply({ error: "Administrator access is required" }, 403) });
    renderPage();
    expect(await screen.findByText("Administrator access is required.")).toBeTruthy();
    expect(calls.some(call => call.url.startsWith("/api/admin/open-referrals/metrics"))).toBe(false);
  });

  it("opens with the goal line, one next step, one black commit and its admin door after the company list loads", async () => {
    const { calls } = stubFetch();
    const { container } = renderPage();
    await screen.findByRole("checkbox", { name: "Acme (#1)" });
    assertGoalPage(container, GOAL_PAGE);
    expect(within(container).getAllByRole("button", { name: "Load metrics" })).toHaveLength(1);
    const door = screen.getByRole("link", { name: "Open to referrals" });
    expect(door.getAttribute("href")).toBe("/admin/open-referrals");
    expect(door.getAttribute("aria-current")).toBe("page");
    expect(calls.some(call => call.url.startsWith("/api/admin/open-referrals/metrics"))).toBe(false);
    expect(screen.getByText("No report loaded yet.")).toBeTruthy();
  });

  it("requires a company, then sends the exact 14-day UTC query with auth and credentials", async () => {
    const { calls } = stubFetch();
    renderPage();
    fireEvent.change(await screen.findByLabelText("Period start (UTC)"), { target: { value: "2026-11-16" } });
    fireEvent.click(screen.getByRole("button", { name: "Load metrics" }));
    expect(await screen.findByText("Choose 1 to 5 directory companies.")).toBeTruthy();
    expect(calls.some(call => call.url.startsWith("/api/admin/open-referrals/metrics"))).toBe(false);

    fireEvent.click(screen.getByRole("checkbox", { name: "Acme (#1)" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Beta (#2)" }));
    expect(screen.getByText("Ends 2026-11-30 00:00 UTC (end excluded).")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Load metrics" }));
    await screen.findByRole("heading", { name: "Supplied snapshot" });
    const call = calls.find(entry => entry.url.startsWith("/api/admin/open-referrals/metrics?"));
    expect(call).toBeTruthy();
    const url = new URL(call!.url, "http://localhost");
    expect(url.pathname).toBe("/api/admin/open-referrals/metrics");
    expect(url.searchParams.get("startAt")).toBe("2026-11-16T00:00:00.000Z");
    expect(url.searchParams.get("endExclusive")).toBe("2026-11-30T00:00:00.000Z");
    expect(url.searchParams.get("companyIds")).toBe("1,2");
    expect(call!.headers.authorization).toBe("Bearer test-token");
    expect(call!.credentials).toBe("include");
    expect(window.location.search).toBe("?start=2026-11-16&companies=1,2");
  });

  it("renders every metric's counts, gate, timing samples, gaps and missing sources without turning absent data into zero", async () => {
    stubFetch();
    renderPage();
    await choosePeriodAndCompanies();
    await screen.findByRole("heading", { name: "Supplied snapshot" });
    expect(screen.getByText("Not enough evidence for a verdict")).toBeTruthy();
    expect(screen.getByText("Version 1 · 2026-11-16T00:00:00.000Z to 2026-11-30T00:00:00.000Z (end excluded) · Acme, Beta")).toBeTruthy();

    const optIn = screen.getByRole("region", { name: "Opt-in after a sent request" });
    expect(within(optIn).getByText("Numerator: 1 · Denominator: 2 · Rate: 50%")).toBeTruthy();
    expect(within(optIn).getByText("Opted-in seekers: 4 · Active at period end: 3 · After-request grants: 2")).toBeTruthy();
    expect(within(optIn).getByText("At or above target")).toBeTruthy();
    expect(within(optIn).getByText("Samples: 3 · Gaps: 0")).toBeTruthy();

    const interest = screen.getByRole("region", { name: "Seekers receiving an interest" });
    expect(within(interest).getByText("Numerator: 1 · Denominator: 4 · Rate: 25%")).toBeTruthy();
    expect(within(interest).getByText("Below target")).toBeTruthy();

    const acceptance = screen.getByRole("region", { name: "Acceptance faster than ordinary" });
    expect(within(acceptance).getByText("Unavailable — not zero")).toBeTruthy();
    expect(within(acceptance).getByText("Numerator: Unavailable · Denominator: Unavailable · Rate: Unavailable")).toBeTruthy();
    expect(within(acceptance).getByText("Requests: 3 · Accepted requests: 1")).toBeTruthy();
    expect(within(acceptance).getByText("From interest to acceptance: 2 hours · 1 samples · 0 gaps")).toBeTruthy();
    expect(within(acceptance).getByText("From first visibility to acceptance: No timing samples · 0 samples · 1 gaps")).toBeTruthy();
    expect(within(acceptance).getByText("Ordinary requests — From first visibility to acceptance: No timing samples · 0 samples · 1 gaps")).toBeTruthy();
    expect(within(acceptance).getByText("Some timing samples are missing and are left out of the median.")).toBeTruthy();
    expect(within(acceptance).getByText("There are no ordinary accepted requests in this period for comparison.")).toBeTruthy();

    const activity = screen.getByRole("region", { name: "Weekly referrer activity" });
    expect(within(activity).getByText("Current week: 5 · Previous week: 3 · Pre-pilot weeks: 2 and 4 · Baseline mean: 3")).toBeTruthy();
    expect(within(activity).getByText("Numerator: 5 · Denominator: Unavailable")).toBeTruthy();

    const privacy = screen.getByRole("region", { name: "Privacy complaints" });
    expect(within(privacy).getByText("Structured complaints: Unavailable")).toBeTruthy();
    expect(within(privacy).getByText("Unavailable — not zero")).toBeTruthy();
    expect(within(privacy).queryByText("Structured complaints: 0")).toBeNull();
    expect(screen.getAllByText("No structured Open to referrals privacy complaint source exists yet.").length).toBeGreaterThan(0);
    expect(screen.getAllByText("No pilot start and company list is recorded.").length).toBeGreaterThan(0);
    expect(screen.getAllByText("No durable record of when the opt-in prompt was shown exists yet.").length).toBeGreaterThan(0);
  });

  it("shows an error with retry for an invalid report payload and never renders figures", async () => {
    stubFetch({ metrics: () => reply({ nonsense: true }) });
    renderPage();
    await choosePeriodAndCompanies();
    expect(await screen.findByText("We could not load the pilot metrics.")).toBeTruthy();
    expect(screen.getByText("Nothing is shown as zero while the report failed to load.")).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Supplied snapshot" })).toBeNull();
    expect(screen.queryByText("0%")).toBeNull();
  });

  it("recovers from a server failure with Try again", async () => {
    let attempts = 0;
    const { calls } = stubFetch({
      metrics: () => {
        attempts += 1;
        return attempts <= 2 ? reply({ error: "Open to referrals metrics are unavailable right now." }, 503) : reply(REPORT);
      },
    });
    renderPage();
    await choosePeriodAndCompanies();
    expect(await screen.findByText("Open to referrals metrics are unavailable right now.", {}, { timeout: 3000 })).toBeTruthy();
    expect(calls.filter(call => call.url.startsWith("/api/admin/open-referrals/metrics"))).toHaveLength(2);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("heading", { name: "Supplied snapshot" })).toBeTruthy();
    expect(calls.filter(call => call.url.startsWith("/api/admin/open-referrals/metrics"))).toHaveLength(3);
  });

  it("holds the report while offline and loads it after reconnecting", async () => {
    Object.defineProperty(navigator, "onLine", { configurable: true, value: false });
    const { calls } = stubFetch();
    renderPage();
    await choosePeriodAndCompanies();
    expect(await screen.findByText("You're offline. Pilot metrics cannot load until you reconnect.")).toBeTruthy();
    expect(calls.some(call => call.url.startsWith("/api/admin/open-referrals/metrics"))).toBe(false);
    Object.defineProperty(navigator, "onLine", { configurable: true, value: true });
    window.dispatchEvent(new Event("online"));
    expect(await screen.findByRole("heading", { name: "Supplied snapshot" })).toBeTruthy();
    expect(calls.some(call => call.url.startsWith("/api/admin/open-referrals/metrics"))).toBe(true);
  });

  it("restores an explicit period and companies from the URL", async () => {
    search.value = "?start=2026-11-16&companies=1,2";
    const { calls } = stubFetch();
    renderPage();
    expect(await screen.findByRole("heading", { name: "Supplied snapshot" })).toBeTruthy();
    expect((screen.getByLabelText("Period start (UTC)") as HTMLInputElement).value).toBe("2026-11-16");
    expect((screen.getByRole("checkbox", { name: "Acme (#1)" }) as HTMLInputElement).checked).toBe(true);
    expect(calls.some(call => call.url.startsWith("/api/admin/open-referrals/metrics?"))).toBe(true);
  });
});
