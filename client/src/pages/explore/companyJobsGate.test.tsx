// @vitest-environment jsdom
// PERF-jobs-cold (19 Dec 2026): the company page used to fetch its first page of jobs, then apply the defaulted
// location and fetch the whole page again — a second round trip measured at 1.2 s on a 390 load. The first fetch
// now waits for that one lookup. This pins the mechanism: while the page says it is waiting, no request goes out.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useCompanyJobs } from "./companyJobsApi";

const fetchSpy = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => new Response(JSON.stringify({ jobs: [], facets: { locations: {}, levels: {}, functions: {} }, source: null, syncedAt: null, completeness: "unavailable", total: 0, nextOffset: null }), { status: 200, headers: { "content-type": "application/json" } }));

function wrapper() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return ({ children }: { children: React.ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

describe("company jobs first fetch waits for the defaulted location", () => {
  afterEach(() => { fetchSpy.mockClear(); vi.unstubAllGlobals(); });

  it("sends no request while the page is still waiting for the default", async () => {
    vi.stubGlobal("fetch", fetchSpy);
    const { result } = renderHook(() => useCompanyJobs("stripe", { location: "", level: "", function: "" }, true, false), { wrapper: wrapper() });
    await new Promise(resolve => setTimeout(resolve, 60));
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(result.current.fetchStatus).toBe("idle");
  });

  it("sends exactly one request once the wait is over", async () => {
    vi.stubGlobal("fetch", fetchSpy);
    renderHook(() => useCompanyJobs("stripe", { location: "", level: "", function: "" }, true, true), { wrapper: wrapper() });
    await waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(1));
    expect(String(fetchSpy.mock.calls[0][0])).toContain("/api/companies/stripe/jobs");
  });

  it("sends the preferred location on the first request and keys it (D-753)", async () => {
    vi.stubGlobal("fetch", fetchSpy);
    const { rerender } = renderHook(
      ({ prefer }) => useCompanyJobs("stripe", { location: "", level: "", function: "" }, true, true, prefer),
      { wrapper: wrapper(), initialProps: { prefer: "Bangalore" } },
    );
    await waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(1));
    expect(String(fetchSpy.mock.calls[0][0])).toContain("/api/companies/stripe/jobs?preferLocation=Bangalore");
    rerender({ prefer: "Tokyo" });
    await waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(2));
    expect(String(fetchSpy.mock.calls[1][0])).toContain("preferLocation=Tokyo");
  });
});
