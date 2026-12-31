// @vitest-environment jsdom
// EXPLORE-company-drawer-back (D-19000): an in-page drawer open on the company page adds one
// history entry, so Back closes the drawer once and keeps the company page; Close, Escape and
// "another" clear open/post in place without popping twice or reopening the drawer on the next
// Back; a direct ?open=1 link is dismissed in place; Forward reopens the entry the address names.
import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CompanyDirectoryResponse, PublicCompany } from "@shared/companies";
import { LAUNCH_COMPANY_SEED } from "@shared/companyDirectorySeed";
import type { PublicOpportunityPost } from "@shared/companyOpportunities";
import ExploreCompany from "./ExploreCompany";

vi.mock("@shared/companySeo", async importOriginal => ({
  ...await importOriginal<typeof import("@shared/companySeo")>(),
  COMPANY_SEO_ENABLED: false,
}));

vi.mock("wouter", async () => {
  const React = await import("react");
  const listeners = new Set<() => void>();
  const emit = () => { listeners.forEach(listener => listener()); };
  const navigate = (to: string, options?: { replace?: boolean; state?: unknown }) => {
    if (options?.replace) window.history.replaceState(options.state ?? null, "", to);
    else window.history.pushState(options?.state ?? null, "", to);
    emit();
  };
  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    window.addEventListener("popstate", listener);
    return () => { listeners.delete(listener); window.removeEventListener("popstate", listener); };
  };
  return {
    Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
    useLocation: () => [window.location.pathname, navigate],
    useSearch: () => React.useSyncExternalStore(subscribe, () => window.location.search, () => ""),
    useRoute: () => [true, { slug: "wipro" }],
  };
});

vi.mock("@/_core/auth", () => ({
  useAuth: () => ({ isLoaded: true, isSignedIn: true, userId: "user-7", getToken: async () => "test-token" }),
  useUser: () => ({ user: { fullName: "Ada Byron", primaryEmailAddress: { emailAddress: "ada@example.com" }, emailAddresses: [] } }),
  SignInButton: ({ children }: { children?: React.ReactNode }) => <>{children}</>,
}));
vi.mock("@/hooks/useReferrerAccess", () => ({ useReferrerAccess: () => ({ status: "unverified" }) }));

const json = (status: number, body: unknown) => ({ ok: status >= 200 && status < 300, status, url: "", json: async () => body });
const company = (): PublicCompany => {
  const seed = LAUNCH_COMPANY_SEED.find(item => item.slug === "wipro");
  if (!seed) throw new Error("unknown seed wipro");
  return { slug: seed.slug, name: seed.name, initials: seed.initials, industry: seed.industry, location: seed.location, functions: [...seed.functions], blurb: seed.blurb, domains: [...seed.domains], openToReferrals: true };
};
const DIRECTORY: CompanyDirectoryResponse = { companies: [company()], openCount: 1 };
const setup = { goal: "Actively looking", roles: [], level: "", links: [], city: "", countries: "", remote: true, visa: "No sponsorship needed", resume: { id: 77, fileName: "ada-resume.pdf" } };
const post88: PublicOpportunityPost = {
  id: 88,
  companyDomain: "wipro.com",
  kind: "hiring_now",
  roleTitle: "Frontend Lead",
  targetRoleUrl: "https://careers.wipro.com/jobs/lead",
  location: "Remote",
  compensation: null,
  walkInAt: null,
  walkInEndsAt: null,
  postedAt: "2026-10-20T00:00:00.000Z",
  expiresAt: "2026-11-20T00:00:00.000Z",
  poster: { kind: "anonymous" },
};

function stub(options: { opportunities?: PublicOpportunityPost[] } = {}) {
  const fetchMock = vi.fn(async (input: string, init?: RequestInit) => {
    const path = String(input);
    const method = init?.method ?? "GET";
    if (path === "/api/companies") return json(200, DIRECTORY);
    if (path.endsWith("/opportunities")) return json(200, { opportunities: options.opportunities ?? [] });
    if (path.startsWith("/api/companies/wipro/jobs")) return json(200, { jobs: [], nextCursor: null, facets: { locations: {}, levels: {}, functions: {} }, source: null, syncedAt: null, completeness: "unavailable" });
    if (path.startsWith("/api/companies/")) return json(200, { company: DIRECTORY.companies[0] });
    if (path.startsWith("/api/company-referrals/quote")) return json(200, { cost: 1, totalAvailable: 3, shortfall: 0 });
    if (path === "/api/work-items") return json(200, { items: [] });
    if (path.startsWith("/api/ask-drafts")) {
      if (method === "PUT") return json(200, { draft: { ...(JSON.parse(String(init?.body)) as object), updatedAt: "x" } });
      return json(200, { draft: null });
    }
    if (path === "/api/profile/setup") return json(200, setup);
    if (path.startsWith("/api/credits/summary")) return json(200, { summary: { totalAvailable: 4 } });
    if (path.startsWith("/api/company-bonuses")) return json(200, { bonuses: [] });
    if (path === "/api/company-demand") return json(200, { companies: [] });
    if (path.startsWith("/api/company-response-time")) return json(503, { error: "unavailable" });
    return json(404, { error: "not found" });
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

const renderDoor = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><ExploreCompany /></QueryClientProvider>);
const search = () => new URLSearchParams(window.location.search);
const openParam = () => search().get("open");
const heroAsk = () => screen.getByRole("button", { name: /^Ask for a referral$/ });

beforeEach(() => {
  sessionStorage.clear();
  window.localStorage.clear();
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: true, media: query, addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {}, onchange: null, dispatchEvent: () => false }));
  // A previous page and the company page: every test starts from the same two-entry history.
  window.history.pushState(null, "", "/");
  window.history.pushState(null, "", "/explore/wipro");
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); window.history.replaceState(null, "", "/"); });

describe("EXPLORE-company-drawer-back (D-19000): Back closes the company-page ask drawer once", () => {
  it("opens one history entry from the company page and Back closes the drawer, keeping the page and focus; Forward reopens it", async () => {
    stub();
    renderDoor();
    const opener = await screen.findByRole("button", { name: /^Ask for a referral$/ });
    const before = window.history.length;
    opener.focus();
    fireEvent.click(opener);
    await screen.findByTestId("goal-drawer");
    // ASK-assertion-method (31 Dec 2026): the harness focused the opener, so the focus-restore assertion after Back
    // would pass on that focus alone. The drawer has to take focus for the return to be the app's doing.
    await waitFor(() => expect(document.activeElement).not.toBe(opener));
    expect(openParam()).toBe("1");
    expect(window.history.length).toBe(before + 1);
    expect(window.location.pathname).toBe("/explore/wipro");

    act(() => { window.history.back(); });
    await waitFor(() => expect(openParam()).toBeNull());
    await waitFor(() => expect(screen.queryByTestId("goal-drawer")).toBeNull());
    expect(window.location.pathname).toBe("/explore/wipro");
    expect(screen.getByRole("heading", { name: "Get referred at Wipro." })).toBeTruthy();
    await waitFor(() => expect(document.activeElement).toBe(opener));

    // Forward reopens the entry the address names.
    await new Promise(resolve => setTimeout(resolve, 260));
    act(() => { window.history.forward(); });
    const reopened = await screen.findByTestId("goal-drawer");
    expect(openParam()).toBe("1");
    expect(within(reopened).getByRole("heading", { name: "Request a referral" })).toBeTruthy();

    // Back closes it again; a second Back follows normal history.
    act(() => { window.history.back(); });
    await waitFor(() => expect(screen.queryByTestId("goal-drawer")).toBeNull());
    expect(window.location.pathname).toBe("/explore/wipro");
    act(() => { window.history.back(); });
    await waitFor(() => expect(window.location.pathname).toBe("/"));
    expect(screen.queryByTestId("goal-drawer")).toBeNull();
  });

  it("Close clears open in place, keeps repeated cycles bounded and the next Back leaves the company page", async () => {
    stub();
    renderDoor();
    await screen.findByRole("button", { name: /^Ask for a referral$/ });
    const base = window.history.length;
    for (let cycle = 0; cycle < 3; cycle += 1) {
      fireEvent.click(heroAsk());
      const drawer = await screen.findByTestId("goal-drawer");
      expect(openParam()).toBe("1");
      expect(window.history.length).toBe(base + 1);
      fireEvent.click(within(drawer).getByRole("button", { name: "Close" }));
      await waitFor(() => expect(openParam()).toBeNull());
      await waitFor(() => expect(screen.queryByTestId("goal-drawer")).toBeNull());
      expect(window.history.length).toBe(base + 1);
      expect(window.history.state?.companyAskDrawer).toBe(true);
    }
    act(() => { window.history.back(); });
    await waitFor(() => expect(window.location.pathname).toBe("/explore/wipro"));
    expect(screen.queryByTestId("goal-drawer")).toBeNull();
    act(() => { window.history.back(); });
    await waitFor(() => expect(window.location.pathname).toBe("/"));
    expect(screen.queryByTestId("goal-drawer")).toBeNull();
  });

  it("Escape closes the drawer and the next Back does not reopen it", async () => {
    stub();
    renderDoor();
    fireEvent.click(await screen.findByRole("button", { name: /^Ask for a referral$/ }));
    await screen.findByTestId("goal-drawer");
    fireEvent.keyDown(document, { key: "Escape" });
    await waitFor(() => expect(screen.queryByTestId("goal-drawer")).toBeNull());
    expect(openParam()).toBeNull();
    act(() => { window.history.back(); });
    await waitFor(() => expect(window.location.pathname).toBe("/explore/wipro"));
    expect(screen.queryByTestId("goal-drawer")).toBeNull();
    act(() => { window.history.back(); });
    await waitFor(() => expect(window.location.pathname).toBe("/"));
    expect(screen.queryByTestId("goal-drawer")).toBeNull();
  });

  it("dismisses a direct ?open=1 link in place, never calling Back on unknown history", async () => {
    window.history.pushState(null, "", "/explore/wipro?from=one");
    window.history.pushState(null, "", "/explore/wipro?from=search&open=1");
    stub();
    renderDoor();
    const drawer = await screen.findByTestId("goal-drawer");
    const before = window.history.length;
    fireEvent.click(within(drawer).getByRole("button", { name: "Close" }));
    await waitFor(() => expect(openParam()).toBeNull());
    await waitFor(() => expect(screen.queryByTestId("goal-drawer")).toBeNull());
    expect(search().get("from")).toBe("search");
    expect(window.history.length).toBe(before);
    act(() => { window.history.back(); });
    await waitFor(() => expect(search().get("from")).toBe("one"));
    expect(screen.queryByTestId("goal-drawer")).toBeNull();
  });

  it("keeps the post id on the pushed entry and Back closes it on the same company page", async () => {
    stub({ opportunities: [post88] });
    renderDoor();
    const row = (await screen.findByText("Frontend Lead")).closest("li");
    if (!row) throw new Error("post row missing");
    const before = window.history.length;
    // ASK-assertion-method (31 Dec 2026): the trigger this test clicks has to be named, so the assertion below can say
    // focus left it. The sweep's patch used an `opener` that exists only in the sibling test above, and a
    // ReferenceError thrown inside waitFor is retried until the timeout - which reads exactly like a focus assertion
    // that never becomes true. The drawer does move focus in; this proves it with a variable in scope.
    const opener = within(row).getByRole("button", { name: /Ask for a referral/ });
    fireEvent.click(opener);
    await screen.findByTestId("goal-drawer");
    await waitFor(() => expect(document.activeElement).not.toBe(opener));
    expect(openParam()).toBe("1");
    expect(search().get("post")).toBe("88");
    expect(window.history.length).toBe(before + 1);
    act(() => { window.history.back(); });
    await waitFor(() => expect(screen.queryByTestId("goal-drawer")).toBeNull());
    expect(window.location.pathname).toBe("/explore/wipro");
    expect(window.location.search).toBe("");
  });
});
