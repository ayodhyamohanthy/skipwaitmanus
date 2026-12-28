// @vitest-environment jsdom
// JOBS-page-seed (23 Dec 2026): the worker fetches page 1 to server-render it; the document carries that
// answer and the app paints it instead of fetching the same page again. A key that answers a different
// request is never used (D-514: a country default or a typed place must still fetch its own list).
import React from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider, onlineManager } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resultJob, resultPage } from "./jobsResults.fixtures";
import JobsResultsPage, { jobsPageRequestKey } from "./JobsResultsPage";

vi.mock("wouter", async importOriginal => ({ ...(await importOriginal<typeof import("wouter")>()), useLocation: () => ["/jobs", vi.fn()] }));
const state = vi.hoisted(() => ({ signedIn: false, betsImported: false }));
vi.mock("@/_core/auth", () => ({ useAuth: () => ({ isLoaded: true, isSignedIn: state.signedIn, openSignIn: vi.fn() }), useUser: () => ({ user: null }) }));
vi.mock("@/components/home/BestBets", () => {
  state.betsImported = true;
  return { default: () => <section aria-label="Your best bets" /> };
});
vi.mock("@/hooks/useReferrerAccess", () => ({ useReferrerAccess: () => ({ status: "signed-out" }) }));
vi.mock("@/hooks/useCreditBalance", () => ({ useCreditBalance: () => null }));
vi.mock("@/components/AccountMenu", () => ({ AccountMenu: () => <div>Account</div> }));
vi.mock("@/components/goal/GoalLanguagePicker", () => ({ GoalLanguagePicker: () => null }));
vi.mock("@/components/goal/GoalLanguageConsent", () => ({ GoalLanguageConsent: () => null }));

let client: QueryClient;
const page = resultPage();
const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });

function seedDocument(key: string, response: unknown = page) {
  const element = document.createElement("script");
  element.type = "application/json";
  element.setAttribute("data-skipwait-jobs-seed", "1");
  element.textContent = JSON.stringify({ key, response });
  document.body.appendChild(element);
  return element;
}
const jobsPage = () => <QueryClientProvider client={client}><JobsResultsPage /></QueryClientProvider>;
function mount() {
  return render(jobsPage());
}
const resultsCalls = (fetchMock: ReturnType<typeof vi.fn>) =>
  fetchMock.mock.calls.filter(([url]) => String(url).startsWith("/api/jobs/results")).length;

beforeEach(() => {
  state.signedIn = false;
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  vi.stubGlobal("matchMedia", vi.fn((query: string) => ({ matches: !query.includes("max-width"), addEventListener: vi.fn(), removeEventListener: vi.fn() })));
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
  onlineManager.setOnline(true);
  window.history.replaceState(null, "", "/jobs");
  localStorage.clear();
  localStorage.setItem("skipwait:preferred-location-source", "cleared");
});
afterEach(() => {
  cleanup();
  client.clear();
  document.querySelectorAll('script[data-skipwait-jobs-seed="1"], meta[name="skipwait-jobs-stream"]').forEach(element => element.remove());
  localStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  onlineManager.setOnline(true);
});

describe("JOBS-page-seed: the app paints the rows the worker already fetched", () => {
  it("reads the document seed only once across rerenders of the same page", () => {
    const seed = seedDocument(jobsPageRequestKey({ q: "", location: undefined, industry: undefined }, 1));
    const read = vi.spyOn(seed, "textContent", "get");
    vi.stubGlobal("fetch", vi.fn(async () => json({ place: null })));
    const { rerender } = mount();
    rerender(jobsPage());
    rerender(jobsPage());
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("skips the best bets import for visitors and keeps the search and seeded list mounted while it loads after sign-in", async () => {
    seedDocument(jobsPageRequestKey({ q: "", location: undefined, industry: undefined }, 1));
    vi.stubGlobal("fetch", vi.fn(async () => json({ place: null })));
    const { rerender } = mount();
    await act(() => vi.dynamicImportSettled());
    expect(state.betsImported).toBe(false);
    const search = screen.getByRole("searchbox", { name: "Search jobs" });
    const list = screen.getByRole("list", { name: "Job results" });
    state.signedIn = true;
    rerender(jobsPage());
    expect(screen.queryByRole("region", { name: "Your best bets" })).toBeNull();
    expect(screen.getByRole("searchbox", { name: "Search jobs" })).toBe(search);
    expect(screen.getByRole("list", { name: "Job results" })).toBe(list);
    expect(await screen.findByRole("region", { name: "Your best bets" })).toBeTruthy();
    expect(screen.getByRole("searchbox", { name: "Search jobs" })).toBe(search);
    expect(screen.getByRole("list", { name: "Job results" })).toBe(list);
  });

  it("renders the seeded page and never asks the API for it again", async () => {
    seedDocument(jobsPageRequestKey({ q: "", location: undefined, industry: undefined }, 1));
    const fetchMock = vi.fn(async () => json({ place: null }));
    vi.stubGlobal("fetch", fetchMock);
    mount();
    expect((await screen.findAllByText(page.jobs[0].title)).length).toBeGreaterThan(0);
    expect(screen.queryByRole("status", { name: "Loading job results" })).toBeNull();
    await waitFor(() => expect(screen.getAllByText(page.jobs[1].title).length).toBeGreaterThan(0));
    expect(resultsCalls(fetchMock)).toBe(0);
  });

  // A seeded page must never look like an empty one while the country default is still being decided: the
  // seed is painted only once that is settled, and until then the page keeps its loading state.
  it("keeps the loading state, never an empty list, while the country default is still being decided", async () => {
    localStorage.clear();
    seedDocument(jobsPageRequestKey({ q: "", location: undefined, industry: undefined }, 1));
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => String(input).startsWith("/api/locations/default") ? new Promise<Response>(() => {}) : json(page));
    vi.stubGlobal("fetch", fetchMock);
    mount();
    expect(screen.getByRole("status", { name: "Loading job results" })).toBeTruthy();
    expect(screen.queryByText("No jobs match this search.")).toBeNull();
    expect(resultsCalls(fetchMock)).toBe(0);
  });

  it("ignores a seed that answers a different request and fetches as before", async () => {
    seedDocument("/api/jobs/results?location=Berlin&offset=0", page);
    const fresh = resultPage({ jobs: [resultPage().jobs[0]], total: 1 });
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => String(input).startsWith("/api/jobs/results") ? json(fresh) : json({ place: null }));
    vi.stubGlobal("fetch", fetchMock);
    mount();
    await waitFor(() => expect(resultsCalls(fetchMock)).toBe(1));
  });

  it("ignores a seed whose body is not a page, rather than rendering it", async () => {
    seedDocument(jobsPageRequestKey({ q: "", location: undefined, industry: undefined }, 1), { jobs: "not a list" });
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => String(input).startsWith("/api/jobs/results") ? json(page) : json({ place: null }));
    vi.stubGlobal("fetch", fetchMock);
    mount();
    await waitFor(() => expect(resultsCalls(fetchMock)).toBe(1));
  });
});

describe("D-1150: the first /jobs request uses only its own page seed", () => {
  const plainKey = "/api/jobs/results?offset=0";
  const explicitKey = "/api/jobs/results?loc=United+States&offset=0";
  const countryKey = "/api/jobs/results?loc=United+States&locDefault=1&offset=0";
  const filteredKey = "/api/jobs/results?q=engineer&workMode=hybrid&loc=United+States&locDefault=1&offset=0";
  const plain = resultPage({ jobs: [resultJob(10, { title: "Payments Engineer" })], total: 1 });
  const ranked = resultPage({ locationTotal: 1, jobs: [
    resultJob(11, { title: "Search Engineer", locations: ["Seattle, WA"], locationMatch: true }),
    resultJob(12, { title: "Analytics Engineer", locations: ["London"], locationMatch: false }),
  ] });

  const us = { label: "United States", countryCode: "US" };
  beforeEach(() => localStorage.clear());
  function visit(path = "/jobs", place: typeof us | null = us) {
    window.history.replaceState(null, "", path);
    const requests: string[] = [];
    const pending = Promise.withResolvers<Response>();
    vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === "/api/locations/default") return json({ place });
      if (!url.startsWith("/api/jobs/results")) return json({});
      requests.push(url);
      return pending.promise;
    });
    mount();
    return { requests, respond: pending.resolve };
  }

  it.each([
    ["/jobs", plainKey, countryKey],
    ["/jobs?q=engineer&workMode=hybrid", "/api/jobs/results?q=engineer&workMode=hybrid&offset=0", filteredKey],
  ])("paints the second, ranked seed for %s and keeps the plain seed for Show jobs everywhere", async (path, plainUrl, countryUrl) => {
    const plainReads = vi.spyOn(seedDocument(plainUrl, plain), "textContent", "get");
    seedDocument(countryUrl, ranked);
    const { requests } = visit(path);
    const everywhere = await screen.findByRole("button", { name: "Show jobs everywhere" });
    expect(requests).toEqual([]);
    expect(await screen.findByRole("heading", { name: "Matching jobs in United States" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Details for Search Engineer" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Details for Analytics Engineer" })).toBeTruthy();
    expect(screen.queryByText("Payments Engineer")).toBeNull();
    fireEvent.click(everywhere);
    expect(await screen.findByRole("button", { name: "Details for Payments Engineer" })).toBeTruthy();
    expect(screen.queryByText("Search Engineer")).toBeNull();
    expect(requests).toEqual([]);
    expect(plainReads).toHaveBeenCalledTimes(1);
  });

  it("paints the plain seed after the first country lookup settles without a place", async () => {
    seedDocument(plainKey, plain);
    seedDocument(countryKey, ranked);
    const { requests } = visit("/jobs", null);
    expect(screen.getByRole("status", { name: "Loading job results" })).toBeTruthy();
    expect(await screen.findByRole("button", { name: "Details for Payments Engineer" })).toBeTruthy();
    expect(screen.queryByText("Search Engineer")).toBeNull();
    expect(requests).toEqual([]);
  });

  it("skips malformed JSON in the first script without discarding a valid second seed", async () => {
    seedDocument(plainKey).textContent = "{";
    seedDocument(countryKey, ranked);
    const { requests } = visit();
    await screen.findByTestId("jobs-location-default");
    expect(requests).toEqual([]);
    expect(await screen.findByRole("button", { name: "Details for Search Engineer" })).toBeTruthy();
  });

  it.each([
    ["an explicit location, not a default", "/jobs?loc=United+States", countryKey, explicitKey],
    ["a default, not an explicit location", "/jobs", explicitKey, countryKey],
    ["a different country", "/jobs", "/api/jobs/results?loc=Canada&locDefault=1&offset=0", countryKey],
    ["different filters", "/jobs?q=engineer&workMode=hybrid", countryKey, filteredKey],
    ["a missing seed", "/jobs", "", countryKey],
  ])("waits for the exact network request for %s", async (_, path, seedKey, expected) => {
    if (seedKey) seedDocument(seedKey, ranked);
    const { requests, respond } = visit(path);
    await waitFor(() => expect(requests).toEqual([expected]));
    expect(screen.getByRole("status", { name: "Loading job results" })).toBeTruthy();
    expect(screen.queryByText("Search Engineer")).toBeNull();
    respond(json(resultPage({ jobs: [resultJob(13, { title: "Cloud Engineer" })], total: 1 })));
    expect(await screen.findByRole("button", { name: "Details for Cloud Engineer" })).toBeTruthy();
  });

  it.each([
    ["an extra envelope field", { key: countryKey, response: ranked, extra: true }],
    ["a skipped next offset", { key: countryKey, response: resultPage({ jobs: Array.from({ length: 50 }, (_, i) => resultJob(i + 1)), total: 120, nextOffset: 100 }) }],
  ])("rejects a matching seed with %s", async (_, envelope) => {
    seedDocument(countryKey).textContent = JSON.stringify(envelope);
    const { requests } = visit();
    await screen.findByTestId("jobs-location-default");
    expect(requests).toEqual([countryKey]);
  });

  function startStream(keys = [countryKey]) {
    const ready = vi.spyOn(document, "readyState", "get").mockReturnValue("loading");
    for (const content of keys) {
      document.head.appendChild(Object.assign(document.createElement("meta"), { name: "skipwait-jobs-stream", content }));
    }
    return () => act(async () => {
      ready.mockReturnValue("interactive");
      document.dispatchEvent(new Event("readystatechange"));
    });
  }

  it.each([
    [countryKey, "Search Engineer"], [plainKey, "Payments Engineer"],
  ])("waits for %s among both announced seeds, then refreshes from the API", async (key, title) => {
    const finish = startStream([countryKey, plainKey]);
    if (key === plainKey) localStorage.setItem("skipwait:preferred-location-source", "cleared");
    const { requests, respond } = visit();
    if (key === countryKey) await screen.findByTestId("jobs-location-default");
    expect(screen.getByRole("status", { name: "Loading job results" })).toBeTruthy();
    expect(requests).toEqual([]);
    seedDocument(plainKey, plain);
    seedDocument(countryKey, ranked);
    await finish();
    expect(await screen.findByRole("button", { name: `Details for ${title}` })).toBeTruthy();
    expect(requests).toEqual([]);
    respond(json(resultPage({ jobs: [resultJob(13, { title: "Cloud Engineer" })], total: 1 })));
    await act(() => client.invalidateQueries({ queryKey: ["jobs-results"] }));
    expect(await screen.findByRole("button", { name: "Details for Cloud Engineer" })).toBeTruthy();
    expect(requests).toEqual([key]);
  });

  it("reuses the ranked seed when the stream completes the same partial script", async () => {
    const finish = startStream();
    seedDocument(plainKey, plain);
    const script = seedDocument(countryKey, ranked);
    script.text = script.text.slice(0, -1);
    const { requests } = visit();
    await screen.findByTestId("jobs-location-default");
    expect(client.isFetching({ queryKey: ["jobs-results"] })).toBe(1);
    expect(requests).toEqual([]);
    script.append("}");
    await finish();
    expect(requests).toEqual([]);
    expect(await screen.findByRole("button", { name: "Details for Search Engineer" })).toBeTruthy();
    expect(screen.queryByText("Payments Engineer")).toBeNull();
    expect(requests).toEqual([]);
  });

  it("fetches once if the announced country seed remains invalid after parsing", async () => {
    const finish = startStream();
    seedDocument(countryKey, ranked).textContent = "{";
    const { requests, respond } = visit();
    await screen.findByTestId("jobs-location-default");
    expect(requests).toEqual([]);
    await finish();
    expect(requests).toEqual([countryKey]);
    respond(json(ranked));
    expect(await screen.findByRole("button", { name: "Details for Search Engineer" })).toBeTruthy();
    expect(requests).toEqual([countryKey]);
  });

  it("fetches as soon as parsing ends without the announced country seed", async () => {
    const finish = startStream();
    const { requests, respond } = visit();
    await screen.findByTestId("jobs-location-default");
    expect(requests).toEqual([]);
    seedDocument(plainKey, plain);
    await finish();
    expect(requests).toEqual([countryKey]);
    expect(screen.getByRole("status", { name: "Loading job results" })).toBeTruthy();
    respond(json(ranked));
    expect(await screen.findByRole("button", { name: "Details for Search Engineer" })).toBeTruthy();
  });

  it("cancels the wait on a filter change without holding the new request", async () => {
    const finish = startStream();
    const { requests } = visit();
    fireEvent.click(await screen.findByRole("button", { name: "Show jobs everywhere" }));
    expect(requests).toEqual([plainKey]);
    await finish();
    expect(requests).toEqual([plainKey]);
  });
});

// PERF-jobs-lighthouse: React's first commit can render nothing (the route is a lazy chunk), so the stream's
// cleanup script sees only the server list in #root and keeps it; the page then renders below it and the
// visitor sees the plain list above the real one (reproduced live at 390, 1 load in 6, 25 Dec 2026).
describe("PERF-jobs-lighthouse: the server-rendered list never stays above the page", () => {
  it("removes a server list left in the document when the page mounts", async () => {
    const root = document.createElement("div");
    root.id = "sw-test-root";
    root.innerHTML = '<main data-skipwait-snapshot="jobs"><h1>Browse roles worth a referral.</h1><ul aria-label="Job results"><li>Server row</li></ul></main>';
    document.body.appendChild(root);
    seedDocument(jobsPageRequestKey({ q: "", location: undefined, industry: undefined }, 1));
    vi.stubGlobal("fetch", vi.fn(async () => json({ place: null })));
    try {
      mount();
      expect((await screen.findAllByText(page.jobs[0].title)).length).toBeGreaterThan(0);
      expect(document.querySelector('[data-skipwait-snapshot="jobs"]')).toBeNull();
      expect(screen.queryByText("Server row")).toBeNull();
    } finally {
      root.remove();
    }
  });
});

// PERF-jobs-lighthouse: the /jobs edge already ranked this first visit by the connection's country (D-1150) and
// names it in the head. Asking /api/locations/default again held the seeded list behind a skeleton and a round
// trip, and the page then often read the ranked list a second time (#4818).
describe("PERF-jobs-lighthouse: the first /jobs paint uses the edge's country", () => {
  const countryKey = "/api/jobs/results?loc=United+States&locDefault=1&offset=0";
  const ranked = resultPage({ locationTotal: 1, jobs: [
    resultJob(21, { title: "Search Engineer", locations: ["Seattle, WA"], locationMatch: true }),
    resultJob(22, { title: "Analytics Engineer", locations: ["London"], locationMatch: false }),
  ] });
  function countryMeta(content = "United States") {
    const meta = document.createElement("meta");
    meta.name = "skipwait-location-default";
    meta.content = content;
    document.head.appendChild(meta);
    return meta;
  }
  function watchLoading() {
    const seen = { loading: false };
    const observer = new MutationObserver(() => {
      if (document.querySelector('[role="status"][aria-label="Loading job results"]')) seen.loading = true;
    });
    observer.observe(document.body, { childList: true, subtree: true });
    return { seen, stop: () => observer.disconnect() };
  }
  async function renderRoute() {
    vi.resetModules();
    const { default: JobExplorer } = await import("../JobExplorer");
    return render(<QueryClientProvider client={client}><JobExplorer /></QueryClientProvider>);
  }
  beforeEach(() => { localStorage.clear(); });
  afterEach(() => { document.querySelectorAll('meta[name="skipwait-location-default"]').forEach(meta => meta.remove()); });

  it("paints the ranked seed in the edge's country with no lookup, no skeleton and no second read", async () => {
    window.history.replaceState(null, "", "/jobs");
    countryMeta();
    seedDocument(countryKey, ranked);
    const fetchMock = vi.fn(async (_input: RequestInfo | URL) => json({ place: { label: "United States", countryCode: "US" } }));
    vi.stubGlobal("fetch", fetchMock);
    const loading = watchLoading();
    try {
      await renderRoute();
      expect(await screen.findByRole("button", { name: "Details for Search Engineer" })).toBeTruthy();
      expect(screen.getByTestId("jobs-location-default").textContent).toContain("Showing jobs in United States first, from your internet connection's country.");
      expect(window.location.search).toBe("?loc=United+States");
      expect(localStorage.getItem("skipwait:preferred-location")).toBe("United States");
      expect(localStorage.getItem("skipwait:preferred-location-source")).toBe("network");
      await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });
      // The list's own follow-up reads (wall markers, the selected job's description) are unchanged.
      const reads = fetchMock.mock.calls.map(([input]) => String(input));
      expect(reads.filter(url => url.startsWith("/api/locations/default") || url.startsWith("/api/jobs/results"))).toEqual([]);
      expect(loading.seen.loading).toBe(false);
    } finally {
      loading.stop();
    }
  });

  it.each([
    ["a place the seeker typed", "/jobs", () => { localStorage.setItem("skipwait:preferred-location", "Bengaluru"); localStorage.setItem("skipwait:preferred-location-source", "typed"); }, "?location=Bengaluru"],
    ["a place the seeker cleared", "/jobs", () => localStorage.setItem("skipwait:preferred-location-source", "cleared"), ""],
    ["a link that names a place", "/jobs?loc=India", () => {}, "?loc=India"],
  ])("never overrides %s", async (_case, path, prepare, search) => {
    window.history.replaceState(null, "", path);
    prepare();
    countryMeta();
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => String(input).startsWith("/api/jobs/results") ? json(resultPage()) : json({ place: null })));
    await renderRoute();
    await waitFor(() => expect(screen.getAllByText(page.jobs[0].title).length).toBeGreaterThan(0));
    expect(window.location.search).toBe(search);
    expect(localStorage.getItem("skipwait:preferred-location-source")).not.toBe("network");
  });
});
