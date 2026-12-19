// @vitest-environment jsdom
// REFERRER-why-bonus page wiring: /referrer-setup shows the employer bonus fact
// and /referrer-home shows the private tracker, both only when the bonus flag is on.
import React from "react";
import { cleanup, render, screen } from "@testing-library/react";
import { onlineManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ReferrerHome from "@/pages/ReferrerHome";
import ReferrerSetup from "@/pages/ReferrerSetup";
import { REFERRAL_BONUS_HONESTY } from "@shared/moneyCopy";

const flags = vi.hoisted(() => ({ bonusPages: true }));
vi.mock("@/lib/flags", () => ({ get BONUS_PAGES() { return flags.bonusPages; } }));
const auth = vi.hoisted(() => ({ isSignedIn: true, userId: "11", getToken: vi.fn().mockResolvedValue("test-token") }));
vi.mock("@/_core/auth", () => ({ useAuth: () => auth }));
vi.mock("wouter", () => ({
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
  useLocation: () => ["/referrer-home", vi.fn()],
  useSearch: () => "",
}));

const DAY = 86400000;
const now = Date.now();
const iso = (ms: number) => new Date(ms).toISOString();
const BONUS = {
  amountMinor: 5_000_000,
  currency: "INR",
  upTo: true,
  scopeNote: "Engineering roles in India",
  sourceUrl: "https://www.wipro.com/careers/referrals",
  sourceHost: "www.wipro.com",
  checkedAt: iso(now - DAY),
};
const PREFS = { preferAreas: ["Design"], preferLevels: ["Mid-level"], referralCapacity: 3, referrerVisibility: "anon", notifyNewAsk: true, paused: false };
const ok = (json: unknown) => ({ ok: true, status: 200, json: async () => json });

function stubPages(tracker: unknown = { tracker: { referred: 4, interview: 3, hired: 1 }, bonus: BONUS }) {
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const path = String(input);
    if (path.includes("/api/company-referrals/access")) return ok({ verifiedCompanyAccess: true, workEmailDomain: "wipro.com", companyName: "Wipro", companyInitials: "W" });
    if (path.endsWith("/api/referrer-preferences")) return ok({ preferences: PREFS });
    if (path.endsWith("/api/company-referrals/inbox?scope=new")) return ok({ requests: [], hasEverReviewed: true });
    if (path.endsWith("/api/company-referrals/inbox?scope=completed")) return ok({ requests: [] });
    if (path.endsWith("/api/referrer/thank-yous")) return ok({ thankYous: [], total: 0 });
    if (path.endsWith("/api/referrer/home")) return ok({ home: { capacity: { total: 3, allocated: 0, usedThisMonth: 0, left: 3 }, routing: { state: "active" }, waiting: 0, expiringSoon: 0 } });
    if (path.endsWith("/api/profile/me")) return ok({ profile: { workEmailVerifiedAt: iso(now - DAY), referralCapacity: 3, handle: null } });
    if (path.endsWith("/api/referrer-impact/me")) return ok({ summary: { reviewed: 1, approved: 1, introductions: 1, interviews: 1, offers: 0, repliedWithin3DaysPct: 100 } });
    if (path.endsWith("/api/referrer/bonus-tracker")) return ok(tracker);
    return ok({});
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

const mount = (ui: React.ReactElement) => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })}>{ui}</QueryClientProvider>,
);

beforeEach(() => { flags.bonusPages = true; auth.isSignedIn = true; });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); onlineManager.setOnline(true); });

describe("REFERRER-why-bonus page wiring", () => {
  it("shows the employer's own bonus fact on the verified referrer setup page", async () => {
    const fetchMock = stubPages();
    mount(<ReferrerSetup />);
    expect(await screen.findByText(/Wipro's own referral programme:/)).toBeTruthy();
    expect(screen.getByText(REFERRAL_BONUS_HONESTY)).toBeTruthy();
    expect(screen.queryByText("Your referral tracker")).toBeNull();
    expect(fetchMock.mock.calls.some(([input]) => String(input).endsWith("/api/referrer/bonus-tracker"))).toBe(true);
  });

  it("shows the private referral tracker and employer fact on the verified referrer home", async () => {
    stubPages();
    mount(<ReferrerHome />);
    expect(await screen.findByRole("heading", { name: "Your referral tracker" })).toBeTruthy();
    expect(screen.getByText("Only you can see your tracker. Never ranked, never public.")).toBeTruthy();
    expect(await screen.findByText("Bonus due")).toBeTruthy();
    expect(screen.getByText("Bonus due").parentElement?.querySelector("dd")?.textContent).toBe("Up to ₹50,000");
    expect(screen.getByText(/Wipro's own referral programme:/)).toBeTruthy();
    expect(screen.getByText(REFERRAL_BONUS_HONESTY)).toBeTruthy();
  });

  it("renders neither the fact nor the tracker and makes no bonus request while BONUS_PAGES is off", async () => {
    flags.bonusPages = false;
    const fetchMock = stubPages();
    mount(<ReferrerSetup />);
    expect(await screen.findByText("Verified at Wipro")).toBeTruthy();
    expect(screen.queryByText(REFERRAL_BONUS_HONESTY)).toBeNull();
    cleanup();
    mount(<ReferrerHome />);
    expect(await screen.findAllByText("Review referral requests from people looking to join your company, when you are ready.")).toBeTruthy();
    expect(screen.queryByText("Your referral tracker")).toBeNull();
    expect(screen.queryByText(REFERRAL_BONUS_HONESTY)).toBeNull();
    expect(fetchMock.mock.calls.some(([input]) => String(input).endsWith("/api/referrer/bonus-tracker"))).toBe(false);
  });
});
