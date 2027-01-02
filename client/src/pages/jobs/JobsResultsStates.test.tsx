// @vitest-environment jsdom
import React from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider, onlineManager } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { assertGoalPage } from "@/test/goalPageContract";
import JobExplorer from "../JobExplorer";
import JobsResultsPage, { GOAL_PAGE } from "./JobsResultsPage";
import { jsonResponse, resultJob, resultPage } from "./jobsResults.fixtures";

const { go } = vi.hoisted(() => ({ go: vi.fn() }));
vi.mock("wouter", async importOriginal => ({
  ...(await importOriginal<typeof import("wouter")>()),
  useLocation: () => ["/jobs", go],
}));
vi.mock("@/_core/auth", () => ({ useAuth: () => ({ isLoaded: true, isSignedIn: false, openSignIn: vi.fn() }) }));

let client: QueryClient;
let online = true;
function mount(wrapper = false) { return render(<QueryClientProvider client={client}>{wrapper ? <JobExplorer /> : <JobsResultsPage />}</QueryClientProvider>); }
// The detail panel also reads the selected job's public full description (SEARCH-full-description-release).
// These tests are about the results list, so that read answers 404 and stays out of the counts.
function routed(results: (url: string) => Promise<Response> | Response) {
  return vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes("/description")) return jsonResponse({ error: "Job not found" }, 404);
    if (url.startsWith("/api/wall/job-markers?")) return jsonResponse({ markers: [] });
    // REFER-job-page-verify-context (D-9994): the detail panel also reads the listed company's primary domain.
    if (url.startsWith("/api/companies/")) return jsonResponse({ error: "Unknown company" }, 404);
    return results(url);
  });
}
const resultReads = (mock: ReturnType<typeof routed>) => mock.mock.calls.map(([input]) => String(input)).filter(url => url.startsWith("/api/jobs/results?"));
function offline() { online = false; act(() => { onlineManager.setOnline(false); window.dispatchEvent(new Event("offline")); }); }

beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  online = true;
  vi.spyOn(navigator, "onLine", "get").mockImplementation(() => online);
  // A desktop width, answered like a real browser: the phone query "(max-width: 640px)" does not match.
  vi.stubGlobal("matchMedia", vi.fn((query: string) => ({ matches: !query.includes("max-width"), addEventListener: vi.fn(), removeEventListener: vi.fn() })));
  window.history.replaceState(null, "", "/jobs"); localStorage.clear(); onlineManager.setOnline(true);
  // These cases are about loading states; a seeker who emptied the location box gets no country default (D-514).
  localStorage.setItem("skipwait:preferred-location-source", "cleared");
});
afterEach(() => { cleanup(); client.clear(); go.mockClear(); vi.restoreAllMocks(); vi.unstubAllGlobals(); onlineManager.setOnline(true); });

describe("jobs-results loading and recovery", () => {
  it("routes through the lazy flag wrapper only when the source flag is enabled", async () => {
    const fetchMock = routed(url => { expect(url).toMatch(/^\/api\/jobs\/results\?/); return jsonResponse(resultPage()); });
    vi.stubGlobal("fetch", fetchMock); mount(true);
    await screen.findByRole("heading", { name: "Summary" });
    expect(resultReads(fetchMock)).toHaveLength(1);
  });

  it("shows a static loading skeleton, not zero results or an endless spinner", () => {
    vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>(() => {}))); mount();
    expect(screen.getByRole("status", { name: "Loading job results" })).toBeTruthy();
    expect(screen.getByTestId("goal-skeleton-rows").className).not.toMatch(/animate|spin/);
    expect(screen.queryByText(/roles match/)).toBeNull();
    expect(screen.queryByText("No jobs match this search.")).toBeNull();
  });

  it("offers honest empty-state reset and the existing paste action with exactly one commit", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse(resultPage({ jobs: [], total: 0 }))));
    const { container } = mount();
    await screen.findByText("No jobs match this search.");
    assertGoalPage(container, GOAL_PAGE);
    expect(screen.getByRole("button", { name: "Reset search" })).toBeTruthy();
    fireEvent.click(container.querySelector<HTMLButtonElement>("[data-g-primary]") ?? screen.getAllByRole("button", { name: "Paste a job link" })[1]);
    expect(go).toHaveBeenCalledWith("/start");
    expect(localStorage.getItem("skipwait-job-source")).toBeNull();
  });

  it("keeps search/filter intent and retries a gateway error without ever calling it zero matches", async () => {
    window.history.replaceState(null, "", "/jobs?q=工程師&location=London");
    let reads = 0;
    const fetchMock = routed(() => (reads++ === 0 ? new Response("<html>Gateway</html>", { status: 503 }) : jsonResponse(resultPage())));
    vi.stubGlobal("fetch", fetchMock); mount();
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("could not load the job results");
    expect(screen.queryByText("No jobs match this search.")).toBeNull();
    expect((screen.getByRole("searchbox", { name: "Search jobs" }) as HTMLInputElement).value).toBe("工程師");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await screen.findByRole("heading", { name: "Summary" });
    expect(resultReads(fetchMock)).toHaveLength(2);
    expect(new URLSearchParams(window.location.search).get("location")).toBe("London");
  });

  // #5751: the fetch throws the server's own sentence (serverFailureMessage in jobsResultsClient) and the page used to
  // render the constant over it. Both halves are pinned here: the sentence when the server sent a safe one, the
  // constant when it sent something the helper rejects.
  it("shows the server's own sentence on a failed read, and the constant when the body is not one it can show", async () => {
    const sentence = "Board refresh is paused. Try again in a minute.";
    vi.stubGlobal("fetch", routed(() => jsonResponse({ error: sentence }, 503)));
    const first = mount();
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain(sentence);
    expect(alert.textContent).not.toContain("We could not load the job results");
    first.unmount(); client.clear();

    vi.stubGlobal("fetch", routed(() => new Response("<html>Gateway</html>", { status: 503 })));
    mount();
    const fallback = await screen.findByRole("alert");
    expect(fallback.textContent).toContain("We could not load the job results");
  });

  // SEEKER-jobs-results-net: a dropped request rejects with the browser's own TypeError ("Failed to fetch" Chrome,
  // "Load failed" Safari) while navigator.onLine stays true; the alert names it in plain words, never the raw string.
  it("names a dropped results request in plain words instead of the browser's raw network error", async () => {
    vi.stubGlobal("fetch", routed(() => Promise.reject(new TypeError("Failed to fetch"))));
    mount();
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Unable to reach the server. Please check your connection and try again.");
    expect(alert.textContent).not.toContain("Failed to fetch");
    expect(screen.queryByText("No jobs match this search.")).toBeNull();
    cleanup(); client.clear();

    vi.stubGlobal("fetch", routed(() => Promise.reject(new TypeError("Load failed"))));
    mount();
    const safari = await screen.findByRole("alert");
    expect(safari.textContent).toContain("Unable to reach the server. Please check your connection and try again.");
    expect(safari.textContent).not.toContain("Load failed");
  });

  it("names a results request that drops after the connection goes away as offline", async () => {
    vi.stubGlobal("fetch", routed(() => {
      // navigator.onLine turns false while the request is in flight, before the browser's offline event fires.
      online = false;
      return Promise.reject(new TypeError("Failed to fetch"));
    }));
    mount();
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("You are currently offline. Check your connection and try again.");
    expect(alert.textContent).not.toContain("Failed to fetch");
  });

  it("does not reinterpret a malformed response as empty results", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse({ jobs: [], total: 0 })));
    mount(); await screen.findByRole("alert");
    expect(screen.queryByText("No jobs match this search.")).toBeNull();
  });

  it("blocks an invalid deep-link filter without sending a broader API request, and can reset", async () => {
    window.history.replaceState(null, "", "/jobs?workMode=office");
    const fetchMock = vi.fn(async () => jsonResponse(resultPage()));
    vi.stubGlobal("fetch", fetchMock); mount();
    expect(screen.getByText(/invalid filter or job selection/)).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Reset search" }));
    await screen.findByRole("heading", { name: "Summary" });
    expect(window.location.search).toBe("");
  });

  it("offers an explicit offline state with no data, no fetch and no loading dead end", () => {
    offline(); const fetchMock = vi.fn(); vi.stubGlobal("fetch", fetchMock); mount();
    expect(screen.getByText(/Connect to load jobs for this search/)).toBeTruthy();
    expect(screen.queryByTestId("goal-skeleton-rows")).toBeNull();
    expect(screen.queryByText("No jobs match this search.")).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("retains cached jobs/counts offline and disables numbered page links rather than spinning", async () => {
    const page = resultPage({ jobs: Array.from({ length: 50 }, (_, i) => resultJob(i + 1)), total: 80, nextOffset: 50 });
    client.setQueryData(["jobs-results", { q: "" }, 1], page);
    offline(); const fetchMock = vi.fn(); vi.stubGlobal("fetch", fetchMock); mount();
    expect(screen.getByText(/Showing cached results/)).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Platform Engineer 1", level: 2 })).toBeTruthy();
    const next = screen.getByRole("link", { name: "Next page" });
    expect(next.getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(next); expect(fetchMock).not.toHaveBeenCalled();
    expect(new URLSearchParams(window.location.search).get("page")).toBeNull();
    act(() => { online = true; onlineManager.setOnline(true); window.dispatchEvent(new Event("online")); });
    await waitFor(() => expect(next.getAttribute("aria-disabled")).toBeNull());
  });

  it("makes retry inert and explained while offline after an error", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse({}, 503))); mount();
    await screen.findByRole("alert"); offline();
    expect(screen.getByRole("button", { name: "Try again" }).getAttribute("aria-disabled")).toBe("true");
  });

  it("keeps the page address and filters after a next-page failure, then retries that same offset", async () => {
    const page = resultPage({ jobs: Array.from({ length: 50 }, (_, i) => resultJob(i + 1)), total: 51, nextOffset: 50 });
    client.setQueryData(["jobs-results", { q: "" }, 1], page);
    let reads = 0;
    const fetchMock = routed(() => (reads++ === 0 ? jsonResponse({}, 503) : jsonResponse(resultPage({ jobs: [resultJob(51)], total: 51 }))));
    vi.stubGlobal("fetch", fetchMock); mount();
    await screen.findByRole("heading", { name: "Platform Engineer 1", level: 2 });
    fireEvent.click(screen.getByRole("link", { name: "Next page" }));
    await screen.findByRole("alert");
    expect(new URLSearchParams(window.location.search).get("page")).toBe("2");
    expect((screen.getByRole("searchbox", { name: "Search jobs" }) as HTMLInputElement).value).toBe("");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(document.getElementById("jobs-result-51")).toBeTruthy());
    expect(resultReads(fetchMock).every(url => url.endsWith("offset=50"))).toBe(true);
  });
});

describe("JOBS-country-default-ranked (D-1122): the guessed country is named as a ranked default", () => {
  function stubDefault() {
    return routed(url => url === "/api/locations/default"
      ? jsonResponse({ place: { label: "India", countryCode: "IN" } })
      : jsonResponse(resultPage({
        total: 716, locationTotal: 44,
        jobs: [
          resultJob(1, { locations: ["Bengaluru"], locationMatch: true }),
          resultJob(2, { locations: ["London"], locationMatch: false }),
        ],
      })));
  }

  it("says first and names the connection country only for the network default", async () => {
    localStorage.clear();
    const fetchMock = stubDefault();
    vi.stubGlobal("fetch", fetchMock);
    mount();
    const note = await screen.findByTestId("jobs-location-default");
    expect(note.textContent).toContain("Showing jobs in India first, from your internet connection's country.");
    expect(window.location.search).toBe("?loc=India");
    await waitFor(() => expect(resultReads(fetchMock)).toContain("/api/jobs/results?loc=India&locDefault=1&offset=0"));
    expect(await screen.findByText((_content, element) => element?.tagName === "P" && element.textContent === "44 in India · 716 across all locations")).toBeTruthy();
    expect(screen.queryByTestId("jobs-ranked-location")).toBeNull();
  });

  it("does not say first or name the connection country for a saved typed place", async () => {
    localStorage.setItem("skipwait:preferred-location", "Bengaluru");
    localStorage.setItem("skipwait:preferred-location-source", "typed");
    const fetchMock = stubDefault();
    vi.stubGlobal("fetch", fetchMock);
    mount();
    const note = await screen.findByTestId("jobs-location-default");
    expect(note.textContent).toContain("Showing jobs in Bengaluru.");
    expect(note.textContent).not.toContain("first");
    expect(note.textContent).not.toContain("internet connection");
    expect(window.location.search).toBe("?location=Bengaluru");
    await waitFor(() => expect(resultReads(fetchMock)).toContain("/api/jobs/results?location=Bengaluru&offset=0"));
    expect(screen.queryByTestId("jobs-ranked-location")).toBeNull();
  });
});
