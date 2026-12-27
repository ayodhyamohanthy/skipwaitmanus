// @vitest-environment jsdom
// JOBS-numbered-pages (D-612): numbered /jobs pages — real links, URL round trip, filter/sort reset and past-end clamp.
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider, onlineManager } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { jobsResultsPagination, type JobsResultsFilters } from "@shared/jobsResults";
import JobsResultsPage from "./JobsResultsPage";
import { JobsResultsPagination } from "./JobsResultsPagination";
import { jsonResponse, resultJob, resultPage } from "./jobsResults.fixtures";

const { go } = vi.hoisted(() => ({ go: vi.fn() }));
vi.mock("wouter", async importOriginal => ({
  ...(await importOriginal<typeof import("wouter")>()),
  useLocation: () => ["/jobs", go],
}));
// SHELL-by-page (27 Dec 2026): /jobs draws GoalAppShell at every width, and that frame reads the account
// and the referrer verdict through their own hooks. A mock that exposed only useAuth made the render
// throw before any assertion ran.
vi.mock("@/_core/auth", () => ({ useAuth: () => ({ isLoaded: true, isSignedIn: false, openSignIn: vi.fn() }), useUser: () => ({ user: null }) }));
vi.mock("@/hooks/useReferrerAccess", () => ({ useReferrerAccess: () => ({ status: "signed-out" }) }));
vi.mock("@/hooks/useCreditBalance", () => ({ useCreditBalance: () => null }));

let client: QueryClient;
function mount() { return render(<QueryClientProvider client={client}><JobsResultsPage /></QueryClientProvider>); }
const routed = (results: (url: string) => Promise<Response> | Response) => vi.fn(async (input: RequestInfo | URL) => {
  const url = String(input);
  if (url.includes("/description")) return jsonResponse({ error: "Job not found" }, 404);
  if (url.startsWith("/api/wall/job-markers?")) return jsonResponse({ markers: [] });
  return results(url);
});

beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
  vi.stubGlobal("matchMedia", vi.fn((query: string) => ({ matches: !query.includes("max-width"), addEventListener: vi.fn(), removeEventListener: vi.fn() })));
  window.history.replaceState(null, "", "/jobs"); localStorage.clear(); onlineManager.setOnline(true);
  localStorage.setItem("skipwait:preferred-location-source", "cleared");
});
afterEach(() => { cleanup(); client.clear(); go.mockClear(); vi.restoreAllMocks(); vi.unstubAllGlobals(); onlineManager.setOnline(true); });

describe("JobsResultsPagination", () => {
  const filters: JobsResultsFilters = { q: "", location: undefined, industry: undefined };

  it("renders real, accessible page links with 44px phone targets", () => {
    render(<JobsResultsPagination pagination={jobsResultsPagination(5, 5000)} filters={filters} selectedId={null} onGo={vi.fn()} />);
    const nav = screen.getByRole("navigation", { name: "Job results pages" });
    const links = within(nav).getAllByRole("link");
    expect(links.map(link => link.getAttribute("aria-label"))).toEqual(["Previous page", "Page 1", "Page 3", "Page 4", "Page 5", "Page 6", "Page 7", "Page 100", "Next page"]);
    expect(within(nav).getByRole("link", { name: "Page 5" }).getAttribute("aria-current")).toBe("page");
    expect(within(nav).getByRole("link", { name: "Page 7" }).getAttribute("href")).toBe("/jobs?page=7");
    expect(within(nav).getByRole("link", { name: "Next page" }).getAttribute("href")).toBe("/jobs?page=6");
    expect(within(nav).getByRole("link", { name: "Previous page" }).getAttribute("href")).toBe("/jobs?page=4");
    expect(within(nav).getByRole("link", { name: "Page 3" }).className).toContain("min-w-11");
    expect(within(nav).getByRole("link", { name: "Page 3" }).className).toContain("max-gdesk:h-12");
    expect(nav.textContent).toContain("…");
  });

  it("omits Previous on the first page and Next on the last page, and renders nothing for a single page", () => {
    const first = render(<JobsResultsPagination pagination={jobsResultsPagination(1, 5000)} filters={filters} selectedId={null} onGo={vi.fn()} />);
    expect(screen.queryByRole("link", { name: "Previous page" })).toBeNull();
    expect(screen.getByRole("link", { name: "Next page" })).toBeTruthy();
    first.unmount();
    const last = render(<JobsResultsPagination pagination={jobsResultsPagination(100, 5000)} filters={filters} selectedId={null} onGo={vi.fn()} />);
    expect(screen.getByRole("link", { name: "Previous page" })).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Next page" })).toBeNull();
    last.unmount();
    const single = render(<JobsResultsPagination pagination={jobsResultsPagination(1, 10)} filters={filters} selectedId={null} onGo={vi.fn()} />);
    expect(single.container.textContent).toBe("");
  });

  it("keeps filters and the selected job in every page link", () => {
    render(<JobsResultsPagination pagination={jobsResultsPagination(1, 500)} filters={{ q: "Engineer", location: "London", industry: undefined }} selectedId={7} onGo={vi.fn()} />);
    expect(screen.getByRole("link", { name: "Page 2" }).getAttribute("href")).toBe("/jobs?q=Engineer&location=London&page=2&job=7");
  });

  it("renders buttons for a client-rendered pager and calls onGo with the page", () => {
    const onGo = vi.fn();
    render(<JobsResultsPagination pagination={jobsResultsPagination(1, 500)} filters={filters} selectedId={null} onGo={onGo} linkMode="buttons" />);
    const nav = screen.getByRole("navigation", { name: "Job results pages" });
    expect(within(nav).queryAllByRole("link")).toHaveLength(0);
    fireEvent.click(within(nav).getByRole("button", { name: "Next page" }));
    expect(onGo).toHaveBeenCalledWith(2);
    fireEvent.click(within(nav).getByRole("button", { name: "Page 3" }));
    expect(onGo).toHaveBeenCalledWith(3);
  });
});

describe("numbered /jobs pages", () => {
  it("loads /jobs?page=2 from the address at offset 50 and states the total", async () => {
    window.history.replaceState(null, "", "/jobs?q=Engineer&page=2");
    const jobs = Array.from({ length: 50 }, (_, i) => resultJob(i + 51));
    const fetchMock = routed(url => jsonResponse(url.includes("offset=50") ? resultPage({ jobs, total: 5000 }) : resultPage({ jobs: [resultJob(1)], total: 5000, nextOffset: 50 })));
    vi.stubGlobal("fetch", fetchMock); mount();
    await screen.findByRole("heading", { name: "Platform Engineer 51", level: 2 });
    expect(screen.getByText("5,000")).toBeTruthy();
    expect(screen.getByText(/jobs match this search/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Page 2" }).getAttribute("aria-current")).toBe("page");
    expect(screen.getByRole("link", { name: "Page 3" }).getAttribute("href")).toBe("/jobs?q=Engineer&page=3");
    // Only this page's 50 rows are fetched; the address is the page.
    const urls = fetchMock.mock.calls.map(([url]) => String(url));
    expect(urls).toContain("/api/jobs/results?q=Engineer&offset=50");
  });

  it("resets to page 1 when the sort changes", async () => {
    window.history.replaceState(null, "", "/jobs?page=3&sort=relevant");
    const fetchMock = routed(() => jsonResponse(resultPage({ jobs: [resultJob(1)], total: 5000 })));
    vi.stubGlobal("fetch", fetchMock); mount();
    await screen.findByRole("heading", { name: "Platform Engineer 1", level: 2 });
    fireEvent.change(screen.getByRole("combobox", { name: /^Sort/ }), { target: { value: "newest" } });
    await waitFor(() => expect(new URLSearchParams(window.location.search).has("page")).toBe(false));
    await waitFor(() => expect(fetchMock.mock.calls.some(([url]) => String(url).includes("offset=0"))).toBe(true));
  });

  it("resets to page 1 when a filter changes", async () => {
    window.history.replaceState(null, "", "/jobs?page=3");
    const fetchMock = routed(() => jsonResponse(resultPage({ jobs: [resultJob(1)], total: 5000 })));
    vi.stubGlobal("fetch", fetchMock); mount();
    await screen.findByRole("heading", { name: "Platform Engineer 1", level: 2 });
    fireEvent.change(screen.getByRole("combobox", { name: /^Work mode/ }), { target: { value: "remote" } });
    await waitFor(() => expect(new URLSearchParams(window.location.search).get("workMode")).toBe("remote"));
    expect(new URLSearchParams(window.location.search).has("page")).toBe(false);
  });

  it("shows the last page when the address asks for a page past the end", async () => {
    window.history.replaceState(null, "", "/jobs?page=99");
    const lastJobs = [resultJob(101), resultJob(102)];
    const fetchMock = routed(url => {
      const offset = new URL(url, "https://x.test").searchParams.get("offset");
      return jsonResponse(offset === "100" ? resultPage({ jobs: lastJobs, total: 120 }) : resultPage({ jobs: [], total: 120, nextOffset: null }));
    });
    vi.stubGlobal("fetch", fetchMock); mount();
    await waitFor(() => expect(new URLSearchParams(window.location.search).get("page")).toBe("3"));
    await screen.findByRole("heading", { name: "Platform Engineer 101", level: 2 });
    expect(screen.queryByText("No jobs match this search.")).toBeNull();
    expect(fetchMock.mock.calls.map(([url]) => String(url))).toContain("/api/jobs/results?offset=100");
  });

  it("keeps filters and browser Back/Forward across pages", async () => {
    window.history.replaceState(null, "", "/jobs?q=Engineer");
    const firstJobs = Array.from({ length: 50 }, (_, i) => resultJob(i + 1));
    const fetchMock = routed(url => jsonResponse(url.includes("offset=50") ? resultPage({ jobs: [resultJob(51)], total: 51 }) : resultPage({ jobs: firstJobs, total: 51, nextOffset: 50 })));
    vi.stubGlobal("fetch", fetchMock); mount();
    await screen.findByRole("heading", { name: "Platform Engineer 1", level: 2 });
    fireEvent.click(screen.getByRole("link", { name: "Next page" }));
    await screen.findByRole("heading", { name: "Platform Engineer 51", level: 2 });
    expect(new URLSearchParams(window.location.search).get("page")).toBe("2");
    expect(new URLSearchParams(window.location.search).get("q")).toBe("Engineer");
    window.history.back();
    await waitFor(() => expect(screen.getByRole("heading", { name: "Platform Engineer 1", level: 2 })).toBeTruthy());
    expect(new URLSearchParams(window.location.search).has("page")).toBe(false);
  });
});
