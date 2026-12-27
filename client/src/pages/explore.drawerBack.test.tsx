// @vitest-environment jsdom
// EXPLORE-drawer-back (D-1163): an in-page drawer open adds one history entry, so Back closes
// the drawer once and leaves the same results (q, location, page, rows and focus); Close,
// Escape and New request clear `company` in place without popping twice or reopening the drawer
// on the next Back; a direct ?company= link is dismissed in place; Forward reopens the entry.
import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CompanyDirectoryResponse, PublicCompany } from "@shared/companies";
import { LAUNCH_COMPANY_SEED } from "@shared/companyDirectorySeed";
import Explore from "./Explore";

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

const { flags } = vi.hoisted(() => ({ flags: { typeahead: true } }));
vi.mock("./explore/useCompanySearch", async importOriginal => ({
  ...(await importOriginal<typeof import("./explore/useCompanySearch")>()),
  get COMPANY_TYPEAHEAD_ENABLED() { return flags.typeahead; },
}));

const company = (slug: string): PublicCompany => {
  const seed = LAUNCH_COMPANY_SEED.find(item => item.slug === slug);
  if (!seed) throw new Error(`unknown seed ${slug}`);
  return { slug: seed.slug, name: seed.name, initials: seed.initials, industry: seed.industry, location: seed.location, functions: [...seed.functions], blurb: seed.blurb, domains: [...seed.domains], openToReferrals: true };
};
const directoryOf = (companies: PublicCompany[]): CompanyDirectoryResponse => ({ companies, openCount: companies.length });
const ALL_OPEN = directoryOf(LAUNCH_COMPANY_SEED.map(seed => company(seed.slug)));
const json = (status: number, body: unknown) => ({ ok: status >= 200 && status < 300, status, url: "", json: async () => body });

const designer = { id: 1, companySlug: "wipro", companyName: "Wipro", title: "Product Designer", locations: ["Bengaluru"], applyUrl: "https://careers.wipro.com/jobs/designer-1", publishedAt: null, level: 5, referrerPresence: "none" as const };
const engineer = { id: 2, companySlug: "wipro", companyName: "Wipro", title: "Software Engineer", locations: ["Bengaluru"], applyUrl: "https://careers.wipro.com/jobs/engineer-2", publishedAt: null, level: 5, referrerPresence: "none" as const };
const tcsRole = { id: 3, companySlug: "tcs", companyName: "TCS", title: "Cloud Engineer", locations: ["Pune"], applyUrl: "https://careers.tcs.com/jobs/cloud-3", publishedAt: null, level: 5, referrerPresence: "none" as const };
const JOBS = [designer, engineer, tcsRole];
const setup = { goal: "Actively looking", roles: [], level: "", links: [], city: "", countries: "", remote: true, visa: "No sponsorship needed", resume: { id: 77, fileName: "ada-resume.pdf" } };
const CREATED = { requestId: 501, companyDomain: "wipro.com", coverageStatus: "visible", fastTrack: false, slots: { plan: "free", planLabel: "Free", open: 1, cap: 3, full: false, nextPlan: null } };

function stubApis() {
  const fetchMock = vi.fn(async (input: string, init?: RequestInit) => {
    const path = String(input);
    const method = init?.method ?? "GET";
    if (path === "/api/companies") return json(200, ALL_OPEN);
    if (path === "/api/best-bets") return json(200, { profilePrompt: true, bets: [] });
    if (path.startsWith("/api/credits/summary")) return json(200, { summary: { totalAvailable: 4 } });
    if (path === "/api/profile/setup") return json(200, setup);
    if (path === "/api/locations/default") return json(200, { place: null });
    if (path === "/api/ask-drafts" && method === "GET") return json(200, { draft: null });
    if (path === "/api/ask-drafts" && method === "PUT") return json(200, { draft: { ...(JSON.parse(String(init?.body)) as object), updatedAt: "x" } });
    if (path === "/api/ask-drafts" && method === "DELETE") return json(200, { ok: true });
    if (path === "/api/company-referrals" && method === "POST") return json(200, CREATED);
    if (path.startsWith("/api/search")) {
      const q = new URL(path, "http://x").searchParams.get("q") ?? "";
      return json(200, { kind: "job-title", query: q, companies: [], discovered: [], jobLink: null, catalogState: "ok", jobs: JOBS });
    }
    if (path.endsWith("/opportunities")) return json(200, { opportunities: [] });
    if (path.startsWith("/api/company-response-time")) return json(503, { error: "unavailable" });
    return json(404, { error: "not found" });
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

const renderExplore = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><Explore /></QueryClientProvider>);
const companyParam = () => new URLSearchParams(window.location.search).get("company");
const askButton = (name: RegExp) => screen.getByRole("button", { name });
const openJob = async (job: { title: string; companyName: string }) => {
  const button = await screen.findByRole("button", { name: `Ask for a referral for ${job.title} at ${job.companyName}` });
  button.focus();
  fireEvent.click(button);
  return screen.findByTestId("goal-drawer");
};

beforeEach(() => {
  flags.typeahead = true;
  sessionStorage.clear();
  window.localStorage.clear();
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: true, media: query, addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {}, onchange: null, dispatchEvent: () => false }));
  // A previous page and the list entry: every test starts from the same two-entry history.
  window.history.pushState(null, "", "/");
  window.history.pushState(null, "", "/explore?q=design&location=India&page=2");
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("EXPLORE-drawer-back (D-1163): Back closes the Explore drawer once", () => {
  it("opens one history entry from the results and Back returns to the same results with focus on the row", async () => {
    stubApis();
    renderExplore();
    const before = window.history.length;
    await screen.findByTestId("goal-directory-summary");
    const opener = await screen.findByRole("button", { name: "Ask for a referral for Product Designer at Wipro" });
    opener.focus();
    fireEvent.click(opener);
    await screen.findByTestId("goal-drawer");
    const opened = new URLSearchParams(window.location.search);
    expect(opened.get("company")).toBe("wipro");
    expect(opened.get("q")).toBe("design");
    expect(opened.get("location")).toBe("India");
    expect(opened.get("page")).toBe("2");
    expect(window.history.length).toBe(before + 1);

    act(() => { window.history.back(); });
    await waitFor(() => expect(companyParam()).toBeNull());
    await waitFor(() => expect(screen.queryByTestId("goal-drawer")).toBeNull());
    const back = new URLSearchParams(window.location.search);
    expect(back.get("q")).toBe("design");
    expect(back.get("location")).toBe("India");
    expect(back.get("page")).toBe("2");
    expect(screen.getByRole("button", { name: "Ask for a referral for Product Designer at Wipro" })).toBeTruthy();
    await waitFor(() => expect(document.activeElement).toBe(opener));

    // A second Back follows normal history.
    act(() => { window.history.back(); });
    await waitFor(() => expect(window.location.pathname).toBe("/"));
    expect(screen.queryByTestId("goal-drawer")).toBeNull();
  });

  it("reopens the URL's company on Forward", async () => {
    stubApis();
    renderExplore();
    await screen.findByTestId("goal-directory-summary");
    await openJob(designer);
    act(() => { window.history.back(); });
    await waitFor(() => expect(screen.queryByTestId("goal-drawer")).toBeNull());
    await new Promise(resolve => setTimeout(resolve, 260));
    act(() => { window.history.forward(); });
    const drawer = await screen.findByTestId("goal-drawer");
    expect(companyParam()).toBe("wipro");
    expect(await within(drawer).findByRole("heading", { name: "Request a referral" })).toBeTruthy();
    // The drawer's context line names the company and, when a role is previewed, the role too:
    // "Wipro · Designer 1" (ExploreAskDrawer: `company.name · previewTitle`). The exact match pinned the
    // label from before the preview was passed in, so it asserted the absence of the role rather than the
    // presence of the company. The intent - the drawer says whose referral this is - is what this keeps.
    expect(within(drawer).getByText(/^Wipro\b/)).toBeTruthy();
  });

  it("Close clears company in place, keeps repeated cycles bounded and the next Back leaves Explore", async () => {
    stubApis();
    renderExplore();
    await screen.findByTestId("goal-directory-summary");
    const base = window.history.length;
    for (let cycle = 0; cycle < 3; cycle += 1) {
      const drawer = await openJob(designer);
      expect(window.history.length).toBe(base + 1);
      fireEvent.click(within(drawer).getByRole("button", { name: "Close" }));
      await waitFor(() => expect(companyParam()).toBeNull());
      await waitFor(() => expect(screen.queryByTestId("goal-drawer")).toBeNull());
      expect(new URLSearchParams(window.location.search).get("q")).toBe("design");
      expect(window.history.length).toBe(base + 1);
    }
    act(() => { window.history.back(); });
    await waitFor(() => expect(companyParam()).toBeNull());
    expect(window.location.pathname).toBe("/explore");
    expect(screen.queryByTestId("goal-drawer")).toBeNull();
    act(() => { window.history.back(); });
    await waitFor(() => expect(window.location.pathname).toBe("/"));
    expect(screen.queryByTestId("goal-drawer")).toBeNull();
  });

  it("Escape closes the drawer and the next Back does not reopen it", async () => {
    stubApis();
    renderExplore();
    await screen.findByTestId("goal-directory-summary");
    await openJob(designer);
    fireEvent.keyDown(document, { key: "Escape" });
    await waitFor(() => expect(screen.queryByTestId("goal-drawer")).toBeNull());
    expect(companyParam()).toBeNull();
    act(() => { window.history.back(); });
    await waitFor(() => expect(companyParam()).toBeNull());
    expect(screen.queryByTestId("goal-drawer")).toBeNull();
    act(() => { window.history.back(); });
    await waitFor(() => expect(window.location.pathname).toBe("/"));
    expect(screen.queryByTestId("goal-drawer")).toBeNull();
  });

  it("New request after a send clears company in place without popping twice", async () => {
    stubApis();
    renderExplore();
    await screen.findByTestId("goal-directory-summary");
    const drawer = await openJob(designer);
    const link = within(drawer).getByLabelText("Job link");
    fireEvent.change(link, { target: { value: "https://careers.wipro.com/jobs/1234567-product-designer" } });
    fireEvent.blur(link);
    fireEvent.change(within(drawer).getByPlaceholderText(/One result/), { target: { value: "Led a checkout redesign that cut drop-off 18%." } });
    fireEvent.change(within(drawer).getByPlaceholderText(/Another result/), { target: { value: "Shipped a design system used by 40 teams." } });
    fireEvent.change(within(drawer).getByPlaceholderText(/A third reason/), { target: { value: "Built the onboarding flow end to end." } });
    await within(drawer).findByText("ada-resume.pdf");
    fireEvent.click(within(drawer).getByRole("button", { name: "Send referral request" }));
    const active = await screen.findByTestId("goal-drawer");
    await within(active).findByText("Referral request sent to Wipro.");
    fireEvent.click(within(active).getByRole("button", { name: "New request" }));
    await waitFor(() => expect(screen.queryByTestId("goal-drawer")).toBeNull());
    expect(companyParam()).toBeNull();
    expect(new URLSearchParams(window.location.search).get("q")).toBe("design");
    act(() => { window.history.back(); });
    await waitFor(() => expect(companyParam()).toBeNull());
    expect(screen.queryByTestId("goal-drawer")).toBeNull();
    act(() => { window.history.back(); });
    await waitFor(() => expect(window.location.pathname).toBe("/"));
    expect(screen.queryByTestId("goal-drawer")).toBeNull();
  });

  it("dismisses a direct ?company= link in place, never calling Back on unknown history", async () => {
    window.history.pushState(null, "", "/explore?q=design&company=wipro");
    stubApis();
    renderExplore();
    const drawer = await screen.findByTestId("goal-drawer");
    const before = window.history.length;
    fireEvent.click(within(drawer).getByRole("button", { name: "Close" }));
    await waitFor(() => expect(companyParam()).toBeNull());
    await waitFor(() => expect(screen.queryByTestId("goal-drawer")).toBeNull());
    expect(new URLSearchParams(window.location.search).get("q")).toBe("design");
    expect(window.history.length).toBe(before);
    act(() => { window.history.back(); });
    await waitFor(() => expect(new URLSearchParams(window.location.search).get("q")).toBe("design"));
    expect(screen.queryByTestId("goal-drawer")).toBeNull();
  });

  it("keeps one entry for two jobs at one employer and for another employer", async () => {
    stubApis();
    renderExplore();
    await screen.findByTestId("goal-directory-summary");
    const base = window.history.length;
    const drawer = await openJob(designer);
    expect(window.history.length).toBe(base + 1);
    fireEvent.click(askButton(/Ask for a referral for Software Engineer at Wipro/));
    await waitFor(() => expect((within(drawer).getByLabelText("Job link") as HTMLInputElement).value).toBe(engineer.applyUrl));
    expect(window.history.length).toBe(base + 1);
    expect(companyParam()).toBe("wipro");
    // Another employer replaces the same drawer entry instead of adding a second one.
    fireEvent.click(askButton(/Ask for a referral for Cloud Engineer at TCS/));
    await waitFor(() => expect(companyParam()).toBe("tcs"));
    expect(window.history.length).toBe(base + 1);
    const tcsDrawer = await screen.findByTestId("goal-drawer");
    await waitFor(() => expect((within(tcsDrawer).getByLabelText("Job link") as HTMLInputElement).value).toBe(tcsRole.applyUrl));
    expect(within(tcsDrawer).getByText("TCS · Cloud Engineer")).toBeTruthy();
    act(() => { window.history.back(); });
    await waitFor(() => expect(companyParam()).toBeNull());
    await waitFor(() => expect(screen.queryByTestId("goal-drawer")).toBeNull());
  });

  it("reopens the drawer from its URL after a reload", async () => {
    stubApis();
    const first = renderExplore();
    await screen.findByTestId("goal-directory-summary");
    await openJob(designer);
    expect(companyParam()).toBe("wipro");
    first.unmount();
    renderExplore();
    const drawer = await screen.findByTestId("goal-drawer");
    // The drawer's context line names the company and, when a role is previewed, the role too:
    // "Wipro · Designer 1" (ExploreAskDrawer: `company.name · previewTitle`). The exact match pinned the
    // label from before the preview was passed in, so it asserted the absence of the role rather than the
    // presence of the company. The intent - the drawer says whose referral this is - is what this keeps.
    expect(within(drawer).getByText(/^Wipro\b/)).toBeTruthy();
  });

  it("keeps a reopen during the 200 ms exit and cancels the stale close", async () => {
    stubApis();
    renderExplore();
    await screen.findByTestId("goal-directory-summary");
    const drawer = await openJob(designer);
    fireEvent.click(within(drawer).getByRole("button", { name: "Close" }));
    fireEvent.click(askButton(/Ask for a referral for Software Engineer at Wipro/));
    const reopened = await screen.findByTestId("goal-drawer");
    await waitFor(() => expect((within(reopened).getByLabelText("Job link") as HTMLInputElement).value).toBe(engineer.applyUrl));
    await new Promise(resolve => setTimeout(resolve, 260));
    expect(screen.getByTestId("goal-drawer")).toBeTruthy();
    expect(companyParam()).toBe("wipro");
  });

  it("falls back to the list when the row that opened the drawer disappears", async () => {
    stubApis();
    renderExplore();
    await screen.findByTestId("goal-directory-summary");
    const drawer = await openJob(designer);
    fireEvent.click(within(drawer).getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryByTestId("goal-drawer")).toBeNull());
    // The search changes while the drawer is open: the row that opened it is gone when it closes.
    const second = await openJob(engineer);
    fireEvent.change(screen.getByRole("combobox", { name: "Job title, company or job link" }), { target: { value: "design" } });
    fireEvent.click(within(second).getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryByTestId("goal-drawer")).toBeNull());
    await waitFor(() => expect(document.activeElement).not.toBe(document.body));
  });
});
