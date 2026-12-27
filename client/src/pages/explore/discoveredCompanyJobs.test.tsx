// @vitest-environment jsdom
// SEARCH-worldwide-company-jobs (D-423): picking a worldwide company on /explore lists its careers-board
// jobs, 50 at a time, with LinkedIn-style filters; the release and switch-off rollback are both exercised.
import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DISCOVERED_REQUEST_ENABLED, type CompanyDirectoryResponse } from "@shared/companies";
import { DISCOVERY_HANDOFF_KEY } from "./discoveryHandoff";
import type { DiscoveredJob, DiscoveredJobsResponse } from "@shared/discoveredJobs";
import type * as DiscoveredJobsModule from "@shared/discoveredJobs";

const { go, flags, events } = vi.hoisted(() => ({ go: vi.fn(), flags: { typeahead: true, jobs: undefined as boolean | undefined }, events: [] as string[] }));

vi.mock("@/_core/auth", () => ({
  useAuth: () => ({ isLoaded: true, isSignedIn: true, userId: "user-7", getToken: async () => "test-token" }),
  useUser: () => ({ user: { fullName: "Ada Byron", primaryEmailAddress: { emailAddress: "ada@example.com" }, emailAddresses: [] } }),
  SignInButton: ({ children }: { children?: React.ReactNode }) => <>{children}</>,
}));
vi.mock("@/hooks/useReferrerAccess", () => ({ useReferrerAccess: () => ({ status: "unverified" }) }));
vi.mock("wouter", () => ({
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
  useLocation: () => ["/explore", go],
  useSearch: () => "",
  useRoute: () => [false, {}],
}));
vi.mock("@/lib/clarity", async importOriginal => ({
  ...(await importOriginal<typeof import("@/lib/clarity")>()),
  trackClarityEvent: (name: string) => { events.push(name); },
}));
vi.mock("./useCompanySearch", async importOriginal => ({ ...(await importOriginal<typeof import("./useCompanySearch")>()), get COMPANY_TYPEAHEAD_ENABLED() { return flags.typeahead; } }));
vi.mock("@shared/discoveredJobs", async importOriginal => {
  const original = await importOriginal<typeof DiscoveredJobsModule>();
  return { ...original, get DISCOVERED_JOBS_ENABLED() { return flags.jobs ?? original.DISCOVERED_JOBS_ENABLED; } };
});

import Explore from "../Explore";
import { DiscoveredCompanyJobs } from "./DiscoveredCompanyJobs";

const zalando = { name: "Zalando", domain: "zalando.de" };
const job = (n: number, over: Partial<DiscoveredJob> = {}): DiscoveredJob => ({
  id: `greenhouse:${n}`, title: `Software Engineer ${n}`, locations: ["Berlin"], workMode: "hybrid", department: "Tech", level: 5,
  jobFunction: "Engineering", applyUrl: `https://job-boards.greenhouse.io/zalando/jobs/${n}`, publishedAt: "2026-11-25T10:00:00.000Z", ...over,
});
const listed = (jobs: DiscoveredJob[], over: Partial<DiscoveredJobsResponse> = {}): DiscoveredJobsResponse => ({
  state: "listed", company: zalando, source: { provider: "greenhouse", boardUrl: "https://job-boards.greenhouse.io/zalando" },
  jobs, offset: 0, nextOffset: null, matched: jobs.length, total: jobs.length,
  facets: { locations: { Berlin: 2, Dublin: 1 }, workModes: { hybrid: 2, remote: 1 }, levels: { "3": 1, "5": 2 }, functions: { Engineering: 2, Data: 1 } },
  checkedAt: "2026-11-30T12:00:00.000Z", ...over,
});
const empty = (state: "none" | "degraded"): DiscoveredJobsResponse => ({ ...listed([]), state, source: null, facets: { locations: {}, workModes: {}, levels: {}, functions: {} } });
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

/** Stubs fetch: the jobs route answers from `jobs(url)`; /explore's own reads answer as the live routes do. */
function stub(jobs: (url: URL) => Response | Promise<Response>, search?: (q: string) => unknown) {
  const DIRECTORY: CompanyDirectoryResponse = { companies: [], openCount: 0 };
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const path = String(input);
    const url = new URL(path, "https://skipwait.me");
    if (url.pathname === "/api/discovered-companies/jobs") return jobs(url);
    if (path === "/api/companies") return json(200, DIRECTORY);
    if (url.pathname === "/api/search") return json(200, search ? search(url.searchParams.get("q") ?? "") : { kind: "company-name", query: url.searchParams.get("q"), companies: [], discovered: [{ ...zalando, source: "wikidata" }], discoveryState: "ok", jobLink: null, jobs: [], catalogState: "ok" });
    if (path.startsWith("/api/credits/summary")) return json(200, { summary: { totalAvailable: 3 } });
    return json(404, {});
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}
const jobCalls = (fetchMock: ReturnType<typeof stub>) => fetchMock.mock.calls.map(call => new URL(String(call[0]), "https://skipwait.me")).filter(url => url.pathname === "/api/discovered-companies/jobs");
const wrap = (node: React.ReactNode) => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{node}</QueryClientProvider>);

beforeEach(() => {
  // SHELL-by-state (27 Dec 2026): /explore keeps its uncommitted query in the tab's shell draft across a remount,
  // which is the behaviour the page wants; each case here starts without one.
  sessionStorage.clear();
  flags.typeahead = true;
  flags.jobs = undefined;
  events.length = 0;
  go.mockReset();
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: true, media: query, addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {}, onchange: null, dispatchEvent: () => false }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.useRealTimers(); });

describe("DiscoveredCompanyJobs", () => {
  it("lists every job with its title linking to the original posting, honest presence label and the board it came from", async () => {
    stub(() => json(200, listed([job(1), job(2, { title: "Data Analyst", workMode: "remote", level: 3, locations: [] }), job(3, { title: "Remote Designer", workMode: "remote", locations: ["Remote"] })])));
    wrap(<DiscoveredCompanyJobs company={zalando} />);
    const list = await screen.findByRole("list", { name: "Jobs at Zalando" });
    expect(within(list).getAllByRole("listitem")).toHaveLength(3);
    expect(list.textContent).toContain("Berlin · Hybrid · Senior · Tech");
    expect(list.textContent).toContain("Location not stated · Remote · Early mid-level");
    expect(list.textContent).not.toContain("Remote · Remote");
    expect(within(list).getAllByText(/Request now · goes to .+ employees as they join/)).toHaveLength(3);
    const posting = within(list).getByRole("link", { name: "Data Analyst" });
    expect(document.getElementById(posting.getAttribute("aria-describedby") ?? "")?.textContent).toBe("Original posting at Zalando, opens in a new tab");
    expect(posting.getAttribute("href")).toBe("https://job-boards.greenhouse.io/zalando/jobs/2");
    expect(posting.getAttribute("target")).toBe("_blank");
    expect(posting.getAttribute("rel")).toBe("noopener noreferrer");
    // Owner, Dec 17 2026 (#3031): one action per job; the per-job careers-site link is gone.
    expect(within(list).queryByRole("link", { name: /careers site/ })).toBeNull();
    expect(screen.getByTestId("discovered-jobs-count").textContent).toBe("Showing 3 of 3 jobs");
    expect(screen.getByText(/open jobs on Zalando’s public Greenhouse careers board/)).toBeTruthy();
    expect(screen.getByRole("link", { name: /Open the careers board/ }).getAttribute("href")).toBe("https://job-boards.greenhouse.io/zalando");
    expect(screen.queryByRole("button", { name: "Load more jobs" })).toBeNull();
    await waitFor(() => expect(events).toContain("journey_discovered_jobs_viewed"));
  });

  it.each([['workable', 'Workable'], ['personio', 'Personio'], ['bamboohr', 'BambooHR'], ['rippling', 'Rippling'], ['teamtailor', 'Teamtailor'], ['recruitee', 'Recruitee'], ['schema', 'structured-data']] as const)("names the %s source in the existing jobs flow", async (provider, label) => {
    stub(() => json(200, listed([job(1)], { source: { provider, boardUrl: 'https://zalando.de/careers' } })));
    wrap(<DiscoveredCompanyJobs company={zalando} />);
    await screen.findByText(new RegExp(`public ${label} careers board`));
    expect(screen.getByRole('link', { name: /Open the careers board/ }).getAttribute('href')).toBe('https://zalando.de/careers');
  });

  it("D-439: each job starts a waiting request for the company with its link filled in", async () => {
    stub(() => json(200, listed([job(1), job(2, { title: "Data Analyst" })])));
    wrap(<DiscoveredCompanyJobs company={zalando} />);
    const list = await screen.findByRole("list", { name: "Jobs at Zalando" });
    expect(within(list).getAllByText("Request now · goes to Zalando employees as they join")).toHaveLength(2);
    const asks = within(list).queryAllByRole("button", { name: "Ask for a referral" });
    if (!DISCOVERED_REQUEST_ENABLED) { expect(asks).toHaveLength(0); return; }
    fireEvent.click(asks[1]);
    const saved = JSON.parse(window.sessionStorage.getItem("skipwait-ask-prefill") ?? "null");
    expect(saved).toMatchObject({ companySlug: null, targetRoleUrl: "https://job-boards.greenhouse.io/zalando/jobs/2", note: "", discoveredCompany: zalando });
    expect(go).toHaveBeenCalledWith("/ask");
    expect(events).toContain("journey_job_picked");
  });

  it("loads every page with Load more jobs", async () => {
    const page1 = Array.from({ length: 50 }, (_, i) => job(i + 1));
    const fetchMock = stub(url => json(200, url.searchParams.get("offset") === "50"
      ? listed([job(51)], { offset: 50, matched: 51, total: 51 })
      : listed(page1, { nextOffset: 50, matched: 51, total: 51 })));
    wrap(<DiscoveredCompanyJobs company={zalando} />);
    fireEvent.click(await screen.findByRole("button", { name: "Load more jobs" }));
    await screen.findByText("Software Engineer 51");
    expect(screen.getByTestId("discovered-jobs-count").textContent).toBe("Showing 51 of 51 jobs");
    expect(screen.queryByRole("button", { name: "Load more jobs" })).toBeNull();
    expect(jobCalls(fetchMock).map(url => url.searchParams.get("offset"))).toEqual([null, "50"]);
  });

  it("sends each LinkedIn-style filter to the server, with counts in the menus, and clears them", async () => {
    const fetchMock = stub(url => json(200, url.searchParams.get("location") === "Dublin" ? listed([job(7, { title: "Data Analyst", locations: ["Dublin"] })], { matched: 1, total: 3 }) : listed([job(1), job(2)], { total: 3, matched: 2 })));
    wrap(<DiscoveredCompanyJobs company={zalando} />);
    await screen.findByText("Software Engineer 1");
    const location = screen.getByLabelText("Location") as HTMLSelectElement;
    expect(Array.from(location.options).map(option => option.text)).toEqual(["All locations", "Berlin (2)", "Dublin (1)"]);
    expect(Array.from((screen.getByLabelText("Experience level") as HTMLSelectElement).options).map(option => option.text)).toEqual(["All levels", "Early mid-level (1)", "Senior (2)"]);
    expect(Array.from((screen.getByLabelText("On-site or remote") as HTMLSelectElement).options).map(option => option.text)).toEqual(["Any", "Hybrid (2)", "Remote (1)"]);
    expect(Array.from((screen.getByLabelText("Date posted") as HTMLSelectElement).options).map(option => option.text)).toEqual(["Any time", "Past 24 hours", "Past week", "Past month"]);
    fireEvent.change(location, { target: { value: "Dublin" } });
    await screen.findByText("Data Analyst");
    expect(screen.getByTestId("discovered-jobs-count").textContent).toBe("Showing 1 of 1 matching jobs");
    fireEvent.change(screen.getByLabelText("Date posted"), { target: { value: "week" } });
    fireEvent.change(screen.getByLabelText("Job function"), { target: { value: "Data" } });
    await waitFor(() => {
      const last = jobCalls(fetchMock).at(-1);
      expect(last?.searchParams.get("posted")).toBe("week");
      expect(last?.searchParams.get("function")).toBe("Data");
      expect(last?.searchParams.get("location")).toBe("Dublin");
    });
    fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
    // Back to the unfiltered list (served from the first read, so no new request is needed).
    await screen.findByText("Software Engineer 1");
    expect(screen.getByTestId("discovered-jobs-count").textContent).toBe("Showing 2 of 2 jobs");
    expect((screen.getByLabelText("Location") as HTMLSelectElement).value).toBe("");
    expect(screen.queryByRole("button", { name: "Clear filters" })).toBeNull();
    expect(events).toContain("journey_discovered_jobs_filtered");
  });

  it("searches the company's jobs by keyword after a short pause", async () => {
    const fetchMock = stub(() => json(200, listed([job(1)])));
    wrap(<DiscoveredCompanyJobs company={zalando} />);
    const box = await screen.findByRole("searchbox", { name: "Search jobs at Zalando" });
    fireEvent.change(box, { target: { value: "data" } });
    await waitFor(() => expect(jobCalls(fetchMock).at(-1)?.searchParams.get("q")).toBe("data"));
  });

  it("says plainly when no board is the company's, and links its own site", async () => {
    stub(() => json(200, empty("none")));
    wrap(<DiscoveredCompanyJobs company={zalando} />);
    expect(await screen.findByText("No listed jobs we can read yet for Zalando. Its jobs may be on its own careers site.")).toBeTruthy();
    expect(screen.getByRole("link", { name: /Visit zalando.de/ }).getAttribute("href")).toBe("https://zalando.de");
    expect(screen.queryByLabelText("Location")).toBeNull();
  });

  it("while the boards could not be checked, the company's site and the referral request stay beside the retry (D-500)", async () => {
    stub(() => json(200, empty("degraded")));
    wrap(<DiscoveredCompanyJobs company={zalando} />);
    expect(await screen.findByText(/couldn’t reach Zalando’s careers board just now/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
    expect(screen.getByRole("link", { name: /Visit zalando.de/ }).getAttribute("href")).toBe("https://zalando.de");
    fireEvent.click(screen.getByRole("button", { name: "Request a referral at Zalando" }));
    // The picked company travels with the seeker to the request page.
    expect(JSON.parse(window.localStorage.getItem(DISCOVERY_HANDOFF_KEY) ?? "{}")).toMatchObject(zalando);
    expect(go).toHaveBeenCalledWith("/ask");
  });

  it("a board with jobs shows its jobs, never the no-jobs next steps", async () => {
    stub(() => json(200, listed([job(1)])));
    wrap(<DiscoveredCompanyJobs company={zalando} />);
    await screen.findByText("Software Engineer 1");
    expect(screen.queryByRole("button", { name: "Request a referral at Zalando" })).toBeNull();
    expect(screen.queryByRole("link", { name: /Visit zalando.de/ })).toBeNull();
  });

  it("never reads a failed board as none: degraded and errors offer a retry", async () => {
    let answer: Response = json(200, empty("degraded"));
    const fetchMock = stub(() => answer);
    wrap(<DiscoveredCompanyJobs company={zalando} />);
    expect(await screen.findByText(/couldn’t reach Zalando’s careers board just now/)).toBeTruthy();
    answer = json(500, { error: "We could not load jobs right now" });
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("We couldn’t load Zalando’s jobs.")).toBeTruthy();
    answer = json(200, listed([job(1)]));
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await screen.findByText("Software Engineer 1");
    expect(jobCalls(fetchMock)).toHaveLength(3);
  });

  it("says when the board lists nothing, and when filters match nothing", async () => {
    stub(url => json(200, url.searchParams.get("workMode") ? listed([], { total: 2, matched: 0 }) : listed([job(1), job(2)])));
    wrap(<DiscoveredCompanyJobs company={zalando} />);
    await screen.findByText("Software Engineer 1");
    fireEvent.change(screen.getByLabelText("On-site or remote"), { target: { value: "remote" } });
    expect(await screen.findByText("No jobs match these filters.")).toBeTruthy();
    expect(screen.getAllByRole("button", { name: "Clear filters" })).toHaveLength(1);
    cleanup();
    stub(() => json(200, listed([], { facets: { locations: {}, workModes: {}, levels: {}, functions: {} } })));
    wrap(<DiscoveredCompanyJobs company={zalando} />);
    expect(await screen.findByText("Zalando’s careers board lists no open jobs right now.")).toBeTruthy();
  });

  it("keeps the current snapshot while pending, then replaces it with the full paginated board and server filters", async () => {
    const pending = Promise.withResolvers<Response>();
    const firstPage = Array.from({ length: 50 }, (_, index) => job(index + 1));
    const fetchMock = stub(url => url.searchParams.get("offset") === "50"
      ? json(200, listed([job(51)], { offset: 50, total: 51, matched: 51 }))
      : pending.promise);
    wrap(<DiscoveredCompanyJobs company={zalando} embedded initialContent={<a href="https://zalando.de/jobs/snapshot">Current snapshot role</a>} />);
    expect(screen.getByRole("link", { name: "Current snapshot role" }).getAttribute("href")).toBe("https://zalando.de/jobs/snapshot");
    await act(async () => { pending.resolve(json(200, listed(firstPage, { nextOffset: 50, total: 51, matched: 51 }))); });
    fireEvent.click(await screen.findByRole("button", { name: "Load more jobs" }));
    await screen.findByText("Software Engineer 51");
    expect(screen.queryByRole("link", { name: "Current snapshot role" })).toBeNull();
    expect(screen.queryByRole("heading", { name: "Jobs at Zalando" })).toBeNull();
    expect(screen.queryByText(/Request now · goes to Zalando employees as they join/)).toBeNull();
    expect(screen.getByLabelText("Date posted")).toBeTruthy();
    expect(screen.getByLabelText("On-site or remote")).toBeTruthy();
    expect(screen.getByTestId("discovered-jobs-count").textContent).toBe("Showing 51 of 51 jobs");
    expect(jobCalls(fetchMock).map(url => url.searchParams.get("offset"))).toEqual([null, "50"]);
  });

  it.each(["degraded", "error"] as const)("shows the refresh failure with current snapshot content for %s, then accepts a healthy empty result", async state => {
    let answer = state === "degraded" ? json(200, empty("degraded")) : json(503, {});
    stub(() => answer);
    wrap(<DiscoveredCompanyJobs company={zalando} embedded initialContent={<a href="https://zalando.de/jobs/snapshot">Current snapshot role</a>} />);
    await screen.findByText(/couldn’t refresh Zalando’s/);
    expect(screen.getByRole("link", { name: "Current snapshot role" })).toBeTruthy();
    expect(screen.queryByText(/lists no open jobs|No listed jobs we can read/)).toBeNull();
    answer = json(200, listed([], { facets: { locations: {}, workModes: {}, levels: {}, functions: {} } }));
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await screen.findByText("Zalando’s careers board lists no open jobs right now.");
    expect(screen.queryByRole("link", { name: "Current snapshot role" })).toBeNull();
  });

  it("does not preserve initial jobs when the ordinary lookup successfully finds no readable board", async () => {
    stub(() => json(200, empty("none")));
    wrap(<DiscoveredCompanyJobs company={zalando} embedded initialContent={<a href="https://zalando.de/jobs/snapshot">Current snapshot role</a>} />);
    await screen.findByText("No listed jobs we can read yet for Zalando. Its jobs may be on its own careers site.");
    expect(screen.queryByRole("link", { name: "Current snapshot role" })).toBeNull();
  });

  it("does not navigate away from an embedded role when session storage refuses its exact handoff", async () => {
    stub(() => json(200, listed([job(1)])));
    wrap(<DiscoveredCompanyJobs company={zalando} embedded />);
    const request = await screen.findByRole("button", { name: "Request a referral for Software Engineer 1" });
    const storage = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("Storage blocked"); });
    try {
      fireEvent.click(request);
      expect(go).not.toHaveBeenCalled();
      expect(screen.getByRole("alert").textContent).toContain("Nothing was sent");
    } finally { storage.mockRestore(); }
  });
});

describe("/explore with a worldwide company picked", () => {
  async function pickZalando() {
    render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><Explore /></QueryClientProvider>);
    fireEvent.change(screen.getByRole("combobox", { name: "Job title, company or job link" }), { target: { value: "zalando" } });
    fireEvent.mouseDown(await screen.findByTestId("company-discovery-option"));
    return screen.findByTestId("company-discovery-confirm");
  }

  it("switch off: the page is unchanged and no jobs are read", async () => {
    flags.jobs = false;
    const fetchMock = stub(() => json(200, listed([job(1)])));
    await pickZalando();
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 50)); });
    expect(screen.queryByTestId("discovered-company-jobs")).toBeNull();
    expect(jobCalls(fetchMock)).toHaveLength(0);
  });

  it("released default: picking the company lists its jobs; going back to results hides them", async () => {
    const fetchMock = stub(() => json(200, listed([job(1)])));
    const card = await pickZalando();
    const section = await screen.findByTestId("discovered-company-jobs");
    expect(within(section).getByRole("heading", { name: "Jobs at Zalando" })).toBeTruthy();
    await within(section).findByText("Software Engineer 1");
    expect(jobCalls(fetchMock)[0].searchParams.get("domain")).toBe("zalando.de");
    // The released request action keeps the exact company and never falls through to another company's job.
    expect(DISCOVERED_REQUEST_ENABLED).toBe(true);
    const commit = within(card).getByRole("link", { name: "Request a referral" });
    expect(commit.getAttribute("href")).toBe("/ask");
    expect(screen.queryByRole("button", { name: /^Find/ })).toBeNull();
    expect(screen.queryByRole("button", { name: "Search" })).toBeNull();
    fireEvent.click(commit);
    expect(JSON.parse(localStorage.getItem(DISCOVERY_HANDOFF_KEY) ?? "null")).toEqual({ ...zalando, at: expect.any(Number) });
    fireEvent.click(within(card).getByRole("button", { name: "Back to results" }));
    await waitFor(() => expect(screen.queryByTestId("discovered-company-jobs")).toBeNull());
  });
});

describe("/explore commit when the search names a company (SEARCH-company-first-jobs, D-426)", () => {
  it("searching google never offers or opens another company's job that only mentions Google", async () => {
    stub(() => json(404, {}), q => ({
      kind: "company-name", query: q, companies: [], discovered: [{ name: "Google", domain: "google.com", source: "wikidata" }], discoveryState: "ok", jobLink: null,
      jobs: [{ id: 1891, companySlug: "openai", companyName: "OpenAI", title: "Partner Applied AI Engineer, Google Cloud", locations: ["San Francisco"], applyUrl: "https://jobs.ashbyhq.com/openai/1", publishedAt: "2026-11-11T19:28:01.000Z", level: 9, referrerPresence: "none" }],
      catalogState: "ok",
    }));
    render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><Explore /></QueryClientProvider>);
    fireEvent.change(screen.getByRole("combobox", { name: "Job title, company or job link" }), { target: { value: "google" } });
    await screen.findByRole("list", { name: "Other jobs that mention “google”" });
    expect(screen.queryByRole("button", { name: "Find a job" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Search" }));
    expect(go).not.toHaveBeenCalledWith(expect.stringContaining("openai"), expect.anything());
    expect(go.mock.calls.map(call => String(call[0]))).not.toContain("/explore?company=openai");
  });
});
