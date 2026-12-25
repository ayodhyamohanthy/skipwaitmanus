// @vitest-environment jsdom
// SEARCH-job-pages-pages (D-545): a role's own path is its canonical URL, so the page mounted there must
// keep it. Before this, the route replaced the address with /jobs?job=<id> and the worker 301'd that back
// to the path: a JS redirect to itself, which Search Console files as "Page with redirect".
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { useJobsResultsNavigation, withoutJobParam } from "./useJobsResultsNavigation";

const visit = (url: string) => window.history.replaceState(null, "", url);

afterEach(() => { cleanup(); visit("/"); });

describe("useJobsResultsNavigation on a role's own path", () => {
  it("keeps the path and reads the role from it instead of writing /jobs?job=", () => {
    visit("/jobs/445075-staff-security-engineer");
    const { result } = renderHook(() => useJobsResultsNavigation());
    expect(result.current.selectedId).toBe(445075);
    expect(result.current.error).toBeNull();
    expect(window.location.pathname).toBe("/jobs/445075-staff-security-engineer");
    expect(window.location.search).toBe("");
  });

  it("leaves a tracking parameter off the address it keeps", () => {
    visit("/jobs/445075-staff-security-engineer?utm_source=mail");
    renderHook(() => useJobsResultsNavigation());
    expect(window.location.pathname).toBe("/jobs/445075-staff-security-engineer");
    expect(window.location.search).toBe("");
  });

  it("still moves to /jobs when another role is selected", () => {
    visit("/jobs/445075-staff-security-engineer");
    const { result } = renderHook(() => useJobsResultsNavigation());
    act(() => result.current.select(9, false));
    expect(window.location.pathname).toBe("/jobs");
    expect(window.location.search).toBe("?job=9");
  });
});

describe("useJobsResultsNavigation on /jobs", () => {
  it("keeps the existing query-string behaviour", () => {
    visit("/jobs?job=7&page=2");
    const { result } = renderHook(() => useJobsResultsNavigation());
    expect(result.current.selectedId).toBe(7);
    expect(result.current.page).toBe(2);
    expect(window.location.pathname).toBe("/jobs");
    // buildJobsResultsSearch sets page before job (shared/jobsResults.ts), so the address carries the builder's
    // order, not the input's. Pinned here so nobody "fixes" it back to the order this test happened to visit.
    expect(window.location.search).toBe("?page=2&job=7");
  });
});

describe("withoutJobParam", () => {
  it("drops only the job parameter", () => {
    expect(withoutJobParam("?job=7")).toBe("");
    expect(withoutJobParam("?job=7&page=3")).toBe("?page=3");
    expect(withoutJobParam("?page=3")).toBe("?page=3");
    expect(withoutJobParam("")).toBe("");
  });
});

describe("D-1029: loc in the /jobs address", () => {
  it("keeps loc across filter and page changes", () => {
    visit("/jobs?q=dev&loc=Bengaluru");
    const { result } = renderHook(() => useJobsResultsNavigation());
    expect(result.current.filters).toEqual({ q: "dev", loc: "Bengaluru" });
    act(() => result.current.filter({ ...result.current.filters, workMode: "remote" }));
    expect(window.location.search).toBe("?q=dev&loc=Bengaluru&workMode=remote");
    act(() => result.current.goToPage(2));
    expect(window.location.search).toBe("?q=dev&loc=Bengaluru&workMode=remote&page=2");
  });

  it("drops loc when the address also carries a strict location filter", () => {
    visit("/jobs?q=dev&loc=Bengaluru&location=India");
    const { result } = renderHook(() => useJobsResultsNavigation());
    expect(result.current.filters).toEqual({ q: "dev", location: "India" });
    expect(window.location.search).toBe("?q=dev&location=India");
  });
});
