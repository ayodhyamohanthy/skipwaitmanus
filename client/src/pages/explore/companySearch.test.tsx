// @vitest-environment jsdom
// D-174-seeker-journey-build.search (packet §6.4, ruling 8): the /explore company
// typeahead reads GET /api/companies/search behind COMPANY_TYPEAHEAD_ENABLED.
// With the switch off, /explore behaves exactly as today (client filter only, no
// search request); with it on, the box suggests at most 10 companies as a
// combobox, and a query with no suggestion offers the paste-a-link path first and
// "Request a company" as the quiet link. Events carry no query text.
import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CompanyDirectoryResponse, PublicCompany } from "@shared/companies";
import { LAUNCH_COMPANY_SEED } from "@shared/companyDirectorySeed";
import { SEARCH_QUERY_MAX } from "@shared/search";
import { askCostLine } from "@shared/moneyCopy";
import type * as CompaniesModule from "@shared/companies";
import type * as DiscoveredJobsModule from "@shared/discoveredJobs";

const { go, flag, events, eventArgs, recordReach } = vi.hoisted(() => ({
  go: vi.fn(),
  recordReach: vi.fn(),
  flag: { on: false, request: false },
  events: [] as string[],
  /** Every argument every event was sent with, serialised: the no-query-text check reads this. */
  eventArgs: [] as string[],
}));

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
  trackClarityEvent: (...args: unknown[]) => { events.push(String(args[0])); eventArgs.push(JSON.stringify(args)); },
}));
// The switch is a module constant (false on main); the tests read it through a getter so both states run.
vi.mock("./useCompanySearch", async importOriginal => {
  const actual = await importOriginal<typeof import("./useCompanySearch")>();
  return { ...actual, get COMPANY_TYPEAHEAD_ENABLED() { return flag.on; } };
});
vi.mock("@shared/companies", async importOriginal => ({
  ...await importOriginal<typeof CompaniesModule>(),
  get DISCOVERED_REQUEST_ENABLED() { return flag.request; },
}));
vi.mock("@shared/discoveredJobs", async importOriginal => ({
  ...await importOriginal<typeof DiscoveredJobsModule>(), DISCOVERED_JOBS_ENABLED: false,
}));
vi.mock("./reachTelemetry", () => ({ useReachTelemetry: () => recordReach }));

import Explore from "../Explore";
import * as companySearchModule from "./useCompanySearch";
import { COMPANY_SEARCH_DEBOUNCE_MS, fetchCompanySearch, isCompanySearchInvalid, useCompanySearch } from "./useCompanySearch";

const company = (slug: string): PublicCompany => {
  const seed = LAUNCH_COMPANY_SEED.find(item => item.slug === slug);
  if (!seed) throw new Error(`unknown seed ${slug}`);
  return { slug: seed.slug, name: seed.name, initials: seed.initials, industry: seed.industry, location: seed.location, functions: [...seed.functions], blurb: seed.blurb, domains: [...seed.domains], openToReferrals: true };
};
/** The search route's public shape: no availability key (D-176). */
const searchRow = (slug: string) => { const { openToReferrals: _drop, ...rest } = company(slug); return rest; };
const DIRECTORY: CompanyDirectoryResponse = { companies: LAUNCH_COMPANY_SEED.map(seed => company(seed.slug)), openCount: LAUNCH_COMPANY_SEED.length };
const json = (status: number, body: unknown) => ({ ok: status >= 200 && status < 300, status, url: "", json: async () => body });

type SearchAnswer = { status: number; body: unknown };
/** D-394: /explore now reads GET /api/search; the legacy company body is wrapped into the universal answer so every existing pin keeps its meaning. */
function universalAnswer(q: string, body: unknown): unknown {
  const legacy = body as { kind?: "company-name" | "job-title"; companies?: Array<Record<string, unknown>>; discovered?: unknown[]; discoveryState?: string; correctedQuery?: string; suggestions?: unknown[]; catalogState?: "ok" | "unavailable"; jobs?: unknown[]; updatedAt?: string; aliasFor?: { query: string; slug: string; name: string } };
  const companies = (legacy.companies ?? []).map(row => {
    const { openToReferrals: _drop, ...rest } = row;
    return { ...rest, referrerPresence: "none" };
  });
  const discovered = legacy.discovered ?? [];
  return {
    kind: legacy.kind ?? (companies.length > 0 || discovered.length > 0 ? "company-name" : "job-title"),
    query: q,
    companies,
    discovered,
    ...(legacy.discoveryState ? { discoveryState: legacy.discoveryState } : {}),
    ...(legacy.correctedQuery ? { correctedQuery: legacy.correctedQuery } : {}),
    ...(legacy.suggestions ? { suggestions: legacy.suggestions } : {}),
    ...(legacy.aliasFor ? { aliasFor: legacy.aliasFor } : {}),
    jobLink: null,
    jobs: legacy.jobs ?? [],
    ...(legacy.updatedAt ? { updatedAt: legacy.updatedAt } : {}),
    // A healthy empty answer proves no-match; an unavailable catalog must opt in explicitly below.
    catalogState: legacy.catalogState ?? "ok",
  };
}
function stub(search: (q: string, params?: URLSearchParams) => SearchAnswer | Promise<SearchAnswer>, directory: () => SearchAnswer | Promise<SearchAnswer> = () => ({ status: 200, body: DIRECTORY })) {
  const fetchMock = vi.fn(async (input: string, init?: RequestInit) => {
    const path = String(input);
    if (path === "/api/companies") { const answer = await directory(); return json(answer.status, answer.body); }
    if (path === "/api/best-bets") return json(200, { profilePrompt: true, bets: [] });
    if (path.startsWith("/api/companies/search?")) {
      const q = new URL(path, "http://x").searchParams.get("q") ?? "";
      const answer = await search(q);
      return json(answer.status, answer.body);
    }
    if (path.startsWith("/api/search?")) {
      const params = new URL(path, "http://x").searchParams;
      const q = params.get("q") ?? "";
      const answer = await search(q, params);
      return json(answer.status, answer.status === 200 ? universalAnswer(q, answer.body) : answer.body);
    }
    if (path.startsWith("/api/credits/summary")) return json(200, { summary: { totalAvailable: 4 } });
    if (path === "/api/profile/setup") return json(200, { goal: "", roles: [], level: "", links: [], city: "", countries: "", remote: true, visa: "", resume: null });
    if (path === "/api/ask-drafts") return json(200, { draft: null });
    return json(404, {});
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}
/** Keep the actual URLs so Explore and the legacy company hook each pin their own request contract. */
const searchCalls = (fetchMock: ReturnType<typeof vi.fn>) => fetchMock.mock.calls.map(call => String(call[0])).filter(path => path.startsWith("/api/companies/search") || path.startsWith("/api/search"));
const client = () => new QueryClient({ defaultOptions: { queries: { retry: false } } });
const renderExplore = () => render(<QueryClientProvider client={client()}><Explore /></QueryClientProvider>);
/** D-176: before sending, no company reads as open or not open, in any typeahead state. */
const AVAILABILITY = /availab|open to referrals|not open|\bopen now\b|\d+\s+open\b|referrers? (?:is |are )?(?:online|ready|free)|no one (?:is )?(?:here|available)/i;
const expectNoAvailabilityText = () => expect(document.body.textContent ?? "").not.toMatch(AVAILABILITY);
/** Events carry names only: no argument may hold the typed query, in any case. */
const expectNoQueryInEvents = (query: string) => {
  for (const args of eventArgs) expect(args.toLowerCase()).not.toContain(query.trim().toLowerCase());
  for (const args of eventArgs) expect(JSON.parse(args)).toHaveLength(1);
};

beforeEach(() => {
  flag.on = false;
  flag.request = false;
  events.length = 0;
  eventArgs.length = 0;
  go.mockReset();
  recordReach.mockReset();
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: true, media: query, addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {}, onchange: null, dispatchEvent: () => false }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("the switch (dark in this test environment; production and preview builds resolve it through vite.typeahead-flag.ts)", () => {
  it("is false here: no VITE_COMPANY_TYPEAHEAD is set and vitest does not apply the vite.config define; main-branch builds ship it on after the 2026-11-18 release flip", async () => {
    const actual = await vi.importActual<typeof import("./useCompanySearch")>("./useCompanySearch");
    expect(actual.COMPANY_TYPEAHEAD_ENABLED).toBe(false);
    expect(companySearchModule.COMPANY_SEARCH_DEBOUNCE_MS).toBe(150);
  });

  it("off: /explore keeps today's searchbox and client filter, and never calls the search route", async () => {
    const fetchMock = stub(() => ({ status: 200, body: { companies: [searchRow("wipro")] } }));
    renderExplore();
    await screen.findByTestId("goal-directory-summary");
    const box = screen.getByRole("searchbox", { name: "Job title, company or job link" });
    expect(screen.queryByRole("combobox")).toBeNull();
    fireEvent.change(box, { target: { value: "tcs" } });
    expect(screen.getByTestId("goal-directory-summary").textContent).toMatch(/^1 company$/);
    await new Promise(resolve => setTimeout(resolve, COMPANY_SEARCH_DEBOUNCE_MS + 100));
    expect(searchCalls(fetchMock)).toEqual([]);
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(events).toEqual([]);
    expectNoAvailabilityText();
  });
});

describe("fetchCompanySearch", () => {
  it("asks the route with one q and parses the strict response", async () => {
    const fetchMock = stub(() => ({ status: 200, body: { companies: [searchRow("wipro")] } }));
    const { companies, discovered } = await fetchCompanySearch("  wip ");
    expect(searchCalls(fetchMock)).toEqual(["/api/companies/search?q=wip"]);
    expect(companies.map(item => item.slug)).toEqual(["wipro"]);
    expect(discovered).toEqual([]);
  });

  it("D-1026: keeps the alias the company route returned as its state", async () => {
    const aliasFor = { query: "JPMC", slug: "tcs", name: "TCS" };
    stub(() => ({ status: 200, body: { companies: [searchRow("tcs")], aliasFor } }));
    await expect(fetchCompanySearch("JPMC")).resolves.toMatchObject({ aliasFor });
  });

  it("parses worldwide discovery candidates and rejects a malformed one", async () => {
    const candidate = { name: "Google", domain: "google.com", logoUrl: "https://commons.wikimedia.org/wiki/Special:FilePath/Google_2015_logo.svg?width=64", source: "wikidata" };
    stub(() => ({ status: 200, body: { companies: [], discovered: [candidate] } }));
    const answer = await fetchCompanySearch("google");
    expect(answer.discovered).toEqual([candidate]);
    stub(() => ({ status: 200, body: { companies: [], discovered: [{ ...candidate, domain: "not a domain" }] } }));
    await expect(fetchCompanySearch("google")).rejects.toThrow();
  });

  it("refuses a response that carries availability (D-176) or more than 10 companies", async () => {
    stub(() => ({ status: 200, body: { companies: [company("wipro")] } }));
    await expect(fetchCompanySearch("wip")).rejects.toThrow();
    stub(() => ({ status: 200, body: { companies: Array.from({ length: 11 }, () => searchRow("wipro")) } }));
    await expect(fetchCompanySearch("wip")).rejects.toThrow();
  });

  it("throws on a failed request", async () => {
    stub(() => ({ status: 500, body: { error: "boom" } }));
    await expect(fetchCompanySearch("wip")).rejects.toThrow();
  });
});

describe("useCompanySearch", () => {
  const wrapper = ({ children }: { children: React.ReactNode }) => <QueryClientProvider client={client()}>{children}</QueryClientProvider>;

  it("waits 150 ms, needs one non-space character, and sends only the settled query", async () => {
    const fetchMock = stub(q => ({ status: 200, body: { companies: q.startsWith("w") ? [searchRow("wipro")] : [] } }));
    const { result, rerender } = renderHook(({ q }) => useCompanySearch(q, true), { wrapper, initialProps: { q: "   " } });
    await new Promise(resolve => setTimeout(resolve, COMPANY_SEARCH_DEBOUNCE_MS + 50));
    expect(searchCalls(fetchMock)).toEqual([]);
    expect(result.current.suggestions).toEqual([]);
    rerender({ q: "w" });
    rerender({ q: "wi" });
    rerender({ q: "wip" });
    expect(searchCalls(fetchMock)).toEqual([]);
    await waitFor(() => expect(result.current.suggestions.map(item => item.slug)).toEqual(["wipro"]));
    expect(searchCalls(fetchMock)).toEqual(["/api/companies/search?q=wip"]);
    expect(result.current.noMatch).toBe(false);
  });

  it("D-1026: keeps the aliasFor the company route returned", async () => {
    const aliasFor = { query: "JPMC", slug: "tcs", name: "TCS" };
    stub(() => ({ status: 200, body: { companies: [searchRow("tcs")], aliasFor } }));
    const { result } = renderHook(() => useCompanySearch("JPMC", true), { wrapper });
    await waitFor(() => expect(result.current.aliasFor).toEqual(aliasFor));
  });

  it("does nothing when disabled", async () => {
    const fetchMock = stub(() => ({ status: 200, body: { companies: [] } }));
    renderHook(() => useCompanySearch("wipro", false), { wrapper });
    await new Promise(resolve => setTimeout(resolve, COMPANY_SEARCH_DEBOUNCE_MS + 50));
    expect(searchCalls(fetchMock)).toEqual([]);
  });
});

describe("switch on: typeahead on /explore", () => {
  beforeEach(() => { flag.on = true; });

  it("suggests companies as a combobox; arrow keys move, Enter opens /explore/:slug", async () => {
    stub(() => ({ status: 200, body: { companies: [searchRow("tcs"), searchRow("wipro")] } }));
    renderExplore();
    await screen.findByTestId("goal-directory-summary");
    const box = screen.getByRole("combobox", { name: "Job title, company or job link" });
    expect(box.getAttribute("aria-expanded")).toBe("false");
    fireEvent.change(box, { target: { value: "w" } });
    const listbox = await screen.findByRole("listbox", { name: "Company suggestions" });
    expect(box.getAttribute("aria-expanded")).toBe("true");
    expect(box.getAttribute("aria-controls")).toBe(listbox.id);
    const options = within(listbox).getAllByRole("option");
    // SEARCH-top-employer-first (D-797): the prefix match Wipro ranks above TCS, which does not match "w".
    expect(options.map(option => option.textContent)).toEqual(["Wipro", "TCS"]);
    fireEvent.keyDown(box, { key: "ArrowDown" });
    expect(box.getAttribute("aria-activedescendant")).toBe(options[0].id);
    expect(options[0].getAttribute("aria-selected")).toBe("true");
    fireEvent.keyDown(box, { key: "ArrowDown" });
    expect(box.getAttribute("aria-activedescendant")).toBe(options[1].id);
    fireEvent.keyDown(box, { key: "ArrowDown" });
    expect(box.getAttribute("aria-activedescendant")).toBe(options[1].id);
    fireEvent.keyDown(box, { key: "ArrowUp" });
    fireEvent.keyDown(box, { key: "ArrowUp" });
    expect(box.getAttribute("aria-activedescendant")).toBe(options[0].id);
    fireEvent.keyDown(box, { key: "ArrowDown" });
    fireEvent.keyDown(box, { key: "Enter" });
    expect(go).toHaveBeenCalledWith("/explore/tcs");
    expect(recordReach.mock.calls).toEqual([[{ kind: "directory", slug: "tcs" }]]);
    expect(events).toEqual(["journey_company_suggested"]);
    expectNoAvailabilityText();
    expectNoQueryInEvents("w");
  });

  it("a click on a suggestion opens the company door; Escape closes the list", async () => {
    stub(() => ({ status: 200, body: { companies: [searchRow("merkle")] } }));
    renderExplore();
    await screen.findByTestId("goal-directory-summary");
    const box = screen.getByRole("combobox", { name: "Job title, company or job link" });
    fireEvent.change(box, { target: { value: "mer" } });
    const option = await screen.findByRole("option", { name: "Merkle" });
    fireEvent.keyDown(box, { key: "Escape" });
    expect(screen.queryByRole("listbox")).toBeNull();
    fireEvent.change(box, { target: { value: "merk" } });
    fireEvent.mouseDown(await screen.findByRole("option", { name: "Merkle" }));
    expect(go).toHaveBeenCalledWith("/explore/merkle");
    expect(recordReach.mock.calls).toEqual([[{ kind: "directory", slug: "merkle" }]]);
    expect(option).toBeTruthy();
  });

  it("lets a long discovered domain wrap below the company name in a narrow suggestion list", async () => {
    const candidate = { name: "Neutrinos Productions", domain: "neutrinosproductions.com", source: "wikidata" };
    stub(() => ({ status: 200, body: { companies: [], discovered: [candidate] } }));
    renderExplore();
    const box = screen.getByRole("combobox", { name: "Job title, company or job link" });
    fireEvent.change(box, { target: { value: "Neutrinos" } });
    const list = await screen.findByRole("listbox", { name: "Company suggestions" });
    const option = within(list).getByRole("option", { name: /^Neutrinos Productions\s*neutrinosproductions\.com$/ });
    // At 320px the panel is only 250px wide. Neither a grid track nor the domain may force it wider.
    expect(list.classList).toContain("grid-cols-1");
    expect(option.classList).toContain("min-w-0");
    expect(option.classList).toContain("[overflow-wrap:anywhere]");
    const name = within(option).getByText(candidate.name);
    const domain = within(option).getByText(candidate.domain);
    expect(domain.parentElement).toBe(name.parentElement);
    expect(domain.parentElement?.classList).toContain("flex-wrap");
    expect(option.querySelector(".truncate, .overflow-hidden, .whitespace-nowrap")).toBeNull();
    fireEvent.keyDown(box, { key: "ArrowDown" });
    expect(box.getAttribute("aria-activedescendant")).toBe(option.id);
    fireEvent.keyDown(box, { key: "Enter" });
    expect((await screen.findByTestId("company-discovery-confirm")).textContent).toContain(`${candidate.name} · ${candidate.domain}`);
  });

  it("a discovered candidate shows name and domain, and picking it confirms instead of opening a door", async () => {
    const google = { name: "Google", domain: "google.com", logoUrl: "https://commons.wikimedia.org/wiki/Special:FilePath/Google_2015_logo.svg?width=64", source: "wikidata" };
    stub(() => ({ status: 200, body: { companies: [], discovered: [google] } }));
    renderExplore();
    await screen.findByTestId("goal-directory-summary");
    const box = screen.getByRole("combobox", { name: "Job title, company or job link" });
    fireEvent.change(box, { target: { value: "google" } });
    const option = await screen.findByTestId("company-discovery-option");
    expect(option.textContent).toContain("Google");
    expect(option.textContent).toContain("google.com");
    fireEvent.mouseDown(option);
    const card = await screen.findByTestId("company-discovery-confirm");
    expect(card.textContent).toContain("Google · google.com");
    expect(card.textContent).toContain("Google is not in the company directory yet");
    expect(card.textContent).not.toMatch(/referral door|open the door/);
    expect(within(card).getByRole("link", { name: "Paste a job link on the ask page" }).getAttribute("href")).toBe("/ask");
    expect(within(card).getByRole("link", { name: "Request this company" }).getAttribute("href")).toBe("/invite");
    expect(go).not.toHaveBeenCalledWith("/explore/google");
    expect(screen.queryByRole("listbox")).toBeNull();
    fireEvent.click(within(card).getByRole("button", { name: "Back to results" }));
    await screen.findByTestId("company-discovery-option");
    expect(screen.queryByTestId("company-discovery-confirm")).toBeNull();
    expect(events).toEqual(["journey_company_suggested"]);
    expect(recordReach).not.toHaveBeenCalled();
    expectNoAvailabilityText();
    expectNoQueryInEvents("google");
  });

  it("the confirm card's ask-page link carries the pick as display-only context (D-174-worldwide-discovery.company-context)", async () => {
    localStorage.clear();
    const acme = { name: "Acme Corp", domain: "acme.example", source: "wikidata" };
    stub(() => ({ status: 200, body: { companies: [], discovered: [acme] } }));
    renderExplore();
    await screen.findByTestId("goal-directory-summary");
    fireEvent.change(screen.getByRole("combobox", { name: "Job title, company or job link" }), { target: { value: "acme" } });
    fireEvent.mouseDown(await screen.findByTestId("company-discovery-option"));
    const card = await screen.findByTestId("company-discovery-confirm");
    fireEvent.click(within(card).getByRole("link", { name: "Paste a job link on the ask page" }));
    const saved = JSON.parse(localStorage.getItem("skipwait:discovery-handoff") ?? "null");
    expect(saved).toMatchObject({ name: "Acme Corp", domain: "acme.example" });
    expect(typeof saved.at).toBe("number");
    localStorage.clear();
  });

  it.each([false, true])("request switch %s works independently of jobs and never admits a company on pick", async enabled => {
    flag.request = enabled;
    localStorage.clear();
    const pick = { name: "Acme Corp", domain: "acme.example" };
    const fetchMock = stub(() => ({ status: 200, body: { companies: [], discovered: [{ ...pick, source: "wikidata" }] } }));
    renderExplore();
    fireEvent.change(screen.getByRole("combobox", { name: "Job title, company or job link" }), { target: { value: "acme" } });
    fireEvent.mouseDown(await screen.findByTestId("company-discovery-option"));
    const card = await screen.findByTestId("company-discovery-confirm");
    expect(card.textContent).toContain("Acme Corp · acme.example");
    expect(card.textContent).not.toMatch(/referral door|open the door/);
    const action = within(card).getByRole("link", { name: enabled ? "Request a referral" : "Paste a job link on the ask page" });
    expect(action.getAttribute("href")).toBe("/ask");
    if (enabled) expect(card.textContent).toContain(askCostLine({ open: false, balance: null }).line);
    else expect(within(card).queryByRole("link", { name: "Request a referral" })).toBeNull();
    fireEvent.click(action);
    expect(JSON.parse(localStorage.getItem("skipwait:discovery-handoff") ?? "null")).toEqual({ ...pick, at: expect.any(Number) });
    expect(fetchMock.mock.calls.filter(([, init]) => init?.method && init.method !== "GET")).toHaveLength(0);
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes("discovered-companies/jobs"))).toBe(false);
    expect(go).not.toHaveBeenCalled();
    localStorage.clear();
  });

  it("a degraded discovery answer says search is briefly limited and never reads as no-match", async () => {
    stub(() => ({ status: 200, body: { companies: [], discovered: [], discoveryState: "degraded", discoveryDegradedReason: "busy" } }));
    renderExplore();
    await screen.findByTestId("goal-directory-summary");
    const box = screen.getByRole("combobox", { name: "Job title, company or job link" });
    fireEvent.change(box, { target: { value: "zqxunknownco" } });
    const line = await screen.findByTestId("company-discovery-degraded");
    expect(line.textContent).toContain("briefly limited");
    // Honest fallback copy: no absolute promise - only that the ask page accepts a pasted link.
    expect(line.textContent).toContain("the ask page accepts a pasted job link");
    expect(line.textContent).not.toContain("always works");
    expect(screen.queryByTestId("company-search-no-match")).toBeNull();
  });

  it("a discovered logo shows the initial while loading, swaps on paint, and a blocked or broken logo degrades to the initial, never a blank box or broken image", async () => {
    const google = { name: "Google", domain: "google.com", logoUrl: "https://commons.wikimedia.org/wiki/Special:FilePath/Google_2015_logo.svg?width=64", source: "wikidata" };
    stub(() => ({ status: 200, body: { companies: [], discovered: [google] } }));
    renderExplore();
    await screen.findByTestId("goal-directory-summary");
    fireEvent.change(screen.getByRole("combobox", { name: "Job title, company or job link" }), { target: { value: "google" } });
    const option = await screen.findByTestId("company-discovery-option");
    // Loading (or hung): the initial is already there and the img is present but unpainted.
    expect(screen.getByTestId("company-discovery-initial")).toBeTruthy();
    const img = option.querySelector("img");
    expect(img).toBeTruthy();
    expect(img!.className).toContain("opacity-0");
    // Painted: the img shows and the placeholder steps back.
    fireEvent.load(img!);
    expect(img!.className).not.toContain("opacity-0");
    expect(screen.queryByTestId("company-discovery-initial")).toBeNull();
    // Blocked or broken: the initial returns and the broken img is removed.
    fireEvent.error(img!);
    expect(await screen.findByTestId("company-discovery-initial")).toBeTruthy();
    expect(option.querySelector("img")).toBeNull();
    expect(option.textContent).toContain("Google");
  });

  it("an alias-resolved server answer renders: typing tata shows TCS (the alias lives server-side)", async () => {
    const aliasFor = { query: "tata", slug: "tcs", name: "TCS" };
    const fetchMock = stub(q => ({ status: 200, body: q === "tata" ? { companies: [searchRow("tcs")], discovered: [], aliasFor } : q === "wipro" ? { companies: [searchRow("wipro")], discovered: [] } : { companies: [], discovered: [] } }));
    renderExplore();
    await screen.findByTestId("goal-directory-summary");
    const box = screen.getByRole("combobox", { name: "Job title, company or job link" });
    fireEvent.change(box, { target: { value: "tata" } });
    const option = await screen.findByRole("option", { name: "TCS" });
    expect(option).toBeTruthy();
    const caption = within(screen.getByTestId("goal-search-input")).getByTestId("alias-caption");
    expect(caption.textContent).toBe("Showing TCS for tata.");
    expect(caption.querySelector("button, a")).toBeNull();
    const listbox = screen.getByRole("listbox", { name: "Company suggestions" });
    expect(caption.compareDocumentPosition(listbox) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(searchCalls(fetchMock)).toEqual(["/api/search?q=tata&locationDetails=1&typos=1"]);
    fireEvent.change(box, { target: { value: "wipro" } });
    await screen.findByRole("option", { name: "Wipro" });
    await waitFor(() => expect(screen.queryByTestId("alias-caption")).toBeNull());
    expect(searchCalls(fetchMock)).toEqual(["/api/search?q=tata&locationDetails=1&typos=1", "/api/search?q=wipro&locationDetails=1&typos=1"]);
  });

  it("directory suggestions come first, discovered candidates after; arrows cross both kinds", async () => {
    const zeta = { name: "Wipro Foundation", domain: "wiprofoundation.org", source: "wikidata" };
    stub(() => ({ status: 200, body: { companies: [searchRow("wipro")], discovered: [zeta] } }));
    renderExplore();
    await screen.findByTestId("goal-directory-summary");
    const box = screen.getByRole("combobox", { name: "Job title, company or job link" });
    fireEvent.change(box, { target: { value: "wipro" } });
    const listbox = await screen.findByRole("listbox", { name: "Company suggestions" });
    const options = within(listbox).getAllByRole("option");
    // The discovered option leads with the logo-degradation initial (aria-hidden), then name + domain.
    expect(options.map(option => option.textContent)).toEqual(["Wipro", "WWipro Foundationwiprofoundation.org"]);
    fireEvent.keyDown(box, { key: "ArrowDown" });
    fireEvent.keyDown(box, { key: "ArrowDown" });
    fireEvent.keyDown(box, { key: "Enter" });
    await screen.findByTestId("company-discovery-confirm");
    expect(go).not.toHaveBeenCalled();
  });

  it("SEARCH-top-employer-first: Meta lists Meta Platforms (meta.com) first and Enter opens its confirm card, not /explore/metal", async () => {
    const metal = { slug: "metal", name: "Metal", initials: "ME", industry: "Technology", location: "Global", functions: ["Engineering"], blurb: "", domains: ["metal.ai"] };
    stub(() => ({ status: 200, body: { companies: [metal], discovered: [{ name: "Meta Platforms", domain: "meta.com", source: "wikidata" }] } }));
    renderExplore();
    await screen.findByTestId("goal-directory-summary");
    const box = screen.getByRole("combobox", { name: "Job title, company or job link" });
    fireEvent.change(box, { target: { value: "Meta" } });
    const listbox = await screen.findByRole("listbox", { name: "Company suggestions" });
    const options = within(listbox).getAllByRole("option");
    expect(options[0].textContent).toContain("Meta Platforms");
    expect(options[0].textContent).toContain("meta.com");
    expect(options[1].textContent).toBe("Metal");
    fireEvent.keyDown(box, { key: "Enter" });
    const confirm = await screen.findByTestId("company-discovery-confirm");
    expect(confirm.textContent).toContain("Meta Platforms");
    expect(go).not.toHaveBeenCalled();
  });

  it("SEARCH-top-employer-first: Intel lists Intel (intel.com) first and EY lists Ernst & Young (ey.com) first", async () => {
    const solve = { slug: "solve-intelligence", name: "Solve Intelligence", initials: "SI", industry: "Technology", location: "Global", functions: ["Engineering"], blurb: "", domains: ["solveintelligence.com"] };
    stub(q => ({ status: 200, body: q === "Intel" ? { companies: [solve], discovered: [{ name: "Intel", domain: "intel.com", source: "wikidata" }] } : { companies: [], discovered: [] } }));
    renderExplore();
    await screen.findByTestId("goal-directory-summary");
    const box = screen.getByRole("combobox", { name: "Job title, company or job link" });
    fireEvent.change(box, { target: { value: "Intel" } });
    const intelList = await screen.findByRole("listbox", { name: "Company suggestions" });
    expect(within(intelList).getAllByRole("option")[0].textContent).toContain("Intel");
    expect(within(intelList).getAllByRole("option")[0].textContent).toContain("intel.com");
    cleanup();
    const beyond = { slug: "beyond-reach-labs", name: "Beyond Reach Labs", initials: "BR", industry: "Technology", location: "Global", functions: ["Engineering"], blurb: "", domains: ["beyondreachlabs.com"] };
    stub(q => ({ status: 200, body: q === "EY" ? { companies: [beyond], discovered: [{ name: "Ernst & Young", domain: "ey.com", source: "wikidata" }] } : { companies: [], discovered: [] } }));
    renderExplore();
    await screen.findByTestId("goal-directory-summary");
    const box2 = screen.getByRole("combobox", { name: "Job title, company or job link" });
    fireEvent.change(box2, { target: { value: "EY" } });
    const eyList = await screen.findByRole("listbox", { name: "Company suggestions" });
    expect(within(eyList).getAllByRole("option")[0].textContent).toContain("Ernst & Young");
    expect(within(eyList).getAllByRole("option")[0].textContent).toContain("ey.com");
  });

  it("SEARCH-top-employer-first: Stripe keeps its directory exact match first and Enter opens /explore/stripe", async () => {
    const stripe = { slug: "stripe", name: "Stripe", initials: "ST", industry: "Financial infrastructure", location: "Global", functions: ["Engineering"], blurb: "", domains: ["stripe.com"] };
    stub(() => ({ status: 200, body: { companies: [stripe], discovered: [{ name: "Stripe Foundation", domain: "stripefoundation.org", source: "wikidata" }] } }));
    renderExplore();
    await screen.findByTestId("goal-directory-summary");
    const box = screen.getByRole("combobox", { name: "Job title, company or job link" });
    fireEvent.change(box, { target: { value: "Stripe" } });
    const listbox = await screen.findByRole("listbox", { name: "Company suggestions" });
    const options = within(listbox).getAllByRole("option");
    expect(options[0].textContent).toBe("Stripe");
    expect(options[1].textContent).toContain("Stripe Foundation");
    fireEvent.keyDown(box, { key: "Enter" });
    expect(go).toHaveBeenCalledWith("/explore/stripe");
  });

  it("no suggestion: the paste-a-link path comes first, Request a company stays the quiet link, and the event has no query text", async () => {
    stub(() => ({ status: 200, body: { companies: [] } }));
    renderExplore();
    await screen.findByTestId("goal-directory-summary");
    fireEvent.change(screen.getByRole("combobox", { name: "Job title, company or job link" }), { target: { value: "Zeta Labs" } });
    const primary = await screen.findByRole("link", { name: "Paste a job link to request a referral" });
    expect(primary.getAttribute("href")).toBe("/ask");
    const quiet = screen.getAllByRole("link", { name: "Request a company" });
    expect(quiet).toHaveLength(1);
    expect(quiet[0].getAttribute("href")).toBe("/invite");
    expect(primary.compareDocumentPosition(quiet[0]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(events).toEqual(["journey_company_no_match"]);
    expect(events.join(" ")).not.toMatch(/zeta/i);
    expectNoAvailabilityText();
    expectNoQueryInEvents("Zeta Labs");
  });

  it("loading: while the settled query is in flight a Searching line renders (busy), with no availability text and no event", async () => {
    let release: (answer: SearchAnswer) => void = () => {};
    const fetchMock = stub(() => new Promise<SearchAnswer>(resolve => { release = resolve; }));
    renderExplore();
    await screen.findByTestId("goal-directory-summary");
    fireEvent.change(screen.getByRole("combobox", { name: "Job title, company or job link" }), { target: { value: "tata" } });
    const loading = await screen.findByTestId("company-search-loading");
    expect(loading.getAttribute("aria-busy")).toBe("true");
    expect(loading.textContent).toBe("Searching jobs and companies…");
    await waitFor(() => expect(searchCalls(fetchMock)).toEqual(["/api/search?q=tata&locationDetails=1&typos=1"]));
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
    expectNoAvailabilityText();
    expect(events).toEqual([]);
    await act(async () => { release({ status: 200, body: { companies: [searchRow("tcs")] } }); });
    await screen.findByRole("option", { name: "TCS" });
    expect(screen.queryByTestId("company-search-loading")).toBeNull();
    expectNoAvailabilityText();
    expectNoQueryInEvents("tata");
  });

  it("error: a failed search retries once, keeps the client filter and offers manual recovery", async () => {
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    let fail = true;
    const fetchMock = stub(() => (fail ? { status: 500, body: { error: "boom" } } : { status: 200, body: { companies: [searchRow("tcs")] } }));
    renderExplore();
    await screen.findByTestId("goal-directory-summary");
    fireEvent.change(screen.getByRole("combobox", { name: "Job title, company or job link" }), { target: { value: "tcs" } });
    await waitFor(() => expect(searchCalls(fetchMock)).toHaveLength(1));
    expect(screen.getByTestId("company-search-loading")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
    const alert = await screen.findByRole("alert", {}, { timeout: 2_500 });
    expect(alert.textContent).toContain("We couldn’t search companies.");
    expect(alert.textContent).toContain("Search hit a problem on our side. Try again in a moment.");
    expect(alert.textContent).not.toContain("Check your connection");
    const retry = within(alert).getByRole("button", { name: "Try again" });
    expect(screen.getByTestId("goal-directory-summary").textContent).toMatch(/^1 company$/);
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(screen.queryByRole("link", { name: /job link to request a referral/ })).toBeNull();
    expect(screen.queryByTestId("company-search-loading")).toBeNull();
    expect(events).toEqual([]);
    expectNoAvailabilityText();
    expect(searchCalls(fetchMock)).toEqual(Array(2).fill("/api/search?q=tcs&locationDetails=1&typos=1"));
    fail = false;
    fireEvent.click(retry);
    await screen.findByRole("option", { name: "TCS" });
    expect(searchCalls(fetchMock)).toEqual(Array(3).fill("/api/search?q=tcs&locationDetails=1&typos=1"));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(events).toEqual(["journey_company_suggested"]);
    expect(recordReach).not.toHaveBeenCalled();
    expectNoAvailabilityText();
    expectNoQueryInEvents("tcs");
  });

  it.each([true, false])("fetch failure shows truthful copy after recovery fails (online %s)", async online => {
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(online);
    const fetchMock = stub(() => { throw new TypeError("private transport details"); });
    renderExplore();
    await screen.findByTestId("goal-directory-summary");
    fireEvent.change(screen.getByRole("combobox", { name: "Job title, company or job link" }), { target: { value: "zzqx" } });
    const alert = await screen.findByRole("alert", {}, { timeout: 2_500 });
    expect(alert.textContent).toContain(online ? "Search hit a problem on our side. Try again in a moment." : "Check your connection and try again.");
    if (online) expect(alert.textContent).not.toContain("Check your connection");
    expect(searchCalls(fetchMock)).toHaveLength(2);
    expect(screen.queryByTestId("company-search-no-match")).toBeNull();
    expect(events).toEqual([]);
    expectNoQueryInEvents("zzqx");
  });

  it("shows unavailable jobs without claiming the query has no match", async () => {
    const fetchMock = stub(() => ({ status: 200, body: { companies: [], catalogState: "unavailable" } }));
    renderExplore();
    await screen.findByTestId("goal-directory-summary");
    fireEvent.change(screen.getByRole("combobox", { name: "Job title, company or job link" }), { target: { value: "zzqx" } });
    const status = await screen.findByTestId("company-search-catalog-unavailable");
    expect(status.textContent).toContain("Job search is briefly unavailable.");
    expect(screen.queryByTestId("company-search-no-match")).toBeNull();
    expect(screen.queryByText("No matching companies yet")).toBeNull();
    expect(events).toEqual([]);
    expect(searchCalls(fetchMock)).toHaveLength(1);
    fireEvent.click(within(status).getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(searchCalls(fetchMock)).toHaveLength(2));
    expectNoQueryInEvents("zzqx");
  });

  it("empty: a blank box asks nothing and shows no search state; an answer with no company shows the no-match path, with no availability text", async () => {
    const fetchMock = stub(() => ({ status: 200, body: { companies: [] } }));
    renderExplore();
    await screen.findByTestId("goal-directory-summary");
    const box = screen.getByRole("combobox", { name: "Job title, company or job link" });
    fireEvent.change(box, { target: { value: "   " } });
    await act(async () => { await new Promise(resolve => setTimeout(resolve, COMPANY_SEARCH_DEBOUNCE_MS + 100)); });
    expect(searchCalls(fetchMock)).toEqual([]);
    expect(screen.queryByTestId("company-search-loading")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(screen.queryByTestId("company-search-no-match")).toBeNull();
    expect(events).toEqual([]);
    expect(recordReach).not.toHaveBeenCalled();
    fireEvent.change(box, { target: { value: "Qwerty Works" } });
    const empty = await screen.findByTestId("company-search-no-match");
    expect(within(empty).getByRole("link", { name: "Paste a job link to request a referral" }).getAttribute("href")).toBe("/ask");
    expect(screen.queryByTestId("company-search-loading")).toBeNull();
    expect(events).toEqual(["journey_company_no_match"]);
    expectNoAvailabilityText();
    expectNoQueryInEvents("Qwerty Works");
  });
});

describe("switch on: D-755/D-452 (8) list freshness on /explore", () => {
  beforeEach(() => { flag.on = true; });

  it("shows when the job list was last updated on /explore search results", async () => {
    const updatedAt = new Date(Date.now() - 12 * 60_000).toISOString();
    const hit = {
      id: 1, companySlug: "stripe", companyName: "Stripe", title: "Product Designer", locations: ["Remote"],
      applyUrl: "https://stripe.com/jobs/1", publishedAt: null, level: 5, referrerPresence: "none",
    };
    stub(() => ({ status: 200, body: { companies: [], jobs: [hit], updatedAt } }));
    renderExplore();
    await screen.findByTestId("goal-directory-summary");
    fireEvent.change(screen.getByRole("combobox", { name: "Job title, company or job link" }), { target: { value: "product designer" } });
    const time = (await screen.findByText("Updated 12 min ago")).closest("time");
    expect(time?.getAttribute("datetime")).toBe(updatedAt);
  });
});

describe("switch on: a company-name typo is forgiven in the open (SEARCH-company-typos, D-498)", () => {
  beforeEach(() => { flag.on = true; });

  it("a clear typo says which company the results are for, and Search instead re-asks for the typed words exactly", async () => {
    const fetchMock = stub((q, params) => ({ status: 200, body: q === "wiprp" && params?.get("exact") !== "1" ? { companies: [searchRow("wipro")], discovered: [], correctedQuery: "Wipro" } : { companies: [], discovered: [] } }));
    renderExplore();
    await screen.findByTestId("goal-directory-summary");
    fireEvent.change(screen.getByRole("combobox", { name: "Job title, company or job link" }), { target: { value: "wiprp" } });
    const line = await screen.findByTestId("company-search-corrected");
    expect(line.textContent).toContain("Showing results for Wipro.");
    expect(await screen.findByRole("option", { name: "Wipro" })).toBeTruthy();
    expect(events.filter(name => name.startsWith("journey_company_typo"))).toEqual(["journey_company_typo_corrected"]);
    fireEvent.click(within(line).getByRole("button", { name: "Search instead for “wiprp”" }));
    await waitFor(() => expect(searchCalls(fetchMock)).toEqual(["/api/search?q=wiprp&locationDetails=1&typos=1", "/api/search?q=wiprp&locationDetails=1&typos=1&exact=1"]));
    await waitFor(() => expect(screen.queryByTestId("company-search-corrected")).toBeNull());
    expect(screen.queryByRole("option", { name: "Wipro" })).toBeNull();
    expect(events.filter(name => name.startsWith("journey_company_typo"))).toEqual(["journey_company_typo_corrected", "journey_company_typo_declined"]);
    expectNoQueryInEvents("wiprp");
  });

  it("an unclear typo offers Did you mean links to each company's page and corrects nothing", async () => {
    stub(q => ({ status: 200, body: q === "tcx" ? { companies: [], discovered: [], suggestions: [{ slug: "tcs", name: "TCS" }, { slug: "merkle", name: "Merkle" }] } : { companies: [], discovered: [] } }));
    renderExplore();
    await screen.findByTestId("goal-directory-summary");
    fireEvent.change(screen.getByRole("combobox", { name: "Job title, company or job link" }), { target: { value: "tcx" } });
    const line = await screen.findByTestId("company-search-did-you-mean");
    expect(line.textContent).toBe("Did you mean: TCS · Merkle?");
    expect(within(line).getByRole("link", { name: "TCS" }).getAttribute("href")).toBe("/explore/tcs");
    expect(within(line).getByRole("link", { name: "Merkle" }).getAttribute("href")).toBe("/explore/merkle");
    expect(screen.queryByTestId("company-search-corrected")).toBeNull();
    expect(events).toContain("journey_company_typo_suggested");
    expectNoQueryInEvents("tcx");
  });

  it("an answer with no typo help shows no correction line", async () => {
    stub(() => ({ status: 200, body: { companies: [searchRow("tcs")], discovered: [] } }));
    renderExplore();
    await screen.findByTestId("goal-directory-summary");
    fireEvent.change(screen.getByRole("combobox", { name: "Job title, company or job link" }), { target: { value: "tcs" } });
    expect(await screen.findByRole("option", { name: "TCS" })).toBeTruthy();
    expect(screen.queryByTestId("company-search-corrected")).toBeNull();
    expect(screen.queryByTestId("company-search-did-you-mean")).toBeNull();
    expect(events.filter(name => name.startsWith("journey_company_typo"))).toEqual([]);
  });
});

describe("switch on: search and directory filter stay distinct and truthful", () => {
  beforeEach(() => { flag.on = true; });
  const EMPTY_CLAIM = /No matching companies yet|If your company is missing/;
  const settle = () => act(async () => { await new Promise(resolve => setTimeout(resolve, COMPANY_SEARCH_DEBOUNCE_MS + 150)); });

  it("a function or industry query with matching directory rows is not 'unlisted': no paste-a-link path and no no-match event", async () => {
    stub(() => ({ status: 200, body: { companies: [] } }));
    renderExplore();
    await screen.findByTestId("goal-directory-summary");
    fireEvent.change(screen.getByRole("combobox", { name: "Job title, company or job link" }), { target: { value: "Engineering" } });
    await settle();
    await settle();
    expect(screen.getByTestId("goal-directory-summary").textContent).not.toMatch(/^0 /);
    expect(screen.queryByRole("link", { name: /job link to request a referral/ })).toBeNull();
    expect(screen.queryByTestId("company-search-no-match")).toBeNull();
    expect(document.body.textContent ?? "").not.toMatch(EMPTY_CLAIM);
    expect(events).toEqual([]);
    expectNoAvailabilityText();
  });

  it("an alias suggestion (tata -> TCS) with an empty directory filter never shows the empty-directory claim", async () => {
    stub(() => ({ status: 200, body: { companies: [searchRow("tcs")] } }));
    renderExplore();
    await screen.findByTestId("goal-directory-summary");
    fireEvent.change(screen.getByRole("combobox", { name: "Job title, company or job link" }), { target: { value: "tata" } });
    await screen.findByRole("option", { name: "TCS" });
    expect(document.body.textContent ?? "").not.toMatch(EMPTY_CLAIM);
    expect(screen.queryByTestId("company-search-no-match")).toBeNull();
    expect(events).toEqual(["journey_company_suggested"]);
    expectNoQueryInEvents("tata");
  });

  it("while the search is in flight the directory makes no empty claim", async () => {
    stub(() => new Promise<SearchAnswer>(() => {}));
    renderExplore();
    await screen.findByTestId("goal-directory-summary");
    fireEvent.change(screen.getByRole("combobox", { name: "Job title, company or job link" }), { target: { value: "zzqx" } });
    await screen.findByTestId("company-search-loading");
    await settle();
    expect(screen.getByTestId("company-search-loading")).toBeTruthy();
    expect(document.body.textContent ?? "").not.toMatch(EMPTY_CLAIM);
    expect(screen.queryByTestId("company-search-no-match")).toBeNull();
    expect(events).toEqual([]);
  });

  it("after a failed search the directory makes no empty claim; only the retry line speaks", async () => {
    stub(() => ({ status: 500, body: {} }));
    renderExplore();
    await screen.findByTestId("goal-directory-summary");
    fireEvent.change(screen.getByRole("combobox", { name: "Job title, company or job link" }), { target: { value: "zzqx" } });
    await screen.findByRole("alert", {}, { timeout: 2_500 });
    expect(document.body.textContent ?? "").not.toMatch(EMPTY_CLAIM);
    expect(screen.queryByTestId("company-search-no-match")).toBeNull();
    expect(events).toEqual([]);
  });

  it("a real no-match (server empty and directory empty) still offers the paste-a-link path with the directory empty state", async () => {
    stub(() => ({ status: 200, body: { companies: [] } }));
    renderExplore();
    await screen.findByTestId("goal-directory-summary");
    fireEvent.change(screen.getByRole("combobox", { name: "Job title, company or job link" }), { target: { value: "zzqx" } });
    await screen.findByTestId("company-search-no-match");
    expect(screen.getByText("No matching companies yet")).toBeTruthy();
    expect(events).toEqual(["journey_company_no_match"]);
  });
});

describe("useCompanySearch states", () => {
  const wrapper = ({ children }: { children: React.ReactNode }) => <QueryClientProvider client={client()}>{children}</QueryClientProvider>;

  it("idle for a blank box, loading while settling and in flight, then ready", async () => {
    let release: (answer: SearchAnswer) => void = () => {};
    const fetchMock = stub(() => new Promise<SearchAnswer>(resolve => { release = resolve; }));
    const { result, rerender } = renderHook(({ q }) => useCompanySearch(q, true), { wrapper, initialProps: { q: "" } });
    expect(result.current.status).toBe("idle");
    rerender({ q: "wip" });
    expect(result.current.status).toBe("loading");
    await waitFor(() => expect(searchCalls(fetchMock)).toEqual(["/api/companies/search?q=wip"]));
    expect(result.current.query).toBe("wip");
    expect(result.current.status).toBe("loading");
    await act(async () => { release({ status: 200, body: { companies: [searchRow("wipro")] } }); });
    await waitFor(() => expect(result.current.status).toBe("ready"));
    expect(result.current.suggestions.map(item => item.slug)).toEqual(["wipro"]);
  });

  it("error on a failed request; retry re-runs the same query", async () => {
    let fail = true;
    const fetchMock = stub(() => (fail ? { status: 503, body: {} } : { status: 200, body: { companies: [] } }));
    const { result } = renderHook(() => useCompanySearch("zeta", true), { wrapper });
    await waitFor(() => expect(result.current.status).toBe("error"), { timeout: 2_500 });
    expect(result.current.suggestions).toEqual([]);
    expect(result.current.noMatch).toBe(false);
    expect(result.current.errorMessage).toBe("Search hit a problem on our side. Try again in a moment.");
    expect(searchCalls(fetchMock)).toEqual(["/api/companies/search?q=zeta", "/api/companies/search?q=zeta"]);
    fail = false;
    act(() => { result.current.retry(); });
    await waitFor(() => expect(result.current.status).toBe("ready"));
    expect(result.current.noMatch).toBe(true);
    expect(searchCalls(fetchMock)).toEqual(["/api/companies/search?q=zeta", "/api/companies/search?q=zeta", "/api/companies/search?q=zeta"]);
  });

  it("idle and sends nothing when the switch is off", async () => {
    const fetchMock = stub(() => ({ status: 200, body: { companies: [] } }));
    const { result } = renderHook(() => useCompanySearch("zeta", false), { wrapper });
    await new Promise(resolve => setTimeout(resolve, COMPANY_SEARCH_DEBOUNCE_MS + 50));
    expect(result.current.status).toBe("idle");
    expect(searchCalls(fetchMock)).toEqual([]);
  });
});

// #974 review (2026-11-03): "unlisted" is decided by the query alone, never by the
// active function chip; and the route's 400 (q over 80 characters, shared/companies.ts)
// is invalid input, not a connection failure, so it never offers a retry.
describe("switch on: the function chip never makes a company 'unlisted'", () => {
  beforeEach(() => { flag.on = true; });
  const settle = () => act(async () => { await new Promise(resolve => setTimeout(resolve, COMPANY_SEARCH_DEBOUNCE_MS + 150)); });

  it("a query that matches directory rows the active chip hides is not 'unlisted': no paste-a-link, no no-match event, the filter empty state speaks", async () => {
    stub(() => ({ status: 200, body: { companies: [] } }));
    renderExplore();
    await screen.findByTestId("goal-directory-summary");
    fireEvent.click(screen.getByRole("button", { name: "Product" }));
    fireEvent.change(screen.getByRole("combobox", { name: "Job title, company or job link" }), { target: { value: "Technology services" } });
    await settle();
    await settle();
    expect(screen.queryByTestId("company-search-no-match")).toBeNull();
    expect(screen.queryByRole("link", { name: /job link to request a referral/ })).toBeNull();
    expect(events).toEqual([]);
    expect(screen.getByText("No matching companies yet")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Clear filters" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Product" }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "All companies" }));
    expect(screen.getByTestId("goal-directory-summary").textContent).toMatch(/^2 companies$/);
    expect(screen.queryByTestId("company-search-no-match")).toBeNull();
    expect(events).toEqual([]);
    expectNoAvailabilityText();
  });

  it("a suggestion the chip hides keeps the truthful filter empty state beside the suggestion", async () => {
    stub(() => ({ status: 200, body: { companies: [searchRow("tcs")] } }));
    renderExplore();
    await screen.findByTestId("goal-directory-summary");
    fireEvent.click(screen.getByRole("button", { name: "Product" }));
    fireEvent.change(screen.getByRole("combobox", { name: "Job title, company or job link" }), { target: { value: "TCS" } });
    await screen.findByRole("option", { name: "TCS" });
    expect(screen.getByText("No matching companies yet")).toBeTruthy();
    expect(screen.queryByTestId("company-search-no-match")).toBeNull();
    expect(events).toEqual(["journey_company_suggested"]);
    expectNoQueryInEvents("TCS");
  });

  it("a real no-match under a chip (no directory row for the query at all) is still 'unlisted'", async () => {
    stub(() => ({ status: 200, body: { companies: [] } }));
    renderExplore();
    await screen.findByTestId("goal-directory-summary");
    fireEvent.click(screen.getByRole("button", { name: "Product" }));
    fireEvent.change(screen.getByRole("combobox", { name: "Job title, company or job link" }), { target: { value: "zzqx" } });
    await screen.findByTestId("company-search-no-match");
    expect(events).toEqual(["journey_company_no_match"]);
    expectNoQueryInEvents("zzqx");
  });
});

describe("switch on: directory guards on 'unlisted'", () => {
  beforeEach(() => { flag.on = true; });
  const settle = () => act(async () => { await new Promise(resolve => setTimeout(resolve, COMPANY_SEARCH_DEBOUNCE_MS + 150)); });

  it("while the directory is still loading, an empty search answer is not 'unlisted'", async () => {
    stub(() => ({ status: 200, body: { companies: [] } }), () => new Promise<SearchAnswer>(() => {}));
    renderExplore();
    fireEvent.change(screen.getByRole("combobox", { name: "Job title, company or job link" }), { target: { value: "zzqx" } });
    await settle();
    await settle();
    expect(screen.queryByTestId("company-search-no-match")).toBeNull();
    expect(events).toEqual([]);
  });

  it("when the directory failed to load, an empty search answer is not 'unlisted' and the directory error speaks", async () => {
    stub(() => ({ status: 200, body: { companies: [] } }), () => ({ status: 500, body: { error: "boom" } }));
    renderExplore();
    await screen.findByText("We couldn’t load companies.");
    fireEvent.change(screen.getByRole("combobox", { name: "Job title, company or job link" }), { target: { value: "zzqx" } });
    await settle();
    await settle();
    expect(screen.queryByTestId("company-search-no-match")).toBeNull();
    expect(screen.getByText("We couldn’t load companies.")).toBeTruthy();
    expect(events).toEqual([]);
  });
});

describe("invalid input (route 400) is not a connection failure", () => {
  const wrapper = ({ children }: { children: React.ReactNode }) => <QueryClientProvider client={client()}>{children}</QueryClientProvider>;
  const LONG = "a".repeat(81);
  /** D-394: /explore reads the universal route, whose cap is SEARCH_QUERY_MAX (a job link is longer than a company name). */
  const UNIVERSAL_LONG = "a".repeat(SEARCH_QUERY_MAX + 1);
  const wait = () => act(async () => { await new Promise(resolve => setTimeout(resolve, COMPANY_SEARCH_DEBOUNCE_MS + 150)); });

  it("fetchCompanySearch marks the route's 400 as invalid input and a 5xx or a dropped connection as retryable", async () => {
    stub(() => ({ status: 400, body: { error: "Invalid search" } }));
    const invalid = await fetchCompanySearch("wip").catch((error: unknown) => error);
    expect(isCompanySearchInvalid(invalid)).toBe(true);
    stub(() => ({ status: 503, body: {} }));
    const failed = await fetchCompanySearch("wip").catch((error: unknown) => error);
    expect(failed).toBeInstanceOf(Error);
    expect(isCompanySearchInvalid(failed)).toBe(false);
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("network"); }));
    const dropped = await fetchCompanySearch("wip").catch((error: unknown) => error);
    expect(dropped).toBeInstanceOf(Error);
    expect(isCompanySearchInvalid(dropped)).toBe(false);
  });

  it("the hook: a q the route contract refuses (over 80 characters after trim) is 'invalid' and sends nothing; 80 is sent", async () => {
    const fetchMock = stub(() => ({ status: 200, body: { companies: [] } }));
    const { result, rerender } = renderHook(({ q }) => useCompanySearch(q, true), { wrapper, initialProps: { q: ` ${LONG} ` } });
    await wait();
    expect(result.current.status).toBe("invalid");
    expect(result.current.noMatch).toBe(false);
    expect(result.current.suggestions).toEqual([]);
    expect(searchCalls(fetchMock)).toEqual([]);
    rerender({ q: "a".repeat(80) });
    await waitFor(() => expect(result.current.status).toBe("ready"));
    expect(searchCalls(fetchMock)).toEqual([`/api/companies/search?q=${"a".repeat(80)}`]);
  });

  it("the hook: an actual 400 from the route is 'invalid', asked once, and never re-asked", async () => {
    const fetchMock = stub(() => ({ status: 400, body: { error: "Invalid search" } }));
    const { result } = renderHook(() => useCompanySearch("zeta", true), { wrapper });
    await waitFor(() => expect(result.current.status).toBe("invalid"));
    expect(result.current.noMatch).toBe(false);
    await wait();
    await wait();
    expect(result.current.status).toBe("invalid");
    expect(searchCalls(fetchMock)).toEqual(["/api/companies/search?q=zeta"]);
  });

  it("the hook: a dropped connection is the retryable error state", async () => {
    let drop = true;
    const fetchMock = vi.fn(async (input: string) => {
      if (drop) throw new TypeError("network");
      return json(200, { companies: [searchRow("wipro")] });
    });
    vi.stubGlobal("fetch", fetchMock);
    const { result } = renderHook(() => useCompanySearch("wip", true), { wrapper });
    await waitFor(() => expect(result.current.status).toBe("error"), { timeout: 2_500 });
    expect(result.current.errorMessage).toBe("Search hit a problem on our side. Try again in a moment.");
    expect(fetchMock).toHaveBeenCalledTimes(2);
    drop = false;
    act(() => { result.current.retry(); });
    await waitFor(() => expect(result.current.status).toBe("ready"));
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("switch on, /explore: an actual 400 shows no retry line, no paste-a-link, no event, and the client filter keeps working", async () => {
    flag.on = true;
    const fetchMock = stub(() => ({ status: 400, body: { error: "Invalid search" } }));
    renderExplore();
    await screen.findByTestId("goal-directory-summary");
    fireEvent.change(screen.getByRole("combobox", { name: "Job title, company or job link" }), { target: { value: "tcs" } });
    await wait();
    await wait();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
    expect(screen.queryByTestId("company-search-loading")).toBeNull();
    expect(screen.queryByTestId("company-search-no-match")).toBeNull();
    expect(screen.getByTestId("goal-directory-summary").textContent).toMatch(/^1 company$/);
    expect(searchCalls(fetchMock)).toEqual(["/api/search?q=tcs&locationDetails=1&typos=1"]);
    expect(events).toEqual([]);
    expectNoQueryInEvents("tcs");
  });

  it("switch on, /explore: an over-long query sends nothing, offers no retry or paste-a-link, fires no event, and makes no missing-company claim", async () => {
    flag.on = true;
    const fetchMock = stub(() => ({ status: 200, body: { companies: [] } }));
    renderExplore();
    await screen.findByTestId("goal-directory-summary");
    fireEvent.change(screen.getByRole("combobox", { name: "Job title, company or job link" }), { target: { value: UNIVERSAL_LONG } });
    await wait();
    await wait();
    expect(searchCalls(fetchMock)).toEqual([]);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByTestId("company-search-loading")).toBeNull();
    expect(screen.queryByTestId("company-search-no-match")).toBeNull();
    expect(screen.queryByText("No matching companies yet")).toBeNull();
    expect(screen.queryByRole("link", { name: "Request a company" })).toBeNull();
    expect(events).toEqual([]);
    expectNoQueryInEvents(UNIVERSAL_LONG);
  });

  it("switch off: the same 81-character query keeps today's client filter and never calls the search route", async () => {
    const fetchMock = stub(() => ({ status: 400, body: { error: "Invalid search" } }));
    renderExplore();
    await screen.findByTestId("goal-directory-summary");
    fireEvent.change(screen.getByRole("searchbox", { name: "Job title, company or job link" }), { target: { value: LONG } });
    await wait();
    expect(screen.queryByRole("combobox")).toBeNull();
    expect(searchCalls(fetchMock)).toEqual([]);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByText("No matching companies yet")).toBeTruthy();
    expect(events).toEqual([]);
  });
});

// Invalid input is shown, honestly, by its cause: the shared schema's 80-character
// limit (never sent, never truncated) or a 400 the route gave for a query the schema
// accepts (cause unknown, so the line does not claim length). While either shows,
// the directory makes no missing-company / Request-a-company claim, and there is no
// retry, no paste-a-link and no no-match event.
describe("switch on: invalid input says why, and nothing claims the company is missing", () => {
  const TOO_LONG = "Use 200 characters or fewer to search.";
  const REFUSED = "We couldn’t use that search. Try another job title, company or job link.";
  const wait = () => act(async () => { await new Promise(resolve => setTimeout(resolve, COMPANY_SEARCH_DEBOUNCE_MS + 150)); });
  const expectNoMissingClaim = () => {
    expect(screen.queryByText("No matching companies yet")).toBeNull();
    expect(screen.queryByRole("link", { name: "Request a company" })).toBeNull();
    expect(document.body.textContent ?? "").not.toMatch(/company is missing/i);
  };
  const expectNoRetryNoPasteNoEvent = (query: string) => {
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
    expect(screen.queryByTestId("company-search-no-match")).toBeNull();
    expect(screen.queryByText(/Paste a .* job link/)).toBeNull();
    expect(events).toEqual([]);
    expectNoQueryInEvents(query);
  };

  it("the hook names the cause: 'too-long' for an 81-character query (not sent), 'refused' for a route 400 on a schema-valid query", async () => {
    const fetchMock = stub(() => ({ status: 400, body: { error: "Invalid search" } }));
    const wrapper = ({ children }: { children: React.ReactNode }) => <QueryClientProvider client={client()}>{children}</QueryClientProvider>;
    const { result, rerender } = renderHook(({ q }) => useCompanySearch(q, true), { initialProps: { q: "a".repeat(81) }, wrapper });
    await wait();
    expect(result.current.status).toBe("invalid");
    expect(result.current.invalidReason).toBe("too-long");
    expect(searchCalls(fetchMock)).toEqual([]);
    rerender({ q: "zzqq" });
    await waitFor(() => expect(result.current.status).toBe("invalid"));
    expect(result.current.invalidReason).toBe("refused");
    expect(searchCalls(fetchMock)).toEqual(["/api/companies/search?q=zzqq"]);
  });

  it("over the length cap: the length line shows, the query is not sent or truncated, and the directory makes no missing-company claim", async () => {
    flag.on = true;
    const fetchMock = stub(() => ({ status: 200, body: { companies: [] } }));
    renderExplore();
    await screen.findByTestId("goal-directory-summary");
    const LONG = "b".repeat(SEARCH_QUERY_MAX + 1);
    const box = screen.getByRole("combobox", { name: "Job title, company or job link" }) as HTMLInputElement;
    fireEvent.change(box, { target: { value: LONG } });
    await wait();
    expect(screen.getByTestId("company-search-invalid").textContent).toBe(TOO_LONG);
    expect(screen.queryByText(REFUSED)).toBeNull();
    expect(box.value).toBe(LONG);
    expect(searchCalls(fetchMock)).toEqual([]);
    expectNoMissingClaim();
    expectNoRetryNoPasteNoEvent(LONG);
    expectNoAvailabilityText();
  });

  it("a route 400 on a schema-valid query: the generic line shows (no length claim), no missing-company claim, no retry, no paste-a-link, no event", async () => {
    flag.on = true;
    const fetchMock = stub(() => ({ status: 400, body: { error: "Invalid search" } }));
    renderExplore();
    await screen.findByTestId("goal-directory-summary");
    fireEvent.change(screen.getByRole("combobox", { name: "Job title, company or job link" }), { target: { value: "zzqq" } });
    await wait();
    await wait();
    expect(screen.getByTestId("company-search-invalid").textContent).toBe(REFUSED);
    expect(screen.queryByText(TOO_LONG)).toBeNull();
    expect(searchCalls(fetchMock)).toEqual(["/api/search?q=zzqq&locationDetails=1&typos=1"]);
    expectNoMissingClaim();
    expectNoRetryNoPasteNoEvent("zzqq");
    expectNoAvailabilityText();
  });

  it("a route 400 on a query the directory matches: the generic line shows and the matching rows stay", async () => {
    flag.on = true;
    stub(() => ({ status: 400, body: { error: "Invalid search" } }));
    renderExplore();
    await screen.findByTestId("goal-directory-summary");
    fireEvent.change(screen.getByRole("combobox", { name: "Job title, company or job link" }), { target: { value: "tcs" } });
    await wait();
    await wait();
    expect(screen.getByTestId("company-search-invalid").textContent).toBe(REFUSED);
    expect(screen.getByTestId("goal-directory-summary").textContent).toMatch(/^1 company$/);
    expectNoRetryNoPasteNoEvent("tcs");
  });

  it("an invalid line never shows with the switch off (off-switch parity)", async () => {
    stub(() => ({ status: 400, body: { error: "Invalid search" } }));
    renderExplore();
    await screen.findByTestId("goal-directory-summary");
    fireEvent.change(screen.getByRole("searchbox", { name: "Job title, company or job link" }), { target: { value: "c".repeat(81) } });
    await wait();
    expect(screen.queryByTestId("company-search-invalid")).toBeNull();
    expect(screen.getByText("No matching companies yet")).toBeTruthy();
  });
});

describe("explicit Explore reach selections", () => {
  it("does not count bare directory browsing or whitespace, but counts a filtered row once", async () => {
    stub(() => ({ status: 200, body: { companies: [] } }));
    renderExplore();
    const row = await screen.findByTestId("goal-company-wipro");
    fireEvent.click(within(row).getByRole("link"));
    expect(go).toHaveBeenLastCalledWith("/explore?company=wipro", { replace: true });
    expect(recordReach).not.toHaveBeenCalled();
    const box = screen.getByRole("searchbox", { name: "Job title, company or job link" });
    fireEvent.change(box, { target: { value: "   " } });
    fireEvent.click(within(screen.getByTestId("goal-company-wipro")).getByRole("link"));
    expect(recordReach).not.toHaveBeenCalled();
    fireEvent.change(box, { target: { value: "wip" } });
    expect(recordReach).not.toHaveBeenCalled();
    fireEvent.click(within(screen.getByTestId("goal-company-wipro")).getByRole("link"));
    expect(recordReach.mock.calls).toEqual([[{ kind: "directory", slug: "wipro" }]]);
    expect(go).toHaveBeenLastCalledWith("/explore?company=wipro", { replace: true });
  });

  it("Find commits a client-filtered company exactly once", async () => {
    stub(() => ({ status: 200, body: { companies: [] } }));
    renderExplore();
    await screen.findByTestId("goal-directory-summary");
    fireEvent.change(screen.getByRole("searchbox", { name: "Job title, company or job link" }), { target: { value: "wipro" } });
    fireEvent.click(within(screen.getByTestId("search-dual-bar")).getByRole("button", { name: "Search" }));
    expect(go).toHaveBeenCalledWith("/explore?company=wipro", { replace: true });
    expect(recordReach.mock.calls).toEqual([[{ kind: "directory", slug: "wipro" }]]);
  });

  it.each(["mouse", "keyboard"])("counts a witnessed discovered %s pick, not confirmation propagation or Back", async gesture => {
    flag.on = true;
    flag.request = true;
    const witness = `proof.${"a".repeat(64)}`;
    stub(() => ({ status: 200, body: { companies: [], discovered: [{ name: "Acme Corp", domain: "acme.example", source: "wikidata", reachWitness: witness }] } }));
    renderExplore();
    const box = screen.getByRole("combobox", { name: "Job title, company or job link" });
    fireEvent.change(box, { target: { value: "acme" } });
    const option = await screen.findByTestId("company-discovery-option");
    expect(recordReach).not.toHaveBeenCalled();
    if (gesture === "mouse") fireEvent.mouseDown(option);
    else {
      fireEvent.keyDown(box, { key: "ArrowDown" });
      fireEvent.keyDown(box, { key: "Enter" });
    }
    const card = await screen.findByTestId("company-discovery-confirm");
    expect(recordReach.mock.calls).toEqual([[{ kind: "discovered", domain: "acme.example", witness }]]);
    fireEvent.click(within(card).getByRole("button", { name: "Back to results" }));
    await screen.findByTestId("company-discovery-option");
    expect(recordReach).toHaveBeenCalledTimes(1);
    expect(go).not.toHaveBeenCalled();
  });

  it("cached suggestions and filter changes are passive; intentional repeat selections count again", async () => {
    flag.on = true;
    const fetchMock = stub(() => ({ status: 200, body: { companies: [searchRow("wipro")] } }));
    renderExplore();
    const box = screen.getByRole("combobox", { name: "Job title, company or job link" });
    fireEvent.change(box, { target: { value: "wip" } });
    fireEvent.mouseDown(await screen.findByRole("option", { name: "Wipro" }));
    expect(recordReach).toHaveBeenCalledTimes(1);
    fireEvent.change(box, { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Product" }));
    fireEvent.click(screen.getByRole("button", { name: "All companies" }));
    fireEvent.change(box, { target: { value: "wip" } });
    const option = await screen.findByRole("option", { name: "Wipro" });
    expect(recordReach).toHaveBeenCalledTimes(1);
    expect(searchCalls(fetchMock)).toEqual(["/api/search?q=wip&locationDetails=1&typos=1"]);
    fireEvent.mouseDown(option);
    expect(recordReach.mock.calls).toEqual([[{ kind: "directory", slug: "wipro" }], [{ kind: "directory", slug: "wipro" }]]);
    expect(go).toHaveBeenLastCalledWith("/explore/wipro");
  });
});

describe("Enter and Find take the top company suggestion (AUDIT-first-minute-polish, B8)", () => {
  it("pressing Enter opens the top suggested company instead of asking the visitor to pick", async () => {
    flag.on = true;
    stub(() => ({ status: 200, body: { companies: [searchRow("wipro"), searchRow("tcs")] } }));
    renderExplore();
    const box = screen.getByRole("combobox", { name: "Job title, company or job link" });
    fireEvent.change(box, { target: { value: "alpha" } });
    await screen.findByRole("listbox", { name: "Company suggestions" });
    fireEvent.keyDown(box, { key: "Enter" });
    expect(go).toHaveBeenCalledWith("/explore/wipro");
  });

  it("Find is enabled and opens the top suggested company when the search answers with several companies", async () => {
    flag.on = true;
    stub(() => ({ status: 200, body: { companies: [searchRow("wipro"), searchRow("tcs")] } }));
    renderExplore();
    fireEvent.change(screen.getByRole("combobox", { name: "Job title, company or job link" }), { target: { value: "alpha" } });
    await screen.findByRole("listbox", { name: "Company suggestions" });
    const commit = within(screen.getByTestId("search-dual-bar")).getByRole("button", { name: "Search" });
    expect(commit.getAttribute("aria-disabled")).toBeNull();
    fireEvent.click(commit);
    expect(go).toHaveBeenCalledWith("/explore?company=wipro", { replace: true });
  });
});

describe("SEARCH-job-title-word-company (D-802): a job-title answer commits to its first job, not a prefix company suggestion", () => {
  const salesloft = { ...searchRow("wipro"), slug: "salesloft", name: "Salesloft", initials: "SL", domains: ["salesloft.com"] };
  const jobHit = {
    id: 701, companySlug: "tcs", companyName: "TCS", title: "Account Executive, Sales", locations: ["Bengaluru"],
    applyUrl: "https://careers.tcs.com/jobs/sales-701", publishedAt: null, level: 5, referrerPresence: "none",
  };
  const salesAnswer = () => ({ status: 200, body: { kind: "job-title", companies: [salesloft], jobs: [jobHit] } });
  const renderSales = async () => {
    flag.on = true;
    stub(q => (q === "sales" ? salesAnswer() : { status: 200, body: { companies: [] } }));
    renderExplore();
    const box = screen.getByRole("combobox", { name: "Job title, company or job link" });
    fireEvent.change(box, { target: { value: "sales" } });
    await screen.findByRole("option", { name: "Salesloft" });
    return box;
  };

  it("Enter opens the first job's company with that job's link, never /explore/salesloft", async () => {
    const box = await renderSales();
    fireEvent.keyDown(box, { key: "Enter" });
    expect(go).toHaveBeenCalledWith("/explore?company=tcs", { replace: true });
    expect(go).not.toHaveBeenCalledWith("/explore/salesloft");
    const drawer = await screen.findByTestId("goal-drawer");
    expect((within(drawer).getByLabelText(/Job link/) as HTMLInputElement).value).toBe(jobHit.applyUrl);
  });

  it("Find opens the first job's company with that job's link, never /explore/salesloft", async () => {
    await renderSales();
    fireEvent.click(within(screen.getByTestId("search-dual-bar")).getByRole("button", { name: "Search" }));
    expect(go).toHaveBeenCalledWith("/explore?company=tcs", { replace: true });
    expect(go).not.toHaveBeenCalledWith("/explore/salesloft");
  });

  it("an exact Salesloft company answer still opens /explore/salesloft", async () => {
    flag.on = true;
    stub(() => ({ status: 200, body: { kind: "company-name", companies: [salesloft], jobs: [] } }));
    renderExplore();
    const box = screen.getByRole("combobox", { name: "Job title, company or job link" });
    fireEvent.change(box, { target: { value: "Salesloft" } });
    await screen.findByRole("option", { name: "Salesloft" });
    fireEvent.keyDown(box, { key: "Enter" });
    expect(go).toHaveBeenCalledWith("/explore/salesloft");
  });
});
