// @vitest-environment jsdom
import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { JobsCoverageReport } from "@shared/jobsCoverage";
import GoalAdminOverview from "../admin/GoalAdminOverview";
import { GoalJobsCoverage } from "./GoalJobsCoverage";

const auth = vi.hoisted(() => {
  const userId: string | null = "admin-a";
  return {
    isLoaded: true, isSignedIn: true, userId,
    getToken: vi.fn<() => Promise<string | null>>().mockResolvedValue("test-token"),
  };
});
vi.mock("@/_core/auth", () => ({
  useAuth: () => auth,
  SignInButton: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

const report = {
  version: 1,
  generatedAt: "2026-12-14T08:00:00.000Z",
  window: { weekStart: "2026-12-07", weekEndExclusive: "2026-12-14T00:00:00.000Z" },
  catalog: {
    state: "ok", openJobs: 1234, readableCompanies: 6, freshMatchingCompanies: 4, countMismatchCompanies: 1, dueNotSweptCompanies: 1,
    oldestReadAt: "2026-12-11T11:15:00.000Z", newestReadAt: "2026-12-14T07:45:00.000Z",
    countries: [{ code: "IN", name: "India", openJobs: 1100 }, { code: "US", name: "United States", openJobs: 200 }],
    jobsWithoutCountry: 35,
    providers: [{ provider: "ashby", sources: 8, currentlyFailingSources: 2 }],
    failureHistory: "unavailable",
  },
  topSearched: { state: "ok", sampleSize: 9, matchingCompanies: 4, share: 4 / 9 },
} satisfies JobsCoverageReport;

const path = "/api/admin/jobs-coverage";
const signals = { signInFailures: [], sendRefusals: [], checkoutRefusals: [], heldRequests: 0, reviewEmailFailures: 0, clientErrors: 0 };
const overview = new Map<string, object>([
  ["/api/admin/flow-health", { health: { funnel: { requestsCreated: 3, requestsClaimed: 2, decisionsRecorded: 1, waitingForCoverage: 0 }, coverageGaps: [] } }],
  ["/api/admin/approval-queue?limit=250", { items: [] }],
  ["/api/admin/safety-reports", { reports: [] }],
  ["/api/admin/company-suggestions", { suggestions: [] }],
  ["/api/admin/company-demand/unlisted", { domains: [] }],
  ["/api/admin/companies/discovered", { companies: [] }],
  ["/api/admin/support/signals", { windows: { "24h": signals, "7d": signals } }],
]);

function renderOverview() {
  const fetchMock = vi.fn(async (url: string, _init?: RequestInit) => Response.json(url === path ? report : overview.get(url)));
  vi.stubGlobal("fetch", fetchMock);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}><GoalAdminOverview /></QueryClientProvider>);
  return fetchMock;
}

function renderPanel(payload: JobsCoverageReport = report) {
  const fetchMock = vi.fn<typeof fetch>().mockImplementation(async () => Response.json(payload));
  vi.stubGlobal("fetch", fetchMock);
  const client = new QueryClient();
  const panel = () => <QueryClientProvider client={client}><GoalJobsCoverage /></QueryClientProvider>;
  const view = render(panel());
  return { fetchMock, rerender: () => view.rerender(panel()) };
}

const recheck = () => fireEvent.click(screen.getByRole("button", { name: "Recheck coverage" }));
const updated = { ...report, catalog: { ...report.catalog, openJobs: 1235 } } satisfies JobsCoverageReport;

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  Object.assign(auth, { isLoaded: true, isSignedIn: true, userId: "admin-a" });
  auth.getToken.mockReset().mockResolvedValue("test-token");
});

describe("Jobs coverage on /admin", () => {
  it("loads the administrator's aggregate report beside the existing trouble signals", async () => {
    const fetchMock = renderOverview();
    expect(await screen.findByText("Nothing needs a decision right now.")).toBeTruthy();
    expect(screen.getByRole("region", { name: "Trouble signals" })).toBeTruthy();
    expect(screen.getByRole("heading", { level: 2, name: "Jobs coverage" })).toBeTruthy();
    const panel = within(screen.getByRole("region", { name: "Jobs coverage" }));
    expect(await panel.findByText("1,234")).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledWith(path, { credentials: "include", headers: { Authorization: "Bearer test-token" } });
    expect(panel.getByRole("button", { name: "Recheck coverage" }).hasAttribute("data-g-primary")).toBe(false);
  });

  it("dates the catalog and successful reads separately from the previous full UTC search week", async () => {
    renderPanel();
    await screen.findByText("1,234");
    expect(screen.getByRole("status").textContent).toContain("SkipWait job catalog snapshot · 2026-12-14 08:00:00 UTC");
    expect(screen.getByText(/Successful source reads/).textContent).toContain("2026-12-11 11:15:00 UTC to 2026-12-14 07:45:00 UTC");
    expect(screen.getByText(/Previous full UTC week/).textContent).toContain("2026-12-07 to 2026-12-13");
    expect(screen.getByText(/Fresh matches now/).textContent).toContain("4 of 9 (44.44%)");
    expect(screen.getByText(/each source's own sweep interval.*normalized read/i).textContent).toMatch(/proves every registered source.*full careers site/i);
    expect(screen.getByText(/outside the readable catalog stay in the denominator/i)).toBeTruthy();
  });

  it("shows current failure counts and discloses overlapping job countries with missing locations separate", async () => {
    renderPanel();
    const providers = await screen.findByRole("table", { name: "Current source failures by provider" });
    expect(within(providers).getByRole("rowheader", { name: "Ashby" })).toBeTruthy();
    expect(within(providers).getByRole("cell").textContent).toBe("2 of 8");
    expect(screen.getByText(/historical read attempts and failure rates are unavailable/i)).toBeTruthy();
    expect(screen.getByText(/Jobs without a resolved country/).textContent).toContain("35");
    const toggle = screen.getByText(/Jobs by country/, { selector: "summary" });
    expect(toggle.textContent).toContain("(2)");
    expect(toggle.closest("details")?.open).toBe(false);
    fireEvent.click(toggle);
    expect(toggle.closest("details")?.open).toBe(true);
    const countries = within(screen.getByRole("table", { name: "Open jobs by country" }));
    expect(countries.getAllByRole("rowheader").map(row => row.textContent)).toEqual(["India", "United States"]);
    expect(countries.getAllByRole("cell").map(row => row.textContent)).toEqual(["1,100", "200"]);
    expect(screen.getByText(/multi-country jobs can appear in several countries/i)).toBeTruthy();
  });

  it("waits for loaded, signed-in identity before requesting a token or report", async () => {
    auth.isLoaded = false;
    const { fetchMock, rerender } = renderPanel();
    expect(screen.getByRole("status").textContent).toMatch(/Checking administrator access/);
    Object.assign(auth, { isLoaded: true, userId: null });
    rerender();
    expect(screen.queryByRole("button")).toBeNull();
    auth.isSignedIn = false;
    rerender();
    expect(screen.getByRole("alert").textContent).toBe("Administrator access is required.");
    expect(auth.getToken).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
    Object.assign(auth, { isSignedIn: true, userId: "admin-b" });
    rerender();
    expect(await screen.findByText("1,234")).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("hides the previous account’s figures immediately and ignores late responses after switching", async () => {
    const { fetchMock, rerender } = renderPanel();
    await screen.findByText("1,234");
    const pending = Promise.withResolvers<Response>();
    fetchMock.mockReturnValueOnce(pending.promise);
    auth.userId = "admin-b";
    rerender();
    expect(screen.queryByText("1,234")).toBeNull();
    expect(screen.getByRole("status").textContent).toMatch(/Loading jobs coverage/);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    auth.userId = "admin-c";
    rerender();
    await screen.findByText("1,234");
    await act(async () => pending.resolve(Response.json(updated)));
    expect(screen.queryByText("1,235")).toBeNull();
    expect(screen.getByText("1,234")).toBeTruthy();
    auth.isSignedIn = false;
    rerender();
    expect(screen.queryByText("1,234")).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("does not start a request if the account changed while obtaining the token", async () => {
    const pending = Promise.withResolvers<string>();
    auth.getToken.mockReturnValueOnce(pending.promise);
    const { fetchMock, rerender } = renderPanel();
    expect(auth.getToken).toHaveBeenCalledOnce();
    auth.userId = "admin-b";
    rerender();
    await screen.findByText("1,234");
    await act(async () => pending.resolve("previous-token"));
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(fetchMock).toHaveBeenCalledWith(path, { credentials: "include", headers: { Authorization: "Bearer test-token" } });
  });

  it("hides counts offline and requests a new snapshot on reconnect", async () => {
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    const { fetchMock } = renderPanel();
    expect(screen.getByRole("status").textContent).toMatch(/offline/i);
    expect(auth.getToken).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
    fireEvent(window, new Event("online"));
    await screen.findByText("1,234");
    fireEvent(window, new Event("offline"));
    expect(screen.queryByText("1,234")).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
    fetchMock.mockResolvedValueOnce(Response.json(updated));
    fireEvent(window, new Event("online"));
    expect(await screen.findByText("1,235")).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("announces a pending recheck and blocks duplicate presses until the replacement loads", async () => {
    const { fetchMock } = renderPanel();
    await screen.findByText("1,234");
    const pending = Promise.withResolvers<Response>();
    fetchMock.mockReturnValueOnce(pending.promise);
    recheck();
    const checking = await screen.findByRole("button", { name: "Checking coverage…" });
    expect(checking.getAttribute("aria-disabled")).toBe("true");
    expect(screen.getByRole("region", { name: "Jobs coverage" }).getAttribute("aria-busy")).toBe("true");
    expect(screen.queryByText("1,234")).toBeNull();
    fireEvent.click(checking);
    pending.resolve(Response.json(updated));
    expect(await screen.findByText("1,235")).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it.each([401, 403])("hides the last good snapshot on %i and lets an administrator recheck explicitly", async status => {
    const { fetchMock } = renderPanel();
    await screen.findByText("1,234");
    fetchMock.mockResolvedValueOnce(Response.json({ error: "private detail" }, { status }));
    recheck();
    expect((await screen.findByRole("alert")).textContent).toBe("Administrator access is required.");
    expect(screen.queryByText("1,234")).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    recheck();
    expect(await screen.findByText("1,234")).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("explains a network failure separately from access denial and retries on request", async () => {
    const { fetchMock } = renderPanel();
    await screen.findByText("1,234");
    fetchMock.mockRejectedValueOnce(new TypeError("fetch failed"));
    recheck();
    expect((await screen.findByRole("alert")).textContent).toMatch(/Check your connection/);
    expect(screen.queryByText("1,234")).toBeNull();
    recheck();
    expect(await screen.findByText("1,234")).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("rejects a malformed snapshot without exposing extra fields or retaining stale numbers", async () => {
    const { fetchMock } = renderPanel();
    await screen.findByText("1,234");
    fetchMock.mockResolvedValueOnce(Response.json({ ...updated, rawSearch: "private detail" }));
    recheck();
    expect((await screen.findByRole("alert")).textContent).toMatch(/couldn’t load jobs coverage/i);
    expect(screen.queryByText(/1,234|1,235|private detail|No open jobs/)).toBeNull();
  });

  it.each([
    ["disabled", /Search collection is off/],
    ["collecting", /hasn’t covered a full UTC week/],
    ["empty", /No company matches were recorded/],
    ["unavailable", /Search coverage is unavailable/],
  ] as const)("keeps the catalog visible without inventing a percentage when search is %s", async (state, message) => {
    renderPanel({ ...report, topSearched: { state } });
    expect(await screen.findByText(message)).toBeTruthy();
    expect(screen.getByText("1,234")).toBeTruthy();
    expect(screen.queryByText(/%|Fresh matches now/)).toBeNull();
  });

  it("distinguishes an unavailable catalog from zero while showing the independent search state", async () => {
    renderPanel({ ...report, catalog: { state: "unavailable" }, topSearched: { state: "disabled" } });
    expect(await screen.findByText(/catalog, country and provider figures are unavailable/i)).toBeTruthy();
    expect(screen.getByText(/Search collection is off/)).toBeTruthy();
    expect(screen.queryByText(/No open jobs|No registered sources|^0$/)).toBeNull();
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("reports a genuinely empty inventory and a measured zero share with its actual sample size", async () => {
    renderPanel({ ...report, catalog: {
      state: "ok", openJobs: 0, readableCompanies: 0, freshMatchingCompanies: 0, countMismatchCompanies: 0, dueNotSweptCompanies: 0, jobsWithoutCountry: 0,
      oldestReadAt: null, newestReadAt: null, countries: [], providers: [], failureHistory: "unavailable",
    }, topSearched: { state: "ok", matchingCompanies: 0, sampleSize: 3, share: 0 } });
    expect(await screen.findByText(/No open jobs in the catalog/)).toBeTruthy();
    expect(screen.getByText(/No successful source reads/)).toBeTruthy();
    expect(screen.getByText(/No registered sources/)).toBeTruthy();
    expect(screen.getByText(/No job locations resolved/)).toBeTruthy();
    expect(screen.getByText(/Fresh matches now/).textContent).toContain("0 of 3 (0%)");
  });
});
