// @vitest-environment jsdom
// WALL-refer-from-careers placement (D-568 (1)): "Roles you refer for" is
// offered on the setup page right after work-email verification and stays on
// the referrer home.
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { onlineManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import GoalReferrerSetup from "@/pages/goal/referrer-home/GoalReferrerSetup";
import GoalReferrerHome from "@/pages/goal/referrer-home/GoalReferrerHome";

const authState = vi.hoisted(() => ({ isSignedIn: true, userId: "11", getToken: vi.fn().mockResolvedValue("test-token") }));
vi.mock("@/_core/auth", () => ({ useAuth: () => authState }));
vi.mock("wouter", () => ({
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
  useLocation: () => ["/referrer-home", vi.fn()],
  useSearch: () => "",
}));
vi.mock("@/lib/shareFlags", () => ({ SHARE_IMPACT_CARD: false }));

const ok = (json: unknown) => ({ ok: true, status: 200, json: async () => json, url: "https://skipwait.me" });
const WALL_PAGE = {
  company: { slug: "wipro", name: "Wipro", domain: "wipro.com" },
  jobs: [{
    id: 101, title: "Senior Platform Engineer", rawLocation: "Bengaluru", locations: ["Bengaluru"], workMode: "hybrid" as const,
    department: "Engineering", jobFunction: "Engineering", level: 6, applyUrl: "https://careers.wipro.com/jobs/101",
    snippet: "Build reliable systems.", publishedAt: "2026-12-17T10:00:00.000Z", picked: false, opportunityId: null, postExpiresAt: null,
  }],
  totalOpenJobs: 1, openPostCount: 0, maxOpenPosts: 25, facets: { locations: { Bengaluru: 1 } },
};
const ACCESS = { verifiedCompanyAccess: true, workEmailDomain: "wipro.com", companyName: "Wipro", companyInitials: "W" };
const PREFERENCES = { preferences: { referralCapacity: 3, preferAreas: ["Design"], preferLevels: [], referrerVisibility: "anon", notifyNewAsk: true, paused: false } };
const iso = (ms: number) => new Date(ms).toISOString();

function stubFetch() {
  const now = Date.now();
  const fetchMock = vi.fn(async (url: string) => {
    const path = String(url);
    if (path === "/api/wall/careers-jobs") return ok(WALL_PAGE);
    if (path.split("?")[0].endsWith("/access")) return ok(ACCESS);
    if (path.endsWith("/referrer-preferences")) return ok(PREFERENCES);
    if (path.endsWith("/profile/me")) return ok({ profile: { handle: "aya-d", workEmailVerifiedAt: iso(now - 2 * 86_400_000), referralCapacity: 3 } });
    if (path.endsWith("/referrer/thank-yous")) return ok({ thankYous: [], total: 0 });
    if (path.endsWith("/referrer/home")) return ok({ home: { capacity: { total: 3, allocated: 0, usedThisMonth: 0, left: 3 }, routing: { state: "active" } } });
    if (path.endsWith("/referrer-impact/me")) return ok({ summary: { reviewed: 0, approved: 0, introductions: 0, interviews: 0, offers: 0, repliedWithin3DaysPct: 0 } });
    if (path.includes("/company-referrals/inbox")) return ok({ requests: [], hasEverReviewed: true });
    return ok({});
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

const renderWithQuery = (ui: React.ReactElement) =>
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })}>{ui}</QueryClientProvider>);

beforeEach(() => { onlineManager.setOnline(true); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); onlineManager.setOnline(true); });

describe("WALL-refer-from-careers placement", () => {
  it("offers Roles you refer for on the setup page after work-email verification", async () => {
    const fetchMock = stubFetch();
    renderWithQuery(<GoalReferrerSetup />);
    const panel = await screen.findByTestId("wall-careers-picks");
    expect(panel.textContent).toContain("Roles you refer for");
    fireEvent.click(await screen.findByRole("button", { name: "Yes" }));
    await waitFor(() => expect(panel.textContent).toContain("Senior Platform Engineer"));
    expect(screen.getByText("Verified at Wipro")).toBeTruthy();
    expect(fetchMock.mock.calls.some(([url]) => String(url) === "/api/wall/careers-jobs")).toBe(true);
  });

  it("keeps Roles you refer for on the referrer home for a verified referrer", async () => {
    stubFetch();
    renderWithQuery(<GoalReferrerHome />);
    const panel = await screen.findByTestId("wall-careers-picks");
    expect(panel.textContent).toContain("Roles you refer for");
    fireEvent.click(await screen.findByRole("button", { name: "Yes" }));
    await waitFor(() => expect(panel.textContent).toContain("Senior Platform Engineer"));
    expect(screen.getByText("Verified at Wipro")).toBeTruthy();
  });
});
