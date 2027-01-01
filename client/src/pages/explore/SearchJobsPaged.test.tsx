// @vitest-environment jsdom
// D-720 (D-612 / D-639): the /explore search pager keeps its 1-based page in the address, like /jobs:
// reload and Back restore the page, clicking Page 2 / Next pushes page=<n>, an out-of-range page
// clamps to the last page with the address replaced, and changing query or location drops the page.
import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { jsonResponse, resultJob, resultPage } from "@/pages/jobs/jobsResults.fixtures";
import { buildJobsResultsSearch, readJobsResultsUrl } from "@shared/jobsResults";
import { SearchJobsPaged } from "./SearchJobsPaged";

vi.mock("wouter", () => ({
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
  useLocation: () => ["/explore", vi.fn()],
  useSearch: () => window.location.search,
  useRoute: () => [true, { slug: "" }],
}));

const inputUrl = "dev&location=India";
const offsetOf = (input: string) => Number(new URL(input, "http://localhost").searchParams.get("offset") ?? "0");
const pageJobs = (offset: number, count = 50) => Array.from({ length: count }, (_, index) => resultJob(offset + index + 1));

function stubJobs(byOffset: (offset: number) => object = offset => resultPage({ jobs: pageJobs(offset), total: 120, nextOffset: null })) {
  const fetchMock = vi.fn(async (input: string) => {
    const target = String(input);
    if (target.startsWith("/api/jobs/results?")) return jsonResponse(byOffset(offsetOf(target)));
    if (target.startsWith("/api/wall/job-markers?")) return jsonResponse({ markers: [] });
    return jsonResponse({}, 404);
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

const callsTo = (fetchMock: ReturnType<typeof vi.fn>) => fetchMock.mock.calls.map(([url]) => String(url));
const ui = (client: QueryClient, props: { query?: string; location?: string; workMode?: "hybrid" | "onsite"; onOpen?: (slug: string, url: string) => void } = {}) => (
  <QueryClientProvider client={client}>
    <SearchJobsPaged query={props.query ?? "dev"} location={props.location ?? "India"} workMode={props.workMode} onOpenJobLink={props.onOpen ?? vi.fn()} />
  </QueryClientProvider>
);

beforeEach(() => {
  window.history.replaceState({}, "", `/explore?q=${inputUrl}`);
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: true, media: query, addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {}, onchange: null, dispatchEvent: () => false }));
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); window.history.replaceState({}, "", "/"); });

describe("SEARCH-work-mode-phrases (D-811): the paged read keeps the work mode", () => {
  it("passes workMode to the /api/jobs/results read and keeps it on page 2", async () => {
    const fetchMock = stubJobs();
    render(ui(new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } }), { query: "engineer", location: "", workMode: "hybrid" }));
    const nav = await screen.findByRole("navigation", { name: "Job results pages" });
    expect(callsTo(fetchMock)).toContain("/api/jobs/results?q=engineer&explore=1&workMode=hybrid&sort=relevant&offset=0");
    fireEvent.click(within(nav).getByRole("button", { name: "Page 2" }));
    await waitFor(() => expect(callsTo(fetchMock)).toContain("/api/jobs/results?q=engineer&explore=1&workMode=hybrid&sort=relevant&offset=50"));
  });
});

describe("SearchJobsPaged address page (D-720)", () => {
  it("starts on the page from the address and requests its 50-role offset", async () => {
    window.history.replaceState({}, "", "/explore?q=dev&location=India&page=2");
    const fetchMock = stubJobs();
    render(ui(new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })));
    const nav = await screen.findByRole("navigation", { name: "Job results pages" });
    expect(within(nav).getByRole("button", { name: "Page 2" }).getAttribute("aria-current")).toBe("page");
    expect(callsTo(fetchMock)).toContain("/api/jobs/results?q=dev&explore=1&sort=relevant&loc=India&offset=50");
  });

  it("pushes page=2 and page=3 to the address when Page 2 or Next is used", async () => {
    const fetchMock = stubJobs();
    render(ui(new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })));
    const nav = await screen.findByRole("navigation", { name: "Job results pages" });
    fireEvent.click(within(nav).getByRole("button", { name: "Page 2" }));
    await waitFor(() => expect(new URLSearchParams(window.location.search).get("page")).toBe("2"));
    expect(window.location.pathname).toBe("/explore");
    await waitFor(() => expect(within(screen.getByRole("navigation", { name: "Job results pages" })).getByRole("button", { name: "Page 2" }).getAttribute("aria-current")).toBe("page"));
    expect(callsTo(fetchMock)).toContain("/api/jobs/results?q=dev&explore=1&sort=relevant&loc=India&offset=50");
    fireEvent.click(within(screen.getByRole("navigation", { name: "Job results pages" })).getByRole("button", { name: "Next page" }));
    await waitFor(() => expect(new URLSearchParams(window.location.search).get("page")).toBe("3"));
    expect(callsTo(fetchMock)).toContain("/api/jobs/results?q=dev&explore=1&sort=relevant&loc=India&offset=100");
  });

  it("restores the page on Back", async () => {
    const fetchMock = stubJobs();
    render(ui(new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })));
    const nav = await screen.findByRole("navigation", { name: "Job results pages" });
    fireEvent.click(within(nav).getByRole("button", { name: "Page 2" }));
    await waitFor(() => expect(new URLSearchParams(window.location.search).get("page")).toBe("2"));
    act(() => { window.history.back(); });
    await waitFor(() => expect(new URLSearchParams(window.location.search).get("page")).toBeNull());
    await waitFor(() => expect(within(screen.getByRole("navigation", { name: "Job results pages" })).getByRole("button", { name: "Page 1" }).getAttribute("aria-current")).toBe("page"));
    expect(callsTo(fetchMock)).toContain("/api/jobs/results?q=dev&explore=1&sort=relevant&loc=India&offset=0");
  });

  it("keeps the page on reload (a fresh mount reads the address)", async () => {
    window.history.replaceState({}, "", "/explore?q=dev&location=India&page=2");
    const fetchMock = stubJobs();
    const first = render(ui(new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })));
    await screen.findByRole("navigation", { name: "Job results pages" });
    first.unmount();
    render(ui(new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })));
    const nav = await screen.findByRole("navigation", { name: "Job results pages" });
    await waitFor(() => expect(within(nav).getByRole("button", { name: "Page 2" }).getAttribute("aria-current")).toBe("page"));
    expect(callsTo(fetchMock)).toContain("/api/jobs/results?q=dev&explore=1&sort=relevant&loc=India&offset=50");
  });

  it("clamps a page past the end to the last page and replaces the address", async () => {
    window.history.replaceState({}, "", "/explore?q=dev&location=India&page=99");
    const fetchMock = stubJobs(offset => offset === 4900
      ? resultPage({ jobs: [], total: 120, nextOffset: null })
      : resultPage({ jobs: pageJobs(offset), total: 120, nextOffset: null }));
    render(ui(new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })));
    await waitFor(() => expect(new URLSearchParams(window.location.search).get("page")).toBe("3"));
    const nav = await screen.findByRole("navigation", { name: "Job results pages" });
    expect(within(nav).getByRole("button", { name: "Page 3" }).getAttribute("aria-current")).toBe("page");
    expect(callsTo(fetchMock)).toContain("/api/jobs/results?q=dev&explore=1&sort=relevant&loc=India&offset=4900");
    expect(callsTo(fetchMock)).toContain("/api/jobs/results?q=dev&explore=1&sort=relevant&loc=India&offset=100");
  });

  it.each([
    { label: "query", query: "engineer", location: "India", expected: "/api/jobs/results?q=engineer&explore=1&sort=relevant&loc=India&offset=0" },
    { label: "location", query: "dev", location: "London", expected: "/api/jobs/results?q=dev&explore=1&sort=relevant&loc=London&offset=0" },
  ])("drops the page and returns to page 1 when the $label changes", async ({ query, location, expected }) => {
    window.history.replaceState({}, "", "/explore?q=dev&location=India&page=2");
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
    const fetchMock = stubJobs();
    const view = render(ui(client, { query: "dev", location: "India" }));
    const nav = await screen.findByRole("navigation", { name: "Job results pages" });
    expect(within(nav).getByRole("button", { name: "Page 2" }).getAttribute("aria-current")).toBe("page");
    view.rerender(ui(client, { query, location }));
    await waitFor(() => expect(new URLSearchParams(window.location.search).has("page")).toBe(false));
    await waitFor(() => expect(callsTo(fetchMock)).toContain(expected));
    expect(within(screen.getByRole("navigation", { name: "Job results pages" })).getByRole("button", { name: "Page 1" }).getAttribute("aria-current")).toBe("page");
  });
});

describe("SearchJobsPaged location split and truthful count (D-441, D-728)", () => {
  it("keeps the other locations without declaring the city empty from a zero count alone", async () => {
    const jobs = Array.from({ length: 36 }, (_, index) => resultJob(index + 1, { locations: ["McGregor, TX"], locationMatch: false }));
    stubJobs(() => resultPage({ jobs, total: 36, locationTotal: 0, nextOffset: null }));
    render(ui(new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } }), { query: "welder", location: "India" }));
    expect(await screen.findByRole("list", { name: "Matching jobs in other locations" })).toBeTruthy();
    expect(screen.queryByText(/^No .*jobs in /)).toBeNull();
    expect(screen.queryByRole("list", { name: "Matching jobs in India" })).toBeNull();
  });

  it("says the in-location jobs are not on this page when locationTotal is positive but the page has none", async () => {
    const jobs = Array.from({ length: 50 }, (_, index) => resultJob(index + 1, { locations: ["London"], locationMatch: false }));
    stubJobs(() => resultPage({ jobs, total: 11565, locationTotal: 507, nextOffset: null }));
    window.history.replaceState({}, "", "/explore?q=dev&location=India&page=12");
    render(ui(new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } }), { query: "dev", location: "India" }));
    const notice = await screen.findByTestId("universal-search-no-location-jobs");
    expect(notice.textContent).toBe("No more jobs in India on this page. Here are jobs in other locations.");
    expect(notice.textContent).not.toContain("No matching jobs in India right now");
    const count = screen.getAllByRole("status").map(node => node.textContent?.replace(/\s+/g, " ").trim()).find(text => text?.includes("across all locations"));
    expect(count).toBe("507 in India · 11,565 across all locations");
    expect(screen.getByRole("list", { name: "Matching jobs in other locations" })).toBeTruthy();
    expect(screen.queryByRole("list", { name: "Matching jobs in India" })).toBeNull();
  });

  it("shows the location count beside the worldwide count and splits the page", async () => {
    const jobs = [
      resultJob(1, { locations: ["Bengaluru"], locationMatch: true }),
      resultJob(2, { locations: ["London"], locationMatch: false }),
    ];
    stubJobs(() => resultPage({ jobs, total: 11565, locationTotal: 505, nextOffset: null }));
    render(ui(new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } }), { query: "dev", location: "India" }));
    await screen.findByRole("list", { name: "Matching jobs in India" });
    const count = screen.getAllByRole("status").map(node => node.textContent?.replace(/\s+/g, " ").trim()).find(text => text?.includes("across all locations"));
    expect(count).toBe("505 in India · 11,565 across all locations");
    expect(within(screen.getByRole("list", { name: "Matching jobs in India" })).getByText("Platform Engineer 1")).toBeTruthy();
    expect(within(screen.getByRole("list", { name: "Matching jobs in other locations" })).getByText("Platform Engineer 2")).toBeTruthy();
  });

  it("D-759: requests the split words and place and shows the real count", async () => {
    const jobs = Array.from({ length: 50 }, (_, index) => resultJob(index + 1, { locations: ["Bengaluru"], locationMatch: true }));
    const fetchMock = stubJobs(() => resultPage({ jobs, total: 11706, locationTotal: 334, nextOffset: 50 }));
    render(ui(new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } }), { query: "Engineer", location: "Bengaluru" }));
    await screen.findByRole("list", { name: "Matching jobs in Bengaluru" });
    expect(callsTo(fetchMock)).toContain("/api/jobs/results?q=Engineer&explore=1&sort=relevant&loc=Bengaluru&offset=0");
    const count = screen.getAllByRole("status").map(node => node.textContent?.replace(/\s+/g, " ").trim()).find(text => text?.includes("across all locations"));
    expect(count).toBe("334 in Bengaluru · 11,706 across all locations");
  });

  it("without a location keeps the single list and the worldwide count", async () => {
    stubJobs(() => resultPage({ jobs: [resultJob(1)], total: 120, nextOffset: null }));
    render(ui(new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } }), { query: "dev", location: "" }));
    expect(await screen.findByRole("list", { name: "Matching jobs" })).toBeTruthy();
    expect(screen.getByText(/120/)).toBeTruthy();
    expect(screen.queryByRole("list", { name: /in other locations/ })).toBeNull();
  });

  it("keeps the single list when an older API omits locationTotal", async () => {
    stubJobs(() => resultPage({ jobs: [resultJob(1, { locations: ["London"] })], total: 120, nextOffset: null }));
    render(ui(new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } }), { query: "dev", location: "India" }));
    expect(await screen.findByRole("list", { name: "Matching jobs" })).toBeTruthy();
    expect(screen.queryByTestId("universal-search-no-location-jobs")).toBeNull();
  });
});

describe("SEARCH-career-stage-level-query (D-892): the paged read keeps the level", () => {
  it("passes level to the /api/jobs/results read and keeps it on page 2", async () => {
    const fetchMock = stubJobs();
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })}>
        <SearchJobsPaged query="engineer" location="" level={2} onOpenJobLink={vi.fn()} />
      </QueryClientProvider>,
    );
    const nav = await screen.findByRole("navigation", { name: "Job results pages" });
    expect(callsTo(fetchMock)).toContain("/api/jobs/results?q=engineer&explore=1&level=2&sort=relevant&offset=0");
    fireEvent.click(within(nav).getByRole("button", { name: "Page 2" }));
    await waitFor(() => expect(callsTo(fetchMock)).toContain("/api/jobs/results?q=engineer&explore=1&level=2&sort=relevant&offset=50"));
  });
});

describe("ANALYTICS-search-executed-route: the Explore paged read is marked as the same search", () => {
  it("sends explore=1 on every Explore paged read and never puts it in a /jobs read", async () => {
    const fetchMock = stubJobs();
    render(ui(new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })));
    const nav = await screen.findByRole("navigation", { name: "Job results pages" });
    expect(callsTo(fetchMock)).toContain("/api/jobs/results?q=dev&explore=1&sort=relevant&loc=India&offset=0");
    fireEvent.click(within(nav).getByRole("button", { name: "Page 2" }));
    await waitFor(() => expect(callsTo(fetchMock)).toContain("/api/jobs/results?q=dev&explore=1&sort=relevant&loc=India&offset=50"));
    expect(buildJobsResultsSearch({ q: "dev", location: undefined, industry: undefined })).not.toContain("explore");
    expect(readJobsResultsUrl("?q=dev&explore=1").filters).not.toHaveProperty("explore");
    expect(buildJobsResultsSearch(readJobsResultsUrl("?q=dev&explore=1").filters)).not.toContain("explore");
  });
});
