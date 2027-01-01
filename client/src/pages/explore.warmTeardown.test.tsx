// @vitest-environment jsdom
// FIX-unit-explore-teardown-flake (D-1372, D-1168): Explore's post-paint ask-drawer warm-up is a
// fire-and-forget dynamic import. When the chunk load rejects after the page unmounts (a Vitest file
// tearing its jsdom environment down mid-import), the unhandled rejection failed main CI's unit job
// although every test passed. These tests drive the two failure shapes deterministically: the
// rejection must be handled, and the rAF branch's inner timeout must be cleared on unmount.
import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CompanyDirectoryResponse, PublicCompany } from "@shared/companies";
import { LAUNCH_COMPANY_SEED } from "@shared/companyDirectorySeed";

// One controllable drawer module: each dynamic import of "./explore/ExploreAskDrawer" calls the factory.
// A deferred mode lets the test reject the in-flight chunk load after unmount, exactly as a jsdom
// teardown does to a late import.
const drawer = vi.hoisted(() => ({
  imports: 0,
  mode: "resolve" as "resolve" | "defer",
  settle: null as null | { resolve: (value: unknown) => void; reject: (reason: unknown) => void },
}));

vi.mock("./explore/ExploreAskDrawer", () => {
  drawer.imports += 1;
  if (drawer.mode === "defer") {
    return new Promise<unknown>((resolve, reject) => {
      drawer.settle = { resolve: (value: unknown) => resolve(value), reject: (reason: unknown) => reject(reason) };
    });
  }
  return { default: () => null };
});

const { searchState, authState } = vi.hoisted(() => ({
  searchState: { value: "" },
  authState: { isLoaded: true, isSignedIn: true },
}));

vi.mock("@shared/companySeo", async importOriginal => ({
  ...await importOriginal<typeof import("@shared/companySeo")>(),
  COMPANY_SEO_ENABLED: false,
}));
vi.mock("@/_core/auth", () => ({
  useAuth: () => ({ isLoaded: authState.isLoaded, isSignedIn: authState.isSignedIn, userId: authState.isSignedIn ? "user-7" : null, getToken: async () => (authState.isSignedIn ? "test-token" : null) }),
  useUser: () => ({ user: authState.isSignedIn ? { fullName: "Ada Byron", primaryEmailAddress: { emailAddress: "ada@example.com" }, emailAddresses: [] } : null }),
  SignInButton: ({ children }: { children?: React.ReactNode }) => <>{children}</>,
}));
vi.mock("@/hooks/useReferrerAccess", () => ({ useReferrerAccess: () => ({ status: "unverified" as const }) }));
vi.mock("wouter", () => ({
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
  useLocation: () => ["/explore", vi.fn()],
  useSearch: () => searchState.value,
}));
vi.mock("@shared/companyDemand", async importOriginal => ({
  ...await importOriginal<typeof import("@shared/companyDemand")>(),
  COMPANY_DEMAND_PUBLIC_ENABLED: false,
}));

import Explore from "./Explore";

const company = (slug: string): PublicCompany => {
  const seed = LAUNCH_COMPANY_SEED.find(item => item.slug === slug);
  if (!seed) throw new Error(`unknown seed ${slug}`);
  return { slug: seed.slug, name: seed.name, initials: seed.initials, industry: seed.industry, location: seed.location, functions: [...seed.functions], blurb: seed.blurb, domains: [...seed.domains], openToReferrals: true };
};
const json = (status: number, body: unknown) => ({ ok: status >= 200 && status < 300, status, url: "", json: async () => body });

function stubFetch() {
  const directory: CompanyDirectoryResponse = { companies: LAUNCH_COMPANY_SEED.map(seed => company(seed.slug)), openCount: LAUNCH_COMPANY_SEED.length };
  vi.stubGlobal("fetch", vi.fn(async (input: string) => {
    const path = String(input);
    if (path === "/api/companies") return json(200, directory);
    if (path.startsWith("/api/credits/summary")) return json(200, { summary: { totalAvailable: 4 } });
    if (path === "/api/profile/setup") return json(200, { goal: "Actively looking", roles: [], level: "", links: [], city: "", countries: "", remote: true, visa: "No sponsorship needed", resume: null });
    if (path === "/api/ask-drafts") return json(200, { draft: null });
    if (path.endsWith("/opportunities")) return json(200, { opportunities: [] });
    return json(404, { error: "not mocked" });
  }));
}

const renderExplore = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><Explore /></QueryClientProvider>);

/** Captures the rAF callback without running it, so the test decides when the warm-up timer is scheduled. */
function captureFrame() {
  let frame: FrameRequestCallback | null = null;
  const raf = vi.spyOn(window, "requestAnimationFrame").mockImplementation(callback => { frame = callback; return 17; });
  const caf = vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => {});
  return { raf, caf, fire: () => { if (!frame) throw new Error("requestAnimationFrame was not scheduled"); act(() => { frame!(0); }); } };
}

const ticks = async (count = 5) => { for (let i = 0; i < count; i += 1) await new Promise(resolve => setTimeout(resolve, 5)); };

beforeEach(() => {
  drawer.imports = 0;
  drawer.mode = "resolve";
  drawer.settle = null;
  searchState.value = "";
  authState.isLoaded = true;
  authState.isSignedIn = true;
  vi.stubGlobal("requestIdleCallback", undefined);
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: true, media: query, addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {}, onchange: null, dispatchEvent: () => false,
  }));
  stubFetch();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("Explore ask-drawer warm-up teardown", () => {
  it("handles a drawer chunk rejection that lands after unmount, with no unhandled rejection", async () => {
    drawer.mode = "defer";
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => { unhandled.push(reason); };
    process.on("unhandledRejection", onUnhandled);
    try {
      const frame = captureFrame();
      const view = renderExplore();
      frame.fire();
      await ticks();
      expect(drawer.imports).toBe(1);
      expect(drawer.settle).not.toBeNull();

      // The page unmounts, then the in-flight chunk load rejects (the teardown shape).
      view.unmount();
      act(() => { drawer.settle!.reject(new Error("Cannot load ExploreAskDrawer after the environment was torn down")); });
      await ticks(10);
      expect(unhandled).toEqual([]);
    } finally {
      process.off("unhandledRejection", onUnhandled);
    }
  });

  it("clears the rAF branch's inner timeout on unmount so no warm-up fires afterwards", async () => {
    const clearTimeoutSpy = vi.spyOn(window, "clearTimeout");
    const setTimeoutSpy = vi.spyOn(window, "setTimeout");
    const frame = captureFrame();
    const view = renderExplore();
    frame.fire();
    const warmTimer = setTimeoutSpy.mock.results.at(-1)?.value as number | undefined;
    expect(warmTimer).toBeDefined();

    view.unmount();
    expect(clearTimeoutSpy).toHaveBeenCalledWith(warmTimer);
    await ticks();
    expect(drawer.imports).toBe(0);
  });
});
