// @vitest-environment jsdom
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider, onlineManager } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import JobsResultsPage from "./JobsResultsPage";
import { jsonResponse, resultJob, resultPage } from "./jobsResults.fixtures";

vi.mock("wouter", async importOriginal => ({
  ...(await importOriginal<typeof import("wouter")>()),
  useLocation: () => ["/jobs", vi.fn()],
}));
vi.mock("@/_core/auth", () => ({ useAuth: () => ({ isLoaded: true, isSignedIn: false, openSignIn: vi.fn() }) }));

let client: QueryClient;
const mount = () => render(<QueryClientProvider client={client}><JobsResultsPage /></QueryClientProvider>);
function stub(country: string | null = "India") {
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url === "/api/locations/default") return jsonResponse({ place: country ? { label: country, countryCode: "IN" } : null });
    if (url.includes("/description")) return jsonResponse({ error: "Job not found" }, 404);
    return jsonResponse(resultPage());
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}
const resultUrls = (mock: ReturnType<typeof stub>) => mock.mock.calls.map(([input]) => String(input)).filter(url => url.startsWith("/api/jobs/results"));

beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  vi.stubGlobal("matchMedia", vi.fn((query: string) => ({ matches: !query.includes("max-width"), addEventListener: vi.fn(), removeEventListener: vi.fn() })));
  window.history.replaceState(null, "", "/jobs?q=engineer"); localStorage.clear(); onlineManager.setOnline(true);
});
afterEach(() => { cleanup(); client.clear(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe("/jobs starts in the seeker's country (D-514)", () => {
  it("fills the Location filter from the visitor's country, says so, and offers jobs everywhere", async () => {
    const fetchMock = stub();
    mount();
    const note = await screen.findByTestId("jobs-location-default");
    expect(note.textContent).toContain("Showing jobs in India, from your internet connection's country.");
    expect(window.location.search).toBe("?q=engineer&location=India");
    await waitFor(() => expect(resultUrls(fetchMock).some(url => url.includes("location=India"))).toBe(true));
    // The first list is already in the country: no worldwide read before the default arrives.
    expect(resultUrls(fetchMock)[0]).toContain("location=India");
    fireEvent.click(screen.getByRole("button", { name: "Show jobs everywhere" }));
    await waitFor(() => expect(window.location.search).toBe("?q=engineer"));
    expect(screen.queryByTestId("jobs-location-default")).toBeNull();
    expect(localStorage.getItem("skipwait:preferred-location-source")).toBe("cleared");
  });
  it("uses the seeker's own saved place over the country, and never overrides a link that names a location", async () => {
    localStorage.setItem("skipwait:preferred-location", "Berlin"); localStorage.setItem("skipwait:preferred-location-source", "typed");
    const fetchMock = stub();
    mount();
    expect((await screen.findByTestId("jobs-location-default")).textContent).toContain("Showing jobs in Berlin, your saved location.");
    expect(fetchMock.mock.calls.some(([input]) => String(input) === "/api/locations/default")).toBe(false);
    cleanup(); window.history.replaceState(null, "", "/jobs?q=engineer&location=Tokyo");
    mount();
    await waitFor(() => expect(resultUrls(fetchMock).some(url => url.includes("location=Tokyo"))).toBe(true));
    expect(window.location.search).toBe("?q=engineer&location=Tokyo");
    expect(screen.queryByTestId("jobs-location-default")).toBeNull();
  });
  it("searches everywhere, with no note, when the country is unknown", async () => {
    const fetchMock = stub(null);
    mount();
    await waitFor(() => expect(resultUrls(fetchMock).length).toBeGreaterThan(0));
    expect(window.location.search).toBe("?q=engineer");
    expect(screen.queryByTestId("jobs-location-default")).toBeNull();
  });
  it("shows jobs everywhere when the country lookup fails, without waiting on it again", async () => {
    const fetchMock = stub();
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => String(input) === "/api/locations/default" ? jsonResponse({ error: "x" }, 503) : jsonResponse(resultPage()));
    mount();
    await waitFor(() => expect(resultUrls(fetchMock).length).toBeGreaterThan(0));
    expect(resultUrls(fetchMock)[0]).not.toContain("location=");
    expect(fetchMock.mock.calls.filter(([input]) => String(input) === "/api/locations/default")).toHaveLength(1);
  });
  it("keeps the numbered page when the visitor's country default applies (issue #3449)", async () => {
    window.history.replaceState(null, "", "/jobs?page=2");
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === "/api/locations/default") return jsonResponse({ place: { label: "India", countryCode: "IN" } });
      if (url.includes("/description")) return jsonResponse({ error: "Job not found" }, 404);
      return jsonResponse(resultPage({ total: 120, jobs: [resultJob(51), resultJob(52)] }));
    });
    vi.stubGlobal("fetch", fetchMock);
    mount();
    const note = await screen.findByTestId("jobs-location-default");
    expect(note.textContent).toContain("Showing jobs in India");
    expect(window.location.search).toBe("?location=India&page=2");
    await waitFor(() => expect(resultUrls(fetchMock)).toContain("/api/jobs/results?location=India&locDefault=1&offset=50"));
    expect(screen.getByRole("link", { name: "Page 2" }).getAttribute("aria-current")).toBe("page");
    expect(screen.getByRole("heading", { name: "Platform Engineer 51", level: 2 })).toBeTruthy();
  });
  it("D-1029: a loc= link is a chosen place, so the country default never adds a strict location filter", async () => {
    window.history.replaceState(null, "", "/jobs?q=engineer&loc=Bengaluru");
    const fetchMock = stub();
    mount();
    await waitFor(() => expect(resultUrls(fetchMock).length).toBeGreaterThan(0));
    expect(resultUrls(fetchMock)[0]).toBe("/api/jobs/results?q=engineer&loc=Bengaluru&offset=0");
    await waitFor(() => expect(screen.queryByRole("status", { name: /Loading/i })).toBeNull());
    expect(window.location.search).toBe("?q=engineer&loc=Bengaluru");
    expect(screen.queryByTestId("jobs-location-default")).toBeNull();
  });
});
