// @vitest-environment jsdom
// JOBS-page-seed (23 Dec 2026): the worker fetches page 1 to server-render it; the document carries that
// answer and the app paints it instead of fetching the same page again. A key that answers a different
// request is never used (D-514: a country default or a typed place must still fetch its own list).
import React from "react";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider, onlineManager } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { jobsResultsQuerySchema, type JobsResultsFilters } from "@shared/jobsResults";
import { resultPage } from "./jobsResults.fixtures";
import JobsResultsPage, { jobsPageRequestKey } from "./JobsResultsPage";

vi.mock("wouter", async importOriginal => ({ ...(await importOriginal<typeof import("wouter")>()), useLocation: () => ["/jobs", vi.fn()] }));
vi.mock("@/_core/auth", () => ({ useAuth: () => ({ isLoaded: true, isSignedIn: false, openSignIn: vi.fn() }), useUser: () => ({ user: null }) }));
vi.mock("@/hooks/useReferrerAccess", () => ({ useReferrerAccess: () => ({ status: "signed-out" }) }));
vi.mock("@/hooks/useCreditBalance", () => ({ useCreditBalance: () => null }));
vi.mock("@/components/AccountMenu", () => ({ AccountMenu: () => <div>Account</div> }));
vi.mock("@/components/goal/GoalLanguagePicker", () => ({ GoalLanguagePicker: () => null }));
vi.mock("@/components/goal/GoalLanguageConsent", () => ({ GoalLanguageConsent: () => null }));

let client: QueryClient;
const page = resultPage();
/** The filters a bare /jobs visit has: parsed through the shared schema so the type is the real one. */
const EMPTY_FILTERS: JobsResultsFilters = (() => {
  const { offset: _offset, ...filters } = jobsResultsQuerySchema.parse({});
  return filters;
})();
const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });

function seedDocument(key: string, response: unknown = page) {
  const element = document.createElement("script");
  element.type = "application/json";
  element.setAttribute("data-skipwait-jobs-seed", "1");
  element.textContent = JSON.stringify({ key, response });
  document.body.appendChild(element);
}
function mount() {
  return render(<QueryClientProvider client={client}><JobsResultsPage /></QueryClientProvider>);
}
const resultsCalls = (fetchMock: ReturnType<typeof vi.fn>) =>
  fetchMock.mock.calls.filter(([url]) => String(url).startsWith("/api/jobs/results")).length;

beforeEach(() => {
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
  document.querySelectorAll('script[data-skipwait-jobs-seed="1"]').forEach(element => element.remove());
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  onlineManager.setOnline(true);
});

describe("JOBS-page-seed: the app paints the rows the worker already fetched", () => {
  it("renders the seeded page and never asks the API for it again", async () => {
    seedDocument(jobsPageRequestKey(EMPTY_FILTERS, 1));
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
    seedDocument(jobsPageRequestKey(EMPTY_FILTERS, 1));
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
    seedDocument(jobsPageRequestKey(EMPTY_FILTERS, 1), { jobs: "not a list" });
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => String(input).startsWith("/api/jobs/results") ? json(page) : json({ place: null }));
    vi.stubGlobal("fetch", fetchMock);
    mount();
    await waitFor(() => expect(resultsCalls(fetchMock)).toBe(1));
  });
});
