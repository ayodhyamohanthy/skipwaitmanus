// @vitest-environment jsdom
import React from "react";
import { act } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CompanyDirectoryResponse, PublicCompany } from "@shared/companies";
import { LAUNCH_COMPANY_SEED } from "@shared/companyDirectorySeed";
import { oneRequestSentence } from "@shared/referrerPresenceCopy";
import type { PublicOpportunityPost } from "@shared/companyOpportunities";


import Explore, { exploreSearchHref } from "./Explore";
import { fetchCompanyDirectory } from "@/lib/companyDirectory";
import ExploreCompany from "./ExploreCompany";
import { GOAL_NEXT_STEP_LABEL, GOAL_NEXT_STEP_HEADING_ID } from "@/components/goal/GoalNextStep";
import { FREE_ASKS_CHIP, ASK_COST_SENTENCE, COVERAGE_WAIT_REASON, MONEY_SENTENCE } from "@shared/moneyCopy";
import { COMPANY_SIGNAL_COPY } from "@shared/companySignalCopy";

const { go, routeState, searchState, authState, accessState, flags } = vi.hoisted(() => ({
  go: vi.fn(),
  routeState: { path: "/explore", slug: "wipro" },
  searchState: { value: "" },
  authState: { isLoaded: true, isSignedIn: true },
  accessState: { status: "unverified" as "unverified" | "verified" | "signed-out" },
  /** SEARCH-dual-bar-chips (D-477): the place field shows only where the universal search runs. */
  flags: { typeahead: false, responseSignal: false },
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
  useLocation: () => [routeState.path, go],
  useSearch: () => searchState.value,
  useRoute: () => [true, { slug: routeState.slug }],
}));
vi.mock("./explore/useCompanySearch", async importOriginal => ({
  ...(await importOriginal<typeof import("./explore/useCompanySearch")>()),
  get COMPANY_TYPEAHEAD_ENABLED() { return flags.typeahead; },
}));

// CLS-explore-responsiveness (28 Dec 2026): D-104's section is on for the reservation test and off for every
// other journey here, which is how it ships to a build that has not turned it on.
// PERF-explore-warm-budget (#6645): count the directory filter passes, so the reuse is pinned by a test
// rather than by the comment that claims it. Every other journey in this file still gets the real function.
const filterCalls = vi.hoisted(() => ({ count: 0 }));
vi.mock("./explore/findModel", async importOriginal => {
  const actual = await importOriginal<typeof import("./explore/findModel")>();
  return {
    ...actual,
    filterCompanies: (companies: Parameters<typeof actual.filterCompanies>[0], filter: Parameters<typeof actual.filterCompanies>[1]) => {
      filterCalls.count += 1;
      return actual.filterCompanies(companies, filter);
    },
  };
});

vi.mock("@/lib/flags", async importOriginal => ({
  ...(await importOriginal<typeof import("@/lib/flags")>()),
  get COMPANY_RESPONSE_SIGNAL() { return flags.responseSignal; },
}));

// The server directory (GET /api/companies) in its reference state: the five
// launch companies, each with a verified referrer open to requests.
const company = (slug: string, openToReferrals = true): PublicCompany => {
  const seed = LAUNCH_COMPANY_SEED.find(item => item.slug === slug);
  if (!seed) throw new Error(`unknown seed ${slug}`);
  return { slug: seed.slug, name: seed.name, initials: seed.initials, industry: seed.industry, location: seed.location, functions: [...seed.functions], blurb: seed.blurb, domains: [...seed.domains], openToReferrals };
};
const directoryOf = (companies: PublicCompany[]): CompanyDirectoryResponse => ({ companies, openCount: companies.filter(item => item.openToReferrals).length });
const ALL_OPEN = directoryOf(LAUNCH_COMPANY_SEED.map(seed => company(seed.slug)));
// EXPLORE-directory-chunk (D-590): a realistic long directory; five companies are Design so a
// function filter can show a short result whole, the rest Engineering.
const chunkedDirectory = (count = 60): CompanyDirectoryResponse => directoryOf(Array.from({ length: count }, (_, index) => {
  const number = String(index + 1).padStart(2, "0");
  return {
    slug: `chunk-${number}`, name: `Company ${number}`, initials: `C${number}`, industry: "Software", location: "Remote",
    functions: [index < 5 ? "Design" : "Engineering"], blurb: "A chunked company.", domains: [`chunk-${number}.com`], openToReferrals: true,
  };
}));
const json = (status: number, body: unknown) => ({ ok: status >= 200 && status < 300, status, url: "", json: async () => body });
// D-022: one posted role as the public contract serves it. The company page's
// openings section reads /api/companies/:slug/opportunities, so the stub must
// answer that before the generic slug branch treats it as a company.
const post = (over: Partial<PublicOpportunityPost> = {}): PublicOpportunityPost => ({ id: 91, companyDomain: "wipro.com", kind: "hiring_now" as const, roleTitle: "Product Designer", targetRoleUrl: "https://careers.wipro.com/jobs/1", location: "Bengaluru", compensation: null, walkInAt: null, walkInEndsAt: null, postedAt: "2026-10-10T09:00:00.000Z", expiresAt: "2026-11-09T09:00:00.000Z", poster: { kind: "anonymous" as const }, ...over });
// A created ask, the shape POST /api/company-referrals answers with (the
// drawer's own CREATED in exploreDrawer.test.tsx).
const CREATED = { requestId: 501, companyDomain: "wipro.com", coverageStatus: "visible", fastTrack: false, slots: { plan: "free", planLabel: "Free", open: 1, cap: 3, full: false, nextPlan: null } };

/** The goal shell reads the balance and the seeker's setup beside the directory. */
const setup = (resume: { id: number; fileName: string } | null = null) => ({ goal: "Actively looking", roles: [], level: "", links: [], city: "", countries: "", remote: true, visa: "No sponsorship needed", resume });

function stubDirectory(directory: CompanyDirectoryResponse = ALL_OPEN, opportunities: PublicOpportunityPost[] = [], options: { credits?: number; resume?: { id: number; fileName: string } | null; send?: { status: number; body: unknown }; search?: Record<string, unknown>; locationDefault?: { place: { label: string; countryCode: string } | null }; locationDelayMs?: number } = {}) {
  const fetchMock = vi.fn(async (input: string, init?: RequestInit) => {
    const path = String(input);
    const method = init?.method ?? "GET";
    if (path === "/api/companies") return json(200, directory);
    if (path === "/api/locations/default" && options.locationDefault !== undefined) {
      const answer = json(200, options.locationDefault);
      return options.locationDelayMs ? new Promise(resolve => setTimeout(() => resolve(answer), options.locationDelayMs)) : answer;
    }
    if (path === "/api/best-bets") return json(200, { profilePrompt: true, bets: [] });
    if (path.startsWith("/api/credits/summary")) return json(200, { summary: { totalAvailable: options.credits ?? 4 } });
    if (path === "/api/profile/setup") return json(200, setup(options.resume ?? null));
    if (path === "/api/ask-drafts") return json(200, { draft: { companySlug: "wipro", targetRoleUrl: "https://careers.wipro.com/jobs/1", note: "Shipped a design system used by 40 teams.", updatedAt: "x" } });
    if (path === "/api/company-referrals" && method === "POST") return json(options.send?.status ?? 200, options.send?.body ?? CREATED);
    if (path.startsWith("/api/search")) {
      // SEARCH-dual-bar-chips (D-477): with the typeahead on, /explore reads GET /api/search; a healthy,
      // empty answer keeps every other test's meaning (the directory filter still shows its own rows).
      const q = new URL(path, "http://x").searchParams.get("q") ?? "";
      return json(200, options.search ?? { kind: "job-title", query: q, companies: [], discovered: [], jobLink: null, jobs: [], catalogState: "ok" });
    }
    if (path.endsWith("/opportunities")) return json(200, { opportunities });
    const slug = path.startsWith("/api/companies/") ? decodeURIComponent(path.slice("/api/companies/".length)) : "";
    const found = directory.companies.find(item => item.slug === slug);
    return found ? json(200, { company: found }) : json(404, { error: "This door doesn't lead anywhere" });
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

const stubMatchMedia = (desktop = true) => vi.stubGlobal("matchMedia", (query: string) => ({
  matches: desktop, media: query, addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {}, onchange: null, dispatchEvent: () => false,
}));

const renderWithQuery = (ui: React.ReactElement) => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{ui}</QueryClientProvider>);
const paths = (fetchMock: ReturnType<typeof vi.fn>) => fetchMock.mock.calls.map(call => String(call[0]));

beforeEach(() => {
  routeState.path = "/explore";
  routeState.slug = "wipro";
  searchState.value = "";
  authState.isLoaded = true;
  authState.isSignedIn = true;
  accessState.status = "unverified";
  sessionStorage.clear();
  // EXPLORE-company-drawer-back (D-19000): the company door's drawer now writes `open`/`post` and
  // its history marker to the real URL, so every test starts from a clean jsdom URL and state.
  window.history.replaceState(null, "", "/");
  stubMatchMedia();
  go.mockReset();
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

const companyPaths = (fetchMock: ReturnType<typeof vi.fn>) => paths(fetchMock).filter(path => path.startsWith("/api/companies"));

// Find a referral (design/goal-ui/pick/find-a-referral.*): the directory lists
// every listed company alphabetically with NO availability framing (D-176,
// owner Oct 24 - availability only routes the sent ask), and selecting a row
// opens the ask drawer. The drawer's own flows live in exploreDrawer.test.tsx.
describe("Find a referral directory", () => {
  const rowNames = ["Merkle", "Neutrinos", "skipwait.me", "TCS", "Wipro"];

  // CONSENT-shell-mount (owner, 25 Dec 2026): the notice is mounted once, above every route, in App.tsx. A page that
  // mounts it too is a double notice, so this asserts the page renders none of its own - the notice's own shape and
  // placement are CookieConsent's tests, and cookieConsentMount.test.ts fails if a second mount site appears anywhere.
  it("mounts no cookie notice of its own: the shell's notice is the only one", async () => {
    stubDirectory();
    window.localStorage.removeItem("skipwait:cookie-consent");
    renderWithQuery(<Explore />);
    expect(await screen.findByText("Get referred.")).toBeTruthy();
    expect(screen.queryByRole("dialog", { name: "Cookie choices" })).toBeNull();
    expect(screen.queryByTestId("cookie-consent-spacer")).toBeNull();
    expect(screen.queryByTestId("cookie-consent-inline")).toBeNull();
    window.localStorage.removeItem("skipwait:cookie-consent");
  });
  it("D-506: names the search box for what it searches, never \"Search companies\"", async () => {
    stubDirectory();
    renderWithQuery(<Explore />);
    expect(await screen.findByText("Get referred.")).toBeTruthy();
    const boxes = screen.getAllByRole("searchbox");
    expect(boxes.length).toBeGreaterThan(0);
    for (const box of boxes) expect(box.getAttribute("aria-label")).toBe("Job title, company or job link");
    expect(screen.queryByRole("searchbox", { name: "Search companies" })).toBeNull();
    expect(screen.getByText("Search a job title, a company or paste a job link.")).toBeTruthy();
  });
  it("renders the goal directory in alphabetical order from GET /api/companies", async () => {
    const fetchMock = stubDirectory();
    renderWithQuery(<Explore />);
    expect(await screen.findByText("Get referred.")).toBeTruthy();
    // PERF-explore-lcp: the directory's answer is awaited; the ask drawer and its composer load on first interaction.
    expect((await screen.findByTestId("goal-directory-summary")).textContent).toMatch(/^5 companies$/);
    const list = screen.getByRole("list", { name: "Companies" });
    // Each row is named by its visible text, company first (#1948): the name line holds the company alone.
    expect(within(list).getAllByRole("link").map(row => row.querySelector("[class*=\"grid-area:name\"]")?.textContent)).toEqual(rowNames);
    expect(screen.queryAllByTestId("goal-availability")).toHaveLength(0);
    // Never the comp's sample company, and no preview state.
    expect(screen.queryByText("Kestrel Pay")).toBeNull();
    expect(screen.queryByText(/DESIGN PREVIEW|Preview state/i)).toBeNull();
    expect(companyPaths(fetchMock)).toEqual(["/api/companies"]);
    expect(document.querySelector("[data-skipwait-screen='find-a-referral']")).toBeTruthy();
  });

  it("shows no availability count for a mixed directory and opens the same drawer for a company the directory marks closed (D-176, D-174 door-neutral)", async () => {
    stubDirectory(directoryOf([company("skipwait", false), company("wipro"), company("go-neutrinos", false), company("tcs"), company("merkle", false)]));
    renderWithQuery(<Explore />);
    expect((await screen.findByTestId("goal-directory-summary")).textContent).toMatch(/^5 companies$/);
    expect(screen.queryAllByTestId("goal-availability")).toHaveLength(0);
    fireEvent.click(screen.getByRole("link", { name: /^Merkle / }));
    const drawer = await screen.findByTestId("goal-drawer");
    // D-176: availability only routes the sent request, so the drawer names no
    // state and offers no alert; the cost line below it is §6.2's to neutralise.
    expect(within(drawer).getByText("Only verified Merkle employees can see it")).toBeTruthy();
    expect(within(drawer).queryByText(/No verified employee/i)).toBeNull();
    expect(within(drawer).queryByText(/Get told when a referrer joins/i)).toBeNull();
    expect(within(drawer).getByTestId("goal-ask-cost")).toBeTruthy();
  });

  it("filters by search and job-function chips, then clears back to every company", async () => {
    stubDirectory();
    renderWithQuery(<Explore />);
    await screen.findByTestId("goal-directory-summary");
    const search = screen.getByRole("searchbox", { name: "Job title, company or job link" });
    fireEvent.change(search, { target: { value: "tcs" } });
    expect(screen.getByTestId("goal-directory-summary").textContent).toMatch(/^1 company$/);
    expect(screen.queryByRole("link", { name: /^Wipro / })).toBeNull();
    fireEvent.change(search, { target: { value: "" } });
    expect(screen.getAllByTestId("goal-filter-chip")).toHaveLength(11);
    const product = screen.getByRole("button", { name: "Product", pressed: false });
    fireEvent.click(product);
    expect(product.getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByTestId("goal-directory-summary").textContent).toMatch(/^2 companies$/);
    expect(screen.getAllByRole("button", { name: /^Product$/ })).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "All companies" }));
    expect(screen.getByTestId("goal-directory-summary").textContent).toMatch(/^5 companies$/);
  });

  it("shows the directory 24 rows at a time with Show more companies and keeps the full count (D-590)", async () => {
    stubDirectory(chunkedDirectory(60));
    renderWithQuery(<Explore />);
    expect((await screen.findByTestId("goal-directory-summary")).textContent).toMatch(/^60 companies$/);
    const list = screen.getByRole("list", { name: "Companies" });
    expect(within(list).getAllByRole("link")).toHaveLength(24);
    expect(within(list).getAllByRole("link")[0].querySelector("[class*=\"grid-area:name\"]")?.textContent).toBe("Company 01");
    expect(within(list).getAllByRole("link")[23].querySelector("[class*=\"grid-area:name\"]")?.textContent).toBe("Company 24");
    const more = screen.getByRole("button", { name: "Show more companies" });
    fireEvent.click(more);
    expect(within(list).getAllByRole("link")).toHaveLength(48);
    expect(screen.getByTestId("goal-directory-summary").textContent).toMatch(/^60 companies$/);
    fireEvent.click(screen.getByRole("button", { name: "Show more companies" }));
    expect(within(list).getAllByRole("link")).toHaveLength(60);
    expect(screen.queryByRole("button", { name: "Show more companies" })).toBeNull();
    expect(within(list).getAllByRole("link")[59].querySelector("[class*=\"grid-area:name\"]")?.textContent).toBe("Company 60");
  });

  it("reveals every company through repeated clicks and never drops the full count", async () => {
    stubDirectory(chunkedDirectory(60));
    renderWithQuery(<Explore />);
    await screen.findByTestId("goal-directory-summary");
    const list = screen.getByRole("list", { name: "Companies" });
    let clicks = 0;
    while (screen.queryByRole("button", { name: "Show more companies" })) {
      fireEvent.click(screen.getByRole("button", { name: "Show more companies" }));
      clicks += 1;
      expect(clicks).toBeLessThan(10);
    }
    expect(clicks).toBe(2);
    expect(within(list).getAllByRole("link")).toHaveLength(60);
    expect(screen.getByTestId("goal-directory-summary").textContent).toMatch(/^60 companies$/);
  });

  it("resets the visible chunk when the query changes and shows a short result whole", async () => {
    stubDirectory(chunkedDirectory(60));
    renderWithQuery(<Explore />);
    await screen.findByTestId("goal-directory-summary");
    const list = screen.getByRole("list", { name: "Companies" });
    fireEvent.click(screen.getByRole("button", { name: "Show more companies" }));
    expect(within(list).getAllByRole("link")).toHaveLength(48);
    const search = screen.getByRole("searchbox", { name: "Job title, company or job link" });
    fireEvent.change(search, { target: { value: "Company 0" } });
    expect(screen.getByTestId("goal-directory-summary").textContent).toMatch(/^9 companies$/);
    expect(within(list).getAllByRole("link")).toHaveLength(9);
    expect(screen.queryByRole("button", { name: "Show more companies" })).toBeNull();
    fireEvent.change(search, { target: { value: "" } });
    expect(screen.getByTestId("goal-directory-summary").textContent).toMatch(/^60 companies$/);
    expect(within(list).getAllByRole("link")).toHaveLength(24);
    expect(screen.getByRole("button", { name: "Show more companies" })).toBeTruthy();
  });

  it("resets the visible chunk when a function filter narrows to five matches", async () => {
    stubDirectory(chunkedDirectory(60));
    renderWithQuery(<Explore />);
    await screen.findByTestId("goal-directory-summary");
    const list = screen.getByRole("list", { name: "Companies" });
    fireEvent.click(screen.getByRole("button", { name: "Show more companies" }));
    expect(within(list).getAllByRole("link")).toHaveLength(48);
    fireEvent.click(screen.getByRole("button", { name: "Design" }));
    expect(screen.getByTestId("goal-directory-summary").textContent).toMatch(/^5 companies$/);
    expect(within(list).getAllByRole("link")).toHaveLength(5);
    expect(screen.queryByRole("button", { name: "Show more companies" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "All companies" }));
    expect(within(list).getAllByRole("link")).toHaveLength(24);
    expect(screen.getByRole("button", { name: "Show more companies" })).toBeTruthy();
  });

  it("shows a loading skeleton, then an honest error with Try again that recovers", async () => {
    let fail = true;
    let release: (() => void) | undefined;
    const gate = new Promise<void>(resolve => { release = resolve; });
    vi.stubGlobal("fetch", vi.fn(async (input: string) => {
      if (String(input) === "/api/best-bets") return json(200, { profilePrompt: true, bets: [] });
      await gate; if (fail) throw new TypeError("Failed to fetch"); return json(200, ALL_OPEN);
    }));
    renderWithQuery(<Explore />);
    expect(screen.getAllByTestId("goal-skeleton-rows").some(node => node.getAttribute("aria-busy") === "true")).toBe(true);
    expect(screen.queryByTestId("goal-directory-summary")).toBeNull();
    release?.();
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("We couldn’t load companies.");
    expect(screen.queryByTestId("goal-directory-summary")).toBeNull();
    fail = false;
    fireEvent.click(within(alert).getByRole("button", { name: /Try again/ }));
    expect(await screen.findByTestId("goal-directory-summary")).toBeTruthy();
  });

  it("shows an honest empty state with live recovery", async () => {
    stubDirectory();
    renderWithQuery(<Explore />);
    await screen.findByTestId("goal-directory-summary");
    fireEvent.change(screen.getByRole("searchbox", { name: "Job title, company or job link" }), { target: { value: "zzz-no-such-company" } });
    expect(screen.getByText("No matching companies yet")).toBeTruthy();
    expect(screen.getByText("Try a wider search. If your company is missing, request it and we’ll open the door.")).toBeTruthy();
    expect(screen.queryAllByRole("link", { name: /open to requests|not open yet/ })).toHaveLength(0);
    const requestCompany = screen.getByRole("link", { name: "Request a company" });
    expect(requestCompany.getAttribute("href")).toBe("/invite");
    // EXPLORE-no-match-links-target (D-2202): the empty-state link carries the phone 44px hit expansion.
    expect(requestCompany.className.split(/\s+/)).toContain("g-hit");
    fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
    expect(screen.getByTestId("goal-directory-summary").textContent).toMatch(/^5 companies$/);
  });

  it("titles the page from the directory and keeps its canonical URL", async () => {
    stubDirectory();
    renderWithQuery(<Explore />);
    await screen.findByTestId("goal-directory-summary");
    await waitFor(() => expect(document.title).toBe("Find a referral · skipwait.me"));
    await waitFor(() => expect(document.head.querySelector('meta[name="description"]')?.getAttribute("content")).toBe("Request a referral at skipwait.me, Wipro, Neutrinos, TCS, and Merkle."));
    expect(document.head.querySelector<HTMLLinkElement>('link[rel="canonical"]')?.href).toBe("https://skipwait.me/explore");
  });

  it("keeps the referrer door on the goal shell", async () => {
    stubDirectory();
    renderWithQuery(<Explore />);
    await screen.findByTestId("goal-directory-summary");
    const give = screen.getAllByTestId("goal-give-referral");
    expect(give.length).toBeGreaterThan(0);
    expect(give[0].getAttribute("href")).toBe("/refer");
  });

  it("says the balance failed to load instead of drawing 0 credits", async () => {
    vi.stubGlobal("fetch", vi.fn(async (input: string) => {
      const path = String(input);
      if (path === "/api/companies") return json(200, ALL_OPEN);
      if (path.startsWith("/api/credits/summary")) return json(500, { error: "down" });
      if (path === "/api/profile/setup") return json(200, setup());
      return json(404, { error: "not found" });
    }));
    renderWithQuery(<Explore />);
    await screen.findByTestId("goal-directory-summary");
    // EXPLORE-rows-gate (31 Dec 2026): the balance read now starts once a job list has painted (or after
    // its ceiling), so the pill reaches its error state later than it used to. Same assertion, longer budget.
    await waitFor(() => expect(screen.getAllByTestId("goal-credits-pill")[0].textContent).toContain("Balance didn't load"), { timeout: 8000 });
    expect(screen.getAllByTestId("goal-credits-pill")[0].textContent).not.toMatch(/\b0\b/);
  });

  it("keeps the seeker allowance while a verified referrer searches for their own referral (D-467)", async () => {
    accessState.status = "verified";
    const fetchMock = stubDirectory();
    renderWithQuery(<Explore />);
    await screen.findByTestId("goal-directory-summary");
    await waitFor(() => expect(screen.getAllByTestId("goal-credits-pill")[0].textContent).toBe("4 referrals left"));
    expect(screen.getAllByRole("link", { name: "4 referrals left. Open plan details" })).toHaveLength(2);
    expect(paths(fetchMock)).toContain("/api/credits/summary?role=job_seeker");
  });

  it("opens the drawer preselected from ?company= and closes back to /explore", async () => {
    searchState.value = "?company=wipro";
    stubDirectory();
    renderWithQuery(<Explore />);
    await screen.findByTestId("goal-directory-summary");
    expect(screen.getByRole("link", { name: /^Wipro / }).getAttribute("aria-current")).toBe("true");
    const drawer = await screen.findByTestId("goal-drawer");
    expect(within(drawer).getByRole("heading", { name: "Request a referral" })).toBeTruthy();
    expect(within(drawer).getByText("Wipro")).toBeTruthy();
    fireEvent.click(within(drawer).getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryByTestId("goal-drawer")).toBeNull());
    expect(go).toHaveBeenCalledWith("/explore", { replace: true });
  });
});
const heroName = async () => {
  await waitFor(() => expect(document.querySelector('[data-skipwait-screen="explore-company"]')).toBeTruthy());
  return within(document.querySelector('[data-skipwait-screen="explore-company"]') as HTMLElement).getByRole("heading", { name: "Get referred at Wipro." });
};

describe("Explore company door (goal, W2)", () => {
  it("renders the app 404 for a company that is not on skipwait.me", async () => {
    routeState.slug = "no-such-company";
    stubDirectory();
    renderWithQuery(<ExploreCompany />);
    expect(await screen.findByText("This door doesn’t lead anywhere.")).toBeTruthy();
    expect(screen.getByTestId("goal-empty-state")).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Explore companies" })).toBeNull(); // no kit action inside the goal shell
    expect(screen.queryByRole("button", { name: /Ask for a referral/ })).toBeNull();
  });

  it("clicking a posted role opens the ask drawer in place with its job link prefilled (D-174)", async () => {
    const posts = [
      { id: 11, companyDomain: "wipro.com", kind: "hiring_now" as const, roleTitle: "Product Designer", targetRoleUrl: "https://careers.wipro.com/jobs/design", location: "Bengaluru", compensation: null, walkInAt: null, walkInEndsAt: null, postedAt: "2026-10-20T00:00:00.000Z", expiresAt: "2026-11-20T00:00:00.000Z", poster: { kind: "anonymous" as const } },
      { id: 12, companyDomain: "wipro.com", kind: "hiring_now" as const, roleTitle: "Backend Engineer", targetRoleUrl: "https://careers.wipro.com/jobs/backend", location: "Hyderabad", compensation: null, walkInAt: null, walkInEndsAt: null, postedAt: "2026-10-20T00:00:00.000Z", expiresAt: "2026-11-20T00:00:00.000Z", poster: { kind: "anonymous" as const } },
    ];
    stubDirectory(ALL_OPEN, posts);
    renderWithQuery(<ExploreCompany />);
    await heroName();
    const row = (await screen.findByText("Backend Engineer")).closest("li") as HTMLElement;
    fireEvent.click(within(row).getByRole("button", { name: /Ask for a referral/ }));
    const drawer = await screen.findByTestId("goal-drawer");
    expect((within(drawer).getByLabelText("Job link") as HTMLInputElement).value).toBe("https://careers.wipro.com/jobs/backend");
    // In place: the door never navigates to /ask.
    expect(go).not.toHaveBeenCalledWith(expect.stringContaining("/ask"), expect.anything());
  });

  it("names each posted role's ask button for that role, so a screen reader can tell them apart", async () => {
    const posts = [
      { id: 31, companyDomain: "wipro.com", kind: "hiring_now" as const, roleTitle: "Product Designer", targetRoleUrl: null, location: "Bengaluru", compensation: null, walkInAt: null, walkInEndsAt: null, postedAt: "2026-10-20T00:00:00.000Z", expiresAt: "2026-11-20T00:00:00.000Z", poster: { kind: "anonymous" as const } },
      { id: 32, companyDomain: "wipro.com", kind: "hiring_now" as const, roleTitle: "Backend Engineer", targetRoleUrl: null, location: "Hyderabad", compensation: null, walkInAt: null, walkInEndsAt: null, postedAt: "2026-10-20T00:00:00.000Z", expiresAt: "2026-11-20T00:00:00.000Z", poster: { kind: "anonymous" as const } },
    ];
    stubDirectory(ALL_OPEN, posts);
    renderWithQuery(<ExploreCompany />);
    await heroName();
    // Measured on /explore/razorpay, 22 Dec 2026: 26 ask buttons, every one named "Ask for a referral", so the
    // list is unusable with a screen reader. Each button now names its own role.
    const names = (await screen.findAllByRole("button", { name: /^Ask for a referral for / })).map(button => button.getAttribute("aria-label"));
    expect(names).toContain("Ask for a referral for Product Designer");
    expect(names).toContain("Ask for a referral for Backend Engineer");
    expect(new Set(names).size).toBe(names.length);
  });

  it("says a company has no verified referrer yet, and where a request there goes, instead of implying one exists (P0, 22 Dec 2026)", async () => {
    const directory = directoryOf(ALL_OPEN.companies.map(item => item.slug === "wipro" ? { ...item, referrerPresence: "none" as const } : item));
    stubDirectory(directory);
    renderWithQuery(<ExploreCompany />);
    await heroName();
    expect(screen.getByText("Your request stays private while it waits, and nothing is spent until an employee can see it.")).toBeTruthy();
    expect(screen.queryByText(/One request to a verified employee of this company/)).toBeNull();
  });

  it("never claims a verified employee exists when the company carries no presence at all (P0, 22 Dec 2026)", async () => {
    // The defect the coordinator saw on the served page: with no presence on the company, the old line claimed a
    // verified employee regardless of whether one had ever joined, and it did so signed out as well as signed in.
    const directory = directoryOf(ALL_OPEN.companies.map(item => item.slug === "wipro" ? { ...item, referrerPresence: undefined as unknown as "present" } : item));
    stubDirectory(directory);
    renderWithQuery(<ExploreCompany />);
    await heroName();
    expect(screen.queryByText(/One request to a verified employee/)).toBeNull();
    expect(screen.getByText(oneRequestSentence("Wipro"))).toBeTruthy();
  });

  it("keeps the one-request line for a company that does have a verified referrer", async () => {
    const directory = directoryOf(ALL_OPEN.companies.map(item => item.slug === "wipro" ? { ...item, referrerPresence: "present" as const } : item));
    stubDirectory(directory);
    renderWithQuery(<ExploreCompany />);
    await heroName();
    expect(screen.getByText(oneRequestSentence("Wipro"))).toBeTruthy();
  });

  it("a linkless post after a linked one never keeps the stale link or pass check, and carries no post identity (D-174 sequence)", async () => {
    const posts = [
      { id: 21, companyDomain: "wipro.com", kind: "hiring_now" as const, roleTitle: "Product Designer", targetRoleUrl: "https://careers.wipro.com/jobs/design", location: "Bengaluru", compensation: null, walkInAt: null, walkInEndsAt: null, postedAt: "2026-10-20T00:00:00.000Z", expiresAt: "2026-11-20T00:00:00.000Z", poster: { kind: "anonymous" as const } },
      { id: 22, companyDomain: "wipro.com", kind: "walk_in" as const, roleTitle: "Store Associate", targetRoleUrl: null, location: "Pune", compensation: null, walkInAt: "2026-10-26T05:30:00.000Z", walkInEndsAt: "2026-10-26T09:30:00.000Z", postedAt: "2026-10-20T00:00:00.000Z", expiresAt: "2026-11-20T00:00:00.000Z", poster: { kind: "anonymous" as const } },
    ];
    stubDirectory(ALL_OPEN, posts);
    renderWithQuery(<ExploreCompany />);
    await heroName();
    // Linked post first: its verified link fills the composer and passes the check.
    const linkedRow = (await screen.findByText("Product Designer")).closest("li") as HTMLElement;
    fireEvent.click(within(linkedRow).getByRole("button", { name: /Ask for a referral/ }));
    let drawer = await screen.findByTestId("goal-drawer");
    expect((within(drawer).getByLabelText("Job link") as HTMLInputElement).value).toBe("https://careers.wipro.com/jobs/design");
    expect(within(drawer).getByText(/Matches Wipro.{0,3}s careers site/)).toBeTruthy();
    fireEvent.click(within(drawer).getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryByTestId("goal-drawer")).toBeNull());
    // Then the linkless walk-in: the stale link and its pass check must be gone.
    const walkInRow = (await screen.findByText("Store Associate")).closest("li") as HTMLElement;
    fireEvent.click(within(walkInRow).getByRole("button", { name: /Ask for a referral/ }));
    drawer = await screen.findByTestId("goal-drawer");
    expect((within(drawer).getByLabelText("Job link") as HTMLInputElement).value).toBe("");
    expect(within(drawer).queryByText(/Matches Wipro.{0,3}s careers site/)).toBeNull();
  });

  it("filters the company's posted roles by role or location text, then clears (D-174)", async () => {
    const posts = [
      { id: 11, companyDomain: "wipro.com", kind: "hiring_now" as const, roleTitle: "Product Designer", targetRoleUrl: null, location: "Bengaluru", compensation: null, walkInAt: null, walkInEndsAt: null, postedAt: "2026-10-20T00:00:00.000Z", expiresAt: "2026-11-20T00:00:00.000Z", poster: { kind: "anonymous" as const } },
      { id: 12, companyDomain: "wipro.com", kind: "hiring_now" as const, roleTitle: "Backend Engineer", targetRoleUrl: null, location: "Hyderabad", compensation: null, walkInAt: null, walkInEndsAt: null, postedAt: "2026-10-20T00:00:00.000Z", expiresAt: "2026-11-20T00:00:00.000Z", poster: { kind: "anonymous" as const } },
    ];
    stubDirectory(ALL_OPEN, posts);
    renderWithQuery(<ExploreCompany />);
    await heroName();
    await screen.findByText("Product Designer");
    fireEvent.change(screen.getByRole("searchbox", { name: "Filter roles" }), { target: { value: "hyder" } });
    expect(screen.queryByText("Product Designer")).toBeNull();
    expect(screen.getByText("Backend Engineer")).toBeTruthy();
    fireEvent.change(screen.getByRole("searchbox", { name: "Filter roles" }), { target: { value: "zzz" } });
    expect(screen.getByText("No roles match that filter.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Clear filter" }));
    expect(screen.getByText("Product Designer")).toBeTruthy();
    expect(screen.getByText("Backend Engineer")).toBeTruthy();
  });

  // EXPLORE-role-filter-targets (D-2600, DEVICE_PRINCIPLES §1 rule 2): the role filter input (38px) and the
  // no-match "Clear filter" button (20px) were the only two targets under 44x44 on the company page; both get a
  // 44px phone box (max-gdesk:*) with the desktop boxes unchanged.
  it("gives the role filter input and Clear filter a 44px phone target", async () => {
    const posts = [
      { id: 21, companyDomain: "wipro.com", kind: "hiring_now" as const, roleTitle: "Product Designer", targetRoleUrl: null, location: "Bengaluru", compensation: null, walkInAt: null, walkInEndsAt: null, postedAt: "2026-10-20T00:00:00.000Z", expiresAt: "2026-11-20T00:00:00.000Z", poster: { kind: "anonymous" as const } },
      { id: 22, companyDomain: "wipro.com", kind: "hiring_now" as const, roleTitle: "Backend Engineer", targetRoleUrl: null, location: "Hyderabad", compensation: null, walkInAt: null, walkInEndsAt: null, postedAt: "2026-10-20T00:00:00.000Z", expiresAt: "2026-11-20T00:00:00.000Z", poster: { kind: "anonymous" as const } },
    ];
    stubDirectory(ALL_OPEN, posts);
    renderWithQuery(<ExploreCompany />);
    await heroName();
    await screen.findByText("Product Designer");
    const filter = screen.getByRole("searchbox", { name: "Filter roles" });
    expect(filter.className).toContain("max-gdesk:min-h-11");
    fireEvent.change(filter, { target: { value: "zzz" } });
    const clear = screen.getByRole("button", { name: "Clear filter" });
    expect(clear.className).toContain("max-gdesk:inline-flex");
    expect(clear.className).toContain("max-gdesk:min-h-11");
    expect(clear.className).toContain("max-gdesk:items-center");
  });

  it("renders the goal door from GET /api/companies/:slug: goal line, one black commit, cost sentence, no availability label (D-176, D-174 door-neutral)", async () => {
    const fetchMock = stubDirectory();
    renderWithQuery(<ExploreCompany />);
    expect(await heroName()).toBeTruthy();
    // D-176: no open/not-open pill; the goal line and the commit carry the truth.
    expect(screen.queryByText("People open to referral requests")).toBeNull();
    expect(screen.getByText(oneRequestSentence("Wipro"))).toBeTruthy();
    expect(screen.getAllByRole("button", { name: "Ask for a referral" }).some(button => button.getAttribute("data-g-primary") === "true")).toBe(true);
    expect(screen.getByText(MONEY_SENTENCE)).toBeTruthy();
    // Company mark is initials, never a logo; functions join the hero, not the old kit meta.
    expect(screen.getByText("W", { exact: true })).toBeTruthy();
    // FIRSTVISIT-company-before-you-ask-cls: the guidance block waits for the jobs area to settle, and this stub never
    // answers the careers-site jobs read - so the page is in the "read never answers" state and the block arrives on its
    // bound. The assertion is unchanged; only the wait is longer, because a page that cannot settle is exactly the page
    // the bound exists for.
    expect(await screen.findByText(/Find a role on the company’s own careers site/, undefined, { timeout: 8000 })).toBeTruthy();
    await screen.findByRole("link", { name: "Work at Wipro? Share a role" });
    expect(screen.queryByRole("heading", { name: "Open roles from verified employees" })).toBeNull();
    expect(screen.queryByText(/No open roles from employees yet/)).toBeNull();
    expect(screen.getByText("What is shared, and when?")).toBeTruthy();
    expect(screen.getByRole("link", { name: /Read safety guide/ }).getAttribute("href")).toBe("/safety");
    expect(screen.getByRole("link", { name: /All companies/ }).getAttribute("href")).toBe("/explore");
    // Numbered ask-quality points, mono, verbatim copy.
    expect(screen.getByText("01")).toBeTruthy();
    expect(screen.getByText("Use the exact job link")).toBeTruthy();
    expect(screen.getByText("Make your fit easy to see")).toBeTruthy();
    expect(screen.getByText("Respect the decision")).toBeTruthy();
    // No kit chrome survives.
    expect(document.querySelector(".company-page, .company-hero, .privacy-preview")).toBeNull();
    // D-394 release: the door also reads the company's careers-site jobs (COMPANY_JOBS_ENABLED).
    expect(companyPaths(fetchMock)).toEqual(["/api/companies/wipro", "/api/companies/wipro/outcomes", "/api/companies/wipro/reply-signal", "/api/companies/wipro/opportunities", "/api/companies/wipro/jobs"]);
  });

  it("a company the directory marks closed gets the same door: no Not open yet, no Alert me, the same one primary commit (D-176, D-174 door-neutral)", async () => {
    stubDirectory(directoryOf([company("wipro", false)]));
    renderWithQuery(<ExploreCompany />);
    expect(await heroName()).toBeTruthy();
    expect(screen.queryByText("Not open yet")).toBeNull();
    expect(screen.queryByText("People open to referral requests")).toBeNull();
    expect(screen.queryByRole("link", { name: "Alert me" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Ask anyway" })).toBeNull();
    expect(screen.queryByText(COVERAGE_WAIT_REASON)).toBeNull();
    const commit = screen.getByRole("button", { name: "Ask for a referral" });
    expect(commit.getAttribute("data-g-primary")).toBe("true");
    expect(screen.getByText(oneRequestSentence("Wipro"))).toBeTruthy();
    expect(screen.getByText(MONEY_SENTENCE)).toBeTruthy();
  });

  it("the door does not render COVERAGE_WAIT_REASON or any availability difference (D-176, D-174 door-neutral)", async () => {
    stubDirectory(directoryOf([company("wipro", false)]));
    renderWithQuery(<ExploreCompany />);
    expect(await heroName()).toBeTruthy();
    expect(screen.queryByText(COVERAGE_WAIT_REASON)).toBeNull();
    expect(screen.getByText(oneRequestSentence("Wipro"))).toBeTruthy();
    expect(COVERAGE_WAIT_REASON.includes("credit")).toBe(false);
    expect(COVERAGE_WAIT_REASON.toLowerCase().includes("asks")).toBe(false);
  });

  it("explains a failed load with Try again instead of a 404", async () => {
    let fail = true;
    vi.stubGlobal("fetch", vi.fn(async (input: string) => { if (fail) throw new TypeError("Failed to fetch"); if (String(input).endsWith("/opportunities")) return json(200, { opportunities: [] }); return json(200, { company: company("wipro") }); }));
    renderWithQuery(<ExploreCompany />);
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("We couldn’t load this company.");
    expect(screen.queryByRole("heading", { name: "This door doesn't lead anywhere." })).toBeNull();
    fail = false;
    fireEvent.click(within(alert).getByRole("button", { name: /Try again/ }));
    expect(await heroName()).toBeTruthy();
  });

  it("titles the door with the company name for SEO", async () => {
    stubDirectory();
    renderWithQuery(<ExploreCompany />);
    await screen.findByRole("heading", { level: 1 });
    expect(document.title).toBe("Referrals at Wipro · skipwait.me");
    expect(document.head.querySelector('meta[name="description"]')?.getAttribute("content")).toBe("Request a private introduction to someone at Wipro. First referral request free, no card.");
    expect(document.head.querySelector<HTMLLinkElement>('link[rel="canonical"]')?.href).toBe("https://skipwait.me/explore/wipro");
  });

  it("renders open roles as rows with mono posted dates, honest posters and in-place ask actions (D-174)", async () => {
    stubDirectory(ALL_OPEN, [
      post({ id: 91, poster: { kind: "firstName", firstName: "Asha" } }),
      post({ id: 92, kind: "walk_in", roleTitle: "Store Associate", targetRoleUrl: null, location: "Pune", walkInAt: "2026-10-22T05:30:00.000Z", walkInEndsAt: "2026-10-22T09:30:00.000Z", postedAt: "2026-10-12T09:00:00.000Z" }),
    ]);
    renderWithQuery(<ExploreCompany />);
    expect(await screen.findByText("Product Designer")).toBeTruthy();
    expect(screen.getByText("Store Associate")).toBeTruthy();
    expect(screen.getByText(/Posted by Asha/)).toBeTruthy();
    expect(screen.getByText(/Posted by a verified employee/)).toBeTruthy();
    expect(screen.getByText(/Walk-in · /)).toBeTruthy();
    expect(screen.getByText(/Posted Oct 10/)).toBeTruthy();
    // D-174: picking a role asks in place on the door - buttons, not /ask links.
    const asks = screen.getAllByRole("button", { name: /Ask for a referral/ });
    expect(asks).toHaveLength(3); // one door commit + one per role row
    expect(screen.queryByRole("link", { name: /Ask for a referral/ })).toBeNull();
  });

  it("shows a failed openings read as retryable and never blocks the rest of the door", async () => {
    let fail = true;
    vi.stubGlobal("fetch", vi.fn(async (input: string) => {
      const path = String(input);
      if (path === "/api/companies/wipro/opportunities") { if (fail) throw new TypeError("Failed to fetch"); return json(200, { opportunities: [post()] }); }
      if (path === "/api/companies/wipro") return json(200, { company: company("wipro") });
      // The careers-site jobs read answers normally, so the only failure on the door is the openings read.
      if (path.startsWith("/api/companies/wipro/jobs")) return json(200, { jobs: [], facets: { locations: {}, levels: {}, functions: {} }, source: null, syncedAt: null, completeness: "unavailable" });
      return json(404, { error: "not found" });
    }));
    renderWithQuery(<ExploreCompany />);
    expect(await heroName()).toBeTruthy();
    const alert = await screen.findByRole("alert", undefined, { timeout: 5000 });
    expect(alert.textContent).toContain("We couldn’t load open roles.");
    expect(screen.getByText(/Find a role on the company’s own careers site/)).toBeTruthy();
    fail = false;
    fireEvent.click(within(alert).getByRole("button", { name: /Try again/ }));
    expect(await screen.findByText("Product Designer")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("the black commit opens the W1 ask drawer in place with the saved draft prefilled", async () => {
    stubDirectory();
    renderWithQuery(<ExploreCompany />);
    fireEvent.click(await screen.findByRole("button", { name: "Ask for a referral" }));
    const drawer = await screen.findByTestId("goal-drawer");
    expect(within(drawer).getByText("Wipro")).toBeTruthy();
    // The remote draft for wipro fills the job link; nothing is sent.
    await waitFor(() => expect((within(drawer).getByLabelText(/Job link/) as HTMLInputElement).value).toBe("https://careers.wipro.com/jobs/1"));
  });
});

// The goal redesign (D-048-p3-live-review-find, D-150/D-167): every surface
// opens with the goal line, carries exactly one "Your next step" block with
// the page's single black commit inside it, states the free-credit line from
// the shared money copy, and never imports a kit class (GOAL_UI_COVERAGE §1).
describe("D-536 opening-only company page for an unlisted verified domain", () => {
  const reviewerCompany: PublicCompany = {
    slug: "reviewer", name: "reviewer.skipwait.me", initials: "RS",
    industry: "", location: "", functions: [], blurb: "",
    domains: ["reviewer.skipwait.me"], referrerPresence: "none",
  };
  const reviewerPost: PublicOpportunityPost = {
    id: 501, companyDomain: "reviewer.skipwait.me", kind: "walk_in", roleTitle: "QA Walk-in Role",
    targetRoleUrl: null, location: "Pune", compensation: null,
    walkInAt: "2026-12-17T09:00:00.000Z", walkInEndsAt: "2026-12-17T13:00:00.000Z",
    postedAt: "2026-12-16T10:00:00.000Z", expiresAt: "2027-01-15T10:00:00.000Z", poster: { kind: "anonymous" },
  };

  it("renders the honest domain, role and Ask control with no invented directory facts or claim section", async () => {
    routeState.slug = "reviewer";
    vi.stubEnv("VITE_COMPANY_CLAIM", "true");
    const fetchMock = vi.fn(async (input: string) => {
      const path = String(input);
      if (path === "/api/companies") return json(200, directoryOf([company("wipro")]));
      if (path === "/api/companies/reviewer") return json(200, { company: reviewerCompany });
      if (path === "/api/companies/reviewer/opportunities") return json(200, { opportunities: [reviewerPost] });
      if (path.startsWith("/api/credits/summary")) return json(200, { summary: { totalAvailable: 0 } });
      if (path === "/api/profile/setup") return json(200, setup(null));
      if (path.startsWith("/api/search")) return json(200, { kind: "job-title", query: "", companies: [], discovered: [], jobLink: null, jobs: [], catalogState: "ok" });
      return json(404, { error: "Not found" });
    });
    vi.stubGlobal("fetch", fetchMock);
    renderWithQuery(<ExploreCompany />);
    expect(await screen.findByRole("heading", { level: 1, name: "Get referred at reviewer.skipwait.me." })).toBeTruthy();
    expect(screen.getByText("RS")).toBeTruthy();
    expect(await screen.findByText("QA Walk-in Role")).toBeTruthy();
    expect(screen.getAllByRole("button", { name: "Ask for a referral" }).some(button => button.getAttribute("data-g-primary") === "true")).toBe(true);
    // No claim section, no directory-only facts or sections invented for an opening-only page.
    expect(screen.queryByRole("link", { name: "Company dashboard" })).toBeNull();
    expect(screen.queryByRole("heading", { name: "Company responsiveness" })).toBeNull();
    expect(paths(fetchMock).some(path => path.includes("/jobs"))).toBe(false);
    expect(within(screen.getByRole("region", { name: GOAL_NEXT_STEP_LABEL })).getByText(MONEY_SENTENCE)).toBeTruthy();
  });

  it("keeps the listed company page experience unchanged", async () => {
    const fetchMock = stubDirectory();
    renderWithQuery(<ExploreCompany />);
    expect(await screen.findByRole("heading", { level: 1, name: "Get referred at Wipro." })).toBeTruthy();
    await waitFor(() => expect(companyPaths(fetchMock)).toEqual(["/api/companies/wipro", "/api/companies/wipro/outcomes", "/api/companies/wipro/reply-signal", "/api/companies/wipro/opportunities", "/api/companies/wipro/jobs"]));
  });
});

// CLS-explore-responsiveness (28 Dec 2026): this section sits above the jobs list, so it must hold its own
// box from the first paint instead of appearing when its read answers. On a phone the late 213px section
// pushed the jobs list down 253px (measured live on /explore/wipro: jobs top 570 -> 823). jsdom has no
// layout - every rect is 0 - so a height assertion here would pass for any markup and prove nothing. What
// this asserts is the property that makes the geometry true: the same section element is in the page
// before the answer and after it, carrying the static copy and no figure while it waits.
describe("D-104 responsiveness section holds its box before its read answers", () => {
  it("renders the section, its static copy and no figure before the answer, and fills the same element after it", async () => {
    flags.responseSignal = true;
    let answer: (value: unknown) => void = () => {};
    const pending = new Promise<unknown>(resolve => { answer = resolve; });
    const base = stubDirectory();
    vi.stubGlobal("fetch", vi.fn(async (input: string, init?: RequestInit) => String(input) === "/api/companies/wipro/response-signal" ? pending : base(input, init)));
    renderWithQuery(<ExploreCompany />);
    const before = await screen.findByTestId("company-response-signal");
    // Real copy, not invented figures: the intro and the disclaimer are static, the one line the read
    // supplies is a bar, and nothing claims a value the page does not have.
    expect(within(before).getByText(COMPANY_SIGNAL_COPY.intro)).toBeTruthy();
    expect(within(before).getByText(COMPANY_SIGNAL_COPY.disclaimer)).toBeTruthy();
    expect(within(before).getByText("Loading company averages")).toBeTruthy();
    expect(within(before).queryByText(COMPANY_SIGNAL_COPY.insufficient)).toBeNull();
    expect(before.getAttribute("aria-busy")).toBe("true");
    // The jobs list below it is already rendered, so nothing arrives afterwards to push it down.
    expect(await screen.findByRole("region", { name: "Jobs from the company careers site" })).toBeTruthy();
    // The answer fills the section in place; it is not replaced by a new one.
    answer(json(200, { signal: { state: "insufficient" } }));
    await waitFor(() => expect(within(before).getByText(COMPANY_SIGNAL_COPY.insufficient)).toBeTruthy());
    expect(screen.getByTestId("company-response-signal")).toBe(before);
    expect(before.hasAttribute("aria-busy")).toBe(false);
    flags.responseSignal = false;
  });

  it("holds that box while its read waits for the reader to approach, and asks only then", async () => {
    // PERF-below-fold-reads: deferring the read must not defer the reservation. With an observer that has not reported
    // the section yet, the box, its static copy and the bar are all there and the request has not been made.
    flags.responseSignal = true;
    let fire: (entries: { isIntersecting: boolean }[]) => void = () => {};
    class FakeObserver {
      constructor(callback: (entries: { isIntersecting: boolean }[]) => void) { fire = callback; }
      observe() { /* not reported yet */ }
      disconnect() { /* nothing to release */ }
      unobserve() { /* not used */ }
    }
    vi.stubGlobal("IntersectionObserver", FakeObserver as unknown as typeof IntersectionObserver);
    const base = stubDirectory();
    const reads: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (input: string, init?: RequestInit) => {
      const url = String(input);
      if (url === "/api/companies/wipro/response-signal") { reads.push(url); return json(200, { signal: { state: "insufficient" } }); }
      return base(input, init);
    }));
    renderWithQuery(<ExploreCompany />);
    const section = await screen.findByTestId("company-response-signal");
    expect(within(section).getByText(COMPANY_SIGNAL_COPY.intro)).toBeTruthy();
    expect(within(section).getByText(COMPANY_SIGNAL_COPY.disclaimer)).toBeTruthy();
    expect(within(section).getByText("Loading company averages")).toBeTruthy();
    expect(reads).toEqual([]);
    // The reader approaches: the read is asked for, and it fills the same element.
    await act(async () => { fire([{ isIntersecting: true }]); });
    await waitFor(() => expect(reads).toHaveLength(1));
    await waitFor(() => expect(within(section).getByText(COMPANY_SIGNAL_COPY.insufficient)).toBeTruthy());
    flags.responseSignal = false;
  });
});

describe("Goal redesign of the find surfaces", () => {  // The contract pieces (GOAL_UI_COVERAGE §1) asserted on the rendered page.
  // §1.7's assertGoalPage h1-count is NOT asserted: the goal shell renders a
  // second h1 of its own (GoalShell.tsx:150, foundation-owned), the recorded
  // blocker that keeps every GoalAppShell page from claiming §1.7.
  const assertGoalPieces = (container: HTMLElement, goalLine: string) => {
    const pageH1s = Array.from(container.querySelectorAll("h1")).filter(h1 => h1.textContent === goalLine);
    expect(pageH1s).toHaveLength(1);
    const regions = Array.from(container.querySelectorAll(`section[aria-labelledby="${GOAL_NEXT_STEP_HEADING_ID}"]`));
    expect(regions).toHaveLength(1);
    const primaries = Array.from(container.querySelectorAll("[data-g-primary]"));
    expect(primaries).toHaveLength(1);
    expect(regions[0].contains(primaries[0])).toBe(true);
  };

  it("/explore meets the goal contract: goal line, one next step, one black commit", async () => {
    stubDirectory();
    const { container } = renderWithQuery(<Explore />);
    await waitFor(() => expect(screen.getByTestId("goal-directory-summary")).toBeTruthy());
    assertGoalPieces(container, "Get referred.");
    expect(screen.getByText(`${FREE_ASKS_CHIP}.`)).toBeTruthy();
    // The three-step how-it-goes names the real steps, referral-only (D-180).
    const steps = screen.getByRole("region", { name: "How it goes" });
    expect(within(steps).getAllByRole("listitem").map(item => item.querySelector("p")?.textContent)).toEqual([
      "Search a job title, a company or paste a job link",
      "Paste the job link and say why you fit",
      "A verified employee accepts and refers",
    ]);
  });

  it("/explore's black commit opens the door when the search names exactly one company", async () => {
    stubDirectory();
    const { container } = renderWithQuery(<Explore />);
    await waitFor(() => expect(screen.getByTestId("goal-directory-summary")).toBeTruthy());
    fireEvent.change(screen.getByLabelText("Job title, company or job link"), { target: { value: "Wipro" } });
    fireEvent.click(within(screen.getByRole("region", { name: GOAL_NEXT_STEP_LABEL })).getByRole("button", { name: "Search" }));
    expect(go).toHaveBeenCalledWith("/explore?company=wipro", { state: { exploreDrawer: true } });
    expect(container).toBeTruthy();
  });

  it("/explore's black commit routes an unlisted company to /ask's paste-a-link path", async () => {
    stubDirectory();
    const { container } = renderWithQuery(<Explore />);
    await waitFor(() => expect(screen.getByTestId("goal-directory-summary")).toBeTruthy());
    fireEvent.change(screen.getByLabelText("Job title, company or job link"), { target: { value: "Unlisted Widgets" } });
    fireEvent.click(within(screen.getByRole("region", { name: GOAL_NEXT_STEP_LABEL })).getByRole("button", { name: "Search" }));
    expect(go).toHaveBeenCalledWith("/ask");
    expect(container).toBeTruthy();
  });

  it("keeps the exact typed title-plus-city query in /explore?q= for reload and sharing (#2908)", async () => {
    window.history.replaceState(null, "", "/explore?company=wipro");
    stubDirectory();
    flags.typeahead = true;
    try {
      renderWithQuery(<Explore />);
      await waitFor(() => expect(screen.getByTestId("goal-directory-summary")).toBeTruthy());
      fireEvent.change(screen.getByRole("combobox", { name: "Job title, company or job link" }), { target: { value: "Engineer in Bengaluru" } });
      expect(window.location.pathname).toBe("/explore");
      expect(new URLSearchParams(window.location.search).get("q")).toBe("Engineer in Bengaluru");
      expect(new URLSearchParams(window.location.search).get("company")).toBe("wipro");
      fireEvent.change(screen.getByRole("combobox", { name: "Job title, company or job link" }), { target: { value: "" } });
      expect(new URLSearchParams(window.location.search).get("q")).toBeNull();
      expect(new URLSearchParams(window.location.search).get("company")).toBe("wipro");
    } finally {
      flags.typeahead = false;
      window.history.replaceState(null, "", "/");
    }
  });

  // F1 (PR #1161 review): the black commit never calls a listed company
  // "unlisted". All three probes fail on the reviewed head (go was called
  // with /ask) and pass with the answered-read gate.
  it("the black commit never routes a listed company to /ask while the directory is still loading", async () => {
    vi.stubGlobal("fetch", vi.fn(async (input: string) => {
      if (String(input) === "/api/companies") return new Promise(() => {}); // the read never resolves
      return json(404, { error: "not found" });
    }));
    const { container } = renderWithQuery(<Explore />);
    await screen.findByRole("button", { name: "Search" });
    fireEvent.change(screen.getByLabelText("Job title, company or job link"), { target: { value: "Wipro" } });
    const commit = within(screen.getByRole("region", { name: GOAL_NEXT_STEP_LABEL })).getByRole("button", { name: "Search" });
    expect(commit.getAttribute("aria-disabled")).toBe("true"); // the commit waits, honestly
    fireEvent.click(commit);
    expect(go).not.toHaveBeenCalledWith("/ask");
    expect(container).toBeTruthy();
  });

  it("the black commit never routes a listed company to /ask when the directory failed to load", async () => {
    vi.stubGlobal("fetch", vi.fn(async (input: string) => {
      if (String(input) === "/api/companies") return json(500, { error: "down" });
      return json(404, { error: "not found" });
    }));
    const { container } = renderWithQuery(<Explore />);
    await screen.findByText("We couldn’t load companies.");
    fireEvent.change(screen.getByLabelText("Job title, company or job link"), { target: { value: "Wipro" } });
    const commit = within(screen.getByRole("region", { name: GOAL_NEXT_STEP_LABEL })).getByRole("button", { name: "Search" });
    expect(commit.getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(commit);
    expect(go).not.toHaveBeenCalledWith("/ask");
    expect(container).toBeTruthy();
  });

  it("the black commit never routes a listed company to /ask because a filter chip hides it", async () => {
    stubDirectory();
    const { container } = renderWithQuery(<Explore />);
    await waitFor(() => expect(screen.getByTestId("goal-directory-summary")).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: "Design" })); // Wipro has no Design function; the query still matches
    fireEvent.change(screen.getByLabelText("Job title, company or job link"), { target: { value: "Wipro" } });
    fireEvent.click(within(screen.getByRole("region", { name: GOAL_NEXT_STEP_LABEL })).getByRole("button", { name: "Search" }));
    expect(go).not.toHaveBeenCalledWith("/ask");
    expect(container).toBeTruthy();
  });

  // N4 (PR #1161 re-review): new public copy said "verified employers" (SkipWait
  // verifies employees, never employers) and used the noun "asks" outside the
  // menu label D-180 permits.
  it("the how-it-goes copy names no employer verification and no stray 'asks' noun", async () => {
    stubDirectory();
    const { container } = renderWithQuery(<Explore />);
    await screen.findByTestId("goal-directory-summary");
    const how = container.querySelector('section[aria-label="How it goes"]') as HTMLElement;
    expect(how.textContent).not.toMatch(/verified employers/i);
    expect(how.textContent).toContain("Search a job title, a company or paste a job link");
    expect(how.textContent).toContain("One box takes any of the three, and the results say whether a verified employee is at the company yet.");
    expect(how.textContent).not.toContain("Search companies");
    expect(how.textContent).not.toContain("Find your company");
    expect(how.textContent).toContain("You see their answer in My referrals.");
    expect(how.textContent).not.toMatch(/my asks/i);
    expect(how.textContent).not.toMatch(/your asks/i);
  });

  // N6 (PR #1161 re-review): with the query matching a company the active chip
  // hides, the list is not mounted, so focusing it did nothing and the enabled
  // commit was a no-op. The query alone decides; the commit opens that company.
  it("the black commit opens the one company the query names even when a chip hides it", async () => {
    stubDirectory();
    const { container } = renderWithQuery(<Explore />);
    await screen.findByTestId("goal-directory-summary");
    fireEvent.click(screen.getByRole("button", { name: "Design" })); // Wipro has no Design function
    fireEvent.change(screen.getByLabelText("Job title, company or job link"), { target: { value: "Wipro" } });
    fireEvent.click(within(screen.getByRole("region", { name: GOAL_NEXT_STEP_LABEL })).getByRole("button", { name: "Search" }));
    expect(go).toHaveBeenCalledWith("/explore?company=wipro", { state: { exploreDrawer: true } });
    expect(container).toBeTruthy();
  });

  it("the black commit is disabled with a reason when a chip hides every company the query names", async () => {
    stubDirectory();
    renderWithQuery(<Explore />);
    await screen.findByTestId("goal-directory-summary");
    fireEvent.click(screen.getByRole("button", { name: "Design" })); // Wipro and TCS have no Design function
    fireEvent.change(screen.getByLabelText("Job title, company or job link"), { target: { value: "technology services" } });
    const step = screen.getByRole("region", { name: GOAL_NEXT_STEP_LABEL });
    expect(within(step).getByRole("button", { name: "Search" }).getAttribute("aria-disabled")).toBe("true");
    expect(within(step).getByText("Clear the filters to see matching companies.")).toBeTruthy();
  });

  it("the door meets the goal contract: goal line, one next step, one black commit", async () => {
    stubDirectory();
    const { container } = renderWithQuery(<ExploreCompany />);
    await waitFor(() => expect(screen.getByRole("heading", { level: 1, name: "Get referred at Wipro." })).toBeTruthy());
    assertGoalPieces(container, "Get referred at Wipro.");
    // The cost is stated before the ask, from the shared money copy only
    // (the money sentence carries the cost sentence inside it).
    expect(within(screen.getByRole("region", { name: GOAL_NEXT_STEP_LABEL })).getByText(MONEY_SENTENCE)).toBeTruthy();
  });

  // N1 (PR #1161 re-review): the claim page is behind VITE_COMPANY_CLAIM, which
  // is on in production (deploy-pages.yml:166 "true"; COMPANY_CLAIM_ENABLED "true" in wrangler.jsonc:137; the local
  // .env.example false is the rollback); the door must gate the link exactly as
  // ForCompanies and GoalForCompanies do, or every company door is a dead link.
  it("the door's claim link follows the company-claim switch, like the other two pages", async () => {
    stubDirectory();
    vi.stubEnv("VITE_COMPANY_CLAIM", "false");
    const off = renderWithQuery(<ExploreCompany />);
    await screen.findByRole("heading", { level: 1, name: "Get referred at Wipro." });
    expect(screen.queryByRole("link", { name: "Company dashboard" })).toBeNull();
    off.unmount();
    vi.stubEnv("VITE_COMPANY_CLAIM", "true");
    renderWithQuery(<ExploreCompany />);
    const claim = await screen.findByRole("link", { name: "Company dashboard" });
    expect(claim.getAttribute("href")).toBe("/company/claim");
  });

  // COMPANY-claim-referrer-path (D-825): an employee who wants to give referrals
  // finds the work-email referrer path beside the claim link, not only at the bottom.
  // REFER-company-verify-link (D-940): the link follows the signed-in referrer verdict.
  it("the door offers the referrer path beside the claim link", async () => {
    stubDirectory();
    vi.stubEnv("VITE_COMPANY_CLAIM", "true");
    renderWithQuery(<ExploreCompany />);
    const claim = await screen.findByRole("link", { name: "Company dashboard" });
    expect(claim.getAttribute("href")).toBe("/company/claim");
    const referrer = screen.getByRole("link", { name: "Work at Wipro? Verify your work email" });
    // REFER-verify-company-context (D-1012): the unverified invitation keeps the company it came from.
    expect(referrer.getAttribute("href")).toBe("/verify?company=wipro.com");
  });

  it("keeps the signed-out claim-section referrer path on the work-email sign-in", async () => {
    stubDirectory();
    vi.stubEnv("VITE_COMPANY_CLAIM", "true");
    authState.isSignedIn = false;
    accessState.status = "signed-out";
    renderWithQuery(<ExploreCompany />);
    await screen.findByRole("link", { name: "Company dashboard" });
    const referrer = screen.getByRole("link", { name: "Work at Wipro? Verify your work email" });
    expect(referrer.getAttribute("href")).toBe("/refer");
  });

  // N2 (PR #1161 re-review): the goal line held only a company name when it got
  // `truncate`; at 390 any name longer than about six characters lost its end.
  // The browser measurement lives in the row's captures; this pins the fix.
  it("the door's goal line wraps instead of truncating", async () => {
    stubDirectory();
    renderWithQuery(<ExploreCompany />);
    const heading = await screen.findByRole("heading", { level: 1, name: "Get referred at Wipro." });
    expect(heading.className).not.toMatch(/(^|\s)truncate(\s|$)/);
  });

  // N3 (PR #1161 re-review): the kit not-found nested a second <main> inside the
  // goal shell's, drew the kit wordmark and an electric-blue kit pill.
  it("an unknown slug renders one goal main, no kit wordmark, and a goal control back", async () => {
    vi.stubGlobal("fetch", vi.fn(async (input: string) => {
      const path = String(input);
      if (path === "/api/companies/nobody") return json(404, { error: "This door doesn't lead anywhere" });
      if (path === "/api/companies") return json(200, ALL_OPEN);
      return json(404, { error: "not found" });
    }));
    routeState.slug = "nobody";
    const { container } = renderWithQuery(<ExploreCompany />);
    expect(await screen.findByText("This door doesn’t lead anywhere.")).toBeTruthy();
    expect(container.querySelectorAll("main")).toHaveLength(1);
    expect(container.querySelector(".wordmark")).toBeNull();
    expect(container.querySelector("[data-testid='goal-empty-state']")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "All companies" }));
    expect(go).toHaveBeenCalledWith("/explore");
  });

  it("an unknown slug keeps the seeker's bearings inside the goal frame", async () => {
    vi.stubGlobal("fetch", vi.fn(async (input: string) => {
      const path = String(input);
      if (path === "/api/companies/nobody") return json(404, { error: "This door doesn't lead anywhere" });
      if (path === "/api/companies") return json(200, ALL_OPEN);
      return json(404, { error: "not found" });
    }));
    routeState.slug = "nobody";
    const { container } = renderWithQuery(<ExploreCompany />);
    expect(await screen.findByText("This door doesn’t lead anywhere.")).toBeTruthy();
    expect(container.querySelector("[data-skipwait-screen='explore-company-not-found']")).toBeTruthy();
    expect(container.querySelector("[data-testid='goal-shell']")).toBeTruthy();
  });

  it("after a send, closing and reopening the door's drawer starts a new ask, not the old sent view", async () => {
    // F3 (PR #1161 review): the earlier version of this test never sent, so it
    // bound to nothing (it passed with ExploreCompany.tsx reverted). This one
    // completes a real send through the drawer first, so the reopened drawer
    // genuinely has a sent view to recover from.
    stubDirectory(ALL_OPEN, [], { resume: { id: 77, fileName: "ada-resume.pdf" }, send: { status: 200, body: CREATED } });
    renderWithQuery(<ExploreCompany />);
    fireEvent.click(await screen.findByRole("button", { name: "Ask for a referral" }));
    const drawer = await screen.findByTestId("goal-drawer");
    await within(drawer).findByText("ada-resume.pdf");
    const link = "https://careers.wipro.com/jobs/1234567-product-designer";
    fireEvent.change(within(drawer).getByLabelText("Job link"), { target: { value: link } });
    fireEvent.blur(within(drawer).getByLabelText("Job link"));
    fireEvent.change(within(drawer).getByPlaceholderText(/One result/), { target: { value: "Led a checkout redesign that cut drop-off 18%." } });
    fireEvent.change(within(drawer).getByPlaceholderText(/Another result/), { target: { value: "Shipped a design system used by 40 teams." } });
    fireEvent.change(within(drawer).getByPlaceholderText(/A third reason/), { target: { value: "Built the onboarding flow end to end." } });
    fireEvent.click(within(drawer).getByRole("button", { name: "Send referral request" }));
    await waitFor(() => expect(within(screen.getByTestId("goal-drawer")).getByText("Referral request sent to Wipro.")).toBeTruthy());
    fireEvent.click(within(screen.getByTestId("goal-drawer")).getByRole("button", { name: /Close/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Ask for a referral" }));
    // The fresh drawer shows the composer, not the previous send's confirmation.
    const fresh = await screen.findByTestId("goal-drawer");
    expect(within(fresh).getByLabelText(/Job link/)).toBeTruthy();
    expect(within(fresh).queryByText("Referral request sent to Wipro.")).toBeNull();
  });
});



// SEARCH-dual-bar-chips (D-477 (1)(b)): one bordered pill holds the words, a hairline divider, the place
// field and the one black commit, with a Try: row of quick presets that fill the words and the place
// cleanly on click. D-508 keeps the link-first bar on / (Job link first, Search tagged BETA), so this bar
// is /explore's. D-176: no availability words beside the bar, the chips or the place.
describe("dual search and place bar (SEARCH-dual-bar-chips, D-477)", () => {
  // The place field shows where the universal search runs (the typeahead switch, on in production builds).
  beforeEach(() => { flags.typeahead = true; });
  const barOf = async () => {
    stubDirectory();
    renderWithQuery(<Explore />);
    await screen.findByTestId("goal-directory-summary");
    return screen.getByTestId("search-dual-bar");
  };
  const words = () => screen.getByRole("combobox", { name: "Job title, company or job link" }) as HTMLInputElement;
  const place = () => screen.getByRole("combobox", { name: "Your location" }) as HTMLInputElement;
  afterEach(() => {
    flags.typeahead = false;
    window.localStorage.removeItem("skipwait:preferred-location");
    window.localStorage.removeItem("skipwait:preferred-location-source");
  });

  it("holds the words, a place field and the one black commit in one bordered pill", async () => {
    const bar = await barOf();
    expect(within(bar).getByRole("combobox", { name: "Job title, company or job link" })).toBeTruthy();
    expect(within(bar).getByRole("combobox", { name: "Your location" })).toBeTruthy();
    expect(words().placeholder).toBe("Job title, company or job link");
    expect(place().placeholder).toBe("City, country or Remote");
    const commit = within(bar).getByRole("button", { name: "Search" });
    expect(commit.getAttribute("data-g-primary")).toBe("true");
    expect(bar.querySelectorAll("[data-g-primary]")).toHaveLength(1);
    // One bordered pill: the hairline divider sits between the words and the place (border-g-hairline).
    expect(bar.className).toContain("border-g-control-edge");
    expect(bar.querySelectorAll(".border-g-hairline").length).toBeGreaterThanOrEqual(1);
    // D-176: the bar never frames availability or a waiting count.
    expect(bar.textContent).not.toMatch(/verified insiders|pool \+ meanwhile|insiders|open pool|\d+ waiting/i);
  });

  it("lays out by its own width, so the narrow card never squeezes the words to a sliver (#3402)", async () => {
    const bar = await barOf();
    // A screen breakpoint put words, place and button in one row inside a ~610px card: the words got 18px.
    // The row layout now waits for the bar's own container to be wide enough for all three.
    expect(bar.parentElement?.className).toContain("@container");
    expect(bar.className).toContain("@3xl:flex-row");
    // No screen-width row switch left in the bar (touch heights like max-gdesk:h-12 inside fields are fine).
    expect(bar.outerHTML).not.toMatch(/[\s"]gdesk:/);
  });

  // EXPLORE-typeahead-overlap: the suggestion panel anchors to the whole dual bar, so it drops below the place
  // field and the Search commit instead of covering them (and intercepting a click on the place field).
  it("anchors the suggestion panel to the whole bar, never inside the words column above the place field", async () => {
    const { openToReferrals: _drop, ...wipro } = company("wipro");
    const answer = { kind: "company-name", query: "wipro", companies: [{ ...wipro, referrerPresence: "none" }], discovered: [], jobLink: null, jobs: [], catalogState: "ok" };
    stubDirectory(ALL_OPEN, [], { search: answer });
    renderWithQuery(<Explore />);
    await screen.findByTestId("goal-directory-summary");
    fireEvent.change(words(), { target: { value: "wipro" } });
    const listbox = await screen.findByRole("listbox", { name: "Company suggestions" });
    const bar = screen.getByTestId("search-dual-bar");
    // The panel is absolute top-full: its containing block is the nearest positioned ancestor. It has to be the
    // whole bar (relative) so the panel drops under the place field and Search, not the words wrapper that sits
    // directly above the place field in the stacked bar.
    const panel = listbox.parentElement as HTMLElement;
    expect(panel.className).toContain("absolute");
    expect(panel.className).toContain("top-full");
    expect(bar.className.split(/\s+/)).toContain("relative");
    let positioned: HTMLElement | null = panel.parentElement;
    while (positioned && positioned !== bar && !/(^|\s)relative(\s|$)/.test(positioned.className)) positioned = positioned.parentElement;
    expect(positioned).toBe(bar);
    // Neither the words column nor the input wrapper introduces a closer positioned ancestor.
    expect(screen.getByTestId("goal-search-input").className).not.toMatch(/(^|\s)relative(\s|$)/);
    expect(screen.getByTestId("goal-search-input").parentElement?.className ?? "").not.toMatch(/(^|\s)relative(\s|$)/);
  });

  it("shows a Try: row of presets and fills the words and the place cleanly on click", async () => {
    await barOf();
    const tries = screen.getByRole("group", { name: "Try a search" });
    expect(tries.textContent).toContain("Try:");
    expect(within(tries).getAllByRole("button").map(button => button.textContent)).toEqual(["Razorpay", "Stripe", "Engineer in Bengaluru", "Remote roles"]);
    fireEvent.click(within(tries).getByRole("button", { name: "Razorpay" }));
    expect(words().value).toBe("Razorpay");
    // The launch fixture holds five companies; Razorpay is not one of them, so the directory states that honestly.
    await waitFor(() => expect(screen.getByText("No matching companies yet")).toBeTruthy());
    fireEvent.click(within(tries).getByRole("button", { name: "Engineer in Bengaluru" }));
    expect(words().value).toBe("Engineer");
    expect(place().value).toBe("Bengaluru");
    expect(window.localStorage.getItem("skipwait:preferred-location")).toBe("Bengaluru");
    fireEvent.click(within(tries).getByRole("button", { name: "Remote roles" }));
    // SEARCH-try-chips (D-758): Remote roles opens the real remote-work search, not q=roles in Remote.
    expect(go).toHaveBeenCalledWith("/jobs?workMode=remote");
    // No availability suffix on any chip and no hardcoded waiting count (D-176, D-086).
    expect(tries.textContent).not.toMatch(/verified insiders|pool \+ meanwhile|insiders|open pool|\d+ waiting/i);
  });

  it("D-765: the no-match line never calls a text query a job link", async () => {
    stubDirectory(ALL_OPEN, [], { search: { kind: "job-title", query: "stripe careers", companies: [], discovered: [], jobLink: null, jobs: [], catalogState: "ok" } });
    renderWithQuery(<Explore />);
    await screen.findByTestId("goal-directory-summary");
    fireEvent.change(words(), { target: { value: "stripe careers" } });
    const empty = await screen.findByTestId("company-search-no-match");
    const link = within(empty).getByRole("link", { name: "Paste a job link to request a referral" });
    expect(link.getAttribute("href")).toBe("/ask");
    // EXPLORE-no-match-links-target (D-2202): the no-match line's two links carry the phone 44px hit expansion.
    expect(link.className.split(/\s+/)).toContain("g-hit");
    expect(within(empty).getByRole("link", { name: "Request a company" }).className.split(/\s+/)).toContain("g-hit");
    expect(empty.textContent).not.toContain("stripe careers job link");
  });

  it("D-463: with no selected place, announces the server's inline city miss once before other jobs and the search bar", async () => {
    searchState.value = "?q=product%20manager%20in%20bengaluru";
    const fetchMock = stubDirectory(ALL_OPEN, [], { search: {
      kind: "job-title", query: "product manager in bengaluru", companies: [], discovered: [], jobLink: null, catalogState: "ok",
      jobs: [{ id: 1, companySlug: "wipro", companyName: "Wipro", title: "Product Manager", locations: ["Pune"], applyUrl: "https://wipro.com/careers/1", publishedAt: null, level: 5, referrerPresence: "none", locationMatch: false }],
      locationResult: { location: "bengaluru", state: "none", query: "product manager" },
    } });
    renderWithQuery(<Explore />);
    const otherJobs = await screen.findByRole("list", { name: "Matching jobs in other locations" });
    expect(place().value).toBe("");
    expect(paths(fetchMock).filter(path => path.startsWith("/api/search?"))).toEqual(["/api/search?q=product+manager+in+bengaluru&locationDetails=1&typos=1"]);
    const notice = screen.getByTestId("universal-search-no-location-jobs");
    expect(notice.getAttribute("role")).toBe("status");
    expect(notice.textContent).toBe("No product manager jobs in Bengaluru yet. Showing other cities.");
    expect(notice.compareDocumentPosition(otherJobs) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // CLS-explore-front-door (2 Jan 2027): the results block now renders BELOW the search bar, so the other-jobs
    // list follows the bar instead of preceding it. The intent above is untouched - the notice is announced once,
    // before the list, and the line before this one still pins that - and only the direction of this comparison
    // follows the page order the CLS fix set. Ported, not dropped.
    expect(screen.getByTestId("search-dual-bar").compareDocumentPosition(otherJobs) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("leaves the place as the seeker set it when a company chip is picked, and saves a typed place", async () => {
    await barOf();
    fireEvent.change(place(), { target: { value: "Pune" } });
    await waitFor(() => expect(window.localStorage.getItem("skipwait:preferred-location")).toBe("Pune"));
    fireEvent.click(within(screen.getByRole("group", { name: "Try a search" })).getByRole("button", { name: "Stripe" }));
    expect(words().value).toBe("Stripe");
    expect(place().value).toBe("Pune");
  });

  it("sends locDefault=1 for the connection's country so a typed place still reaches its jobs (D-514, BUG-2671)", async () => {
    window.localStorage.setItem("skipwait:preferred-location", "United States");
    window.localStorage.setItem("skipwait:preferred-location-source", "network");
    searchState.value = "?q=Engineer%20in%20Bengaluru";
    const fetchMock = stubDirectory(ALL_OPEN, [], { search: {
      kind: "job-title", query: "Engineer in Bengaluru", companies: [], discovered: [], jobLink: null, catalogState: "ok",
      jobs: [{ id: 1, companySlug: "wipro", companyName: "Wipro", title: "Engineering Manager", locations: ["Bengaluru"], applyUrl: "https://wipro.com/careers/1", publishedAt: null, level: 5, referrerPresence: "none", locationMatch: true }],
      locationResult: { location: "Bengaluru", state: "matched" },
    } });
    renderWithQuery(<Explore />);
    await screen.findByRole("list", { name: "Matching jobs in Bengaluru" });
    expect(screen.queryByTestId("universal-search-no-location-jobs")).toBeNull();
    expect(paths(fetchMock).find(path => path.startsWith("/api/search"))).toBe("/api/search?q=Engineer+in+Bengaluru&loc=United+States&locationDetails=1&locDefault=1&typos=1");
    expect(words().value).toBe("Engineer in Bengaluru");
    expect(screen.getByText(/Saves “Engineer in Bengaluru” in United States\./)).toBeTruthy();
  });

  it("D-783: a role plus jobs shows the role's jobs and saves the kept words", async () => {
    searchState.value = "?q=engineer%20jobs";
    stubDirectory(ALL_OPEN, [], { search: {
      kind: "job-title", query: "engineer jobs", splitQuery: "engineer", companies: [], discovered: [], jobLink: null, catalogState: "ok",
      jobs: [{ id: 1, companySlug: "wipro", companyName: "Wipro", title: "Software Engineer", locations: ["Bengaluru"], applyUrl: "https://wipro.com/careers/1", publishedAt: null, level: 5, referrerPresence: "none" }],
    } });
    renderWithQuery(<Explore />);
    expect(await screen.findByText("Software Engineer")).toBeTruthy();
    expect(screen.getByText(/Saves “engineer”\./)).toBeTruthy();
    expect(screen.queryByText("No matching companies yet")).toBeNull();
  });

  it("D-777: a bare remote-jobs query shows the remote jobs and links See all jobs to /jobs?workMode=remote", async () => {
    searchState.value = "?q=remote%20jobs";
    const remoteJobs = Array.from({ length: 20 }, (_, index) => ({
      id: index + 1, companySlug: "wipro", companyName: "Wipro", title: `Backend Engineer ${index + 1}`,
      locations: ["Remote"], applyUrl: `https://wipro.com/careers/${index + 1}`, publishedAt: null, level: 5,
      referrerPresence: "none", locationMatch: true,
    }));
    stubDirectory(ALL_OPEN, [], { search: {
      kind: "job-title", query: "remote jobs", companies: [], discovered: [], jobLink: null, catalogState: "ok",
      jobs: remoteJobs, locationResult: { location: "remote", state: "matched" },
    } });
    renderWithQuery(<Explore />);
    expect(await screen.findByRole("list", { name: "Matching jobs in remote" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "See all jobs for “remote jobs”" }).getAttribute("href")).toBe("/jobs?workMode=remote");
  });

  it("D-811: a hybrid-jobs query shows the hybrid jobs and links See all jobs to /jobs?workMode=hybrid", async () => {
    searchState.value = "?q=hybrid%20jobs";
    const hybridJobs = Array.from({ length: 20 }, (_, index) => ({
      id: index + 1, companySlug: "wipro", companyName: "Wipro", title: `Backend Engineer ${index + 1}`,
      locations: ["Bengaluru"], applyUrl: `https://wipro.com/careers/${index + 1}`, publishedAt: null, level: 5,
      referrerPresence: "none",
    }));
    stubDirectory(ALL_OPEN, [], { search: {
      kind: "job-title", query: "hybrid jobs", companies: [], discovered: [], jobLink: null, catalogState: "ok",
      jobs: hybridJobs, splitWorkMode: "hybrid",
    } });
    renderWithQuery(<Explore />);
    expect(await screen.findByRole("list", { name: "Jobs" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "See all jobs for “hybrid jobs”" }).getAttribute("href")).toBe("/jobs?workMode=hybrid");
  });

  it("D-892: a career-stage answer shows its jobs and links See all jobs to /jobs?q=<words>&level=2", async () => {
    searchState.value = "?q=fresher%20engineer";
    const levelJobs = Array.from({ length: 20 }, (_, index) => ({
      id: index + 1, companySlug: "wipro", companyName: "Wipro", title: `Backend Engineer ${index + 1}`,
      locations: ["Bengaluru"], applyUrl: `https://wipro.com/careers/${index + 1}`, publishedAt: null, level: 2,
      referrerPresence: "none",
    }));
    stubDirectory(ALL_OPEN, [], { search: {
      kind: "job-title", query: "fresher engineer", companies: [], discovered: [], jobLink: null, catalogState: "ok",
      jobs: levelJobs, splitQuery: "engineer", splitLevel: 2,
    } });
    renderWithQuery(<Explore />);
    expect(await screen.findByRole("list", { name: "Jobs" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "See all jobs for “fresher engineer”" }).getAttribute("href")).toBe("/jobs?q=engineer&level=2");
  });

  it("D-768: a pasted company website shows the resolved company's directory row and its jobs", async () => {
    searchState.value = "?q=wipro.com";
    stubDirectory(ALL_OPEN, [], { search: {
      kind: "company-website", query: "wipro.com", companies: [{ slug: "wipro", name: "Wipro", initials: "W", industry: "Technology services", location: "Global", functions: ["Engineering", "Data", "Operations"], blurb: "Explore roles across technology, consulting, and business operations.", domains: ["wipro.com"], referrerPresence: "none" }], discovered: [], jobLink: null, catalogState: "ok",
      jobs: [{ id: 1, companySlug: "wipro", companyName: "Wipro", title: "Engineering Manager", locations: ["Bengaluru"], applyUrl: "https://wipro.com/careers/1", publishedAt: null, level: 5, referrerPresence: "none" }],
    } });
    renderWithQuery(<Explore />);
    await waitFor(() => expect(screen.getByTestId("goal-directory-summary").textContent).toMatch(/^1 company$/));
    expect(screen.getByTestId("goal-company-wipro")).toBeTruthy();
    expect(await screen.findByRole("heading", { name: "Jobs at Wipro" })).toBeTruthy();
  });

  it("SEARCH-careers-page-url (D-819): a pasted careers page URL shows the resolved company row, its jobs and a See all jobs link by company name", async () => {
    const careers = "https://wipro.com/careers";
    searchState.value = `?q=${encodeURIComponent(careers)}`;
    stubDirectory(ALL_OPEN, [], { search: {
      kind: "company-website", query: careers, companies: [{ slug: "wipro", name: "Wipro", initials: "W", industry: "Technology services", location: "Global", functions: ["Engineering", "Data", "Operations"], blurb: "Explore roles across technology, consulting, and business operations.", domains: ["wipro.com"], referrerPresence: "none" }],
      discovered: [], jobLink: null, catalogState: "ok",
      jobs: Array.from({ length: 20 }, (_, index) => ({ id: index + 1, companySlug: "wipro", companyName: "Wipro", title: `Wipro Role ${index + 1}`, locations: ["Bengaluru"], applyUrl: `https://wipro.com/careers/${index + 1}`, publishedAt: null, level: 5, referrerPresence: "none" })),
    } });
    renderWithQuery(<Explore />);
    await waitFor(() => expect(screen.getByTestId("goal-directory-summary").textContent).toMatch(/^1 company$/));
    expect(screen.getByTestId("goal-company-wipro")).toBeTruthy();
    expect(await screen.findByRole("heading", { name: "Jobs at Wipro" })).toBeTruthy();
    const seeAll = screen.getByRole("link", { name: "See all jobs for “Wipro”" });
    expect(seeAll.getAttribute("href")).toBe("/jobs?q=Wipro");
    expect(seeAll.getAttribute("href")).not.toContain("wipro.com");
  });

  // SEARCH-board-job-link (D-763): a pasted Greenhouse job link answers with its catalog job, and a link
  // with no open catalog job carries itself to /ask?jobUrl= instead of asking the seeker to paste it again.
  it("answers a pasted Greenhouse job link with its catalog job card and no paste-a-link line", async () => {
    const link = "https://boards.greenhouse.io/stripe/jobs/8467511";
    searchState.value = `?q=${encodeURIComponent(link)}`;
    stubDirectory(ALL_OPEN, [], { search: {
      kind: "job-link", query: link, companies: [], discovered: [], jobLink: null, catalogState: "ok",
      jobs: [{ id: 491182, companySlug: "stripe", companyName: "Stripe", title: "Head of Specialist Solutions Architecture", locations: ["Bengaluru"], applyUrl: "https://stripe.com/jobs/search?gh_jid=8467511", publishedAt: null, level: 5, referrerPresence: "none" }],
    } });
    renderWithQuery(<Explore />);
    const results = await screen.findByTestId("universal-search-results");
    expect(within(results).getByRole("link", { name: /Head of Specialist Solutions Architecture/ }).getAttribute("href")).toBe("https://stripe.com/jobs/search?gh_jid=8467511");
    expect(screen.queryByTestId("company-search-no-match")).toBeNull();
    expect(screen.queryByText(/Paste a https?:\/\//)).toBeNull();
  });

  it.each([
    { source: "catalog", action: "Enter", length: 200 },
    { source: "preview", action: "click", length: 201 },
    { source: "catalog", action: "click", length: 300 },
    { source: "preview", action: "Enter", length: 2048 },
  ])("$action keeps the role and full $length-character pasted $source posting ahead of company suggestions", async ({ action, source, length }) => {
    const user = userEvent.setup();
    const link = "https://careers.tcs.com/jobs/701?team=design%20systems&ref=a%2Bb&source=".padEnd(length, "x");
    const title = "Product Designer";
    const posting = { companySlug: "tcs", companyName: "TCS" };
    const { openToReferrals: _open, ...suggestion } = company("tcs");
    const fetchMock = stubDirectory(ALL_OPEN, [], { search: {
      kind: "job-link", query: link, companies: [{ ...suggestion, referrerPresence: "present" }], discovered: [], catalogState: "ok",
      jobs: source === "catalog" ? [{ ...posting, id: 701, title, locations: ["Bengaluru"], applyUrl: link, publishedAt: null, level: 5, referrerPresence: "present" }] : [],
      jobLink: source === "preview" ? { ...posting, url: link, roleTitle: title, employerConfidence: "direct-domain", status: "fresh" } : null,
    } });
    renderWithQuery(<Explore />);
    const box = words();
    await user.click(box);
    await user.paste(link);
    expect(box.value).toBe(link);
    await screen.findByRole("option", { name: "TCS" });
    const searches = paths(fetchMock).filter(path => path.startsWith("/api/search?"));
    expect(searches.map(path => new URL(path, "https://skipwait.me").searchParams.get("q"))).toEqual([link]);
    const result = within(screen.getByTestId("universal-search-results"));
    expect(result.getByRole("link", { name: /Product Designer/ }).getAttribute("href")).toBe(link);
    if (action === "Enter") await user.keyboard("{Enter}");
    else await user.click(screen.getByRole("button", { name: "Search" }));
    expect(go).toHaveBeenCalledWith("/explore?company=tcs", { state: { exploreDrawer: true } });
    expect(go).not.toHaveBeenCalledWith("/explore/tcs");
    const drawer = within(await screen.findByTestId("goal-drawer"));
    expect(await drawer.findByText("TCS · Product Designer")).toBeTruthy();
    const field = drawer.getByLabelText<HTMLInputElement>(/Job link/);
    expect(field.value).toBe(link);
    fireEvent.change(field, { target: { value: "https://careers.tcs.com/jobs/702" } });
    expect(drawer.queryByText("TCS · Product Designer")).toBeNull();
    // The same action must work on the mounted composer, not just during lazy loading.
    fireEvent.keyDown(box, { key: "Enter" });
    expect(drawer.getByText("TCS · Product Designer")).toBeTruthy();
    expect(field.value).toBe(link);
  });

  it.each(["click", "Enter"])("%s carries an unmatched job link to the same /ask?jobUrl= destination as the fallback link", async action => {
    const link = "https://boards.greenhouse.io/stripe/jobs/777?source=profile&ref=a%2Bb";
    searchState.value = `?q=${encodeURIComponent(link)}`;
    stubDirectory(ALL_OPEN, [], { search: { kind: "job-link", query: link, companies: [], discovered: [], jobLink: null, jobs: [], catalogState: "ok" } });
    renderWithQuery(<Explore />);
    const empty = await screen.findByTestId("company-search-no-match");
    const primary = within(empty).getByRole("link", { name: "Request a referral with this job link" });
    expect(primary.getAttribute("href")).toBe(`/ask?jobUrl=${encodeURIComponent(link)}`);
    // EXPLORE-no-match-links-target (D-2202): the job-link no-match primary link carries the phone 44px hit expansion.
    expect(primary.className.split(/\s+/)).toContain("g-hit");
    expect(within(empty).queryByText(/Paste a https?:\/\//)).toBeNull();
    if (action === "Enter") fireEvent.keyDown(words(), { key: "Enter" });
    else fireEvent.click(screen.getByRole("button", { name: "Search" }));
    expect(go).toHaveBeenCalledWith(`/ask?jobUrl=${encodeURIComponent(link)}`);
    expect(go).toHaveBeenCalledTimes(1);
  });

  it("shows no place field when the universal search is off: there is nothing to rank there", async () => {
    flags.typeahead = false;
    stubDirectory();
    renderWithQuery(<Explore />);
    await screen.findByTestId("goal-directory-summary");
    const bar = screen.getByTestId("search-dual-bar");
    expect(within(bar).getByRole("searchbox", { name: "Job title, company or job link" })).toBeTruthy();
    expect(within(bar).queryByRole("combobox")).toBeNull();
    expect(screen.queryByRole("combobox", { name: "Your location" })).toBeNull();
    // The Try: presets still fill the words.
    fireEvent.click(within(screen.getByRole("group", { name: "Try a search" })).getByRole("button", { name: "Stripe" }));
    expect((screen.getByRole("searchbox", { name: "Job title, company or job link" }) as HTMLInputElement).value).toBe("Stripe");
  });
});

// EXPLORE-results-change-search (D-14000): after an /explore search the field sits below every result, so the
// results offer a 44 px "Change search" control that scrolls the existing search card into view and focuses its input.
describe("change search from the top of the results (EXPLORE-results-change-search, D-14000)", () => {
  beforeEach(() => { flags.typeahead = true; });
  afterEach(() => {
    flags.typeahead = false;
    window.localStorage.removeItem("skipwait:preferred-location");
    window.localStorage.removeItem("skipwait:preferred-location-source");
    delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView;
  });
  const words = () => screen.getByRole("combobox", { name: "Job title, company or job link" }) as HTMLInputElement;

  it("a ready job-title answer offers Change search at the top, and activating it focuses the search input without changing the query", async () => {
    const scrollIntoView = vi.fn();
    Object.defineProperty(Element.prototype, "scrollIntoView", { configurable: true, writable: true, value: scrollIntoView });
    searchState.value = "?q=product+designer";
    stubDirectory(ALL_OPEN, [], { search: {
      kind: "job-title", query: "product designer", companies: [], discovered: [], jobLink: null, catalogState: "ok",
      jobs: [{ id: 1, companySlug: "wipro", companyName: "Wipro", title: "Product Designer", locations: ["Bengaluru"], applyUrl: "https://wipro.com/careers/1", publishedAt: null, level: 5, referrerPresence: "present" }],
    } });
    renderWithQuery(<Explore />);
    const results = await screen.findByTestId("universal-search-results");
    const change = within(results).getByRole("button", { name: "Change search" });
    expect(change.getAttribute("type")).toBe("button");
    expect(change.className.split(/\s+/).some(name => name === "g-hit" || name === "min-h-11")).toBe(true);
    const heading = within(results).getByRole("heading", { name: "Product Designer" });
    expect(change.compareDocumentPosition(heading) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(document.activeElement).not.toBe(words());
    fireEvent.click(change);
    expect(scrollIntoView).toHaveBeenCalledTimes(1);
    expect((scrollIntoView.mock.contexts.at(-1) as Element).contains(words())).toBe(true);
    expect(document.activeElement).toBe(words());
    expect(words().value).toBe("product designer");
    expect(go).not.toHaveBeenCalled();
  });
});

// EXPLORE-location-url (D-602): a shared /explore search link carries the chosen place as `location`
// so the recipient opens the same city, and the URL stays in step as the seeker changes or clears it.
describe("location in the /explore URL (EXPLORE-location-url, D-602)", () => {
  beforeEach(() => {
    flags.typeahead = true;
    window.localStorage.removeItem("skipwait:preferred-location");
    window.localStorage.removeItem("skipwait:preferred-location-source");
    window.history.replaceState(null, "", "/explore");
  });
  afterEach(() => {
    flags.typeahead = false;
    searchState.value = "";
    window.localStorage.removeItem("skipwait:preferred-location");
    window.localStorage.removeItem("skipwait:preferred-location-source");
    window.history.replaceState(null, "", "/");
  });
  const place = () => screen.getByRole("combobox", { name: "Your location" }) as HTMLInputElement;

  it("exploreSearchHref carries q and location and keeps other params and the hash", () => {
    expect(exploreSearchHref("https://skipwait.me/explore?company=wipro#top", "Engineer", "Bengaluru")).toBe("/explore?company=wipro&q=Engineer&location=Bengaluru#top");
    expect(exploreSearchHref("https://skipwait.me/explore?q=Engineer&location=Bengaluru", "Engineer", "")).toBe("/explore?q=Engineer");
    expect(exploreSearchHref("https://skipwait.me/explore?q=Engineer", "", "Remote")).toBe("/explore?location=Remote");
  });

  it("a shared /explore location overrides the saved city, ranks its jobs first and carries through to /jobs", async () => {
    window.localStorage.setItem("skipwait:preferred-location", "Mumbai");
    window.localStorage.setItem("skipwait:preferred-location-source", "typed");
    searchState.value = "?q=Engineer&location=Bengaluru";
    window.history.replaceState(null, "", "/explore?q=Engineer&location=Bengaluru");
    const job = { companySlug: "wipro", companyName: "Wipro", publishedAt: null, level: 5, referrerPresence: "none" };
    stubDirectory(ALL_OPEN, [], { search: {
      kind: "job-title", query: "Engineer", companies: [], discovered: [], jobLink: null, catalogState: "ok",
      locationResult: { location: "Bengaluru", state: "matched" },
      jobs: [
        { ...job, id: 1, title: "Cloud Engineer", locations: ["Pune"], applyUrl: "https://wipro.com/careers/1", locationMatch: false },
        { ...job, id: 2, title: "Software Engineer", locations: ["Bengaluru"], applyUrl: "https://wipro.com/careers/2", locationMatch: true },
      ],
    } });
    renderWithQuery(<Explore />);
    await screen.findByTestId("goal-directory-summary");
    expect((screen.getByRole("combobox", { name: "Job title, company or job link" }) as HTMLInputElement).value).toBe("Engineer");
    expect(place().value).toBe("Bengaluru");
    expect(window.localStorage.getItem("skipwait:preferred-location")).toBe("Bengaluru");
    expect(new URLSearchParams(window.location.search).get("location")).toBe("Bengaluru");
    const local = await screen.findByText("Software Engineer");
    expect(local.compareDocumentPosition(screen.getByText("Cloud Engineer")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.queryByTestId("universal-search-no-location-jobs")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Search" }));
    expect(go).toHaveBeenCalledWith("/jobs?q=Engineer&loc=Bengaluru");
    expect(go).toHaveBeenCalledTimes(1);
  });

  it("typing, picking a Try: chip and clearing the location keep the URL in step", async () => {
    window.history.replaceState(null, "", "/explore?company=wipro");
    stubDirectory();
    renderWithQuery(<Explore />);
    await screen.findByTestId("goal-directory-summary");
    fireEvent.change(place(), { target: { value: "Pune" } });
    expect(new URLSearchParams(window.location.search).get("location")).toBe("Pune");
    expect(new URLSearchParams(window.location.search).get("company")).toBe("wipro");
    fireEvent.click(screen.getByRole("button", { name: "Clear your location" }));
    expect(new URLSearchParams(window.location.search).get("location")).toBeNull();
    fireEvent.click(within(screen.getByRole("group", { name: "Try a search" })).getByRole("button", { name: "Engineer in Bengaluru" }));
    expect(new URLSearchParams(window.location.search).get("q")).toBe("Engineer");
    expect(new URLSearchParams(window.location.search).get("location")).toBe("Bengaluru");
  });
});

// D-802 and SPEC-first-ask A: a prefix suggestion is not a company selection. Only an
// explicit choice of a company or a role should take the seeker away from the jobs.
describe("job-title answer commit (SEARCH-job-title-word-company, D-802)", () => {
  const salesloft = {
    slug: "salesloft", name: "Salesloft", initials: "SL", industry: "Software", location: "Remote",
    functions: ["Sales"], blurb: "A company.", domains: ["salesloft.com"], referrerPresence: "none" as const,
  };
  const salesJob = {
    id: 701, companySlug: "tcs", companyName: "TCS", title: "Account Executive, Sales", locations: ["Bengaluru"],
    applyUrl: "https://careers.tcs.com/jobs/sales-701", publishedAt: null, level: 5, referrerPresence: "none" as const,
  };
  const salesAnswer = { kind: "job-title", query: "sales", companies: [salesloft], discovered: [], jobLink: null, jobs: [salesJob], catalogState: "ok" };
  beforeEach(() => { flags.typeahead = true; });
  afterEach(() => {
    flags.typeahead = false;
    searchState.value = "";
    window.history.replaceState(null, "", "/");
  });
  const typeSales = async () => {
    stubDirectory(ALL_OPEN, [], { search: salesAnswer });
    renderWithQuery(<Explore />);
    const box = screen.getByRole("combobox", { name: "Job title, company or job link" });
    fireEvent.change(box, { target: { value: "sales" } });
    await screen.findByRole("option", { name: "Salesloft" });
    return box;
  };

  it.each(["Enter", "Search"])("%s carries a job-title answer to the roles, not to the first hit's company", async action => {
    const box = await typeSales();
    if (action === "Enter") fireEvent.keyDown(box, { key: "Enter" });
    else fireEvent.click(screen.getByRole("button", { name: "Search" }));
    expect(go).toHaveBeenCalledWith("/jobs?q=sales");
    expect(go).toHaveBeenCalledTimes(1);
    expect(go).not.toHaveBeenCalledWith("/explore?company=tcs", { state: { exploreDrawer: true } });
    expect(go).not.toHaveBeenCalledWith("/explore/salesloft");
    expect(screen.queryByTestId("goal-drawer")).toBeNull();
  });

  it("requesting a referral from a title result opens that role with its posting link", async () => {
    await typeSales();
    fireEvent.click(screen.getByRole("button", { name: `Ask for a referral for ${salesJob.title} at TCS` }));
    expect(go).toHaveBeenCalledWith("/explore?company=tcs", { state: { exploreDrawer: true } });
    expect(go).toHaveBeenCalledTimes(1);
    const drawer = within(await screen.findByTestId("goal-drawer"));
    expect(await drawer.findByText(`TCS · ${salesJob.title}`)).toBeTruthy();
    expect(drawer.getByLabelText<HTMLInputElement>(/Job link/).value).toBe(salesJob.applyUrl);
  });

  it("Enter honors a highlighted company instead of running the title search", async () => {
    const box = await typeSales();
    fireEvent.keyDown(box, { key: "ArrowDown" });
    expect(box.getAttribute("aria-activedescendant")).toBe(screen.getByRole("option", { name: "Salesloft" }).id);
    fireEvent.keyDown(box, { key: "Enter" });
    expect(go).toHaveBeenCalledWith("/explore/salesloft");
    expect(go).toHaveBeenCalledTimes(1);
  });

  it("Search opens the exact company, never a different company's job", async () => {
    stubDirectory(ALL_OPEN, [], { search: { ...salesAnswer, kind: "company-name", query: "Salesloft" } });
    renderWithQuery(<Explore />);
    fireEvent.change(screen.getByRole("combobox", { name: "Job title, company or job link" }), { target: { value: "Salesloft" } });
    await screen.findByRole("option", { name: "Salesloft" });
    fireEvent.click(screen.getByRole("button", { name: "Search" }));
    expect(go).toHaveBeenCalledWith("/explore?company=salesloft", { state: { exploreDrawer: true } });
    expect(go).toHaveBeenCalledTimes(1);
  });

  it("an exact Salesloft company answer still opens /explore/salesloft on Enter", async () => {
    stubDirectory(ALL_OPEN, [], { search: { ...salesAnswer, kind: "company-name", query: "Salesloft", jobs: [] } });
    renderWithQuery(<Explore />);
    const box = screen.getByRole("combobox", { name: "Job title, company or job link" });
    fireEvent.change(box, { target: { value: "Salesloft" } });
    await screen.findByRole("option", { name: "Salesloft" });
    fireEvent.keyDown(box, { key: "Enter" });
    expect(go).toHaveBeenCalledWith("/explore/salesloft");
  });
});

// PERF-explore-company-logos (D-1220, #4992): a discovered company's logo is served from our own
// origin (/company-logo/...), never hotlinked from commons.wikimedia.org; with no logo the row keeps
// the company initial.
describe("discovered company logo (PERF-explore-company-logos)", () => {
  beforeEach(() => { flags.typeahead = true; });
  afterEach(() => { flags.typeahead = false; });
  const answer = (discovered: unknown[]) => ({ kind: "company-name", query: "google", companies: [], discovered, jobLink: null, jobs: [], catalogState: "ok" });
  const typeGoogle = async (discovered: unknown[]) => {
    const fetchMock = stubDirectory(ALL_OPEN, [], { search: answer(discovered) });
    renderWithQuery(<Explore />);
    await screen.findByTestId("goal-directory-summary");
    fireEvent.change(screen.getByRole("combobox", { name: "Job title, company or job link" }), { target: { value: "google" } });
    const option = await screen.findByTestId("company-discovery-option");
    return { fetchMock, option };
  };

  it("renders the same-origin logo path and makes no third-party request", async () => {
    const { fetchMock, option } = await typeGoogle([{ name: "Google", domain: "google.com", logoUrl: "/company-logo/Google_2015_logo.svg", source: "wikidata" }]);
    const img = option.querySelector("img");
    expect(img?.getAttribute("src")).toBe("/company-logo/Google_2015_logo.svg");
    expect(option.innerHTML).not.toContain("commons.wikimedia.org");
    expect(paths(fetchMock).some(path => /^https?:\/\//.test(path))).toBe(false);
  });

  it("shows the company initial when no logo is served", async () => {
    const { option } = await typeGoogle([{ name: "Google", domain: "google.com", source: "wikidata" }]);
    expect(within(option).getByTestId("company-discovery-initial")).toBeTruthy();
    expect(option.querySelector("img")).toBeNull();
  });
});

// PERF-explore-one-search (D-1232, #4999): one query on /explore sends one search and one directory read.
describe("PERF-explore-one-search: one query, one search, one directory read", () => {
  const holder = globalThis as unknown as { __swExplore?: unknown };
  beforeEach(() => {
    flags.typeahead = true;
    searchState.value = "";
    window.localStorage.removeItem("skipwait:preferred-location");
    window.localStorage.removeItem("skipwait:preferred-location-source");
    delete holder.__swExplore;
  });
  afterEach(() => {
    flags.typeahead = false;
    searchState.value = "";
    window.localStorage.removeItem("skipwait:preferred-location");
    window.localStorage.removeItem("skipwait:preferred-location-source");
    delete holder.__swExplore;
  });

  it("waits for the default location lookup before the first search, so one query sends one /api/search", async () => {
    searchState.value = "?q=wipro";
    const fetchMock = stubDirectory(ALL_OPEN, [], {
      locationDefault: { place: { label: "India", countryCode: "IN" } },
      locationDelayMs: 400,
      search: { kind: "job-title", query: "wipro", companies: [], discovered: [], jobLink: null, jobs: [], catalogState: "ok" },
    });
    renderWithQuery(<Explore />);
    await screen.findByTestId("goal-directory-summary");
    await waitFor(() => expect(paths(fetchMock).filter(path => path.startsWith("/api/search?"))).toHaveLength(1));
    await new Promise(resolve => setTimeout(resolve, 300));
    expect(paths(fetchMock).filter(path => path.startsWith("/api/search?"))).toEqual([
      "/api/search?q=wipro&loc=India&locationDetails=1&locDefault=1&typos=1",
    ]);
  });

  it("shares one directory read between the page and a second caller", async () => {
    const fetchMock = stubDirectory();
    await Promise.all([fetchCompanyDirectory(), fetchCompanyDirectory()]);
    expect(paths(fetchMock).filter(path => path === "/api/companies")).toEqual(["/api/companies"]);
  });

  it("serves the early prefetched /api/companies answer to every caller without a second request", async () => {
    const fetchMock = stubDirectory();
    holder.__swExplore = { at: Date.now(), companies: Promise.resolve(json(200, ALL_OPEN)) };
    const [first, second] = await Promise.all([fetchCompanyDirectory(), fetchCompanyDirectory()]);
    expect(first.companies.map(item => item.slug)).toEqual(ALL_OPEN.companies.map(item => item.slug));
    expect(second.companies).toEqual(first.companies);
    expect(paths(fetchMock).filter(path => path === "/api/companies")).toEqual([]);
  });
});

// PERF-explore-warm-budget (#6645): with no function chip active, `queryMatches` asks the question `shown`
// already answered, so the directory is filtered and sorted once for a query, not twice. This measures the
// passes instead of trusting the comment: a chip keeps its own pass, so only the no-chip case is pinned.
describe("PERF-explore-warm-budget: one directory pass for a query with no chip", () => {
  it("filters once per query with no chip, and once more when a chip narrows the directory", async () => {
    stubDirectory();
    renderWithQuery(<Explore />);
    await screen.findByTestId("goal-directory-summary");
    const search = screen.getByRole("searchbox", { name: "Job title, company or job link" });

    const beforeNoChip = filterCalls.count;
    fireEvent.change(search, { target: { value: "tcs" } });
    expect(screen.getByTestId("goal-directory-summary").textContent).toMatch(/^1 company$/);
    const noChip = filterCalls.count - beforeNoChip;

    fireEvent.change(search, { target: { value: "" } });
    const beforeChip = filterCalls.count;
    fireEvent.click(screen.getByRole("button", { name: "Product", pressed: false }));
    fireEvent.change(search, { target: { value: "tcs" } });
    const withChip = filterCalls.count - beforeChip;

    // Measured both ways on 28 Dec: without the reuse this is 2 (shown's pass plus queryMatches' own),
    // and with it 1. The chip count is left as an inequality because a chip click re-renders more than
    // once; the number that pins the change is the no-chip pass count.
    expect(noChip).toBe(1);
    expect(withChip).toBeGreaterThan(noChip);
  });
});

// CONSENT-first-step-band (D-10002): on a first-visit phone the pinned card covers the Search commit at
// 320x640 and 360x640; the first step collapses its top spacing by the published band so the commit clears
// the card on first load, and pays the band as its scroll margin and bottom padding when brought into view.
describe("the /explore first step reserves the consent band", () => {
  it("collapses the top spacing by the band and gives the first step the band's scroll margin and padding", async () => {
    stubDirectory();
    renderWithQuery(<Explore />);
    await screen.findByTestId("goal-directory-summary");
    const screenRoot = document.querySelector('[data-skipwait-screen="find-a-referral"]');
    expect(screenRoot?.className).toContain("max-gdesk:pt-[max(0px,calc(1.5rem-var(--sw-consent-height,0px)))]");
    const bar = screen.getByTestId("search-dual-bar");
    const step = bar.closest('section[aria-labelledby="goal-next-step-heading"]');
    expect(step).toBeTruthy();
    const reservation = step?.parentElement;
    expect(reservation?.className).toContain("max-gdesk:mt-[max(0px,calc(1.25rem-var(--sw-consent-height,0px)))]");
    expect(reservation?.className).toContain("max-gdesk:scroll-mb-[calc(0.75rem+var(--sw-consent-height,0px))]");
    expect(reservation?.className).toContain("max-gdesk:pb-[var(--sw-consent-height,0px)]");
    const commit = within(bar).getByRole("button", { name: "Search" });
    expect(commit.className).toContain("max-gdesk:scroll-mb-[calc(0.75rem+var(--sw-consent-height,0px))]");
  });
});
