// @vitest-environment jsdom
// Refs #2879: a company-door first visit must not download or mount the ask composer/drawer until it is
// opened; once mounted it stays mounted across close/reopen so the draft survives.
import { readFileSync } from "node:fs";
import path from "node:path";
import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CompanyDirectoryResponse, PublicCompany } from "@shared/companies";
import { LAUNCH_COMPANY_SEED } from "@shared/companyDirectorySeed";
import ExploreCompany from "./ExploreCompany";

const hoisted = vi.hoisted(() => ({
  mounts: 0,
  go: vi.fn(),
  routeState: { path: "/explore/wipro", slug: "wipro" },
  searchState: { value: "" },
}));

vi.mock("@shared/companySeo", async importOriginal => ({
  ...await importOriginal<typeof import("@shared/companySeo")>(),
  COMPANY_SEO_ENABLED: false,
}));
vi.mock("@/_core/auth", () => ({
  useAuth: () => ({ isLoaded: true, isSignedIn: false, userId: null, getToken: async () => null }),
  useUser: () => ({ user: null }),
  SignInButton: ({ children }: { children?: React.ReactNode }) => <>{children}</>,
}));
vi.mock("@/lib/clarity", () => ({ trackClarityEvent: vi.fn() }));
vi.mock("@/hooks/useReferrerAccess", () => ({ useReferrerAccess: () => ({ status: "unverified" }) }));
vi.mock("wouter", () => ({
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
  useLocation: () => [hoisted.routeState.path, hoisted.go],
  useSearch: () => hoisted.searchState.value,
  useRoute: () => [true, { slug: hoisted.routeState.slug }],
}));
vi.mock("./explore/CompanyAskDrawer", async () => {
  const ReactModule = await import("react");
  return {
    default: function MockCompanyAskDrawer({ open, onOpenChange }: { open: boolean; onOpenChange(open: boolean): void }) {
      ReactModule.useEffect(() => { hoisted.mounts += 1; }, []);
      return open ? (
        <div data-testid="company-ask-drawer">
          <button type="button" onClick={() => onOpenChange(false)}>Mock close</button>
        </div>
      ) : null;
    },
  };
});

const previousHistory = window.history.replaceState.bind(window.history);
const json = (status: number, body: unknown) => ({ ok: status >= 200 && status < 300, status, url: "", json: async () => body });
const company = (): PublicCompany => {
  const seed = LAUNCH_COMPANY_SEED.find(item => item.slug === "wipro")!;
  return { slug: seed.slug, name: seed.name, initials: seed.initials, industry: seed.industry, location: seed.location, functions: [...seed.functions], blurb: seed.blurb, domains: [...seed.domains], openToReferrals: true };
};
const directory: CompanyDirectoryResponse = { companies: [company()], openCount: 1 };

function renderDoor(path = "/explore/wipro") {
  window.history.replaceState({}, "", path);
  hoisted.routeState.path = path;
  hoisted.routeState.slug = "wipro";
  vi.stubGlobal("fetch", vi.fn(async (input: string) => {
    const target = String(input);
    if (target === "/api/companies") return json(200, directory);
    if (target.startsWith("/api/companies/") && target.endsWith("/opportunities")) return json(200, { opportunities: [] });
    if (target.startsWith("/api/companies/") && target.endsWith("/jobs")) return json(200, { jobs: [], nextCursor: null, facets: { locations: {}, levels: {}, functions: {} }, source: null, syncedAt: null, completeness: "unavailable" });
    if (target.startsWith("/api/companies/")) return json(200, { company: directory.companies[0] });
    if (target.startsWith("/api/company-referrals/quote")) return json(200, { cost: 1, totalAvailable: 3, shortfall: 0 });
    if (target === "/api/work-items") return json(200, { items: [] });
    if (target === "/api/ask-drafts") return json(200, { draft: null });
    if (target.startsWith("/api/company-bonuses")) return json(200, { bonuses: [] });
    if (target === "/api/company-demand") return json(200, { companies: [] });
    return json(404, { error: "not found" });
  }));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  return render(<QueryClientProvider client={client}><ExploreCompany /></QueryClientProvider>);
}

beforeEach(() => {
  hoisted.mounts = 0;
  hoisted.go.mockReset();
  hoisted.searchState.value = "";
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: true, media: query, addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {}, onchange: null, dispatchEvent: () => false }));
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); previousHistory({}, "", "/"); });

describe("company door lazy ask drawer (Refs #2879)", () => {
  it("does not load or mount the drawer module for the first paint, then loads it on Ask", async () => {
    renderDoor();
    await screen.findByRole("heading", { name: "Get referred at Wipro." });
    expect(hoisted.mounts).toBe(0);
    expect(screen.queryByTestId("company-ask-drawer")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Ask for a referral" }));
    expect(await screen.findByTestId("company-ask-drawer")).toBeTruthy();
    expect(hoisted.mounts).toBe(1);
  });

  it("opens the lazy drawer for an initial ?open=1 link", async () => {
    renderDoor("/explore/wipro?open=1");
    expect(await screen.findByTestId("company-ask-drawer")).toBeTruthy();
    expect(hoisted.mounts).toBe(1);
  });

  it("keeps the composer mounted across close and reopen so its draft survives", async () => {
    renderDoor();
    await screen.findByRole("heading", { name: "Get referred at Wipro." });
    fireEvent.click(screen.getByRole("button", { name: "Ask for a referral" }));
    await screen.findByTestId("company-ask-drawer");
    fireEvent.click(screen.getByRole("button", { name: "Mock close" }));
    await waitFor(() => expect(screen.queryByTestId("company-ask-drawer")).toBeNull());
    fireEvent.click(screen.getByRole("button", { name: "Ask for a referral" }));
    await screen.findByTestId("company-ask-drawer");
    expect(hoisted.mounts).toBe(1);
  });

  it("pins the static first-paint graph split", () => {
    const explore = readFileSync(path.resolve(__dirname, "ExploreCompany.tsx"), "utf8");
    expect(explore).not.toMatch(/from "\.\/explore\/(?:AskDrawer|useAskComposer)"/);
    expect(explore).toMatch(/lazy\(loadCompanyAskDrawer\)/);
    const app = readFileSync(path.resolve(__dirname, "../App.tsx"), "utf8");
    expect(app).toContain('const Home = lazy(() => import("./pages/Home"));');
    expect(app).toContain('const LocalizedLanding = lazy(() => import("./pages/LocalizedLanding"));');
    expect(app).not.toMatch(/import Home from "\.\/pages\/Home"/);
  });

  it("keeps the below-the-fold company jobs section out of the first-paint preload graph", () => {
    const explore = readFileSync(path.resolve(__dirname, "ExploreCompany.tsx"), "utf8");
    expect(explore).not.toMatch(/^import \{ CompanyJobs \} from "\.\/explore\/CompanyJobs";$/m);
    expect(explore).toMatch(/const CompanyJobs = lazy\(\(\) => import\("\.\/explore\/CompanyJobs"\)\.then\(module => \(\{ default: module\.CompanyJobs \}\)\)\);/);
    expect(explore).toMatch(/<Suspense fallback=\{null\}>\s*<CompanyJobs/);
  });
});
