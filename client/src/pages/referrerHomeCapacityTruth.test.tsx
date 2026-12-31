// @vitest-environment jsdom
// FIRSTVISIT-referrer-settings-truth (docs/plans/FIRSTVISIT-fixes.md §2.27). Live, Dec 9 2026: the referrer home said
// "3 / 3" under "Monthly capacity remaining" while GET /api/referrer/home, the server's own monthly read model that
// /queue already follows, answered 28 used, 0 left, at capacity. The home now shows the server's numbers and state.
import React from "react";
import { cleanup, render, screen, within } from "@testing-library/react";
import { onlineManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ReferrerHome from "./ReferrerHome";
import { deriveReferrerHome, type ReferrerHomeData } from "@/components/referrer-home/referrerData";

const authState = vi.hoisted(() => ({ isSignedIn: true, userId: "11", getToken: vi.fn().mockResolvedValue("test-token") }));
vi.mock("@/_core/auth", () => ({ useAuth: () => authState }));
vi.mock("wouter", () => ({
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
  useLocation: () => ["/referrer-home", vi.fn()],
  useSearch: () => "",
}));

const ok = (json: unknown) => ({ ok: true, status: 200, json: async () => json });
const DAY = 86400000;
const iso = (ms: number) => new Date(ms).toISOString();
const waitingAsk = (id: number) => ({ id, companyDomain: "wipro.com", companyName: "Wipro", companyInitials: "W", jobFunction: null, status: "pending" as const, savedAt: null, createdAt: iso(Date.now() - DAY), updatedAt: iso(Date.now() - DAY), isClaimedByYou: false, unreadMessageCount: 0, attachmentCount: 1 });
type ServerHome = { capacity: { total: number; allocated?: number; usedThisMonth: number; left: number }; routing: { state: string }; waiting: number; expiringSoon: number };

function stubHome(options: { serverHome?: ServerHome | "down"; fresh?: unknown[]; completed?: unknown[]; impactDown?: boolean; thankYousDown?: boolean } = {}) {
  const now = Date.now();
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    const path = String(url);
    if (path.endsWith("/api/referrer/home")) return options.serverHome === "down" || !options.serverHome ? { ok: false, status: 500, json: async () => ({ error: "down" }) } : ok({ home: options.serverHome });
    if (path.split("?")[0].endsWith("/access")) return ok({ verifiedCompanyAccess: true, workEmailDomain: "wipro.com", companyName: "Wipro", companyInitials: "W" });
    if (path.endsWith("/referrer/thank-yous")) return options.thankYousDown ? { ok: false, status: 500, json: async () => ({ error: "down" }) } : ok({ thankYous: [], total: 0 });
    if (path.endsWith("/referrer-preferences")) return ok({ preferences: { referralCapacity: 3, preferAreas: ["Design"], referrerVisibility: "anon", notifyNewAsk: true, paused: false } });
    if (path.endsWith("/profile/me")) return ok({ profile: { workEmailVerifiedAt: iso(now - 20 * DAY), referralCapacity: 3 } });
    if (path.endsWith("/referrer-impact/me")) return options.impactDown ? { ok: false, status: 500, json: async () => ({ error: "down" }) } : ok({ summary: { reviewed: 2, approved: 1, introductions: 1, interviews: 0, offers: 0, repliedWithin3DaysPct: 100 } });
    if (path.includes("scope=new")) return ok({ requests: options.fresh ?? [], hasEverReviewed: true });
    if (path.includes("scope=saved")) return ok({ requests: [] });
    if (path.includes("scope=completed")) return ok({ requests: options.completed ?? [] });
    return ok({});
  }));
}

const renderHome = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })}><ReferrerHome /></QueryClientProvider>);
const bar = async () => { await screen.findByText("Verified at Wipro"); return screen.getByRole("progressbar"); };

beforeEach(() => { onlineManager.setOnline(true); authState.isSignedIn = true; });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("the referrer home shows allocated capacity", () => {
  it("does not call a full queue empty when all current slots are allocated", async () => {
    stubHome({ serverHome: { capacity: { total: 3, allocated: 3, usedThisMonth: 28, left: 0 }, routing: { state: "at_capacity" }, waiting: 0, expiringSoon: 0 } });
    renderHome();

    expect((await bar()).getAttribute("aria-label")).toBe("0 of 3 referral capacity remaining");
    expect(screen.getByText("Your referral capacity is full.")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Review referral settings" }).getAttribute("href")).toBe("/referrer-setup");
    expect(screen.queryByRole("link", { name: "Review open referrals" })).toBeNull();
  });

  it("still lists a waiting request when all current slots are allocated", async () => {
    stubHome({ serverHome: { capacity: { total: 3, allocated: 3, usedThisMonth: 28, left: 0 }, routing: { state: "at_capacity" }, waiting: 1, expiringSoon: 0 }, fresh: [waitingAsk(31)] });
    renderHome();

    expect((await bar()).getAttribute("aria-label")).toBe("0 of 3 referral capacity remaining");
    expect(screen.queryByText("Your referral capacity is full.")).toBeNull();
    expect(screen.getByRole("link", { name: "Open referral queue" }).getAttribute("href")).toBe("/queue");
  });

  it("uses current allocations, not historical monthly claims, for availability", async () => {
    stubHome({ serverHome: { capacity: { total: 3, allocated: 1, usedThisMonth: 28, left: 2 }, routing: { state: "active" }, waiting: 0, expiringSoon: 0 } });
    renderHome();

    expect((await bar()).getAttribute("aria-label")).toBe("2 of 3 referral capacity remaining");
    expect(screen.queryByText("Your referral capacity is full.")).toBeNull();
  });

  it("treats a response without allocated slots as unavailable and offers retry", async () => {
    stubHome({ serverHome: { capacity: { total: 3, usedThisMonth: 28, left: 0 }, routing: { state: "at_capacity" }, waiting: 0, expiringSoon: 0 } });
    renderHome();

    expect(await screen.findByText("We could not load your referral capacity.")).toBeTruthy();
    expect(screen.queryByRole("progressbar")).toBeNull();
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
  });

  it("does not infer capacity from the open load when the server read fails", async () => {
    stubHome({ serverHome: "down", completed: [{ id: 40, companyDomain: "wipro.com", status: "approved", isClaimedByYou: true, unreadMessageCount: 0, createdAt: iso(Date.now() - 10 * DAY) }] });
    renderHome();

    expect(await screen.findByText("We could not load your referral capacity.")).toBeTruthy();
    expect(screen.queryByRole("progressbar")).toBeNull();
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
  });

  it("keeps failed private counts unknown and offers retry", async () => {
    stubHome({ serverHome: { capacity: { total: 3, allocated: 0, usedThisMonth: 0, left: 3 }, routing: { state: "active" }, waiting: 0, expiringSoon: 0 }, impactDown: true, thankYousDown: true });
    renderHome();

    const record = await screen.findByRole("region", { name: "Your private referral record" });
    expect(within(record).getByText("Introductions").nextElementSibling?.textContent).toBe("—");
    expect(within(record).getByText("People helped").nextElementSibling?.textContent).toBe("—");
    expect(within(record).getByText("Thank-yous").nextElementSibling?.textContent).toBe("—");
    expect(screen.queryByText("Notes from people you help will appear here. Only you can see them.")).toBeNull();
    expect(screen.getAllByRole("button", { name: "Try again" }).length).toBeGreaterThan(0);
  });
});

describe("deriveReferrerHome", () => {
  const base: ReferrerHomeData = {
    access: { verified: true, domain: "wipro.com", companyName: "Wipro", companyInitials: "W" },
    preferences: { referralCapacity: 3, preferAreas: [], preferLevels: [], referrerVisibility: "anon", notifyNewAsk: true, paused: false },
    verifiedAt: iso(Date.now() - 20 * DAY), profileCapacity: 3, impact: null, fresh: [], saved: [], completed: [], hasEverReviewed: true, thankYous: null, monthlyCapacity: null,
  };

  it("keeps monthly history separate from allocated slots", () => {
    const view = deriveReferrerHome({ ...base, monthlyCapacity: { total: 3, allocated: 3, usedThisMonth: 28, left: 0, atCapacity: true } }, Date.now());

    expect([view.capacity, view.used, view.left, view.atCapacity]).toEqual([3, 28, 0, true]);
  });

  it("does not guess remaining capacity from completed requests when the server read fails", () => {
    const completed: ReferrerHomeData["completed"] = [{ id: 40, companyDomain: "wipro.com", jobFunction: null, status: "approved", createdAt: iso(Date.now() - 10 * DAY), isClaimedByYou: true, unreadMessageCount: 0 }];
    const view = deriveReferrerHome({ ...base, completed }, Date.now());

    expect([view.capacity, view.used, view.left, view.atCapacity]).toEqual([null, null, null, false]);
  });

  it("never hides waiting requests behind the at-capacity state", () => {
    const fresh: ReferrerHomeData["fresh"] = [waitingAsk(31)];
    const view = deriveReferrerHome({ ...base, fresh, monthlyCapacity: { total: 3, allocated: 3, usedThisMonth: 28, left: 0, atCapacity: true } }, Date.now());

    expect([view.left, view.atCapacity, view.waiting.length]).toEqual([0, false, 1]);
  });
});
