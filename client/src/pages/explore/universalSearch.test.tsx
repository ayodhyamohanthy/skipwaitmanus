// @vitest-environment jsdom
// SEARCH-universal (D-394): the client side of GET /api/search. The answer is
// parsed with the route's own strict schema; the results show the company, the
// title, the locations, the honest presence label and both actions ("Apply on
// the careers site", "Ask for a referral").
import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { SearchJobHit, SearchResponse } from "@shared/search";
import { UNIVERSAL_SEARCH_DEBOUNCE_MS, fetchUniversalSearch, isUniversalSearchInvalid, useUniversalSearch } from "./universalSearch";
import { UniversalSearchResults } from "./UniversalSearchResults";
import type { UniversalSearchState } from "./universalSearch";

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

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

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
});

describe("UniversalSearchResults", () => {
  const ready = (over: Partial<SearchResponse> & Partial<Pick<UniversalSearchState, "suggestions">> = {}) => ({
    status: "ready" as const, query: "product designer", kind: "job-title" as const,
    suggestions: [], discovered: [], jobLink: null, jobs: [], catalogState: "ok" as const, noMatch: false,
    retry: () => undefined, ...over,
  });

  it("lists a job with its company, locations, presence label and both actions", () => {
    const onOpenJobLink = vi.fn();
    render(<UniversalSearchResults state={ready({ jobs: [job()] })} onOpenJobLink={onOpenJobLink} />);
    expect(screen.getByText("Product Designer")).toBeTruthy();
    expect(screen.getByText("Acme · Remote · Bengaluru")).toBeTruthy();
    expect(screen.getByText("Referrers here")).toBeTruthy();
    const apply = screen.getByRole("link", { name: /Apply on the careers site for Product Designer/ });
    expect(apply.getAttribute("href")).toBe("https://acme.com/careers/1");
    fireEvent.click(screen.getByRole("button", { name: "Ask for a referral" }));
    expect(onOpenJobLink).toHaveBeenCalledWith("acme", "https://acme.com/careers/1");
  });

  it("says a request goes to the company's employees as they join when it has none (D-439)", () => {
    render(<UniversalSearchResults state={ready({ jobs: [job({ referrerPresence: "none" })] })} onOpenJobLink={vi.fn()} />);
    expect(screen.getByText(/Request now · goes to .+ employees as they join/)).toBeTruthy();
    expect(screen.queryByText("Referrers here")).toBeNull();
  });

  it("shows a resolved posting with its role, company and both actions", () => {
    const onOpenJobLink = vi.fn();
    render(<UniversalSearchResults
      state={ready({ kind: "job-link", jobLink: { url: "https://boards.greenhouse.io/acme/jobs/123", companySlug: "acme", companyName: "Acme", roleTitle: "Product Designer", employerConfidence: "direct-domain", status: "fresh" } })}
      onOpenJobLink={onOpenJobLink}
    />);
    expect(screen.getByText("Product Designer at Acme")).toBeTruthy();
    expect(screen.getByRole("link", { name: /Apply on the careers site/ }).getAttribute("href")).toBe("https://boards.greenhouse.io/acme/jobs/123");
    fireEvent.click(screen.getByRole("button", { name: "Ask for a referral" }));
    expect(onOpenJobLink).toHaveBeenCalledWith("acme", "https://boards.greenhouse.io/acme/jobs/123");
  });

  it("explains an unmatched posting without inferring referrer availability", () => {
    const onOpenJobLink = vi.fn();
    render(<UniversalSearchResults
      state={ready({ kind: "job-link", jobLink: { url: "https://boards.greenhouse.io/zeta/jobs/1", companySlug: null, companyName: null, roleTitle: "Engineer", employerConfidence: "ambiguous", status: "fresh" } })}
      onOpenJobLink={onOpenJobLink}
    />);
    expect(screen.queryByRole("button", { name: "Ask for a referral" })).toBeNull();
    expect(screen.getByText(/We could not match this posting to a company in the directory\./)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Request this company" }).getAttribute("href")).toBe("/invite");
    expect(screen.getByRole("link", { name: /Apply on the careers site/ }).getAttribute("href")).toBe("https://boards.greenhouse.io/zeta/jobs/1");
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
    render(<UniversalSearchResults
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
    render(<UniversalSearchResults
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
    render(<UniversalSearchResults
      state={ready({ query: "stripe", kind: "company-name", suggestions: [company("stripe", "Stripe")],
        jobs: [job({ id: 2, companySlug: "stripe", companyName: "Stripe", title: "Data Analyst" })] })}
      onOpenJobLink={vi.fn()}
    />);
    expect(listNames()).toEqual(["Jobs at Stripe"]);
    expect(screen.queryByText(/Other jobs that mention/)).toBeNull();
  });

  it("a title search keeps the one plain job list", () => {
    render(<UniversalSearchResults state={ready({ query: "data analyst", jobs: [job({ title: "Data Analyst" })] })} onOpenJobLink={vi.fn()} />);
    expect(listNames()).toEqual(["Jobs"]);
    expect(screen.queryByRole("heading", { name: /^(Jobs at|Other jobs that mention)/ })).toBeNull();
  });

  it("renders nothing when the answer has no result of its own", () => {
    const { container } = render(<UniversalSearchResults state={ready()} onOpenJobLink={vi.fn()} />);
    expect(container.textContent).toBe("");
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
    render(<UniversalSearchResults state={readyState({ jobs, location: "Bengaluru" })} onOpenJobLink={vi.fn()} />);
    expect(within(screen.getByRole("list", { name: "Matching jobs in Bengaluru" })).getByText("Designer Bengaluru")).toBeTruthy();
    expect(within(screen.getByRole("list", { name: "Matching jobs in other locations" })).getByText("Designer London")).toBeTruthy();
    expect(screen.queryByTestId("universal-search-no-location-jobs")).toBeNull();
  });

  it("uses the server hierarchy verdict without rewriting the posting's location", () => {
    const jobs = [job({ title: "Designer Bengaluru", locations: ["Bengaluru"], locationMatch: true })];
    render(<UniversalSearchResults state={readyState({ jobs, location: "Karnataka" })} onOpenJobLink={vi.fn()} />);
    expect(within(screen.getByRole("list", { name: "Matching jobs in Karnataka" })).getByText("Designer Bengaluru")).toBeTruthy();
    expect(screen.getByText("Acme · Bengaluru")).toBeTruthy();
    expect(screen.queryByTestId("universal-search-no-location-jobs")).toBeNull();
  });

  it("says plainly when none is there and shows the other locations", () => {
    render(<UniversalSearchResults state={readyState({ jobs: [job({ locations: ["London"] })], location: "Tokyo" })} onOpenJobLink={vi.fn()} />);
    expect(screen.getByTestId("universal-search-no-location-jobs").textContent).toBe("No matching jobs in Tokyo right now. Here are jobs in other locations.");
    expect(screen.getByRole("list", { name: "Matching jobs in other locations" })).toBeTruthy();
  });

  it("without a location keeps the one plain list", () => {
    render(<UniversalSearchResults state={readyState({ jobs: [job()] })} onOpenJobLink={vi.fn()} />);
    expect(screen.getByRole("list", { name: "Jobs" })).toBeTruthy();
  });
});
