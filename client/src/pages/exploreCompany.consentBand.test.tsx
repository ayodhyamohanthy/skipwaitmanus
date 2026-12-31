// @vitest-environment jsdom
// EXPLORE-company-hero-consent-band (D-100000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000):
// On a first-visit phone the pinned cookie consent card covers the company page's one black commit
// ("Ask for a referral") at the repo's 320x568 check width (DESIGN.md:130). The hero pays the published
// band (--sw-consent-height) in its phone top spacing, the next-step reservation's scroll margin and
// bottom padding, the next-step section's phone top padding, the reason line's phone top margin and the
// commit's scroll margin; a stored choice (0px band) leaves today's spacing exactly.
import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CompanyDirectoryResponse, PublicCompany } from "@shared/companies";
import { LAUNCH_COMPANY_SEED } from "@shared/companyDirectorySeed";
import ExploreCompany from "./ExploreCompany";

const { authState, routeState } = vi.hoisted(() => ({
  authState: { isLoaded: true, isSignedIn: true },
  routeState: { path: "/explore", slug: "wipro", isDoor: true },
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
vi.mock("@/hooks/useReferrerAccess", () => ({ useReferrerAccess: () => ({ status: "unverified" }) }));
vi.mock("wouter", () => ({
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
  useLocation: () => [routeState.path, vi.fn()],
  useSearch: () => "",
  useRoute: () => [routeState.isDoor, { slug: routeState.slug }],
}));
vi.mock("./explore/signInHandoff", async importOriginal => ({
  ...await importOriginal<typeof import("./explore/signInHandoff")>(),
  goToSeekerSignIn: vi.fn(),
}));

const company = (slug: string): PublicCompany => {
  const seed = LAUNCH_COMPANY_SEED.find(item => item.slug === slug);
  if (!seed) throw new Error(`unknown seed ${slug}`);
  return { slug: seed.slug, name: seed.name, initials: seed.initials, industry: seed.industry, location: seed.location, functions: [...seed.functions], blurb: seed.blurb, domains: [...seed.domains], openToReferrals: true };
};
const directoryOf = (companies: PublicCompany[]): CompanyDirectoryResponse => ({ companies, openCount: companies.length });
const json = (status: number, body: unknown) => ({ ok: status >= 200 && status < 300, status, url: "", json: async () => body });

function stub() {
  const directory = directoryOf(LAUNCH_COMPANY_SEED.map(seed => company(seed.slug)));
  const fetchMock = vi.fn(async (input: string) => {
    const path = String(input);
    if (path === "/api/companies") return json(200, directory);
    if (path.endsWith("/opportunities")) return json(200, { opportunities: [] });
    if (path.startsWith("/api/companies/")) return json(200, { company: company("wipro") });
    if (path.startsWith("/api/credits/summary")) return json(200, { summary: { totalAvailable: 4 } });
    if (path === "/api/profile/setup") return json(200, { goal: "Actively looking", roles: [], level: "", links: [], city: "", countries: "", remote: true, visa: "No sponsorship needed", resume: null });
    if (path === "/api/ask-drafts") return json(200, { draft: null });
    return json(404, { error: "not found" });
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

beforeEach(() => {
  authState.isLoaded = true;
  authState.isSignedIn = true;
  routeState.isDoor = true;
  routeState.path = "/explore/wipro";
  routeState.slug = "wipro";
  window.history.replaceState({}, "", "/explore/wipro");
  stub();
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("the company page hero reserves the consent band", () => {
  it("collapses the phone top spacing by the band and gives the hero commit the band's scroll margin", async () => {
    render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><ExploreCompany /></QueryClientProvider>);
    const commit = await screen.findByRole("button", { name: /^Ask for a referral$/ });

    const screenRoot = document.querySelector('[data-skipwait-screen="explore-company"]');
    expect(screenRoot?.className).toContain("max-gdesk:pt-[max(0px,calc(1rem-var(--sw-consent-height,0px)))]");

    const header = screenRoot?.querySelector("header");
    expect(header?.className).toContain("max-gdesk:mt-[max(0px,calc(1rem-var(--sw-consent-height,0px)))]");

    const section = commit.closest('section[aria-labelledby="goal-next-step-heading"]');
    expect(section).toBeTruthy();
    const reservation = section?.parentElement;
    expect(reservation?.className).toContain("max-gdesk:mt-[max(0px,calc(1.5rem-var(--sw-consent-height,0px)))]");
    expect(reservation?.className).toContain("max-gdesk:scroll-mb-[calc(0.75rem+var(--sw-consent-height,0px))]");
    expect(reservation?.className).toContain("max-gdesk:pb-[var(--sw-consent-height,0px)]");
    expect(reservation?.className).toContain("max-gdesk:[&>section]:pt-[max(0px,calc(1rem-var(--sw-consent-height,0px)))]");
    expect(reservation?.className).toContain("max-gdesk:[&>section>p:first-of-type]:mt-[max(0px,calc(0.5rem-var(--sw-consent-height,0px)))]");

    expect(commit.className).toContain("max-gdesk:scroll-mb-[calc(0.75rem+var(--sw-consent-height,0px))]");
  });
});
