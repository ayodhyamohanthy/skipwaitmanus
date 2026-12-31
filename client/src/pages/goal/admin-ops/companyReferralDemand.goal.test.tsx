// @vitest-environment jsdom
// KEYWORD-demand-admin-ranking (D-1700000): /admin/flow-health shows the D-064 wish-demand ranking
// from GET /api/admin/company-referral-demand — companies where people asked to be referred while no
// verified employee exists. Aggregate slug, distinct-seeker count and dates only: no person, email,
// user id or request text. Loading, empty, populated, unavailable/retry and denied states are honest.
import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type * as ReachModule from "@shared/reach";
import { CompanyReferralDemandPanel, COMPANY_REFERRAL_DEMAND_TITLE } from "./CompanyReferralDemandPanel";
import GoalAdminFlowHealth from "./GoalAdminFlowHealth";

const { auth, reachSwitch } = vi.hoisted(() => ({
  auth: { isSignedIn: true, userId: "admin-a" as string | null, getToken: vi.fn<() => Promise<string | null>>() },
  reachSwitch: { enabled: false },
}));
vi.mock("@/_core/auth", () => ({ useAuth: () => ({ isLoaded: true, ...auth }) }));
vi.mock("@shared/reach", async importOriginal => ({
  ...await importOriginal<typeof ReachModule>(),
  get REACH_TELEMETRY_ENABLED() { return reachSwitch.enabled; },
}));
vi.mock("@shared/companyResponseTime", async importOriginal => ({
  ...await importOriginal<typeof import("@shared/companyResponseTime")>(),
  COMPANY_RESPONSE_TIME_ENABLED: false,
}));
vi.mock("wouter", () => ({
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
  useLocation: () => ["/admin/flow-health", vi.fn()],
  useSearch: () => "",
}));

const DEMAND = {
  companies: [
    { companySlug: "acme", seekers: 12, firstAskedAt: "2026-12-01T10:00:00.000Z", lastAskedAt: "2026-12-29T11:30:00.000Z" },
    { companySlug: "globex", seekers: 3, firstAskedAt: "2026-12-10T08:15:00.000Z", lastAskedAt: "2026-12-28T09:45:00.000Z" },
  ],
};
interface TestResponse { ok: boolean; status: number; json(): Promise<object> }
const response = (body: object = DEMAND, status = 200): TestResponse => ({ ok: status < 400, status, json: async () => body });

function setup(ui: React.ReactElement) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } } });
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

beforeEach(() => {
  auth.isSignedIn = true;
  auth.userId = "admin-a";
  auth.getToken.mockReset().mockResolvedValue("token-a");
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const demandCalls = (fetchMock: ReturnType<typeof vi.fn>) => fetchMock.mock.calls.filter(([url]) => String(url).includes("/api/admin/company-referral-demand"));

describe("company referral demand panel (D-1700000)", () => {
  it("loads the ranking with credentials and renders slug, distinct seekers and dates", async () => {
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => response());
    vi.stubGlobal("fetch", fetchMock);
    const { container } = setup(<CompanyReferralDemandPanel />);
    expect(screen.getByRole("status").textContent).toMatch(/loading/i);
    const list = await screen.findByRole("list", { name: "Companies where people asked to be referred" });
    const acme = within(list).getByRole("link", { name: "acme" });
    expect(acme.getAttribute("href")).toBe("/explore/acme");
    expect(acme.closest("li")?.textContent).toContain("12 people asked");
    expect(acme.closest("li")?.textContent).toContain("2026-12-01 10:00 UTC");
    expect(acme.closest("li")?.textContent).toContain("2026-12-29 11:30 UTC");
    const globex = within(list).getByRole("link", { name: "globex" });
    expect(globex.getAttribute("href")).toBe("/explore/globex");
    expect(globex.closest("li")?.textContent).toContain("3 people asked");
    const [url, init] = demandCalls(fetchMock)[0];
    expect(url).toBe("/api/admin/company-referral-demand");
    expect(init).toMatchObject({ credentials: "include", headers: { Authorization: "Bearer token-a" } });
    expect(container.textContent).not.toContain("@");
  });

  it("shows an honest empty state when no one has asked yet", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => response({ companies: [] })));
    setup(<CompanyReferralDemandPanel />);
    expect(await screen.findByText(/No one has asked to be referred at a company without a verified employee yet/)).toBeTruthy();
    expect(screen.queryByRole("list", { name: "Companies where people asked to be referred" })).toBeNull();
  });

  it("shows unavailable with a retry when the read fails, never zeros", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(response({ error: "We could not load that right now." }, 503))
      .mockResolvedValue(response());
    vi.stubGlobal("fetch", fetchMock);
    setup(<CompanyReferralDemandPanel />);
    expect(await screen.findByText(/Company referral demand is unavailable/)).toBeTruthy();
    expect(screen.queryByRole("link", { name: "acme" })).toBeNull();
    expect(screen.queryByText("0")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Reload company referral demand" }));
    expect(await screen.findByRole("link", { name: "acme" })).toBeTruthy();
    expect(demandCalls(fetchMock)).toHaveLength(2);
  });

  it("treats 403 and 401 as unavailable, not a crash or an empty list", async () => {
    for (const [status, error] of [[403, "Not allowed."], [401, "Sign in first."]] as const) {
      const fetchMock = vi.fn(async () => response({ error }, status));
      vi.stubGlobal("fetch", fetchMock);
      setup(<CompanyReferralDemandPanel />);
      expect(await screen.findByText(/Company referral demand is unavailable/)).toBeTruthy();
      expect(screen.getByRole("button", { name: "Reload company referral demand" })).toBeTruthy();
      expect(screen.queryByText(/No one has asked/)).toBeNull();
      expect(screen.queryByRole("link", { name: "acme" })).toBeNull();
      expect(demandCalls(fetchMock)).toHaveLength(1);
      cleanup();
    }
  });

  it("refuses a row carrying an unknown field and renders nothing private", async () => {
    const withEmail = { companies: [{ ...DEMAND.companies[0], email: "person@example.com" }] };
    vi.stubGlobal("fetch", vi.fn(async () => response(withEmail)));
    const { container } = setup(<CompanyReferralDemandPanel />);
    expect(await screen.findByText(/Company referral demand is unavailable/)).toBeTruthy();
    expect(container.textContent).not.toContain("person@example.com");
    expect(screen.queryByRole("link", { name: "acme" })).toBeNull();
  });

  it("makes no read and renders nothing while signed out", async () => {
    auth.isSignedIn = false;
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    setup(<CompanyReferralDemandPanel />);
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(screen.queryByRole("region", { name: COMPANY_REFERRAL_DEMAND_TITLE })).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("does not show the previous administrator's rows after the signed-in account changes", async () => {
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => response());
    vi.stubGlobal("fetch", fetchMock);
    const view = setup(<CompanyReferralDemandPanel />);
    expect(await screen.findByRole("link", { name: "acme" })).toBeTruthy();
    fetchMock.mockResolvedValue(response({ error: "Not allowed." }, 403));
    auth.userId = "admin-b";
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } } });
    view.rerender(<QueryClientProvider client={client}><CompanyReferralDemandPanel /></QueryClientProvider>);
    await waitFor(() => expect(screen.queryByRole("link", { name: "acme" })).toBeNull());
    expect(await screen.findByText(/Company referral demand is unavailable/)).toBeTruthy();
  });

  it("says a company leaves this list when a verified employee joins, beside the ranking", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => response()));
    setup(<CompanyReferralDemandPanel />);
    const list = await screen.findByRole("list", { name: "Companies where people asked to be referred" });
    expect(list.textContent).not.toContain("A company leaves this list");
    expect(screen.getByText("A company leaves this list when a verified employee joins.")).toBeTruthy();
  });

  it("does not show the leave note while loading, empty or unavailable", async () => {
    vi.stubGlobal("fetch", vi.fn(() => new Promise<TestResponse>(() => {})));
    setup(<CompanyReferralDemandPanel />);
    expect(screen.getByRole("status").textContent).toMatch(/loading/i);
    expect(screen.queryByText(/A company leaves this list/)).toBeNull();
    cleanup();
    vi.stubGlobal("fetch", vi.fn(async () => response({ companies: [] })));
    setup(<CompanyReferralDemandPanel />);
    expect(await screen.findByText(/No one has asked to be referred/)).toBeTruthy();
    expect(screen.queryByText(/A company leaves this list/)).toBeNull();
    cleanup();
    vi.stubGlobal("fetch", vi.fn(async () => response({ error: "down" }, 503)));
    setup(<CompanyReferralDemandPanel />);
    expect(await screen.findByText(/Company referral demand is unavailable/)).toBeTruthy();
    expect(screen.queryByText(/A company leaves this list/)).toBeNull();
  });

  it("is mounted on /admin/flow-health and reads the demand route", async () => {
    const HEALTH = { funnel: { requestsCreated: 1, requestsClaimed: 0, decisionsRecorded: 0, waitingForCoverage: 0 }, coverageGaps: [], instrumentation: { uploadedDocuments: 0, recordedFailures: 0 } };
    const REVENUE = { byProvider: [], totalsByCurrency: [], refundedTotalByCurrency: [], banded: { totalsByCurrency: [], byKind: [], byPlan: [] }, recordedAt: "" };
    const SPLIT = { from: "2026-12-01", to: "2026-12-31", total: 0, experiments: [{ label: "none", signups: 0 }], channels: [{ label: "none", signups: 0 }] };
    const fetchMock = vi.fn(async (url: string) => {
      if (url.includes("flow-health")) return response({ health: HEALTH, baseline: null });
      if (url.includes("revenue")) return response({ revenue: REVENUE });
      if (url.includes("signup-attribution")) return response({ split: SPLIT });
      if (url.includes("unmatched-domains")) return response({ domains: [], secondaryDomainReferrers: 0 });
      if (url.includes("company-referral-demand")) return response();
      return response({ error: "unexpected" }, 404);
    });
    vi.stubGlobal("fetch", fetchMock);
    setup(<GoalAdminFlowHealth />);
    expect(await screen.findByRole("heading", { level: 2, name: COMPANY_REFERRAL_DEMAND_TITLE })).toBeTruthy();
    const link = await screen.findByRole("link", { name: "acme" });
    expect(link.getAttribute("href")).toBe("/explore/acme");
    expect(demandCalls(fetchMock)).toHaveLength(1);
  });
});
