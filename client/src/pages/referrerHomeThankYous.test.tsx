// @vitest-environment jsdom
// FIRSTVISIT-hired-ending (docs/plans/FIRSTVISIT-fixes.md §2.22): a thank-you the seeker did not put on the wall
// still reaches the referrer's home as a count and a way to read it, never as the note itself (the wall choice is
// the seeker's; server/db.ts listReferrerThankYous counts every delivered note in `total`).
import React from "react";
import { cleanup, render, screen, within } from "@testing-library/react";
import { onlineManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ReferrerHome from "./ReferrerHome";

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
const note = (id: number, message: string) => ({ id, message, seekerName: "Avery Example", roleTitle: "Product Designer", createdAt: iso(Date.now() - DAY) });

function stubHome(wall: { thankYous: unknown[]; total: number }) {
  const now = Date.now();
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    const path = String(url);
    if (path.endsWith("/referrer/home")) return ok({ home: { capacity: { total: 3, allocated: 0, usedThisMonth: 0, left: 3 }, routing: { state: "active" }, waiting: 0, expiringSoon: 0 } });
    if (path.split("?")[0].endsWith("/access")) return ok({ verifiedCompanyAccess: true, workEmailDomain: "wipro.com", companyName: "Wipro", companyInitials: "W" });
    if (path.endsWith("/referrer/thank-yous")) return ok(wall);
    if (path.endsWith("/referrer-preferences")) return ok({ preferences: { referralCapacity: 3, preferAreas: ["Design"], referrerVisibility: "anon", notifyNewAsk: true, paused: false } });
    if (path.endsWith("/profile/me")) return ok({ profile: { workEmailVerifiedAt: iso(now - 20 * DAY), referralCapacity: 3 } });
    if (path.endsWith("/referrer-impact/me")) return ok({ summary: { reviewed: 2, approved: 1, introductions: 1, interviews: 0, offers: 0, repliedWithin3DaysPct: 100 } });
    if (path.includes("scope=new")) return ok({ requests: [], hasEverReviewed: true });
    if (path.includes("scope=saved")) return ok({ requests: [] });
    if (path.includes("scope=completed")) return ok({ requests: [{ id: 40, companyDomain: "wipro.com", status: "closed", isClaimedByYou: true, unreadMessageCount: 1, createdAt: iso(now - 10 * DAY) }] });
    return ok({});
  }));
}

async function thankYouCard() {
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })}><ReferrerHome /></QueryClientProvider>);
  await screen.findByText("Referral capacity remaining");
  return within(screen.getByRole("region", { name: "Your private thank-you notes" }));
}

beforeEach(() => { onlineManager.setOnline(true); authState.isSignedIn = true; });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("the referrer home tells them about every thank-you they received", () => {
  it("points to the conversation when the only thank-you was not put on the wall", async () => {
    stubHome({ thankYous: [], total: 1 });
    const card = await thankYouCard();

    expect(card.getByText("1 thank-you is in its conversation.")).toBeTruthy();
    expect(card.getByRole("link", { name: "Open your inbox" }).getAttribute("href")).toBe("/inbox");
    expect(card.queryByText(/Notes from people you help will appear here/)).toBeNull();
  });

  it("uses the plural for several", async () => {
    stubHome({ thankYous: [], total: 3 });
    const card = await thankYouCard();

    expect(card.getByText("3 thank-yous are in their conversations.")).toBeTruthy();
  });

  it("shows the wall notes and says how many more are in conversations", async () => {
    stubHome({ thankYous: [note(1, "You opened the door.")], total: 3 });
    const card = await thankYouCard();

    expect(card.getByText(/You opened the door\./)).toBeTruthy();
    expect(card.getByText("2 more are in their conversations.")).toBeTruthy();
    expect(card.getByRole("link", { name: "Open your inbox" }).getAttribute("href")).toBe("/inbox");
  });

  it("never shows a note the seeker kept off the wall", async () => {
    stubHome({ thankYous: [], total: 1 });
    const card = await thankYouCard();

    expect(card.queryByText(/“/)).toBeNull();
    expect(card.queryByRole("listitem")).toBeNull();
  });

  it("keeps the empty state when nothing was received", async () => {
    stubHome({ thankYous: [], total: 0 });
    const card = await thankYouCard();

    expect(card.getByText("Notes from people you help will appear here. Only you can see them.")).toBeTruthy();
    expect(card.queryByRole("link", { name: "Open your inbox" })).toBeNull();
  });

  it("adds nothing when every thank-you is already on the wall", async () => {
    stubHome({ thankYous: [note(1, "You opened the door.")], total: 1 });
    const card = await thankYouCard();

    expect(card.getByText(/You opened the door\./)).toBeTruthy();
    expect(card.queryByText(/more (is|are) in/)).toBeNull();
    expect(card.queryByRole("link", { name: "Open your inbox" })).toBeNull();
  });
});
