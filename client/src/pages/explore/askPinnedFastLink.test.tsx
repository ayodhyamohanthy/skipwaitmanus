// @vitest-environment jsdom
// PINNED-fast-link (owner, 23 Dec 2026): a personal link is pinned to its referrer's company.
// A person who follows a Netskope referrer's link and pastes a Wipro job is told so plainly and
// chooses; the ask is never silently re-routed to the other company, and dropping the link keeps
// it, so the drop is reversible.
import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CompanyDirectoryResponse, PublicCompany } from "@shared/companies";
import { LAUNCH_COMPANY_SEED } from "@shared/companyDirectorySeed";
import Ask from "../Ask";

const CODE = "2b38010260bc4465a2c635f86fe0d94a";
const { authState } = vi.hoisted(() => ({ authState: { isLoaded: true, isSignedIn: false } }));

vi.mock("@/_core/auth", () => ({
  useAuth: () => ({ isLoaded: authState.isLoaded, isSignedIn: authState.isSignedIn, userId: authState.isSignedIn ? "user-7" : null, getToken: async () => (authState.isSignedIn ? "test-token" : null) }),
  useUser: () => ({ user: null }),
  SignInButton: ({ children }: { children?: React.ReactNode }) => <>{children}</>,
}));
vi.mock("wouter", () => ({
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
  useLocation: () => ["/ask", vi.fn()],
  useSearch: () => "",
  useRoute: () => [true, {}],
}));
vi.mock("@/lib/flags", () => ({ get BYOR_LINK() { return true; } }));

const company = (slug: string): PublicCompany => {
  const seed = LAUNCH_COMPANY_SEED.find(item => item.slug === slug);
  if (!seed) throw new Error(`unknown seed ${slug}`);
  return { slug: seed.slug, name: seed.name, initials: seed.initials, industry: seed.industry, location: seed.location, functions: [...seed.functions], blurb: seed.blurb, domains: [...seed.domains], openToReferrals: true };
};
const directory: CompanyDirectoryResponse = { companies: LAUNCH_COMPANY_SEED.map(seed => company(seed.slug)), openCount: LAUNCH_COMPANY_SEED.length };
const json = (status: number, body: unknown) => ({ ok: status >= 200 && status < 300, status, url: "", json: async () => body });

beforeEach(() => {
  window.history.replaceState({}, "", `/ask?fast=${CODE}`);
  vi.stubGlobal("fetch", vi.fn(async (input: string) => {
    const path = String(input);
    if (path === "/api/companies") return json(200, directory);
    if (path.startsWith("/api/credits/summary")) return json(200, { summary: { totalAvailable: 1 } });
    if (path === "/api/profile/setup") return json(200, { goal: "Actively looking", roles: [], level: "", links: [], city: "", countries: "", remote: true, visa: "No sponsorship needed", resume: null });
    if (path === "/api/ask-drafts") return json(200, { draft: null });
    if (path === `/api/referrer-fast-track/${CODE}`) return json(200, { link: { companyDomain: "netskope.com", isActive: true } });
    return json(404, { error: "not found" });
  }));
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: true, media: query, addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {}, onchange: null, dispatchEvent: () => false }));
});

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const renderPage = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><Ask /></QueryClientProvider>);

describe("pinned fast link on /ask", () => {
  it("says the link is for the referrer's company, and the drop is reversible", async () => {
    renderPage();
    const input = screen.getByLabelText("Job link");
    fireEvent.change(input, { target: { value: "https://careers.wipro.com/jobs/1234567-product-designer" } });
    fireEvent.blur(input);

    expect(await screen.findByTestId("fast-link-notice")).toBeTruthy();
    expect(screen.getByText("This link is for netskope.com roles, not Wipro.")).toBeTruthy();
    expect(window.location.search).toContain(`fast=${CODE}`);

    fireEvent.click(screen.getByRole("button", { name: "Ask at Wipro without the link" }));
    expect(await screen.findByText(/Asking at Wipro without the private link\./)).toBeTruthy();
    expect(window.location.search).not.toContain("fast=");
    const restore = screen.getByRole("button", { name: "Put the link back" });
    expect(restore.className.split(/\s+/)).toEqual(expect.arrayContaining(["max-gdesk:inline-flex", "max-gdesk:min-h-11", "max-gdesk:items-center"]));

    fireEvent.click(restore);
    expect(await screen.findByText("This link is for netskope.com roles, not Wipro.")).toBeTruthy();
    expect(window.location.search).toContain(`fast=${CODE}`);
  });
});
