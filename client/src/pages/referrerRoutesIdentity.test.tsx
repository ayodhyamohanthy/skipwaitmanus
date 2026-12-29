// @vitest-environment jsdom
// QUALITY-referrer-routes-identity (D-PENDING): /queue, /referrer-home and /referrer-setup
// set their own tab title, description and canonical after hydration, not the home canonical.
import React from "react";
import { cleanup, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import MyCompanyInbox from "./MyCompanyInbox";
import GoalReferrerHome from "./goal/referrer-home/GoalReferrerHome";
import GoalReferrerSetup from "./goal/referrer-home/GoalReferrerSetup";

const { go, getToken } = vi.hoisted(() => ({ go: vi.fn(), getToken: vi.fn().mockResolvedValue("test-token") }));
vi.mock("@/_core/auth", () => ({
  useAuth: () => ({ isLoaded: true, isSignedIn: true, userId: "11", getToken }),
  useUser: () => ({ user: { fullName: "Ada Byron", emailAddresses: [{ emailAddress: "employee@acme.com", verification: { status: "verified" } }] } }),
}));
vi.mock("wouter", () => ({
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
  useLocation: () => ["/queue", go],
  useSearch: () => "",
}));
vi.mock("@/hooks/useReferrerAccess", () => ({ useReferrerAccess: () => ({ status: "verified", access: { verified: true, domain: "acme.com", companyName: "Acme", companyInitials: "A" } }) }));
vi.mock("@/components/AccountMenu", () => ({ AccountMenu: () => <div>Account</div> }));
vi.mock("@/components/Brand", () => ({ Brand: () => <div>skipwait.me</div>, LogoMark: () => <div data-skipwait-logo-mark="true" /> }));
vi.mock("sonner", () => ({ toast: vi.fn() }));

const ok = (json: unknown) => ({ ok: true, status: 200, json: async () => json, url: "https://skipwait.me" });
const PREFERENCES = { preferAreas: [], preferLevels: [], referralCapacity: 3, referrerVisibility: "anon", notifyNewAsk: true, paused: false };

function stubFetch() {
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const path = String(input);
    if (path.includes("/api/company-referrals/access")) return ok({ verifiedCompanyAccess: true, workEmailDomain: "acme.com", companyName: "Acme", companyInitials: "A" });
    if (path.includes("/api/company-referrals/inbox")) return ok({ requests: [] });
    if (path.endsWith("/api/referrer/home")) return ok({ home: { capacity: { total: 3, allocated: 0, usedThisMonth: 0, left: 3 }, routing: { state: "active" }, waiting: 0, expiringSoon: 0 } });
    if (path.endsWith("/api/referrer-preferences")) return ok({ preferences: PREFERENCES });
    if (path.endsWith("/api/profile/me")) return ok({ profile: { handle: null, workEmailVerifiedAt: new Date().toISOString(), referralCapacity: 3 } });
    if (path.endsWith("/api/referrer/thank-yous")) return ok({ thankYous: [], total: 0 });
    if (path.endsWith("/api/referrer-impact/me")) return ok({ summary: { reviewed: 0, approved: 0, introductions: 0, interviews: 0, offers: 0, repliedWithin3DaysPct: null } });
    if (path.includes("/api/referrer/bonus-tracker")) return ok({});
    if (path.includes("/api/wall/careers-jobs")) return ok({ company: { slug: "acme", name: "Acme", domain: "acme.com" }, jobs: [], totalOpenJobs: 0, openPostCount: 0, maxOpenPosts: 25, facets: { locations: {} } });
    if (path.includes("/api/open-referrals/referrer/cards")) return ok({ companySlug: "acme", companyName: "Acme", cards: [], nextCursor: null });
    return ok({});
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

const renderWithQuery = (ui: React.ReactElement) => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })}>{ui}</QueryClientProvider>);

beforeEach(() => {
  window.history.replaceState(null, "", "/queue");
  document.head.querySelectorAll('link[rel="canonical"], meta[name="robots"], meta[name="description"], meta[property^="og:"], script[data-skipwait-jsonld]').forEach(node => node.remove());
  document.title = "";
  stubFetch();
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("referrer route identity (QUALITY-referrer-routes-identity)", () => {
  it("gives /queue its own title, description and canonical after hydration", async () => {
    window.history.replaceState(null, "", "/queue");
    renderWithQuery(<MyCompanyInbox />);
    await screen.findByText("Help the right person get referred.");
    expect(document.title).toBe("Referral queue · skipwait.me");
    expect(document.head.querySelector('link[rel="canonical"]')?.getAttribute("href")).toBe("https://skipwait.me/queue");
    expect(document.head.querySelector('meta[name="description"]')?.getAttribute("content")).toContain("Review private referral requests");
  });

  it("gives /referrer-home its own title, description and canonical after hydration", async () => {
    window.history.replaceState(null, "", "/referrer-home");
    renderWithQuery(<GoalReferrerHome />);
    await screen.findByText("Verified at Acme");
    expect(document.title).toBe("Referrer home · skipwait.me");
    expect(document.head.querySelector('link[rel="canonical"]')?.getAttribute("href")).toBe("https://skipwait.me/referrer-home");
    expect(document.head.querySelector('meta[name="description"]')?.getAttribute("content")).toContain("Your referral requests waiting for review");
  });

  it("gives /referrer-setup its own title, description and canonical after hydration", async () => {
    window.history.replaceState(null, "", "/referrer-setup");
    renderWithQuery(<GoalReferrerSetup />);
    await screen.findByText("Which roles can you judge?");
    expect(document.title).toBe("Referrer setup · skipwait.me");
    expect(document.head.querySelector('link[rel="canonical"]')?.getAttribute("href")).toBe("https://skipwait.me/referrer-setup");
    expect(document.head.querySelector('meta[name="description"]')?.getAttribute("content")).toContain("Choose the roles and levels you can review");
  });
});
