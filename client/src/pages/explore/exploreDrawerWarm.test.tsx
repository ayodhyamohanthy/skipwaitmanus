// @vitest-environment jsdom
// EXPLORE-real-device-paint (D-1168, issue #4994): /explore warms the ask drawer's chunk graph after the first
// paint, so opening a company does not wait for its 43 assets on a slow phone.
import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LAUNCH_COMPANY_SEED } from "@shared/companyDirectorySeed";

const { drawerImports } = vi.hoisted(() => ({ drawerImports: { count: 0 } }));
vi.mock("./ExploreAskDrawer", () => { drawerImports.count += 1; return { default: () => null }; });
vi.mock("@shared/companySeo", async importOriginal => ({
  ...await importOriginal<typeof import("@shared/companySeo")>(),
  COMPANY_SEO_ENABLED: false,
}));
vi.mock("@/_core/auth", () => ({
  useAuth: () => ({ isLoaded: true, isSignedIn: false, userId: null, getToken: async () => null }),
  useUser: () => ({ user: null }),
  SignInButton: ({ children }: { children?: React.ReactNode }) => <>{children}</>,
}));
vi.mock("@/hooks/useReferrerAccess", () => ({ useReferrerAccess: () => ({ status: "signed-out" }) }));
vi.mock("wouter", () => ({
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
  useLocation: () => ["/explore", vi.fn()],
  useSearch: () => "",
  useRoute: () => [false, { slug: "" }],
}));
vi.mock("./useCompanySearch", async importOriginal => ({
  ...(await importOriginal<typeof import("./useCompanySearch")>()),
  COMPANY_TYPEAHEAD_ENABLED: false,
}));

import Explore from "../Explore";

const json = (status: number, body: unknown) => ({ ok: status >= 200 && status < 300, status, url: "", json: async () => body });

beforeEach(() => {
  drawerImports.count = 0;
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: true, media: query, addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {}, onchange: null, dispatchEvent: () => false }));
  vi.stubGlobal("fetch", vi.fn(async (input: string) => {
    const path = String(input);
    if (path === "/api/companies") return json(200, { companies: LAUNCH_COMPANY_SEED.map(seed => ({ ...seed })), openCount: LAUNCH_COMPANY_SEED.length });
    if (path === "/api/best-bets") return json(200, { profilePrompt: true, bets: [] });
    if (path.startsWith("/api/credits/summary")) return json(200, { summary: { totalAvailable: 0 } });
    if (path === "/api/profile/setup") return json(200, { goal: "", roles: [], level: "", links: [], city: "", countries: "", remote: true, visa: "", resume: null });
    if (path === "/api/ask-drafts") return json(200, { draft: null });
    if (path.startsWith("/api/search")) return json(200, { kind: "job-title", query: "", companies: [], discovered: [], jobLink: null, jobs: [], catalogState: "ok" });
    return json(404, { error: "not found" });
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("Explore drawer warm", () => {
  it("loads the ask drawer chunk after the first paint, without opening the drawer", async () => {
    render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><Explore /></QueryClientProvider>);
    await waitFor(() => expect(drawerImports.count).toBeGreaterThan(0));
  });
});
