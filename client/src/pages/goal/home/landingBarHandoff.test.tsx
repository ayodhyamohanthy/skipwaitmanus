// @vitest-environment jsdom
// ASK-fresh-link-wins (D-1347): a job link handed over from the landing bar or from the search
// no-match line must beat an older saved ask prefill, exactly as /jobs and /start already do;
// otherwise /ask renders the earlier job's company, link and preview under the new address.
import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { Router } from "wouter";
import { memoryLocation } from "wouter/memory-location";
import type { CompanyDirectoryResponse, PublicCompany } from "@shared/companies";
import { LAUNCH_COMPANY_SEED } from "@shared/companyDirectorySeed";
import { readAskPrefill, saveAskPrefill } from "@/lib/askPrefill";
import Explore from "@/pages/Explore";
import { searchNoMatchLine } from "@/pages/explore/universalSearch";
import { LandingHero } from "./GlobalLandingHero";

const DELOITTE = "https://southasiacareers.deloitte.com/job/Bengaluru-Manager-Oracle-ProgramProduct-Management-Bengaluru-Oracle/61883844/";
const MEESHO = "https://jobs.lever.co/meesho/9205b29b-1f94-46b9-93b9-585cb0aebcd9";

vi.mock("@shared/companySeo", async importOriginal => ({
  ...await importOriginal<typeof import("@shared/companySeo")>(),
  COMPANY_SEO_ENABLED: false,
}));
vi.mock("@/_core/auth", () => ({
  useAuth: () => ({ isLoaded: true, isSignedIn: true, userId: "user-7", getToken: async () => "test-token" }),
  useUser: () => ({ user: { fullName: "Ada Byron", primaryEmailAddress: { emailAddress: "ada@example.com" }, emailAddresses: [] } }),
  SignInButton: ({ children }: { children?: React.ReactNode }) => <>{children}</>,
}));
vi.mock("@/hooks/useReferrerAccess", () => ({ useReferrerAccess: () => ({ status: "unverified" }) }));
vi.mock("@/pages/explore/useCompanySearch", async importOriginal => ({
  ...(await importOriginal<typeof import("@/pages/explore/useCompanySearch")>()),
  COMPANY_TYPEAHEAD_ENABLED: true,
}));

const company = (slug: string): PublicCompany => {
  const seed = LAUNCH_COMPANY_SEED.find(item => item.slug === slug);
  if (!seed) throw new Error(`unknown seed ${slug}`);
  return { slug: seed.slug, name: seed.name, initials: seed.initials, industry: seed.industry, location: seed.location, functions: [...seed.functions], blurb: seed.blurb, domains: [...seed.domains], openToReferrals: true };
};
const directory: CompanyDirectoryResponse = { companies: LAUNCH_COMPANY_SEED.map(seed => company(seed.slug)), openCount: LAUNCH_COMPANY_SEED.length };
const json = (status: number, body: unknown) => ({ ok: status >= 200 && status < 300, status, url: "", json: async () => body });

function stubExploreFetch() {
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const path = typeof input === "string" ? input : input.toString();
    if (path === "/api/companies") return json(200, directory);
    if (path.startsWith("/api/search")) return json(200, { kind: "job-link", query: MEESHO, companies: [], discovered: [], jobLink: null, jobs: [], catalogState: "ok" });
    if (path === "/api/best-bets") return json(200, { profilePrompt: true, bets: [] });
    if (path.startsWith("/api/credits/summary")) return json(200, { summary: { totalAvailable: 4 } });
    if (path === "/api/profile/setup") return json(200, { goal: "Actively looking", roles: [], level: "", links: [], city: "", countries: "", remote: true, visa: "No sponsorship needed", resume: null });
    if (path === "/api/ask-drafts") return json(200, { draft: null });
    return json(404, {});
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function mountLanding(path = "/") {
  const memory = memoryLocation({ path, record: true });
  const view = render(<Router hook={memory.hook}><LandingHero /></Router>);
  const input = view.getByTestId("landing-bar-input") as HTMLInputElement;
  const submit = () => act(() => { fireEvent.submit(view.getByTestId("goal-next-step")); });
  return { ...view, memory, input, submit };
}

// PERF-explore-lcp: Explore warms the Ask drawer with a dynamic import from a mount effect (requestIdleCallback, or
// rAF plus a timer where idle is missing). In a full shard the file can finish before that import resolves, and the
// module graph behind it then loads into an environment vitest has already torn down, which the shard reports as an
// unhandled EnvironmentTeardownError and fails the job (main went red on 2ee39cc0). Importing the drawer once here,
// before any test renders Explore, means the warm-up finds it in the module cache and settles inside this file
// instead of after it. Nothing is mocked or skipped, and production still loads the drawer lazily.
beforeAll(async () => { await import("../../explore/ExploreAskDrawer"); });

const prefillAt = (link: string) => readAskPrefill(window.localStorage, Date.now(), `?jobUrl=${encodeURIComponent(link)}`);

beforeEach(() => {
  window.localStorage.clear();
  window.sessionStorage.clear();
  window.history.replaceState({}, "", "/");
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: true, media: query, addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {}, onchange: null, dispatchEvent: () => false }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); window.localStorage.clear(); window.sessionStorage.clear(); window.history.replaceState({}, "", "/"); });

describe("ASK-fresh-link-wins: a fresh job link beats an older saved ask prefill", () => {
  it("replaces an older saved prefill when a job link is committed on the landing bar", () => {
    saveAskPrefill({ companySlug: null, targetRoleUrl: DELOITTE, note: "Earlier note" });
    const view = mountLanding();
    fireEvent.change(view.input, { target: { value: MEESHO } });
    view.submit();
    expect(view.memory.history?.at(-1)).toBe(`/ask?jobUrl=${encodeURIComponent(MEESHO)}`);
    expect(prefillAt(MEESHO)).toMatchObject({ companySlug: null, targetRoleUrl: MEESHO, note: "" });
  });

  it("keeps the landing bar's link when nothing was stored before", () => {
    const view = mountLanding();
    fireEvent.change(view.input, { target: { value: MEESHO } });
    view.submit();
    expect(view.memory.history?.at(-1)).toBe(`/ask?jobUrl=${encodeURIComponent(MEESHO)}`);
    expect(prefillAt(MEESHO)?.targetRoleUrl).toBe(MEESHO);
  });

  it("saves the prefill for the link when the search no-match link is activated", async () => {
    saveAskPrefill({ companySlug: null, targetRoleUrl: DELOITTE, note: "" });
    window.history.replaceState({}, "", `/explore?q=${encodeURIComponent(MEESHO)}`);
    stubExploreFetch();
    const memory = memoryLocation({ path: `/explore?q=${encodeURIComponent(MEESHO)}`, record: true });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<Router hook={memory.hook}><QueryClientProvider client={client}><Explore /></QueryClientProvider></Router>);
    const empty = await screen.findByTestId("company-search-no-match");
    const line = searchNoMatchLine(MEESHO, "job-link");
    const link = within(empty).getByRole("link", { name: line.label });
    expect(link.getAttribute("href")).toBe(line.href);
    fireEvent.click(link);
    await waitFor(() => expect(memory.history?.at(-1)).toBe(`/ask?jobUrl=${encodeURIComponent(MEESHO)}`));
    expect(prefillAt(MEESHO)).toMatchObject({ companySlug: null, targetRoleUrl: MEESHO, note: "" });
  });
});
