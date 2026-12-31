// @vitest-environment jsdom
// SEARCH-universal (D-394): the client side of GET /api/search. The answer is
// parsed with the route's own strict schema; the results show the company, the
// title (the link to the original posting), the locations, the honest presence
// label and the one action, "Ask for a referral" (owner, Dec 17 2026, #3031).
import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SEARCH_JOB_LIMIT, type SearchJobHit, type SearchResponse } from "@shared/search";
import { splitLeadingRemote } from "@shared/jobsResults";
import { UNIVERSAL_SEARCH_DEBOUNCE_MS, fetchUniversalSearch, isUniversalSearchInvalid, searchNoMatchLine, useUniversalSearch } from "./universalSearch";
import { UniversalSearchResults } from "./UniversalSearchResults";
import type { UniversalSearchState } from "./universalSearch";
import { jsonResponse, resultJob, resultPage } from "@/pages/jobs/jobsResults.fixtures";

import { LAUNCH_COMPANY_SEED } from "@shared/companyDirectorySeed";
import { reachResolutionInputSchema } from "@shared/reach";
import type * as CompanySearchModule from "./useCompanySearch";
import type * as ReachModule from "@shared/reach";
import type * as ClarityModule from "@/lib/clarity";

const reach = vi.hoisted(() => ({ enabled: false, go: vi.fn(), capture: vi.fn(), search: "" }));
vi.mock("@/_core/auth", () => ({
  useAuth: () => ({ isLoaded: true, isSignedIn: true, userId: "user-7", getToken: async () => "test-token" }),
  useUser: () => ({ user: { fullName: "Ada Byron", primaryEmailAddress: { emailAddress: "ada@example.com" }, emailAddresses: [] } }),
  SignInButton: ({ children }: { children?: React.ReactNode }) => <>{children}</>,
}));
vi.mock("@/hooks/useReferrerAccess", () => ({ useReferrerAccess: () => ({ status: "unverified" }) }));
vi.mock("wouter", () => ({
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
  useLocation: () => ["/explore", reach.go],
  useSearch: () => reach.search,
  useRoute: () => [false, {}],
}));
vi.mock("./useCompanySearch", async original => ({ ...await original<typeof CompanySearchModule>(), COMPANY_TYPEAHEAD_ENABLED: true }));
vi.mock("@shared/reach", async original => ({ ...await original<typeof ReachModule>(), get REACH_TELEMETRY_ENABLED() { return reach.enabled; } }));
vi.mock("@/lib/sentry", () => ({ captureClientError: reach.capture }));
vi.mock("@/lib/clarity", async original => ({ ...await original<typeof ClarityModule>(), trackClarityEvent: vi.fn() }));

import Explore from "../Explore";
const json = (status: number, body: unknown) => ({ ok: status >= 200 && status < 300, status, url: "", json: async () => body });

const job = (over: Partial<SearchJobHit> = {}): SearchJobHit => ({
  id: 1,
  companySlug: "acme",
  companyName: "Acme",
  title: "Product Designer",
  locations: ["Remote", "Bengaluru"],
  applyUrl: "https://acme.com/careers/1",
  publishedAt: "2026-11-20T00:00:00.000Z",
  level: 5,
  referrerPresence: "present",
  ...over,
});

const answer = (over: Partial<SearchResponse> = {}): SearchResponse => ({
  kind: "job-title",
  query: "product designer",
  companies: [],
  discovered: [],
  jobLink: null,
  jobs: [],
  catalogState: "ok",
  ...over,
});

const stub = (status: number, body: unknown) => {
  const fetchMock = vi.fn(async (_input: string) => json(status, body));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
};

const client = () => new QueryClient({ defaultOptions: { queries: { retry: false } } });
const wrapper = ({ children }: { children: React.ReactNode }) => <QueryClientProvider client={client()}>{children}</QueryClientProvider>;
// The released digest adds the "Alert me" offer to job-title results; answer its saved-search read with an empty list.
const renderResults = (ui: React.ReactElement) => {
  vi.stubGlobal("fetch", vi.fn(async (input: string) => input === "/api/seeker-job-alerts" ? json(200, { alerts: [] }) : json(404, {})));
  return render(ui, { wrapper });
};

beforeEach(() => {
  window.history.replaceState({}, "", "/");
  reach.enabled = false;
  reach.search = "";
  reach.go.mockReset();
  reach.capture.mockReset();
  localStorage.clear();
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: true, media: query, addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {}, onchange: null, dispatchEvent: () => false }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); window.history.replaceState({}, "", "/"); });

describe("fetchUniversalSearch", () => {
  it("parses the route's strict answer", async () => {
    const fetchMock = stub(200, answer({ jobs: [job()] }));
    const result = await fetchUniversalSearch("  product designer  ");
    expect(result.jobs.map(item => item.title)).toEqual(["Product Designer"]);
    expect(String(fetchMock.mock.calls[0]?.[0])).toBe("/api/search?q=product+designer");
  });

  it("marks the route's 400 as invalid input and a 5xx or a dropped connection as retryable", async () => {
    stub(400, { error: "Invalid search" });
    const invalid = await fetchUniversalSearch("x").catch((error: unknown) => error);
    expect(isUniversalSearchInvalid(invalid)).toBe(true);
    stub(503, { error: "down" });
    const failed = await fetchUniversalSearch("x").catch((error: unknown) => error);
    expect(failed).toBeInstanceOf(Error);
    expect(isUniversalSearchInvalid(failed)).toBe(false);
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("network"); }));
    const dropped = await fetchUniversalSearch("x").catch((error: unknown) => error);
    expect(dropped).toBeInstanceOf(Error);
    expect(isUniversalSearchInvalid(dropped)).toBe(false);
  });

  it("refuses a shape the route would not send", async () => {
    stub(200, { ...answer(), jobs: [{ ...job(), applyUrl: "not a url" }] });
    await expect(fetchUniversalSearch("x")).rejects.toThrow();
  });

  it("marks locDefault=1 only for the connection's country default (D-514, BUG-2671)", async () => {
    const fetchMock = stub(200, answer());
    await fetchUniversalSearch("Engineer in Bengaluru", "United States", "off", undefined, true);
    expect(String(fetchMock.mock.calls[0]?.[0])).toBe("/api/search?q=Engineer+in+Bengaluru&loc=United+States&locationDetails=1&locDefault=1");
    await fetchUniversalSearch("Engineer in Bengaluru", "United States");
    expect(String(fetchMock.mock.calls[1]?.[0])).toBe("/api/search?q=Engineer+in+Bengaluru&loc=United+States&locationDetails=1");
    await fetchUniversalSearch("Engineer in Bengaluru", "", "off", undefined, true);
    expect(String(fetchMock.mock.calls[2]?.[0])).toBe("/api/search?q=Engineer+in+Bengaluru");
  });
});

describe("useUniversalSearch", () => {
  it("waits for the debounce, then answers with jobs and the catalog state", async () => {
    const fetchMock = stub(200, answer({ jobs: [job()] }));
    const { result } = renderHook(() => useUniversalSearch("product designer", true), { wrapper });
    expect(result.current.status).toBe("loading");
    await waitFor(() => expect(result.current.status).toBe("ready"), { timeout: UNIVERSAL_SEARCH_DEBOUNCE_MS + 2_000 });
    expect(result.current.jobs.map(item => item.id)).toEqual([1]);
    expect(result.current.catalogState).toBe("ok");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("does not turn an unavailable catalog into a no-match", async () => {
    stub(200, answer({ catalogState: "unavailable" }));
    const { result } = renderHook(() => useUniversalSearch("designer", true), { wrapper });
    await waitFor(() => expect(result.current.status).toBe("ready"));
    expect(result.current.noMatch).toBe(false);
  });

  it("carries truthful server copy after exactly one retry", async () => {
    const fetchMock = stub(503, { error: "private server details" });
    const { result } = renderHook(() => useUniversalSearch("designer", true), { wrapper });
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(result.current.status).toBe("loading");
    await waitFor(() => expect(result.current.status).toBe("error"), { timeout: 2_000 });
    expect(result.current.errorMessage).toBe("Search hit a problem on our side. Try again in a moment.");
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(result.current.noMatch).toBe(false);
  });

  it("sends nothing while the switch is off", async () => {
    const fetchMock = stub(200, answer());
    const { result } = renderHook(() => useUniversalSearch("acme", false), { wrapper });
    await act(async () => { await new Promise(resolve => setTimeout(resolve, UNIVERSAL_SEARCH_DEBOUNCE_MS + 100)); });
    expect(result.current.status).toBe("idle");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("reports the place the server ranked when a typed place won over the connection default (D-514, BUG-2671)", async () => {
    const fetchMock = stub(200, answer({
      query: "Engineer in Bengaluru",
      jobs: [job({ title: "Engineering Manager", locations: ["Bengaluru"], locationMatch: true })],
      locationResult: { location: "Bengaluru", state: "matched", query: "Engineer" },
    }));
    const { result } = renderHook(() => useUniversalSearch("Engineer in Bengaluru", true, "United States", undefined, true), { wrapper });
    await waitFor(() => expect(result.current.status).toBe("ready"), { timeout: UNIVERSAL_SEARCH_DEBOUNCE_MS + 2_000 });
    expect(String(fetchMock.mock.calls[0]?.[0])).toBe("/api/search?q=Engineer+in+Bengaluru&loc=United+States&locationDetails=1&locDefault=1");
    expect(result.current.location).toBe("United States");
    expect(result.current.rankedLocation).toBe("Bengaluru");
    expect(result.current.rankedQuery).toBe("Engineer");
    expect(result.current.noMatch).toBe(false);
  });

  it("D-759: exposes no rankedQuery when the server did not split an inline place", async () => {
    stub(200, answer({ query: "engineer", locationResult: { location: "India", state: "matched" } }));
    const { result } = renderHook(() => useUniversalSearch("engineer", true, "India", undefined, true), { wrapper });
    await waitFor(() => expect(result.current.status).toBe("ready"), { timeout: UNIVERSAL_SEARCH_DEBOUNCE_MS + 2_000 });
    expect(result.current.rankedLocation).toBe("India");
    expect(result.current.rankedQuery).toBeUndefined();
  });

  it("D-783: exposes the job-word splitQuery as rankedQuery", async () => {
    stub(200, answer({ query: "engineer jobs", splitQuery: "engineer", jobs: [job({ title: "Software Engineer" })] }));
    const { result } = renderHook(() => useUniversalSearch("engineer jobs", true), { wrapper });
    await waitFor(() => expect(result.current.status).toBe("ready"), { timeout: UNIVERSAL_SEARCH_DEBOUNCE_MS + 2_000 });
    expect(result.current.rankedQuery).toBe("engineer");
    expect(result.current.jobs.map(item => item.title)).toEqual(["Software Engineer"]);
    expect(result.current.noMatch).toBe(false);
  });

  it("SEARCH-jobs-word-place-query (D-845): exposes the remote location result query for a leading jobs word", async () => {
    stub(200, answer({
      query: "jobs remote software engineer",
      splitQuery: "software engineer",
      jobs: [job({ id: 31, title: "Software Engineer", locationMatch: true })],
      locationResult: { location: "remote", state: "matched", query: "software engineer" },
    }));
    const { result } = renderHook(() => useUniversalSearch("jobs remote software engineer", true), { wrapper });
    await waitFor(() => expect(result.current.status).toBe("ready"), { timeout: UNIVERSAL_SEARCH_DEBOUNCE_MS + 2_000 });
    expect(result.current.rankedLocation).toBe("remote");
    expect(result.current.rankedQuery).toBe("software engineer");
    expect(result.current.jobs.map(item => item.id)).toEqual([31]);
    expect(result.current.noMatch).toBe(false);
  });

  it("D-852: exposes a role word that is a company prefix (data jobs) as rankedQuery", async () => {
    stub(200, answer({ query: "data jobs", splitQuery: "data", jobs: [job({ title: "Data Engineer" })] }));
    const { result } = renderHook(() => useUniversalSearch("data jobs", true), { wrapper });
    await waitFor(() => expect(result.current.status).toBe("ready"), { timeout: UNIVERSAL_SEARCH_DEBOUNCE_MS + 2_000 });
    expect(result.current.rankedQuery).toBe("data");
    expect(result.current.jobs.map(item => item.title)).toEqual(["Data Engineer"]);
    expect(result.current.noMatch).toBe(false);
  });

  it("D-765: a company-name answer for 'stripe careers' is not a no-match and carries the company and its jobs", async () => {
    stub(200, answer({
      kind: "company-name", query: "stripe careers",
      companies: [{ slug: "stripe", name: "Stripe", initials: "ST", industry: "Payments", location: "Global", functions: ["Engineering"], blurb: "x", domains: ["stripe.com"], referrerPresence: "present" }],
      jobs: [job({ id: 9, companySlug: "stripe", companyName: "Stripe", title: "Payments Engineer" })],
    }));
    const { result } = renderHook(() => useUniversalSearch("stripe careers", true), { wrapper });
    await waitFor(() => expect(result.current.status).toBe("ready"), { timeout: UNIVERSAL_SEARCH_DEBOUNCE_MS + 2_000 });
    expect(result.current.kind).toBe("company-name");
    expect(result.current.suggestions.map(company => company.slug)).toEqual(["stripe"]);
    expect(result.current.jobs.map(item => item.id)).toEqual([9]);
    expect(result.current.noMatch).toBe(false);
  });

  it("D-777: flags a bare remote-jobs answer as the remote work-mode list", async () => {
    stub(200, answer({ query: "remote jobs", jobs: [job({ id: 12, locationMatch: true })], locationResult: { location: "remote", state: "matched" } }));
    const { result } = renderHook(() => useUniversalSearch("remote jobs", true, "India", undefined, true), { wrapper });
    await waitFor(() => expect(result.current.status).toBe("ready"), { timeout: UNIVERSAL_SEARCH_DEBOUNCE_MS + 2_000 });
    expect(result.current.remoteJobs).toBe(true);
    expect(result.current.rankedLocation).toBe("remote");
    expect(result.current.rankedQuery).toBeUndefined();
  });

  it("D-795: exposes splitPlaceOnly with an empty rankedQuery for a place-only job query", async () => {
    stub(200, answer({
      query: "jobs in bengaluru", splitPlaceOnly: true, jobs: [job({ id: 13, title: "Backend Engineer", locations: ["Bengaluru"] })],
      locationResult: { location: "bengaluru", state: "matched" },
    }));
    const { result } = renderHook(() => useUniversalSearch("jobs in bengaluru", true, "India", undefined, true), { wrapper });
    await waitFor(() => expect(result.current.status).toBe("ready"), { timeout: UNIVERSAL_SEARCH_DEBOUNCE_MS + 2_000 });
    expect(result.current.splitPlaceOnly).toBe(true);
    expect(result.current.rankedQuery).toBe("");
    expect(result.current.rankedLocation).toBe("bengaluru");
    expect(result.current.jobs.map(item => item.title)).toEqual(["Backend Engineer"]);
  });

  it("D-813: exposes splitWorkMode and splitLocation for a remote-in-place answer", async () => {
    stub(200, answer({
      query: "remote in india", splitWorkMode: "remote", splitLocation: "india",
      jobs: [job({ id: 14, locationMatch: true })], locationResult: { location: "india", state: "matched" },
    }));
    const { result } = renderHook(() => useUniversalSearch("remote in india", true, "United States", undefined, true), { wrapper });
    await waitFor(() => expect(result.current.status).toBe("ready"), { timeout: UNIVERSAL_SEARCH_DEBOUNCE_MS + 2_000 });
    expect(result.current.splitWorkMode).toBe("remote");
    expect(result.current.splitLocation).toBe("india");
    expect(result.current.rankedLocation).toBe("india");
    expect(result.current.jobs.map(item => item.id)).toEqual([14]);
  });

  it("D-861: exposes splitWorkMode and splitLocation for a work-from-home-in-place answer", async () => {
    stub(200, answer({
      query: "work from home jobs in india", splitWorkMode: "remote", splitLocation: "india",
      jobs: [job({ id: 16, locationMatch: true })], locationResult: { location: "india", state: "matched" },
    }));
    const { result } = renderHook(() => useUniversalSearch("work from home jobs in india", true, "United States", undefined, true), { wrapper });
    await waitFor(() => expect(result.current.status).toBe("ready"), { timeout: UNIVERSAL_SEARCH_DEBOUNCE_MS + 2_000 });
    expect(result.current.splitWorkMode).toBe("remote");
    expect(result.current.splitLocation).toBe("india");
    expect(result.current.rankedLocation).toBe("india");
    expect(result.current.rankedQuery).toBeUndefined();
    expect(result.current.jobs.map(item => item.id)).toEqual([16]);
  });

  it.each(["work from home", "wfh", "work from anywhere", "work from home jobs", "wfh jobs", "remote work from home"])("D-796: flags %j as the remote work-mode list", async query => {
    stub(200, answer({ query, jobs: [job({ id: 12, locationMatch: true })], locationResult: { location: "remote", state: "matched" } }));
    const { result } = renderHook(() => useUniversalSearch(query, true, "India", undefined, true), { wrapper });
    await waitFor(() => expect(result.current.status).toBe("ready"), { timeout: UNIVERSAL_SEARCH_DEBOUNCE_MS + 2_000 });
    expect(result.current.remoteJobs).toBe(true);
    expect(result.current.rankedLocation).toBe("remote");
    expect(result.current.rankedQuery).toBeUndefined();
  });

  it.each(["remote work jobs", "remote work roles", "work remote jobs"])("D-830: flags %j as the remote work-mode list", async query => {
    stub(200, answer({ query, jobs: [job({ id: 12, locationMatch: true })], locationResult: { location: "remote", state: "matched" } }));
    const { result } = renderHook(() => useUniversalSearch(query, true, "India", undefined, true), { wrapper });
    await waitFor(() => expect(result.current.status).toBe("ready"), { timeout: UNIVERSAL_SEARCH_DEBOUNCE_MS + 2_000 });
    expect(result.current.remoteJobs).toBe(true);
    expect(result.current.rankedLocation).toBe("remote");
    expect(result.current.rankedQuery).toBeUndefined();
  });

  it.each([
    ["remote work engineer", "engineer"],
    ["remote work data analyst", "data analyst"],
    ["work remote engineer", "engineer"],
  ] as const)("D-830: carries splitWorkMode remote and splitQuery %j for %j", async (query, words) => {
    stub(200, answer({ query, splitWorkMode: "remote", splitQuery: words, jobs: [job({ id: 15, locationMatch: true })], locationResult: { location: "remote", state: "matched", query: words } }));
    const { result } = renderHook(() => useUniversalSearch(query, true), { wrapper });
    await waitFor(() => expect(result.current.status).toBe("ready"), { timeout: UNIVERSAL_SEARCH_DEBOUNCE_MS + 2_000 });
    expect(result.current.splitWorkMode).toBe("remote");
    expect(result.current.splitQuery).toBe(words);
    expect(result.current.rankedQuery).toBe(words);
    expect(result.current.remoteJobs).toBe(false);
  });

  it.each([["hybrid jobs", "hybrid"], ["onsite jobs", "onsite"], ["work from office", "onsite"]])("D-811: carries splitWorkMode %s for %j", async (query, mode) => {
    stub(200, answer({ query, splitWorkMode: mode as "hybrid" | "onsite", jobs: [job({ id: 14 })] }));
    const { result } = renderHook(() => useUniversalSearch(query, true), { wrapper });
    await waitFor(() => expect(result.current.status).toBe("ready"), { timeout: UNIVERSAL_SEARCH_DEBOUNCE_MS + 2_000 });
    expect(result.current.splitWorkMode).toBe(mode);
    expect(result.current.remoteJobs).toBe(false);
  });

  it("D-811: carries splitWorkMode and splitQuery for hybrid engineer", async () => {
    stub(200, answer({ query: "hybrid engineer", splitWorkMode: "hybrid", splitQuery: "engineer", jobs: [job({ id: 15 })] }));
    const { result } = renderHook(() => useUniversalSearch("hybrid engineer", true), { wrapper });
    await waitFor(() => expect(result.current.status).toBe("ready"), { timeout: UNIVERSAL_SEARCH_DEBOUNCE_MS + 2_000 });
    expect(result.current.splitWorkMode).toBe("hybrid");
    expect(result.current.splitQuery).toBe("engineer");
    expect(result.current.rankedQuery).toBe("engineer");
  });
});

describe("SEARCH-for-connector-query (D-964): the remote answer keeps the role without the connector for", () => {
  it.each([
    ["remote jobs for software engineer", "software engineer"],
    ["remote work for data analyst", "data analyst"],
  ] as const)("%j exposes %j as rankedQuery in Remote", async (query, words) => {
    stub(200, answer({
      query,
      jobs: [job({ id: 41, title: "Software Engineer", locationMatch: true })],
      locationResult: { location: "remote", state: "matched", query: splitLeadingRemote(query)?.query },
    }));
    const { result } = renderHook(() => useUniversalSearch(query, true), { wrapper });
    await waitFor(() => expect(result.current.status).toBe("ready"), { timeout: UNIVERSAL_SEARCH_DEBOUNCE_MS + 2_000 });
    expect(result.current.rankedLocation).toBe("remote");
    expect(result.current.rankedQuery).toBe(words);
    expect(result.current.remoteJobs).toBe(false);
    expect(result.current.splitWorkMode).toBeUndefined();
  });
});

describe("UniversalSearchResults", () => {
  const ready = (over: Partial<SearchResponse> & Partial<Pick<UniversalSearchState, "suggestions" | "location" | "rankedLocation" | "rankedQuery" | "remoteJobs" | "splitPlaceOnly" | "splitWorkMode" | "splitLocation">> = {}) => ({
    status: "ready" as const, query: "product designer", kind: "job-title" as const,
    suggestions: [], discovered: [], jobLink: null, jobs: [], catalogState: "ok" as const, noMatch: false,
    retry: () => undefined, ...over,
  });

  it("EXPLORE-results-change-search (D-14000): a ready result offers a 44 px Change search button that calls onChangeSearch", () => {
    const onChangeSearch = vi.fn();
    renderResults(<UniversalSearchResults state={ready({ jobs: [job()] })} onOpenJobLink={vi.fn()} onChangeSearch={onChangeSearch} />);
    const button = screen.getByRole("button", { name: "Change search" });
    expect(button.getAttribute("type")).toBe("button");
    expect(button.closest("section")).toBe(screen.getByTestId("universal-search-results"));
    expect(button.className.split(/\s+/).some(name => name === "g-hit" || name === "min-h-11")).toBe(true);
    const heading = screen.getByRole("heading", { name: "Product Designer" });
    expect(button.compareDocumentPosition(heading) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    fireEvent.click(button);
    expect(onChangeSearch).toHaveBeenCalledTimes(1);
  });

  it("EXPLORE-results-change-search (D-14000): renders no Change search button without the prop or when there are no results", () => {
    const { unmount } = renderResults(<UniversalSearchResults state={ready({ jobs: [job()] })} onOpenJobLink={vi.fn()} />);
    expect(screen.queryByRole("button", { name: "Change search" })).toBeNull();
    unmount();
    renderResults(<UniversalSearchResults state={ready({ query: "tata", aliasFor: { query: "tata", slug: "tcs", name: "TCS" } })} onOpenJobLink={vi.fn()} onChangeSearch={vi.fn()} />);
    expect(screen.getByTestId("universal-search-results")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Change search" })).toBeNull();
  });

  it("lists a job with its company, locations, presence label, its title as the posting link and one action", () => {
    const onOpenJobLink = vi.fn();
    renderResults(<UniversalSearchResults state={ready({ jobs: [job()] })} onOpenJobLink={onOpenJobLink} />);
    expect(screen.getByRole("heading", { name: "Product Designer" })).toBeTruthy();
    expect(screen.getByText("Acme · Remote · Bengaluru")).toBeTruthy();
    expect(screen.getByText("Referrers here")).toBeTruthy();
    const posting = screen.getByRole("link", { name: "Product Designer" });
    expect(posting.getAttribute("href")).toBe("https://acme.com/careers/1");
    expect(document.getElementById(posting.getAttribute("aria-describedby") ?? "")?.textContent).toBe("Original posting at Acme, opens in a new tab");
    expect(posting.getAttribute("target")).toBe("_blank");
    expect(posting.getAttribute("rel")).toBe("noopener noreferrer");
    expect(screen.getAllByRole("link")).toEqual([posting]);
    expect(screen.queryByRole("link", { name: /careers site/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Ask for a referral/ }));
    expect(onOpenJobLink).toHaveBeenCalledWith("acme", "https://acme.com/careers/1", job());
    expect(onOpenJobLink).toHaveBeenCalledTimes(1);
  });

  it("D-1026: a shorthand answer says which company it resolved to, above the results, and a name match says nothing", () => {
    const aliasFor = { query: "tata", slug: "tcs", name: "TCS" };
    const { unmount } = renderResults(<UniversalSearchResults state={ready({ query: "tata", jobs: [job({ companySlug: "tcs", companyName: "TCS" })], aliasFor })} onOpenJobLink={vi.fn()} />);
    const caption = screen.getByTestId("alias-caption");
    expect(caption.textContent).toBe("Showing TCS for tata.");
    expect(caption.querySelector("button, a")).toBeNull();
    const heading = screen.getByRole("heading", { name: "Product Designer" });
    expect(caption.compareDocumentPosition(heading) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    unmount();
    renderResults(<UniversalSearchResults state={ready({ query: "TCS", jobs: [job({ companySlug: "tcs", companyName: "TCS" })] })} onOpenJobLink={vi.fn()} />);
    expect(screen.queryByTestId("alias-caption")).toBeNull();
    expect(screen.queryByText(/^Showing .+ for .+\.$/)).toBeNull();
    unmount();
    renderResults(<UniversalSearchResults state={ready({ query: "tata", aliasFor })} onOpenJobLink={vi.fn()} />);
    expect(screen.getByTestId("alias-caption").textContent).toBe("Showing TCS for tata.");
  });

  it("D-755/D-452 (8): shows when the job list was last updated and nothing when the answer has no time", () => {
    const updatedAt = new Date(Date.now() - 12 * 60_000).toISOString();
    const { unmount } = renderResults(<UniversalSearchResults state={ready({ jobs: [job()], updatedAt })} onOpenJobLink={vi.fn()} />);
    const time = screen.getByText("Updated 12 min ago").closest("time");
    expect(time?.getAttribute("datetime")).toBe(updatedAt);
    unmount();
    renderResults(<UniversalSearchResults state={ready({ jobs: [job()] })} onOpenJobLink={vi.fn()} />);
    expect(screen.queryByText(/Updated /)).toBeNull();
  });

  it("WALL-job-marker (D-568): shows the plain sentence for a job with a live post and opens that post's ask link", async () => {
    const onOpenJobLink = vi.fn();
    const hit = job();
    vi.stubGlobal("fetch", vi.fn(async (input: string) => input.startsWith("/api/wall/job-markers?")
      ? json(200, { markers: [{ url: hit.applyUrl, opportunityId: 42 }] })
      : input === "/api/seeker-job-alerts" ? json(200, { alerts: [] }) : json(404, {})));
    render(<UniversalSearchResults state={ready({ jobs: [hit] })} onOpenJobLink={onOpenJobLink} />, { wrapper });
    await waitFor(() => expect(screen.getByTestId("wall-job-marker").textContent).toBe("A verified employee refers for this role"));
    fireEvent.click(screen.getByRole("button", { name: /Ask for a referral/ }));
    expect(reach.go).toHaveBeenCalledWith(`/ask?post=42&job=${encodeURIComponent(hit.applyUrl)}`);
    expect(onOpenJobLink).not.toHaveBeenCalled();
  });

  it("links a full first page to the whole list on /jobs for the same words and place, and not a short one (#3396)", () => {
    const many = Array.from({ length: 20 }, (_, i) => job({ id: 1000 + i, applyUrl: `https://acme.com/careers/${i}` }));
    const { unmount } = renderResults(<UniversalSearchResults state={ready({ jobs: many, location: "London" } as Parameters<typeof ready>[0])} onOpenJobLink={vi.fn()} />);
    const all = screen.getByRole("link", { name: "See all jobs for “product designer”" });
    expect(all.getAttribute("href")).toBe("/jobs?q=product+designer&loc=London");
    // EXPLORE-results-touch-targets: the See all link is an inline anchor; it carries the phone 44px
    // hit expansion so the target is not the 20px text line, with label, href and desktop box unchanged.
    expect(all.className.split(/\s+/)).toContain("g-hit");
    unmount();
    renderResults(<UniversalSearchResults state={ready({ jobs: many.slice(0, 19) })} onOpenJobLink={vi.fn()} />);
    expect(screen.queryByRole("link", { name: /See all jobs/ })).toBeNull();
  });

  it("D-1029: names the ranked total on See all jobs from the paged answer, not locationTotal", async () => {
    const many = Array.from({ length: 20 }, (_, i) => job({ id: 1000 + i, applyUrl: `https://acme.com/careers/${i}` }));
    const page = resultPage({ jobs: Array.from({ length: 50 }, (_, i) => resultJob(i + 1)), total: 11800, locationTotal: 324, nextOffset: 50 });
    const fetchMock = vi.fn(async (input: string) => {
      if (input.startsWith("/api/jobs/results?")) return jsonResponse(page);
      if (input.startsWith("/api/wall/job-markers?")) return jsonResponse({ markers: [] });
      if (input === "/api/seeker-job-alerts") return json(200, { alerts: [] });
      return json(404, {});
    });
    vi.stubGlobal("fetch", fetchMock);
    render(<UniversalSearchResults state={ready({ query: "dev", location: "Bengaluru", rankedLocation: "Bengaluru", jobs: many })} onOpenJobLink={vi.fn()} />, { wrapper });
    const link = await screen.findByRole("link", { name: "See all 11,800 jobs for “dev”" });
    expect(link.getAttribute("href")).toBe("/jobs?q=dev&loc=Bengaluru");
  });

  it("D-1020: names the worldwide count on See all jobs when there is no place", async () => {
    const many = Array.from({ length: 20 }, (_, i) => job({ id: 1000 + i, applyUrl: `https://acme.com/careers/${i}` }));
    const page = resultPage({ jobs: Array.from({ length: 50 }, (_, i) => resultJob(i + 1)), total: 11800, nextOffset: 50 });
    const fetchMock = vi.fn(async (input: string) => {
      if (input.startsWith("/api/jobs/results?")) return jsonResponse(page);
      if (input.startsWith("/api/wall/job-markers?")) return jsonResponse({ markers: [] });
      if (input === "/api/seeker-job-alerts") return json(200, { alerts: [] });
      return json(404, {});
    });
    vi.stubGlobal("fetch", fetchMock);
    render(<UniversalSearchResults state={ready({ query: "dev", jobs: many })} onOpenJobLink={vi.fn()} />, { wrapper });
    const link = await screen.findByRole("link", { name: "See all 11,800 jobs for “dev”" });
    expect(link.getAttribute("href")).toBe("/jobs?q=dev");
  });

  it("D-1020: keeps the numberless label when the paged answer carries no count", async () => {
    const many = Array.from({ length: 20 }, (_, i) => job({ id: 1000 + i, applyUrl: `https://acme.com/careers/${i}` }));
    renderResults(<UniversalSearchResults state={ready({ query: "dev", location: "Bengaluru", rankedLocation: "Bengaluru", jobs: many })} onOpenJobLink={vi.fn()} />);
    const link = await screen.findByRole("link", { name: "See all jobs for “dev”" });
    expect(link.getAttribute("href")).toBe("/jobs?q=dev&loc=Bengaluru");
  });

  it("D-1020: uses the singular job for a count of one", async () => {
    const many = Array.from({ length: 20 }, (_, i) => job({ id: 1000 + i, applyUrl: `https://acme.com/careers/${i}` }));
    const page = resultPage({ jobs: [resultJob(1)], total: 1, locationTotal: 1, nextOffset: null });
    const fetchMock = vi.fn(async (input: string) => {
      if (input.startsWith("/api/jobs/results?")) return jsonResponse(page);
      if (input.startsWith("/api/wall/job-markers?")) return jsonResponse({ markers: [] });
      if (input === "/api/seeker-job-alerts") return json(200, { alerts: [] });
      return json(404, {});
    });
    vi.stubGlobal("fetch", fetchMock);
    render(<UniversalSearchResults state={ready({ query: "dev", location: "Bengaluru", rankedLocation: "Bengaluru", jobs: many })} onOpenJobLink={vi.fn()} />, { wrapper });
    const link = await screen.findByRole("link", { name: "See all 1 job for “dev”" });
    expect(link.getAttribute("href")).toBe("/jobs?q=dev&loc=Bengaluru");
  });

  it("shows numbered pages and Next for a full first page, ranked with the chosen place first (#3396 follow-up)", async () => {
    const many = Array.from({ length: 20 }, (_, i) => job({ id: 1000 + i, applyUrl: `https://acme.com/careers/${i}` }));
    const page = resultPage({ jobs: Array.from({ length: 50 }, (_, i) => resultJob(i + 1)), total: 120, nextOffset: 50 });
    const fetchMock = vi.fn(async (input: string) => {
      if (input.startsWith("/api/jobs/results?")) return jsonResponse(page);
      if (input.startsWith("/api/wall/job-markers?")) return jsonResponse({ markers: [] });
      if (input === "/api/seeker-job-alerts") return json(200, { alerts: [] });
      return json(404, {});
    });
    vi.stubGlobal("fetch", fetchMock);
    render(<UniversalSearchResults state={ready({ jobs: many, location: "London" } as Parameters<typeof ready>[0])} onOpenJobLink={vi.fn()} />, { wrapper });
    const nav = await screen.findByRole("navigation", { name: "Job results pages" });
    expect(within(nav).getByRole("button", { name: "Next page" })).toBeTruthy();
    expect(within(nav).getByRole("button", { name: "Page 3" })).toBeTruthy();
    expect(screen.getByText("120")).toBeTruthy();
    expect(fetchMock.mock.calls.map(([url]) => String(url))).toContain("/api/jobs/results?q=product+designer&explore=1&sort=relevant&loc=London&offset=0");
    fireEvent.click(within(nav).getByRole("button", { name: "Next page" }));
    await waitFor(() => expect(fetchMock.mock.calls.map(([url]) => String(url))).toContain("/api/jobs/results?q=product+designer&explore=1&sort=relevant&loc=London&offset=50"));
  });

  it("keeps the D-441 location split and truthful count in the paged results (D-728)", async () => {
    const many = Array.from({ length: 20 }, (_, i) => job({ id: 1000 + i, applyUrl: `https://acme.com/careers/${i}` }));
    const page = resultPage({
      jobs: [resultJob(1, { locations: ["Bengaluru"], locationMatch: true }), resultJob(2, { locations: ["London"], locationMatch: false })],
      total: 11565, locationTotal: 505, nextOffset: null,
    });
    const fetchMock = vi.fn(async (input: string) => {
      if (input.startsWith("/api/jobs/results?")) return jsonResponse(page);
      if (input.startsWith("/api/wall/job-markers?")) return jsonResponse({ markers: [] });
      if (input === "/api/seeker-job-alerts") return json(200, { alerts: [] });
      return json(404, {});
    });
    vi.stubGlobal("fetch", fetchMock);
    render(<UniversalSearchResults state={ready({ jobs: many, location: "India" } as Parameters<typeof ready>[0])} onOpenJobLink={vi.fn()} />, { wrapper });
    expect(await screen.findByRole("list", { name: "Matching jobs in India" })).toBeTruthy();
    expect(screen.getByRole("list", { name: "Matching jobs in other locations" })).toBeTruthy();
    expect(screen.getAllByRole("status").map(node => node.textContent?.replace(/\s+/g, " ").trim()).find(text => text?.includes("across all locations"))).toBe("505 in India · 11,565 across all locations");
  });

  it("says the in-location jobs are not on this page on a later paged result (D-750)", async () => {
    const many = Array.from({ length: 20 }, (_, i) => job({ id: 1000 + i, applyUrl: `https://acme.com/careers/${i}` }));
    const page = resultPage({
      jobs: Array.from({ length: 50 }, (_, i) => resultJob(i + 1, { locations: ["London"], locationMatch: false })),
      total: 11565, locationTotal: 507, nextOffset: null,
    });
    const fetchMock = vi.fn(async (input: string) => {
      if (input.startsWith("/api/jobs/results?")) return jsonResponse(page);
      if (input.startsWith("/api/wall/job-markers?")) return jsonResponse({ markers: [] });
      if (input === "/api/seeker-job-alerts") return json(200, { alerts: [] });
      return json(404, {});
    });
    vi.stubGlobal("fetch", fetchMock);
    window.history.replaceState({}, "", "/explore?q=product+designer&location=India&page=12");
    render(<UniversalSearchResults state={{ ...ready(), jobs: many, rankedLocation: "India", locationState: "none" }} onOpenJobLink={vi.fn()} />, { wrapper });
    const notice = await screen.findByTestId("universal-search-no-location-jobs");
    expect(screen.getByText(/^No .*jobs in /)).toBe(notice);
    expect(notice.textContent).toBe("No more jobs in India on this page. Here are jobs in other locations.");
    expect(notice.textContent).not.toContain("No matching jobs in India right now");
    expect(screen.getAllByRole("status").map(node => node.textContent?.replace(/\s+/g, " ").trim()).find(text => text?.includes("across all locations"))).toBe("507 in India · 11,565 across all locations");
    expect(fetchMock.mock.calls.map(([url]) => String(url))).toContain("/api/jobs/results?q=product+designer&explore=1&sort=relevant&loc=India&offset=550");
  });

  it("D-755/D-452 (8): the paged /explore list shows the updatedAt from /api/jobs/results", async () => {
    const many = Array.from({ length: 20 }, (_, i) => job({ id: 1000 + i, applyUrl: `https://acme.com/careers/${i}` }));
    const updatedAt = new Date(Date.now() - 12 * 60_000).toISOString();
    const page = resultPage({ jobs: Array.from({ length: 50 }, (_, i) => resultJob(i + 1)), total: 120, nextOffset: 50, updatedAt });
    const fetchMock = vi.fn(async (input: string) => {
      if (input.startsWith("/api/jobs/results?")) return jsonResponse(page);
      if (input.startsWith("/api/wall/job-markers?")) return jsonResponse({ markers: [] });
      if (input === "/api/seeker-job-alerts") return json(200, { alerts: [] });
      return json(404, {});
    });
    vi.stubGlobal("fetch", fetchMock);
    render(<UniversalSearchResults state={ready({ jobs: many, location: "London" } as Parameters<typeof ready>[0])} onOpenJobLink={vi.fn()} />, { wrapper });
    const time = (await screen.findByText("Updated 12 min ago")).closest("time");
    expect(time?.getAttribute("datetime")).toBe(updatedAt);
  });

  it("says a request goes to the company's employees as they join when it has none (D-439)", () => {
    renderResults(<UniversalSearchResults state={ready({ jobs: [job({ referrerPresence: "none" })] })} onOpenJobLink={vi.fn()} />);
    expect(screen.getByText(/Request now · goes to .+ employees as they join/)).toBeTruthy();
    expect(screen.queryByText("Referrers here")).toBeNull();
  });

  it("shows a resolved posting with its role and company as the posting link and one action", () => {
    const onOpenJobLink = vi.fn();
    renderResults(<UniversalSearchResults
      state={ready({ kind: "job-link", jobLink: { url: "https://boards.greenhouse.io/acme/jobs/123", companySlug: "acme", companyName: "Acme", roleTitle: "Product Designer", employerConfidence: "direct-domain", status: "fresh" } })}
      onOpenJobLink={onOpenJobLink}
    />);
    const posting = screen.getByRole("link", { name: "Product Designer at Acme" });
    expect(posting.getAttribute("href")).toBe("https://boards.greenhouse.io/acme/jobs/123");
    expect(posting.getAttribute("target")).toBe("_blank");
    expect(posting.getAttribute("rel")).toBe("noopener noreferrer");
    expect(screen.queryByRole("link", { name: /careers site/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Ask for a referral/ }));
    expect(onOpenJobLink).toHaveBeenCalledWith("acme", "https://boards.greenhouse.io/acme/jobs/123");
    expect(onOpenJobLink).toHaveBeenCalledTimes(1);
  });

  it("explains an unmatched posting without inferring referrer availability", () => {
    const onOpenJobLink = vi.fn();
    renderResults(<UniversalSearchResults
      state={ready({ kind: "job-link", jobLink: { url: "https://boards.greenhouse.io/zeta/jobs/1", companySlug: null, companyName: null, roleTitle: "Engineer", employerConfidence: "ambiguous", status: "fresh" } })}
      onOpenJobLink={onOpenJobLink}
    />);
    expect(screen.queryByRole("button", { name: /Ask for a referral/ })).toBeNull();
    expect(screen.getByText(/We could not match this posting to a company in the directory\./)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Request this company" }).getAttribute("href")).toBe("/invite");
    // EXPLORE-results-touch-targets: the same inline TEXT_LINK class carries the phone 44px hit expansion.
    expect(screen.getByRole("link", { name: "Request this company" }).className.split(/\s+/)).toContain("g-hit");
    expect(screen.getByRole("link", { name: "Engineer" }).getAttribute("href")).toBe("https://boards.greenhouse.io/zeta/jobs/1");
    expect(screen.queryByRole("link", { name: /careers site/ })).toBeNull();
    expect(screen.queryByText(/referral door|open the door|no referrers/i)).toBeNull();
    expect(onOpenJobLink).not.toHaveBeenCalled();
  });

  // SEARCH-company-first-jobs (D-426, D-360 (3)): a search that names a company lists that company's own jobs first;
  // another company's job that only mentions the name is labelled as such, never shown as the named company's.
  const company = (slug: string, name: string) => ({
    slug, name, initials: name.slice(0, 2).toUpperCase(), industry: "Technology", location: "Global", functions: ["Engineering"],
    blurb: `Find a warmer path into ${name}.`, domains: [`${slug}.com`], referrerPresence: "none" as const,
  });
  const listNames = () => screen.queryAllByRole("list").map(list => list.getAttribute("aria-label"));

  it("a worldwide company with no jobs of its own: other companies' mentions are labelled, never shown as its jobs", () => {
    renderResults(<UniversalSearchResults
      state={ready({ query: "google", kind: "company-name", discovered: [{ name: "Google", domain: "google.com", source: "wikidata" }],
        jobs: [job({ id: 7, companySlug: "openai", companyName: "OpenAI", title: "Partner Applied AI Engineer, Google Cloud" })] })}
      onOpenJobLink={vi.fn()}
    />);
    expect(listNames()).toEqual(["Other jobs that mention “google”"]);
    expect(screen.getByRole("heading", { name: "Other jobs that mention “google”" })).toBeTruthy();
    expect(screen.queryByText(/Jobs at Google/)).toBeNull();
    expect(screen.getByText("Partner Applied AI Engineer, Google Cloud")).toBeTruthy();
  });

  it("a directory company lists its own jobs first, then other companies' mentions", () => {
    renderResults(<UniversalSearchResults
      state={ready({ query: "Stripe ", kind: "company-name", suggestions: [company("stripe", "Stripe")],
        jobs: [
          job({ id: 1, companySlug: "acme", companyName: "Acme", title: "Stripe Payments Integrator" }),
          job({ id: 2, companySlug: "stripe", companyName: "Stripe", title: "Data Analyst" }),
        ] })}
      onOpenJobLink={vi.fn()}
    />);
    expect(listNames()).toEqual(["Jobs at Stripe", "Other jobs that mention “Stripe”"]);
    const [own, other] = screen.getAllByRole("list");
    expect(within(own).getByText("Data Analyst")).toBeTruthy();
    expect(within(other).getByText("Stripe Payments Integrator")).toBeTruthy();
  });

  it("a named company with only its own jobs shows one list under its name", () => {
    renderResults(<UniversalSearchResults
      state={ready({ query: "stripe", kind: "company-name", suggestions: [company("stripe", "Stripe")],
        jobs: [job({ id: 2, companySlug: "stripe", companyName: "Stripe", title: "Data Analyst" })] })}
      onOpenJobLink={vi.fn()}
    />);
    expect(listNames()).toEqual(["Jobs at Stripe"]);
    expect(screen.queryByText(/Other jobs that mention/)).toBeNull();
  });

  it("D-768: a company-website answer names the resolved company and links See all jobs by its name", () => {
    renderResults(<UniversalSearchResults
      state={ready({ query: "stripe.com", kind: "company-website", suggestions: [company("stripe", "Stripe")],
        jobs: Array.from({ length: 20 }, (_, index) => job({ id: index + 1, companySlug: "stripe", companyName: "Stripe", title: `Stripe Role ${index + 1}` })) })}
      onOpenJobLink={vi.fn()}
    />);
    expect(listNames()).toEqual(["Jobs at Stripe"]);
    expect(screen.getByRole("link", { name: "See all jobs for “Stripe”" }).getAttribute("href")).toBe("/jobs?q=Stripe");
  });

  it("SEARCH-careers-page-url (D-819): a pasted careers page URL names the resolved company and links See all jobs by its name", () => {
    renderResults(<UniversalSearchResults
      state={ready({ query: "https://stripe.com/careers", kind: "company-website", suggestions: [company("stripe", "Stripe")],
        jobs: Array.from({ length: 20 }, (_, index) => job({ id: index + 1, companySlug: "stripe", companyName: "Stripe", title: `Stripe Role ${index + 1}` })) })}
      onOpenJobLink={vi.fn()}
    />);
    expect(listNames()).toEqual(["Jobs at Stripe"]);
    const seeAll = screen.getByRole("link", { name: "See all jobs for “Stripe”" });
    expect(seeAll.getAttribute("href")).toBe("/jobs?q=Stripe");
    expect(seeAll.getAttribute("href")).not.toContain("stripe.com");
  });

  it("D-768: a company-website answer labels other companies' mentions by the company name, not the URL", () => {
    renderResults(<UniversalSearchResults
      state={ready({ query: "stripe.com", kind: "company-website", suggestions: [company("stripe", "Stripe")],
        jobs: [
          job({ id: 1, companySlug: "stripe", companyName: "Stripe", title: "Data Analyst" }),
          job({ id: 2, companySlug: "acme", companyName: "Acme", title: "Stripe Payments Integrator" }),
        ] })}
      onOpenJobLink={vi.fn()}
    />);
    expect(listNames()).toEqual(["Jobs at Stripe", "Other jobs that mention “Stripe”"]);
  });

  it("a title search keeps the one plain job list", () => {
    renderResults(<UniversalSearchResults state={ready({ query: "data analyst", jobs: [job({ title: "Data Analyst" })] })} onOpenJobLink={vi.fn()} />);
    expect(listNames()).toEqual(["Jobs"]);
    expect(screen.queryByRole("heading", { name: /^(Jobs at|Other jobs that mention)/ })).toBeNull();
  });

  it("offers a job-title alert while keeping the results section silent when the answer has no result of its own", () => {
    const { container } = renderResults(<UniversalSearchResults state={ready()} onOpenJobLink={vi.fn()} />);
    expect(screen.getByRole("region", { name: "Search results" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Alert me to new matching jobs" })).toBeTruthy();
    expect(container.textContent).toContain("Saves “product designer”.");
  });

  it("labels matching jobs with the place the server ranked and saves the split words and place (BUG-2671, D-759)", () => {
    renderResults(<UniversalSearchResults
      state={ready({ query: "Engineer in Bengaluru", location: "United States", rankedLocation: "Bengaluru", rankedQuery: "Engineer",
        jobs: [job({ title: "Engineering Manager", locations: ["Bengaluru"], locationMatch: true })] })}
      onOpenJobLink={vi.fn()}
    />);
    expect(within(screen.getByRole("list", { name: "Matching jobs in Bengaluru" })).getByText("Engineering Manager")).toBeTruthy();
    expect(screen.getByText(/Saves “Engineer” in Bengaluru\./)).toBeTruthy();
  });

  it("D-759: uses the split words and place for the paged list, the See all jobs link and the alert offer", async () => {
    const many = Array.from({ length: 20 }, (_, i) => job({ id: 1000 + i, applyUrl: `https://acme.com/careers/${i}` }));
    const page = resultPage({
      jobs: Array.from({ length: 50 }, (_, i) => resultJob(i + 1, { locations: ["Bengaluru"], locationMatch: true })),
      total: 11706, locationTotal: 334, nextOffset: 50,
    });
    const fetchMock = vi.fn(async (input: string) => {
      if (input.startsWith("/api/jobs/results?")) return jsonResponse(page);
      if (input.startsWith("/api/wall/job-markers?")) return jsonResponse({ markers: [] });
      if (input === "/api/seeker-job-alerts") return json(200, { alerts: [] });
      return json(404, {});
    });
    vi.stubGlobal("fetch", fetchMock);
    render(<UniversalSearchResults state={ready({ query: "Engineer in Bengaluru", location: "India", rankedLocation: "Bengaluru", rankedQuery: "Engineer", jobs: many })} onOpenJobLink={vi.fn()} />, { wrapper });
    await screen.findByRole("list", { name: "Matching jobs in Bengaluru" });
    expect(fetchMock.mock.calls.map(([url]) => String(url))).toContain("/api/jobs/results?q=Engineer&explore=1&sort=relevant&loc=Bengaluru&offset=0");
    const count = screen.getAllByRole("status").map(node => node.textContent?.replace(/\s+/g, " ").trim()).find(text => text?.includes("across all locations"));
    expect(count).toBe("334 in Bengaluru · 11,706 across all locations");
    expect((await screen.findByRole("link", { name: "See all 11,706 jobs for “Engineer in Bengaluru”" })).getAttribute("href")).toBe("/jobs?q=Engineer&loc=Bengaluru");
    expect(screen.getByText(/Saves “Engineer” in Bengaluru\./)).toBeTruthy();
  });

  it("D-759: without a split keeps the raw query and the explicit place for the link and alert", () => {
    const many = Array.from({ length: 20 }, (_, i) => job({ id: 1000 + i, applyUrl: `https://acme.com/careers/${i}` }));
    renderResults(<UniversalSearchResults state={ready({ query: "product designer", location: "India", rankedLocation: "India", jobs: many })} onOpenJobLink={vi.fn()} />);
    expect(screen.getByRole("link", { name: "See all jobs for “product designer”" }).getAttribute("href")).toBe("/jobs?q=product+designer&loc=India");
    expect(screen.getByText(/Saves “product designer” in India\./)).toBeTruthy();
  });

  it("D-783: uses the job-word split words for the paged list, the See all jobs link and the alert offer", async () => {
    const many = Array.from({ length: 20 }, (_, i) => job({ id: 1000 + i, applyUrl: `https://acme.com/careers/${i}` }));
    const page = resultPage({ jobs: Array.from({ length: 50 }, (_, i) => resultJob(i + 1)), total: 11869, nextOffset: 50 });
    const fetchMock = vi.fn(async (input: string) => {
      if (input.startsWith("/api/jobs/results?")) return jsonResponse(page);
      if (input.startsWith("/api/wall/job-markers?")) return jsonResponse({ markers: [] });
      if (input === "/api/seeker-job-alerts") return json(200, { alerts: [] });
      return json(404, {});
    });
    vi.stubGlobal("fetch", fetchMock);
    render(<UniversalSearchResults state={ready({ query: "engineer jobs", rankedQuery: "engineer", jobs: many })} onOpenJobLink={vi.fn()} />, { wrapper });
    await waitFor(() => expect(fetchMock.mock.calls.map(([url]) => String(url))).toContain("/api/jobs/results?q=engineer&explore=1&sort=relevant&offset=0"));
    expect((await screen.findByRole("link", { name: "See all 11,869 jobs for “engineer jobs”" })).getAttribute("href")).toBe("/jobs?q=engineer");
    expect(screen.getByText(/Saves “engineer”\./)).toBeTruthy();
  });

  it("D-777: a remote-jobs answer lists the remote jobs and links See all jobs to /jobs?workMode=remote", () => {
    const many = Array.from({ length: 20 }, (_, i) => job({ id: 1000 + i, applyUrl: `https://acme.com/careers/${i}`, locationMatch: true }));
    renderResults(<UniversalSearchResults state={ready({ query: "remote jobs", location: "India", rankedLocation: "remote", remoteJobs: true, jobs: many })} onOpenJobLink={vi.fn()} />);
    expect(within(screen.getByRole("list", { name: "Matching jobs in remote" })).getAllByRole("listitem")).toHaveLength(20);
    expect(screen.getByRole("link", { name: "See all jobs for “remote jobs”" }).getAttribute("href")).toBe("/jobs?workMode=remote");
    expect(screen.queryByRole("button", { name: "Alert me to new matching jobs" })).toBeNull();
  });

  it("D-795: a place-only answer lists the place's jobs, hides the alert and links See all jobs to /jobs?location=<place>", () => {
    const many = Array.from({ length: 20 }, (_, i) => job({ id: 1000 + i, applyUrl: `https://acme.com/careers/${i}`, locations: ["Bengaluru"], locationMatch: true }));
    renderResults(<UniversalSearchResults state={ready({ query: "jobs in bengaluru", splitPlaceOnly: true, rankedQuery: "", rankedLocation: "bengaluru", jobs: many })} onOpenJobLink={vi.fn()} />);
    expect(within(screen.getByRole("list", { name: "Matching jobs in bengaluru" })).getAllByRole("listitem")).toHaveLength(20);
    expect(screen.getByRole("link", { name: "See all jobs for “jobs in bengaluru”" }).getAttribute("href")).toBe("/jobs?location=bengaluru");
    expect(screen.queryByRole("button", { name: "Alert me to new matching jobs" })).toBeNull();
  });

  it("D-795: a place-only remote answer links See all jobs to /jobs?workMode=remote", () => {
    const many = Array.from({ length: 20 }, (_, i) => job({ id: 1000 + i, applyUrl: `https://acme.com/careers/${i}`, locationMatch: true }));
    renderResults(<UniversalSearchResults state={ready({ query: "jobs in remote", splitPlaceOnly: true, rankedQuery: "", rankedLocation: "remote", jobs: many })} onOpenJobLink={vi.fn()} />);
    expect(screen.getByRole("link", { name: "See all jobs for “jobs in remote”" }).getAttribute("href")).toBe("/jobs?workMode=remote");
    expect(screen.queryByRole("button", { name: "Alert me to new matching jobs" })).toBeNull();
  });

  it("D-813: a remote-in-place answer lists the place's remote jobs, hides the alert and links See all jobs to /jobs?workMode=remote&location=<place>", () => {
    const many = Array.from({ length: 20 }, (_, i) => job({ id: 1000 + i, applyUrl: `https://acme.com/careers/${i}`, locationMatch: true }));
    renderResults(<UniversalSearchResults state={ready({ query: "remote in india", splitWorkMode: "remote", splitLocation: "india", rankedLocation: "india", jobs: many })} onOpenJobLink={vi.fn()} />);
    expect(within(screen.getByRole("list", { name: "Matching jobs in india" })).getAllByRole("listitem")).toHaveLength(20);
    expect(screen.getByRole("link", { name: "See all jobs for “remote in india”" }).getAttribute("href")).toBe("/jobs?workMode=remote&location=india");
    expect(screen.queryByRole("button", { name: "Alert me to new matching jobs" })).toBeNull();
  });

  it("D-861: a work-from-home-in-place answer lists the place's remote jobs, hides the alert and links See all jobs to /jobs?workMode=remote&location=<place>", () => {
    const many = Array.from({ length: 20 }, (_, i) => job({ id: 1000 + i, applyUrl: `https://acme.com/careers/${i}`, locationMatch: true }));
    renderResults(<UniversalSearchResults state={ready({ query: "work from home jobs in india", splitWorkMode: "remote", splitLocation: "india", rankedLocation: "india", jobs: many })} onOpenJobLink={vi.fn()} />);
    expect(within(screen.getByRole("list", { name: "Matching jobs in india" })).getAllByRole("listitem")).toHaveLength(20);
    expect(screen.getByRole("link", { name: "See all jobs for “work from home jobs in india”" }).getAttribute("href")).toBe("/jobs?workMode=remote&location=india");
    expect(screen.queryByRole("button", { name: "Alert me to new matching jobs" })).toBeNull();
  });

  it("D-813: a remote role-in-place answer keeps the role words in the See all jobs link and hides the alert", () => {
    const many = Array.from({ length: 20 }, (_, i) => job({ id: 1000 + i, applyUrl: `https://acme.com/careers/${i}`, locationMatch: true }));
    renderResults(<UniversalSearchResults state={ready({ query: "remote engineer in india", splitWorkMode: "remote", splitLocation: "india", splitQuery: "engineer", rankedLocation: "india", rankedQuery: "engineer", jobs: many })} onOpenJobLink={vi.fn()} />);
    expect(screen.getByRole("link", { name: "See all jobs for “remote engineer in india”" }).getAttribute("href")).toBe("/jobs?workMode=remote&q=engineer&location=india");
    expect(screen.queryByRole("button", { name: "Alert me to new matching jobs" })).toBeNull();
  });

  it.each([
    ["remote jobs for software engineer", "software engineer"],
    ["remote work for data analyst", "data analyst"],
  ] as const)("SEARCH-for-connector-query (D-964): %j links See all jobs to the role without the connector for", (query, words) => {
    const many = Array.from({ length: SEARCH_JOB_LIMIT }, (_, i) => job({ id: 1000 + i, applyUrl: `https://acme.com/careers/${i}`, locationMatch: true }));
    renderResults(<UniversalSearchResults state={ready({ query, rankedLocation: "remote", rankedQuery: splitLeadingRemote(query)?.query, jobs: many })} onOpenJobLink={vi.fn()} />);
    expect(screen.getByRole("link", { name: `See all jobs for “${query}”` }).getAttribute("href")).toBe(`/jobs?${new URLSearchParams({ q: words, loc: "remote" }).toString()}`);
  });

  it("D-811: a hybrid-jobs answer hides the alert and links See all jobs to /jobs?workMode=hybrid", () => {
    const many = Array.from({ length: 20 }, (_, i) => job({ id: 1000 + i, applyUrl: `https://acme.com/careers/${i}` }));
    renderResults(<UniversalSearchResults state={ready({ query: "hybrid jobs", splitWorkMode: "hybrid", jobs: many })} onOpenJobLink={vi.fn()} />);
    expect(screen.getByRole("link", { name: "See all jobs for “hybrid jobs”" }).getAttribute("href")).toBe("/jobs?workMode=hybrid");
    expect(screen.queryByRole("button", { name: "Alert me to new matching jobs" })).toBeNull();
  });

  it("D-811: a hybrid engineer answer links See all jobs to /jobs?workMode=hybrid&q=engineer and pages in that work mode", async () => {
    const many = Array.from({ length: 20 }, (_, i) => job({ id: 1000 + i, applyUrl: `https://acme.com/careers/${i}` }));
    const page = resultPage({ jobs: Array.from({ length: 20 }, (_, i) => resultJob(1000 + i)), total: 120, nextOffset: null });
    const fetchMock = vi.fn(async (input: string) => {
      if (input.startsWith("/api/jobs/results?")) return jsonResponse(page);
      if (input.startsWith("/api/wall/job-markers?")) return jsonResponse({ markers: [] });
      if (input === "/api/seeker-job-alerts") return json(200, { alerts: [] });
      return json(404, {});
    });
    vi.stubGlobal("fetch", fetchMock);
    render(<UniversalSearchResults state={ready({ query: "hybrid engineer", splitWorkMode: "hybrid", splitQuery: "engineer", rankedQuery: "engineer", jobs: many })} onOpenJobLink={vi.fn()} />, { wrapper });
    await waitFor(() => expect(fetchMock.mock.calls.map(([url]) => String(url))).toContain("/api/jobs/results?q=engineer&explore=1&workMode=hybrid&sort=relevant&offset=0"));
    expect((await screen.findByRole("link", { name: "See all 120 jobs for “hybrid engineer”" })).getAttribute("href")).toBe("/jobs?workMode=hybrid&q=engineer");
    expect(screen.queryByRole("button", { name: "Alert me to new matching jobs" })).toBeNull();
  });

  it("D-811: a hybrid jobs in india answer links See all jobs to /jobs?workMode=hybrid&location=india", () => {
    const many = Array.from({ length: 20 }, (_, i) => job({ id: 1000 + i, applyUrl: `https://acme.com/careers/${i}`, locations: ["Bengaluru"], locationMatch: true }));
    renderResults(<UniversalSearchResults state={ready({ query: "hybrid jobs in india", splitWorkMode: "hybrid", rankedLocation: "india", jobs: many })} onOpenJobLink={vi.fn()} />);
    expect(screen.getByRole("link", { name: "See all jobs for “hybrid jobs in india”" }).getAttribute("href")).toBe("/jobs?workMode=hybrid&location=india");
  });

  it("D-857: a place-first hybrid answer lists the place's hybrid jobs and links See all jobs to both filters", () => {
    const many = Array.from({ length: 20 }, (_, i) => job({ id: 1000 + i, applyUrl: `https://acme.com/careers/${i}`, locations: ["Bengaluru"], locationMatch: true }));
    renderResults(<UniversalSearchResults state={ready({ query: "bengaluru hybrid jobs", splitWorkMode: "hybrid", splitLocation: "bengaluru", rankedLocation: "bengaluru", jobs: many })} onOpenJobLink={vi.fn()} />);
    expect(within(screen.getByRole("list", { name: "Matching jobs in bengaluru" })).getAllByRole("listitem")).toHaveLength(20);
    expect(screen.getByRole("link", { name: "See all jobs for “bengaluru hybrid jobs”" }).getAttribute("href")).toBe("/jobs?workMode=hybrid&location=bengaluru");
    expect(screen.queryByRole("button", { name: "Alert me to new matching jobs" })).toBeNull();
  });

  it("D-857: maps a place-first hybrid answer to splitWorkMode, splitLocation and a matched place", async () => {
    stub(200, answer({ query: "bengaluru hybrid jobs", splitWorkMode: "hybrid", splitLocation: "bengaluru", locationResult: { location: "bengaluru", state: "matched" } }));
    const { result } = renderHook(() => useUniversalSearch("bengaluru hybrid jobs", true, "", undefined, false), { wrapper });
    await waitFor(() => expect(result.current.status).toBe("ready"));
    expect(result.current.splitWorkMode).toBe("hybrid");
    expect(result.current.splitLocation).toBe("bengaluru");
    expect(result.current.rankedQuery).toBeUndefined();
  });
});

describe("D-441 location first", () => {
  const readyState = (over: Partial<UniversalSearchState>): UniversalSearchState => ({
    status: "ready", query: "designer", kind: "job-title", suggestions: [], discovered: [], jobLink: null, jobs: [], catalogState: "ok", noMatch: false, retry: () => {}, ...over,
  });

  it("sends loc only when a location is set", async () => {
    const fetchMock = stub(200, answer());
    await fetchUniversalSearch("designer", " Pune ");
    await fetchUniversalSearch("designer");
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual(["/api/search?q=designer&loc=Pune&locationDetails=1", "/api/search?q=designer"]);
  });

  it("lists jobs in the location under their own heading, then other locations", () => {
    const jobs = [job({ id: 1, title: "Designer London", locations: ["London"], locationMatch: false }), job({ id: 2, title: "Designer Bengaluru", locations: ["Bangalore"], locationMatch: true })];
    renderResults(<UniversalSearchResults state={readyState({ jobs, location: "Bengaluru" })} onOpenJobLink={vi.fn()} />);
    expect(within(screen.getByRole("list", { name: "Matching jobs in Bengaluru" })).getByText("Designer Bengaluru")).toBeTruthy();
    expect(within(screen.getByRole("list", { name: "Matching jobs in other locations" })).getByText("Designer London")).toBeTruthy();
    expect(screen.queryByTestId("universal-search-no-location-jobs")).toBeNull();
  });

  it("uses the server hierarchy verdict without rewriting the posting's location", () => {
    const jobs = [job({ title: "Designer Bengaluru", locations: ["Bengaluru"], locationMatch: true })];
    renderResults(<UniversalSearchResults state={readyState({ jobs, location: "Karnataka" })} onOpenJobLink={vi.fn()} />);
    expect(within(screen.getByRole("list", { name: "Matching jobs in Karnataka" })).getByText("Designer Bengaluru")).toBeTruthy();
    expect(screen.getByText("Acme · Bengaluru")).toBeTruthy();
    expect(screen.queryByTestId("universal-search-no-location-jobs")).toBeNull();
  });

  it("D-463: requests the inline verdict without a saved location and explains it once above the jobs", async () => {
    const query = "product manager in bengaluru";
    const fetchMock = stub(200, answer({
      query, locationResult: { location: "bengaluru", state: "none", query: "product manager" },
      jobs: [job({ title: "Product Manager", locations: ["Pune"], locationMatch: false })],
    }));
    const { result } = renderHook(() => useUniversalSearch(query, true), { wrapper });
    await waitFor(() => expect(result.current.status).toBe("ready"));
    expect(fetchMock.mock.calls[0]?.[0]).toBe("/api/search?q=product+manager+in+bengaluru&locationDetails=1");
    expect(result.current.locationState).toBe("none");
    renderResults(<UniversalSearchResults state={result.current} onOpenJobLink={vi.fn()} />);
    const list = screen.getByRole("list", { name: "Matching jobs in other locations" });
    const notice = screen.getByText(/^No .*jobs in /);
    expect(notice.getAttribute("role")).toBe("status");
    expect(notice.textContent).toBe("No product manager jobs in Bengaluru yet. Showing other cities.");
    expect(notice.compareDocumentPosition(list) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it.each([
    { locationState: undefined }, { locationState: "matched" }, { locationState: "unavailable" },
    { locationState: "none", catalogState: "unavailable" },
  ] as const)("does not infer an empty city from the displayed rows with %o", verdict => {
    const state = readyState({ ...verdict, rankedLocation: "Tokyo", jobs: [job({ locations: ["London"], locationMatch: false })] });
    renderResults(<UniversalSearchResults state={state} onOpenJobLink={vi.fn()} />);
    expect(screen.getByRole("list", { name: "Matching jobs in other locations" })).toBeTruthy();
    expect(screen.queryByText(/^No .*jobs in /)).toBeNull();
  });

  it.each([
    { locations: ["Remote"] },
    { locations: ["Remote, India"] },
    { locations: [] },
    { locations: ["   "] },
  ])("keeps the confirmed notice without promising other cities for $locations", ({ locations }) => {
    const jobs = [job({ locations, locationMatch: false })];
    const state = readyState({ locationState: "none", rankedLocation: "Tokyo", jobs });
    renderResults(<UniversalSearchResults state={state} onOpenJobLink={vi.fn()} />);
    const notice = screen.getByTestId("universal-search-no-location-jobs");
    expect(notice.getAttribute("role")).toBe("status");
    expect(notice.textContent).toBe("No designer jobs in Tokyo yet.");
    expect(screen.getByText("Product Designer")).toBeTruthy();
  });

  it("shows the typed title and a readable city without promising absent alternatives", () => {
    const state = readyState({ locationState: "none", rankedLocation: "new york" });
    renderResults(<UniversalSearchResults state={state} onOpenJobLink={vi.fn()} />);
    expect(screen.getByText(/^No .*jobs in /).textContent).toBe("No designer jobs in New York yet.");
    expect(screen.queryByRole("list")).toBeNull();
  });

  it.each([
    { kind: "job-link", query: "https://acme.com/careers/1" },
    { kind: "company-website", query: "acme.com" },
    { kind: "job-title", query: "jobs in Tokyo", rankedQuery: "", splitPlaceOnly: true },
  ] as const)("avoids echoing a link or a place-only query as the role for $query", input => {
    const state = readyState({ ...input, locationState: "none", rankedLocation: "Tokyo", jobs: [job({ locations: ["London"] })] });
    renderResults(<UniversalSearchResults state={state} onOpenJobLink={vi.fn()} />);
    expect(screen.getByText(/^No .*jobs in /).textContent).toBe("No matching jobs in Tokyo yet. Showing other cities.");
  });

  it.each([true, false])("keeps one city notice from the first matches to the actual page (alternatives: %s)", async hasJobs => {
    const jobs = Array.from({ length: SEARCH_JOB_LIMIT }, (_, id) => job({ id: id + 1, locations: ["Pune"], locationMatch: false }));
    const state = readyState({ query: "designer in Tokyo", rankedQuery: "designer", rankedLocation: "Tokyo", locationState: "none", jobs });
    const pageJobs = hasJobs ? [resultJob(40, { locations: ["London"], locationMatch: false })] : [];
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (url.startsWith("/api/jobs/results?")) return jsonResponse(resultPage({ jobs: pageJobs, total: pageJobs.length, locationTotal: 0, nextOffset: null }));
      if (url.startsWith("/api/wall/job-markers?")) return jsonResponse({ markers: [] });
      return json(200, { alerts: [] });
    }));
    render(<UniversalSearchResults state={state} onOpenJobLink={vi.fn()} />, { wrapper });
    const first = "No designer jobs in Tokyo yet.";
    const withAlternatives = `${first} Showing other cities.`;
    expect(screen.getByText(/^No .*jobs in /).textContent).toBe(withAlternatives);
    expect(screen.getAllByText("Product Designer")).toHaveLength(SEARCH_JOB_LIMIT);
    await waitFor(() => expect(screen.queryByText("Product Designer")).toBeNull());
    expect(screen.getByText(/^No .*jobs in /).textContent).toBe(hasJobs ? withAlternatives : first);
    expect(screen.queryAllByRole("list", { name: "Matching jobs in other locations" })).toHaveLength(pageJobs.length);
  });

  it.each([{}, { locationState: "none", rankedLocation: "" }] as const)("without a location keeps one plain list and no city notice (%o)", verdict => {
    renderResults(<UniversalSearchResults state={readyState({ ...verdict, jobs: [job()] })} onOpenJobLink={vi.fn()} />);
    expect(screen.getByRole("list", { name: "Jobs" })).toBeTruthy();
    expect(screen.queryByTestId("universal-search-no-location-jobs")).toBeNull();
  });
});

describe("Explore resolved-company reach actions", () => {
  const seed = LAUNCH_COMPANY_SEED.find(item => item.slug === "wipro");
  if (!seed) throw new Error("Missing Wipro test fixture");
  const listed = { ...seed, functions: [...seed.functions], domains: [...seed.domains], openToReferrals: true };
  const posting = job({ companySlug: "wipro", companyName: "Wipro", applyUrl: "https://wipro.com/careers/1" });
  const link = { url: posting.applyUrl, companySlug: "wipro", companyName: "Wipro", roleTitle: posting.title, employerConfidence: "direct-domain" as const, status: "fresh" as const };
  const suggestion = { slug: listed.slug, name: listed.name, initials: listed.initials, industry: listed.industry, location: listed.location, functions: listed.functions, blurb: listed.blurb, domains: listed.domains, referrerPresence: "none" as const };

  function exploreFetch(searchAnswer: SearchResponse, deliver = async () => json(202, { ok: true })) {
    const fetchMock = vi.fn(async (input: string, init?: RequestInit) => {
      const path = String(input);
      if (path === "/api/search/company-resolution") return deliver();
      if (path.startsWith("/api/search?")) return json(200, searchAnswer);
      if (path === "/api/companies") return json(200, { companies: [listed], openCount: 1 });
      if (path.startsWith("/api/credits/summary")) return json(200, { summary: { totalAvailable: 4 } });
      if (path === "/api/profile/setup") return json(200, { goal: "", roles: [], level: "", links: [], city: "", countries: "", remote: true, visa: "", resume: null });
      if (path === "/api/ask-drafts") return json(200, { draft: null });
      return json(404, {});
    });
    vi.stubGlobal("fetch", fetchMock);
    return fetchMock;
  }
  const recorded = (fetchMock: { mock: { calls: [string, RequestInit?][] } }) => fetchMock.mock.calls
    .filter(([url]) => url === "/api/search/company-resolution")
    .map(([, init]) => reachResolutionInputSchema.parse(JSON.parse(String(init?.body))));
  const renderExplore = () => render(<QueryClientProvider client={client()}><Explore /></QueryClientProvider>);
  beforeEach(() => { reach.enabled = true; });

  it.each(["company", "website", "link", "title"] as const)("%s: Search opens the right destination and records only company selections", async kind => {
    const query = kind === "link" ? posting.applyUrl : kind === "website" ? "https://wipro.com" : kind === "title" ? "product designer" : "wipro";
    const resolved = answer({
      query,
      kind: kind === "link" ? "job-link" : kind === "title" ? "job-title" : kind === "website" ? "company-website" : "company-name",
      companies: kind === "company" || kind === "website" ? [suggestion] : [],
      jobLink: kind === "link" ? link : null,
      jobs: kind === "title" ? [posting] : [],
    });
    const fetchMock = exploreFetch(resolved);
    renderExplore();
    await screen.findByTestId("goal-directory-summary");
    fireEvent.change(screen.getByRole("combobox", { name: "Job title, company or job link" }), { target: { value: query } });
    if (kind === "company" || kind === "website") await screen.findByRole("option", { name: "Wipro" });
    else await screen.findByTestId("universal-search-results");
    expect(recorded(fetchMock)).toEqual([]);
    fireEvent.click(screen.getByRole("button", { name: "Search" }));
    if (kind === "title") {
      await waitFor(() => expect(reach.go).toHaveBeenCalledWith("/jobs?q=product+designer"));
      expect(reach.go).toHaveBeenCalledTimes(1);
      expect(recorded(fetchMock)).toEqual([]);
      return;
    }
    expect(reach.go).toHaveBeenCalledWith("/explore?company=wipro", { state: { exploreDrawer: true } });
    // PERF-explore-lcp: the drawer's chunk loads on first interaction, so its field is awaited.
    const field = await screen.findByRole("textbox", { name: "Job link" }) as HTMLInputElement;
    expect(field.value).toBe(kind === "link" ? posting.applyUrl : "");
    await waitFor(() => expect(recorded(fetchMock)).toHaveLength(1));
    expect(recorded(fetchMock)[0]).toEqual({ version: 1, actionId: expect.any(String), actionAt: expect.any(String), company: { kind: "directory", slug: "wipro" }, distinctAllowed: false });
  });

  it.each(["link", "title"] as const)("a %s result referral action counts once; rendering and opening the posting never count", async kind => {
    const resolved = answer({ query: kind === "link" ? posting.applyUrl : "product designer", kind: kind === "link" ? "job-link" : "job-title", jobLink: kind === "link" ? link : null, jobs: kind === "title" ? [posting] : [] });
    const fetchMock = exploreFetch(resolved);
    renderExplore();
    fireEvent.change(screen.getByRole("combobox", { name: "Job title, company or job link" }), { target: { value: resolved.query } });
    const results = await screen.findByTestId("universal-search-results");
    const postingLink = within(results).getByRole("link", { name: new RegExp(posting.title) });
    postingLink.addEventListener("click", event => event.preventDefault(), { once: true });
    fireEvent.click(postingLink);
    expect(recorded(fetchMock)).toEqual([]);
    fireEvent.click(within(results).getByRole("button", { name: /Ask for a referral/ }));
    expect(reach.go).toHaveBeenCalledWith("/explore?company=wipro", { state: { exploreDrawer: true } });
    expect(((await screen.findByRole("textbox", { name: "Job link" })) as HTMLInputElement).value).toBe(posting.applyUrl);
    await waitFor(() => expect(recorded(fetchMock)).toHaveLength(1));
    expect(recorded(fetchMock)[0].company).toEqual({ kind: "directory", slug: "wipro" });
  });

  it("failed telemetry settles without blocking the selected result, and retry preserves one action", async () => {
    const pending = Promise.withResolvers<void>();
    let attempts = 0;
    const fetchMock = exploreFetch(answer({ jobs: [posting] }), () => {
      attempts++;
      return attempts === 1 ? pending.promise.then(() => json(503, {})) : Promise.reject(new Error("private-query-canary"));
    });
    renderExplore();
    fireEvent.change(screen.getByRole("combobox", { name: "Job title, company or job link" }), { target: { value: "product designer" } });
    const results = await screen.findByTestId("universal-search-results");
    fireEvent.click(within(results).getByRole("button", { name: /Ask for a referral/ }));
    expect(reach.go).toHaveBeenCalledWith("/explore?company=wipro", { state: { exploreDrawer: true } });
    expect(((await screen.findByRole("textbox", { name: "Job link" })) as HTMLInputElement).value).toBe(posting.applyUrl);
    await waitFor(() => expect(attempts).toBe(1));
    pending.resolve();
    await waitFor(() => expect(reach.capture).toHaveBeenCalledTimes(1));
    const actions = recorded(fetchMock);
    expect(actions).toHaveLength(2);
    expect(actions[0]).toEqual(actions[1]);
    expect(actions[0].company).toEqual({ kind: "directory", slug: "wipro" });
    expect(reach.capture.mock.calls[0][0].message).toBe("reach_delivery_failed");
    expect(screen.queryByText(/private-query-canary/)).toBeNull();
  });

  it("a direct company deep link opens its composer without creating a search action", async () => {
    reach.search = "?company=wipro";
    const fetchMock = exploreFetch(answer());
    renderExplore();
    await screen.findByRole("textbox", { name: "Job link" });
    expect(recorded(fetchMock)).toEqual([]);
    expect(reach.go).not.toHaveBeenCalled();
  });

  it("closing the Ask drawer removes only company and keeps q, location and page in the address (D-720)", async () => {
    reach.search = "?q=product+designer&location=London&page=2&company=wipro";
    window.history.replaceState({}, "", "/explore?q=product+designer&location=London&page=2&company=wipro");
    exploreFetch(answer());
    renderExplore();
    await screen.findByRole("textbox", { name: "Job link" });
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    await waitFor(() => expect(reach.go).toHaveBeenCalledWith("/explore?q=product+designer&location=London&page=2", { replace: true }));
  });

  it("opening a result from a paged search keeps q, location and page and adds only company (D-720)", async () => {
    reach.search = "?q=product+designer&location=London&page=2";
    window.history.replaceState({}, "", "/explore?q=product+designer&location=London&page=2");
    exploreFetch(answer({ jobs: [posting] }));
    renderExplore();
    const results = await screen.findByTestId("universal-search-results");
    fireEvent.click(within(results).getByRole("button", { name: /Ask for a referral/ }));
    expect(reach.go).toHaveBeenCalledWith("/explore?q=product+designer&location=London&page=2&company=wipro", { state: { exploreDrawer: true } });
  });
});

// SEARCH-company-role-typos (D-835): a misspelled company name beside role words answers the company's
// jobs with the honest correction line, and "Search instead" re-asks the typed words exactly.
describe("SEARCH-company-role-typos (D-835): a corrected mixed query on /explore", () => {
  const exploreFetch = (searchAnswer: SearchResponse) => {
    const fetchMock = vi.fn(async (input: string) => {
      const path = String(input);
      if (path.startsWith("/api/search?")) return json(200, searchAnswer);
      return json(404, {});
    });
    vi.stubGlobal("fetch", fetchMock);
    return fetchMock;
  };

  it("shows the correction line for the company and role words and the corrected jobs", async () => {
    const stripeJob = job({ title: "Payments Engineer", companyName: "Stripe", companySlug: "stripe" });
    exploreFetch(answer({ query: "stirpe engineer", correctedQuery: "Stripe engineer", jobs: [stripeJob] }));
    render(<QueryClientProvider client={client()}><Explore /></QueryClientProvider>);
    fireEvent.change(screen.getByRole("combobox", { name: "Job title, company or job link" }), { target: { value: "stirpe engineer" } });
    const line = await screen.findByTestId("company-search-corrected");
    expect(line.textContent).toContain("Showing results for Stripe engineer.");
    expect(line.textContent).toContain("Search instead for “stirpe engineer”");
    expect((await screen.findByTestId("universal-search-results")).textContent).toContain("Payments Engineer");
  });
});

// SEARCH-board-job-link (D-763): a pasted job link that matched no open catalog job must not tell the
// seeker to paste the link they just pasted; it carries the link to /ask?jobUrl=... instead.
describe("SEARCH-board-job-link (D-763): the job-link no-match line", () => {
  const link = "https://boards.greenhouse.io/stripe/jobs/8467511";
  const stripeHit = { slug: "stripe", name: "Stripe", initials: "ST", industry: "Technology", location: "Global", functions: ["Engineering"], blurb: "Stripe.", domains: ["stripe.com"], referrerPresence: "none" as const };
  function exploreFetch(searchAnswer: SearchResponse) {
    const fetchMock = vi.fn(async (input: string) => {
      const path = String(input);
      if (path.startsWith("/api/search?")) return json(200, searchAnswer);
      if (path === "/api/companies") return json(200, { companies: [stripeHit], openCount: 1 });
      if (path.startsWith("/api/credits/summary")) return json(200, { summary: { totalAvailable: 4 } });
      if (path === "/api/profile/setup") return json(200, { goal: "", roles: [], level: "", links: [], city: "", countries: "", remote: true, visa: "", resume: null });
      if (path === "/api/ask-drafts") return json(200, { draft: null });
      return json(404, {});
    });
    vi.stubGlobal("fetch", fetchMock);
    return fetchMock;
  }
  const renderExplore = () => render(<QueryClientProvider client={client()}><Explore /></QueryClientProvider>);

  it("names the action for a job link and keeps the paste-a-link line for words", () => {
    expect(searchNoMatchLine(`  ${link}  `, "job-link")).toEqual({
      href: `/ask?jobUrl=${encodeURIComponent(link)}`,
      label: "Request a referral with this job link",
      note: "We couldn’t match this link to an open job in our catalog.",
    });
    expect(searchNoMatchLine("Qwerty Works", "company-name")).toEqual({ href: "/ask", label: "Paste a job link to request a referral" });
    expect(searchNoMatchLine("product designer", "job-title")).toEqual({ href: "/ask", label: "Paste a job link to request a referral" });
  });

  it("carries a pasted job link to /ask?jobUrl= and never tells the seeker to paste it again", async () => {
    exploreFetch(answer({ query: link, kind: "job-link" }));
    renderExplore();
    fireEvent.change(screen.getByRole("combobox", { name: "Job title, company or job link" }), { target: { value: link } });
    const empty = await screen.findByTestId("company-search-no-match");
    const action = within(empty).getByRole("link", { name: "Request a referral with this job link" });
    expect(action.getAttribute("href")).toBe(`/ask?jobUrl=${encodeURIComponent(link)}`);
    expect(screen.queryByText(/Paste a https?:\/\//)).toBeNull();
    expect(within(empty).getByText("We couldn’t match this link to an open job in our catalog.")).toBeTruthy();
    expect(within(empty).getByRole("link", { name: "Request a company" }).getAttribute("href")).toBe("/invite");
  });

  it("shows the catalog job card for a pasted board link and no no-match line", async () => {
    const hit = job({ id: 491182, companySlug: "stripe", companyName: "Stripe", title: "Head of Specialist Solutions Architecture, Revenue Suite (Billing)", locations: ["Bengaluru"], applyUrl: "https://stripe.com/jobs/search?gh_jid=8467511" });
    exploreFetch(answer({ query: link, kind: "job-link", companies: [stripeHit], jobs: [hit] }));
    renderExplore();
    fireEvent.change(screen.getByRole("combobox", { name: "Job title, company or job link" }), { target: { value: link } });
    const results = await screen.findByTestId("universal-search-results");
    expect(within(results).getByRole("link", { name: /Head of Specialist Solutions Architecture/ }).getAttribute("href")).toBe(hit.applyUrl);
    expect(screen.queryByTestId("company-search-no-match")).toBeNull();
    expect(screen.queryByText("No matching companies yet")).toBeNull();
  });
});

describe("SEARCH-employment-type-jobs-query (D-812): employment-type phrases on /explore", () => {
  const ready = (over: Partial<SearchResponse> & Partial<Pick<UniversalSearchState, "suggestions" | "location" | "rankedLocation" | "rankedQuery" | "remoteJobs" | "splitPlaceOnly" | "splitEmploymentType">> = {}) => ({
    status: "ready" as const, query: "full-time", kind: "job-title" as const,
    suggestions: [], discovered: [], jobLink: null, jobs: [], catalogState: "ok" as const, noMatch: false,
    retry: () => undefined, ...over,
  });

  it("D-812: exposes splitEmploymentType with an empty rankedQuery for an employment-type phrase", async () => {
    stub(200, answer({ query: "full-time", splitEmploymentType: "full_time", jobs: [job({ id: 14, title: "Platform Engineer" })] }));
    const { result } = renderHook(() => useUniversalSearch("full-time", true), { wrapper });
    await waitFor(() => expect(result.current.status).toBe("ready"), { timeout: UNIVERSAL_SEARCH_DEBOUNCE_MS + 2_000 });
    expect(result.current.splitEmploymentType).toBe("full_time");
    expect(result.current.rankedQuery).toBe("");
    expect(result.current.jobs.map(item => item.id)).toEqual([14]);
  });

  it("D-812: links See all jobs to /jobs?employmentType=<type>, keeps the filter on page 2 and hides the alert", async () => {
    const many = Array.from({ length: 20 }, (_, i) => job({ id: 1000 + i, applyUrl: `https://acme.com/careers/${i}` }));
    const page = resultPage({ jobs: Array.from({ length: 50 }, (_, i) => resultJob(i + 1)), total: 13268, nextOffset: 50 });
    const fetchMock = vi.fn(async (input: string) => {
      if (input.startsWith("/api/jobs/results?")) return jsonResponse(page);
      if (input.startsWith("/api/wall/job-markers?")) return jsonResponse({ markers: [] });
      if (input === "/api/seeker-job-alerts") return json(200, { alerts: [] });
      return json(404, {});
    });
    vi.stubGlobal("fetch", fetchMock);
    render(<UniversalSearchResults state={ready({ splitEmploymentType: "full_time", rankedQuery: "", jobs: many })} onOpenJobLink={vi.fn()} />, { wrapper });
    await waitFor(() => expect(fetchMock.mock.calls.map(([url]) => String(url))).toContain("/api/jobs/results?explore=1&employmentType=full_time&sort=relevant&offset=0"));
    expect((await screen.findByRole("link", { name: "See all 13,268 jobs for “full-time”" })).getAttribute("href")).toBe("/jobs?employmentType=full_time");
    expect(screen.queryByRole("button", { name: "Alert me to new matching jobs" })).toBeNull();
  });

  it("D-833: maps a place-first remote answer to splitWorkMode, splitLocation and no ranked query", async () => {
    stub(200, answer({
      query: "bengaluru remote jobs", splitWorkMode: "remote", splitLocation: "bengaluru",
      jobs: [job({ id: 30, locationMatch: true })], locationResult: { location: "bengaluru", state: "matched" },
    }));
    const { result } = renderHook(() => useUniversalSearch("bengaluru remote jobs", true, "India", undefined, true), { wrapper });
    await waitFor(() => expect(result.current.status).toBe("ready"), { timeout: UNIVERSAL_SEARCH_DEBOUNCE_MS + 2_000 });
    expect(result.current.splitWorkMode).toBe("remote");
    expect(result.current.splitLocation).toBe("bengaluru");
    expect(result.current.rankedLocation).toBe("bengaluru");
    expect(result.current.rankedQuery).toBeUndefined();
    expect(result.current.jobs.map(item => item.id)).toEqual([30]);
  });

  it("D-833: a place-first remote answer lists the place's remote jobs, hides the alert and links See all jobs to /jobs?workMode=remote&location=<place>", () => {
    const many = Array.from({ length: 20 }, (_, i) => job({ id: 1000 + i, applyUrl: `https://acme.com/careers/${i}`, locationMatch: true }));
    renderResults(<UniversalSearchResults state={ready({ query: "bengaluru remote jobs", splitWorkMode: "remote", splitLocation: "bengaluru", rankedLocation: "bengaluru", jobs: many })} onOpenJobLink={vi.fn()} />);
    expect(within(screen.getByRole("list", { name: "Matching jobs in bengaluru" })).getAllByRole("listitem")).toHaveLength(20);
    expect(screen.getByRole("link", { name: "See all jobs for “bengaluru remote jobs”" }).getAttribute("href")).toBe("/jobs?workMode=remote&location=bengaluru");
    expect(screen.queryByRole("button", { name: "Alert me to new matching jobs" })).toBeNull();
  });

  it("D-957: maps a role-before-remote answer to splitWorkMode, splitLocation and splitQuery", async () => {
    stub(200, answer({
      query: "engineer remote jobs in india", splitWorkMode: "remote", splitLocation: "india", splitQuery: "engineer",
      jobs: [job({ id: 31, title: "Backend Engineer", locationMatch: true })], locationResult: { location: "india", state: "matched", query: "engineer" },
    }));
    const { result } = renderHook(() => useUniversalSearch("engineer remote jobs in india", true, "United States", undefined, true), { wrapper });
    await waitFor(() => expect(result.current.status).toBe("ready"), { timeout: UNIVERSAL_SEARCH_DEBOUNCE_MS + 2_000 });
    expect(result.current.splitWorkMode).toBe("remote");
    expect(result.current.splitLocation).toBe("india");
    expect(result.current.splitQuery).toBe("engineer");
    expect(result.current.rankedLocation).toBe("india");
    expect(result.current.rankedQuery).toBe("engineer");
    expect(result.current.jobs.map(item => item.id)).toEqual([31]);
  });

  it("D-957: a role-before-remote answer lists the place's remote jobs, hides the alert and links See all jobs to /jobs?workMode=remote&location=<place>&q=<role>", () => {
    const many = Array.from({ length: 20 }, (_, i) => job({ id: 1000 + i, applyUrl: `https://acme.com/careers/${i}`, locationMatch: true }));
    renderResults(<UniversalSearchResults state={ready({ query: "engineer remote jobs in india", splitWorkMode: "remote", splitLocation: "india", splitQuery: "engineer", rankedLocation: "india", rankedQuery: "engineer", jobs: many })} onOpenJobLink={vi.fn()} />);
    expect(within(screen.getByRole("list", { name: "Matching jobs in india" })).getAllByRole("listitem")).toHaveLength(20);
    expect(screen.getByRole("link", { name: "See all jobs for “engineer remote jobs in india”" }).getAttribute("href")).toBe("/jobs?workMode=remote&q=engineer&location=india");
    expect(screen.queryByRole("button", { name: "Alert me to new matching jobs" })).toBeNull();
  });
});

describe("SEARCH-state-code-place-query (D-963): a bare USPS state code on /explore", () => {
  const ready = (over: Partial<SearchResponse> & Partial<Pick<UniversalSearchState, "suggestions" | "location" | "rankedLocation" | "rankedQuery" | "splitLocation">> = {}) => ({
    status: "ready" as const, query: "engineer in tx", kind: "job-title" as const,
    suggestions: [], discovered: [], jobLink: null, jobs: [], catalogState: "ok" as const, noMatch: false,
    retry: () => undefined, ...over,
  });

  it("D-963: maps a state-code answer to splitLocation and splitQuery", async () => {
    stub(200, answer({
      query: "engineer in tx", splitLocation: "tx", splitQuery: "engineer",
      jobs: [job({ id: 41, title: "Backend Engineer", locationMatch: true })], locationResult: { location: "tx", state: "matched", query: "engineer" },
    }));
    const { result } = renderHook(() => useUniversalSearch("engineer in tx", true, "United States", undefined, true), { wrapper });
    await waitFor(() => expect(result.current.status).toBe("ready"), { timeout: UNIVERSAL_SEARCH_DEBOUNCE_MS + 2_000 });
    expect(result.current.splitLocation).toBe("tx");
    expect(result.current.splitQuery).toBe("engineer");
    expect(result.current.rankedLocation).toBe("tx");
    expect(result.current.rankedQuery).toBe("engineer");
    expect(result.current.jobs.map(item => item.id)).toEqual([41]);
  });

  it("D-963: a state-code answer lists the state's jobs, keeps the alert and links See all jobs to /jobs?q=engineer&loc=tx", () => {
    const many = Array.from({ length: 20 }, (_, i) => job({ id: 3000 + i, applyUrl: `https://acme.com/careers/${i}`, locationMatch: true }));
    renderResults(<UniversalSearchResults state={ready({ query: "engineer in tx", splitLocation: "tx", splitQuery: "engineer", rankedLocation: "tx", rankedQuery: "engineer", jobs: many })} onOpenJobLink={vi.fn()} />);
    expect(within(screen.getByRole("list", { name: "Matching jobs in tx" })).getAllByRole("listitem")).toHaveLength(20);
    expect(screen.getByRole("link", { name: "See all jobs for “engineer in tx”" }).getAttribute("href")).toBe("/jobs?q=engineer&loc=tx");
    expect(screen.getByRole("button", { name: "Alert me to new matching jobs" })).toBeTruthy();
  });
});

describe("SEARCH-career-stage-level-query (D-892): career-stage phrases on /explore", () => {
  const state = (over: Partial<SearchResponse> & Partial<Pick<UniversalSearchState, "suggestions" | "location" | "rankedLocation" | "rankedQuery" | "splitLevel">> = {}) => ({
    status: "ready" as const, query: "fresher engineer", kind: "job-title" as const,
    suggestions: [], discovered: [], jobLink: null, jobs: [], catalogState: "ok" as const, noMatch: false,
    retry: () => undefined, ...over,
  });

  it("D-892: exposes splitLevel with the kept title words", async () => {
    stub(200, answer({ query: "fresher engineer", splitQuery: "engineer", splitLevel: 2, jobs: [job({ id: 15, title: "Platform Engineer" })] }));
    const { result } = renderHook(() => useUniversalSearch("fresher engineer", true), { wrapper });
    await waitFor(() => expect(result.current.status).toBe("ready"), { timeout: UNIVERSAL_SEARCH_DEBOUNCE_MS + 2_000 });
    expect(result.current.splitLevel).toBe(2);
    expect(result.current.rankedQuery).toBe("engineer");
    expect(result.current.jobs.map(item => item.id)).toEqual([15]);
  });

  it("D-892: a bare career-stage phrase has no ranked query words", async () => {
    stub(200, answer({ query: "fresher", splitLevel: 2, jobs: [job({ id: 16 })] }));
    const { result } = renderHook(() => useUniversalSearch("fresher", true), { wrapper });
    await waitFor(() => expect(result.current.status).toBe("ready"), { timeout: UNIVERSAL_SEARCH_DEBOUNCE_MS + 2_000 });
    expect(result.current.splitLevel).toBe(2);
    expect(result.current.rankedQuery).toBe("");
  });

  it("D-892: links See all jobs with q and level, keeps the level on page 2", async () => {
    const many = Array.from({ length: 20 }, (_, i) => job({ id: 2000 + i, applyUrl: `https://acme.com/careers/${i}` }));
    const page = resultPage({ jobs: Array.from({ length: 50 }, (_, i) => resultJob(i + 1)), total: 4973, nextOffset: 50 });
    const fetchMock = vi.fn(async (input: string) => {
      if (input.startsWith("/api/jobs/results?")) return jsonResponse(page);
      if (input.startsWith("/api/wall/job-markers?")) return jsonResponse({ markers: [] });
      if (input === "/api/seeker-job-alerts") return json(200, { alerts: [] });
      return json(404, {});
    });
    vi.stubGlobal("fetch", fetchMock);
    render(<UniversalSearchResults state={state({ splitQuery: "engineer", splitLevel: 2, rankedQuery: "engineer", jobs: many })} onOpenJobLink={vi.fn()} />, { wrapper });
    await waitFor(() => expect(fetchMock.mock.calls.map(([url]) => String(url))).toContain("/api/jobs/results?q=engineer&explore=1&level=2&sort=relevant&offset=0"));
    expect((await screen.findByRole("link", { name: "See all 4,973 jobs for “fresher engineer”" })).getAttribute("href")).toBe("/jobs?q=engineer&level=2");
  });
});

describe("D-1029: ranked-place See all links use loc and name the ranked total", () => {
  const many = Array.from({ length: 20 }, (_, i) => job({ id: 5000 + i, applyUrl: `https://acme.com/careers/${i}` }));
  const state = (over: Partial<UniversalSearchState>): UniversalSearchState => ({
    status: "ready", query: "full-time", kind: "job-title", suggestions: [], discovered: [], jobLink: null,
    jobs: many, catalogState: "ok", noMatch: false, retry: () => undefined, ...over,
  });
  const stubPaged = (page: ReturnType<typeof resultPage>) => {
    const fetchMock = vi.fn(async (input: string) => {
      if (input.startsWith("/api/jobs/results?")) return jsonResponse(page);
      if (input.startsWith("/api/wall/job-markers?")) return jsonResponse({ markers: [] });
      if (input === "/api/seeker-job-alerts") return json(200, { alerts: [] });
      return json(404, {});
    });
    vi.stubGlobal("fetch", fetchMock);
    return fetchMock;
  };

  it("links an employment-type phrase with a place to loc and names the full total", async () => {
    stubPaged(resultPage({ total: 13268, locationTotal: 400, jobs: Array.from({ length: 50 }, (_, i) => resultJob(i + 1)), nextOffset: 50 }));
    render(<UniversalSearchResults state={state({ query: "full-time", splitEmploymentType: "full_time", rankedQuery: "", location: "Bengaluru", rankedLocation: "Bengaluru" })} onOpenJobLink={vi.fn()} />, { wrapper });
    const link = await screen.findByRole("link", { name: "See all 13,268 jobs for “full-time”" });
    expect(link.getAttribute("href")).toBe("/jobs?employmentType=full_time&loc=Bengaluru");
  });

  it("links a career-stage phrase with a place to loc and names the full total", async () => {
    stubPaged(resultPage({ total: 4973, locationTotal: 120, jobs: Array.from({ length: 50 }, (_, i) => resultJob(i + 1)), nextOffset: 50 }));
    render(<UniversalSearchResults state={state({ query: "fresher engineer", splitQuery: "engineer", splitLevel: 2, rankedQuery: "engineer", location: "Bengaluru", rankedLocation: "Bengaluru" })} onOpenJobLink={vi.fn()} />, { wrapper });
    const link = await screen.findByRole("link", { name: "See all 4,973 jobs for “fresher engineer”" });
    expect(link.getAttribute("href")).toBe("/jobs?q=engineer&level=2&loc=Bengaluru");
  });

  it("keeps location= and the filtered count for a work-mode answer with a place", async () => {
    stubPaged(resultPage({ total: 11800, locationTotal: 324, jobs: Array.from({ length: 50 }, (_, i) => resultJob(i + 1)), nextOffset: 50 }));
    render(<UniversalSearchResults state={state({ query: "hybrid jobs in india", splitWorkMode: "hybrid", location: "india", rankedLocation: "india" })} onOpenJobLink={vi.fn()} />, { wrapper });
    const link = await screen.findByRole("link", { name: "See all 324 jobs for “hybrid jobs in india” in india" });
    expect(link.getAttribute("href")).toBe("/jobs?workMode=hybrid&location=india");
  });
});

// PERF-explore-one-search (D-1232, #4999): no search leaves the browser while the default location is still settling.
describe("PERF-explore-one-search: awaiting default location", () => {
  it("reports loading and sends nothing until the default settles, then searches once with it", async () => {
    const fetchMock = stub(200, answer({ jobs: [job()] }));
    const queryClient = client();
    const stable = ({ children }: { children: React.ReactNode }) => <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
    let awaiting = true;
    const { result, rerender } = renderHook(() => useUniversalSearch("wipro", true, "India", undefined, true, awaiting), { wrapper: stable });
    expect(result.current.status).toBe("loading");
    await act(async () => { await new Promise(resolve => setTimeout(resolve, UNIVERSAL_SEARCH_DEBOUNCE_MS + 60)); });
    expect(fetchMock.mock.calls.map(call => String(call[0]))).toEqual([]);
    expect(result.current.status).toBe("loading");
    awaiting = false;
    rerender();
    await waitFor(() => expect(result.current.status).toBe("ready"));
    expect(fetchMock.mock.calls.map(call => String(call[0]))).toEqual(["/api/search?q=wipro&loc=India&locationDetails=1&locDefault=1"]);
  });
});
