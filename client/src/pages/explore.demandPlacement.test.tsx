// @vitest-environment jsdom
// EXPLORE-demand-list-visible (D-120000): on /explore the public demand list
// (CompanyDemandList) renders in the empty-search browse state before the
// directory, stays mounted when a function chip filters the directory, and is
// absent while a search query is typed. Red-first: on main the list mounts
// after the 24-row directory chunk and the `!fn` gate removes it on a chip.
//
// The harness mirrors explore.demandMount.test.tsx (same mocks, same fixture).
// assertGoalPage is not called here, as in that file, because both pages
// satisfy it only after D-048-p3-live-review-find lands.
import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { CompanyDirectoryResponse, PublicCompany } from "@shared/companies";
import { LAUNCH_COMPANY_SEED } from "@shared/companyDirectorySeed";

// PERF-explore-lcp: warm the lazy Ask drawer into the module cache inside this
// file so a shard teardown never races the dynamic import (see demandMount).
beforeAll(async () => { await import("./explore/ExploreAskDrawer"); });

const { routeState, searchState, authState, accessState, flag } = vi.hoisted(() => ({
  routeState: { path: "/explore", slug: "wipro" },
  searchState: { value: "" },
  authState: { isLoaded: true, isSignedIn: true },
  accessState: { status: "unverified" as "unverified" | "verified" | "signed-out" },
  flag: { publicOn: false },
}));

// These journeys exercise the pre-SEO directory door, which stays the rollback when COMPANY_SEO_ENABLED is false.
vi.mock("@shared/companySeo", async importOriginal => ({
  ...await importOriginal<typeof import("@shared/companySeo")>(),
  COMPANY_SEO_ENABLED: false,
}));
vi.mock("@/_core/auth", () => ({
  useAuth: () => ({ isLoaded: authState.isLoaded, isSignedIn: authState.isSignedIn, userId: authState.isSignedIn ? "user-7" : null, getToken: async () => (authState.isSignedIn ? "test-token" : null) }),
  useUser: () => ({ user: authState.isSignedIn ? { fullName: "Ada Byron", primaryEmailAddress: { emailAddress: "ada@example.com" }, emailAddresses: [] } : null }),
  SignInButton: ({ children }: { children?: React.ReactNode }) => <>{children}</>,
}));
vi.mock("@/hooks/useReferrerAccess", () => ({ useReferrerAccess: () => accessState }));
vi.mock("wouter", () => ({
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
  useLocation: () => [routeState.path, vi.fn()],
  useSearch: () => searchState.value,
  useRoute: () => [true, { slug: routeState.slug }],
}));
// The switch lives in the shared contract; the page must not read more state.
vi.mock("@shared/companyDemand", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@shared/companyDemand")>();
  return { ...actual, get COMPANY_DEMAND_PUBLIC_ENABLED() { return flag.publicOn; } };
});

import Explore from "./Explore";

const company = (slug: string): PublicCompany => {
  const seed = LAUNCH_COMPANY_SEED.find(item => item.slug === slug);
  if (!seed) throw new Error(`unknown seed ${slug}`);
  return { slug: seed.slug, name: seed.name, initials: seed.initials, industry: seed.industry, location: seed.location, functions: [...seed.functions], blurb: seed.blurb, domains: [...seed.domains], openToReferrals: true };
};
const json = (status: number, body: unknown) => ({ ok: status >= 200 && status < 300, status, url: "", json: async () => body });

const DEMAND_LIST = { companies: [{ slug: "wipro", name: "Wipro", demand: { state: "count", people: 4 } }] };

function stubFetch(demand: { list?: unknown } = {}) {
  const directory: CompanyDirectoryResponse = { companies: LAUNCH_COMPANY_SEED.map(seed => company(seed.slug)), openCount: LAUNCH_COMPANY_SEED.length };
  const fetchMock = vi.fn(async (input: string) => {
    const path = String(input);
    if (path === "/api/company-demand") return json(200, demand.list ?? { companies: [] });
    if (path.startsWith("/api/company-demand/")) return json(200, { demand: { state: "none" } });
    if (path === "/api/companies") return json(200, directory);
    if (path.startsWith("/api/credits/summary")) return json(200, { summary: { totalAvailable: 4 } });
    if (path === "/api/profile/setup") return json(200, { goal: "Actively looking", roles: [], level: "", links: [], city: "", countries: "", remote: true, visa: "No sponsorship needed", resume: null });
    if (path === "/api/ask-drafts") return json(200, { draft: null });
    if (path.endsWith("/opportunities")) return json(200, { opportunities: [] });
    const slug = path.startsWith("/api/companies/") ? decodeURIComponent(path.slice("/api/companies/".length)) : "";
    const found = directory.companies.find(item => item.slug === slug);
    return found ? json(200, { company: found }) : json(404, { error: "This door doesn't lead anywhere" });
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

const stubMatchMedia = () => vi.stubGlobal("matchMedia", (query: string) => ({
  matches: true, media: query, addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {}, onchange: null, dispatchEvent: () => false,
}));

const renderWithQuery = (ui: React.ReactElement) => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{ui}</QueryClientProvider>);
const paths = (fetchMock: ReturnType<typeof vi.fn>) => fetchMock.mock.calls.map(call => String(call[0]));
const demandPaths = (fetchMock: ReturnType<typeof vi.fn>) => paths(fetchMock).filter(path => path.startsWith("/api/company-demand"));
const directoryRowIds = () => Array.from(screen.getByRole("list", { name: "Companies" }).querySelectorAll("li")).map(row => row.getAttribute("data-testid"));

beforeEach(() => {
  routeState.path = "/explore";
  routeState.slug = "wipro";
  searchState.value = "";
  authState.isLoaded = true;
  authState.isSignedIn = true;
  accessState.status = "unverified";
  flag.publicOn = false;
  sessionStorage.clear();
  stubMatchMedia();
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("demand list placement on /explore (D-120000)", () => {
  it("empty-search browse state: the demand list precedes ul[aria-label=Companies] in document order", async () => {
    flag.publicOn = true;
    stubFetch({ list: DEMAND_LIST });
    renderWithQuery(<Explore />);
    const demand = await screen.findByTestId("company-demand-list");
    const directoryList = await screen.findByRole("list", { name: "Companies" });
    expect(demand.compareDocumentPosition(directoryList) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("a function chip (Engineering) leaves the demand list mounted while the directory filters", async () => {
    flag.publicOn = true;
    stubFetch({ list: DEMAND_LIST });
    renderWithQuery(<Explore />);
    await screen.findByTestId("company-demand-list");
    await screen.findByRole("list", { name: "Companies" });
    const before = directoryRowIds();
    expect(before).toContain("goal-company-merkle");

    const group = screen.getByRole("group", { name: "Filter companies" });
    const chip = within(group).getByRole("button", { name: "Engineering" });
    fireEvent.click(chip);

    expect(chip.getAttribute("aria-pressed")).toBe("true");
    await waitFor(() => expect(directoryRowIds()).not.toContain("goal-company-merkle"));
    expect(directoryRowIds().length).toBeLessThan(before.length);
    expect(screen.getByTestId("company-demand-list")).toBeTruthy();
  });

  it("a typed query (q=wip) removes the list", async () => {
    flag.publicOn = true;
    stubFetch({ list: DEMAND_LIST });
    searchState.value = "q=wip";
    renderWithQuery(<Explore />);
    expect(await screen.findByText("Get referred.")).toBeTruthy();
    await new Promise(resolve => setTimeout(resolve, 30));
    expect(screen.queryByTestId("company-demand-list")).toBeNull();
  });

  it("switch off: no list and no /api/company-demand read", async () => {
    const fetchMock = stubFetch({ list: DEMAND_LIST });
    renderWithQuery(<Explore />);
    expect(await screen.findByTestId("goal-directory-summary")).toBeTruthy();
    await waitFor(() => expect(paths(fetchMock)).toContain("/api/companies"));
    expect(demandPaths(fetchMock)).toEqual([]);
    expect(screen.queryByTestId("company-demand-list")).toBeNull();
  });

  it("the directory's order and the single [data-g-primary] commit are unchanged", async () => {
    flag.publicOn = true;
    stubFetch({ list: DEMAND_LIST });
    const { container } = renderWithQuery(<Explore />);
    await screen.findByRole("list", { name: "Companies" });
    const before = directoryRowIds();
    await screen.findByTestId("company-demand-list");
    expect(directoryRowIds()).toEqual(before);
    expect(container.querySelectorAll("[data-g-primary]").length).toBe(1);
  });
});
