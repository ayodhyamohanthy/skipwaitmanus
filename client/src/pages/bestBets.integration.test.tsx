// @vitest-environment jsdom
import React from "react";
import { readFileSync } from "node:fs";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider, onlineManager } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import JobsResultsPage from "./jobs/JobsResultsPage";
import { jsonResponse, resultPage } from "./jobs/jobsResults.fixtures";
import { ASK_PREFILL_KEY } from "@/lib/askPrefill";

const { go, openSignIn, auth, flag } = vi.hoisted(() => ({ go: vi.fn(), openSignIn: vi.fn(), auth: { isSignedIn: true }, flag: { on: true } }));
vi.mock("@shared/bestBets", async importOriginal => ({
  ...(await importOriginal<typeof import("@shared/bestBets")>()),
  get BEST_BETS_ENABLED() { return flag.on; },
}));
vi.mock("@/_core/auth", () => ({ useAuth: () => ({ isLoaded: true, isSignedIn: auth.isSignedIn, userId: auth.isSignedIn ? "7" : null, getToken: async () => "test-token", openSignIn }), useUser: () => ({ user: null }) }));
vi.mock("wouter", () => ({ useLocation: () => ["/jobs", go], Link: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href}>{children}</a> }));
vi.mock("@/hooks/useReferrerAccess", () => ({ useReferrerAccess: () => ({ status: "signed-out" }) }));
vi.mock("@/hooks/useCreditBalance", () => ({ useCreditBalance: () => null }));
vi.mock("@/components/AccountMenu", () => ({ AccountMenu: () => <div>Account</div> }));
vi.mock("@/components/goal/GoalLanguagePicker", () => ({ GoalLanguagePicker: () => null }));
vi.mock("@/components/goal/GoalLanguageConsent", () => ({ GoalLanguageConsent: () => null }));

const bets = {
  profilePrompt: false,
  bets: [{
    jobId: 9001, title: "Best Bet Designer", companyName: "Acme", companySlug: "acme", location: "Bengaluru, India",
    workMode: "hybrid", applyUrl: "https://example.com/jobs/9001",
    reason: "Matches your title and city · a verified employee can see requests", canReferNow: true,
  }],
};

let client: QueryClient;
beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  auth.isSignedIn = true;
  flag.on = true;
  vi.stubGlobal("matchMedia", vi.fn((query: string) => ({ matches: query.includes("max-width") ? false : true, addEventListener: vi.fn(), removeEventListener: vi.fn() })));
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
  onlineManager.setOnline(true);
  window.history.replaceState(null, "", "/jobs");
  localStorage.clear();
  localStorage.setItem("skipwait:preferred-location-source", "cleared");
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => String(input).includes("/api/best-bets") ? jsonResponse(bets) : jsonResponse(resultPage())));
});
afterEach(() => { cleanup(); client.clear(); go.mockClear(); vi.restoreAllMocks(); vi.unstubAllGlobals(); onlineManager.setOnline(true); });

describe("best bets mounts on the seeker pages (D-456, D-475)", () => {
  it("shows the best bets on /jobs with its ask link, beside the search results", async () => {
    render(<QueryClientProvider client={client}><JobsResultsPage /></QueryClientProvider>);
    expect(await screen.findByRole("region", { name: "Your best bets" })).toBeTruthy();
    const title = await screen.findByRole("link", { name: "Best Bet Designer" });
    expect(title.getAttribute("href")).toBe("https://example.com/jobs/9001");
    expect(title.getAttribute("target")).toBe("_blank");
    expect(title.getAttribute("rel")).toBe("noopener noreferrer");
    const ask = screen.getByRole("link", { name: "Ask for a referral" });
    expect(ask.getAttribute("href")).toBe(`/ask?jobUrl=${encodeURIComponent("https://example.com/jobs/9001")}`);
    fireEvent.click(ask);
    expect(JSON.parse(localStorage.getItem(ASK_PREFILL_KEY) ?? "{}")).toMatchObject({ targetRoleUrl: "https://example.com/jobs/9001", note: "" });
    expect(await screen.findByRole("heading", { name: "Platform Engineer 1", level: 2 })).toBeTruthy();
  });

  it("mounts the same component on the seeker home (/explore) inside its screen", () => {
    const source = readFileSync("client/src/pages/Explore.tsx", "utf8");
    // PERF-phone-budget-2500-next: BestBets loads on demand below the fold.
    expect(source).toContain('const BestBets = lazy(() => import("@/components/home/BestBets"));');
    expect(source.match(/<BestBets \/>/g)).toHaveLength(1);
    const screenIndex = source.indexOf('data-skipwait-screen="find-a-referral"');
    expect(screenIndex).toBeGreaterThan(-1);
    expect(source.indexOf("<BestBets />")).toBeGreaterThan(screenIndex);
  });
});
