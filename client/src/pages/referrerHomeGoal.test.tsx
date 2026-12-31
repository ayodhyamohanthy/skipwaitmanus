// @vitest-environment jsdom
// D-048-K-referrer-home: the released home and setup are the only route bodies.
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { onlineManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ReferrerHome from "./ReferrerHome";
import ReferrerSetup from "./ReferrerSetup";
import { assertGoalPage } from "@/test/goalPageContract";
import { REFERRER_MONEY_SENTENCE } from "@shared/moneyCopy";
import { REFERRAL_DESK_PITCH } from "@shared/referralDesk";
import { hasReferrerPreferences, referrerPreferencesSchema } from "@/components/referrer-home/referrerData";
import { GOAL_PAGE as HOME_GOAL } from "./goal/referrer-home/GoalReferrerHome";
import { GOAL_PAGE as SETUP_GOAL } from "./goal/referrer-home/GoalReferrerSetup";
import type * as ColleagueInviteContract from "@shared/colleagueInvite";
const impactCard = vi.hoisted(() => ({ enabled: false }));
vi.mock("@/lib/shareFlags", () => ({ get SHARE_IMPACT_CARD() { return impactCard.enabled; } }));

const colleagueInvite = vi.hoisted(() => ({ enabled: false }));
vi.mock("@shared/colleagueInvite", async importOriginal => ({
  ...await importOriginal<typeof ColleagueInviteContract>(),
  get COLLEAGUE_INVITE_ENABLED() { return colleagueInvite.enabled; },
}));

const authState = vi.hoisted(() => ({ isSignedIn: true, userId: "11", getToken: vi.fn().mockResolvedValue("test-token") }));
vi.mock("@/_core/auth", () => ({ useAuth: () => authState }));
vi.mock("wouter", () => ({
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
  useLocation: () => ["/referrer-home", vi.fn()],
  useSearch: () => "",
}));

const ok = (json: unknown) => ({ ok: true, status: 200, json: async () => json });
const renderWithQuery = (ui: React.ReactElement) => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })}>{ui}</QueryClientProvider>);
const DAY = 86400000;
const iso = (ms: number) => new Date(ms).toISOString();
const publicRefFor = (id: number) => (id === 31 ? "R-8F3K2" : `R-${String(id).padStart(5, "0")}`);
const ask = (id: number, createdMs: number, extra: Record<string, unknown> = {}) => ({ id, publicRef: publicRefFor(id), companyDomain: "wipro.com", companyName: "Wipro", companyInitials: "W", status: "pending", savedAt: null, createdAt: iso(createdMs), updatedAt: iso(createdMs), isClaimedByYou: false, unreadMessageCount: 0, attachmentCount: 1, ...extra });
const unavailable = async () => ({ ok: false, status: 503, json: async () => ({ error: "Service unavailable" }) });
const originalOnlineDescriptor = Object.getOwnPropertyDescriptor(window.navigator, "onLine");

function setOffline() {
  Object.defineProperty(window.navigator, "onLine", { configurable: true, value: false });
  window.dispatchEvent(new Event("offline"));
}

type HomeStub = { verified?: boolean; paused?: boolean; reverifyDays?: number; fresh?: unknown[]; neverReviewed?: boolean | null; areas?: string[]; capacity?: number; notifyNewAsk?: boolean; atCapacity?: boolean; allocated?: number; domain?: string; companyName?: string | null; openReferralsAvailable?: boolean; referrerSearchAvailable?: boolean; profileHandle?: string | null; profileDown?: boolean; thankYouTotal?: number };
function stubHome(options: HomeStub = {}) {
  const now = Date.now();
  const preferences = { referralCapacity: options.capacity ?? 3, preferAreas: options.areas ?? ["Design"], preferLevels: [], referrerVisibility: "anon", notifyNewAsk: options.notifyNewAsk ?? true, paused: options.paused ?? false };
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    const path = String(url);
    if (path.includes("/company-referrals/access")) {
      const domain = options.domain ?? "wipro.com";
      const companyName = options.companyName === undefined ? "Wipro" : options.companyName;
      const openReferrals = options.openReferralsAvailable === undefined ? {} : { openReferralsAvailable: options.openReferralsAvailable };
      const referrerSearch = options.referrerSearchAvailable === undefined ? {} : { referrerSearchAvailable: options.referrerSearchAvailable };
      return ok(options.verified === false ? { verifiedCompanyAccess: false, workEmailDomain: null, companyName: null, companyInitials: null } : { verifiedCompanyAccess: true, workEmailDomain: domain, companyName, companyInitials: companyName ? "W" : null, ...openReferrals, ...referrerSearch });
    }
    if (path.includes("/api/open-referrals/referrer/cards")) return ok({ companySlug: "wipro", companyName: "Wipro", cards: [], nextCursor: null });
    if (path.endsWith("/referrer/thank-yous")) return ok({ thankYous: [], total: options.thankYouTotal ?? 0 });
    if (path.endsWith("/referrer/home")) {
      const total = preferences.referralCapacity;
      const allocated = options.atCapacity ? total : options.allocated ?? 0;
      return ok({ home: { capacity: { total, allocated, usedThisMonth: 0, left: Math.max(0, total - allocated) }, routing: { state: options.atCapacity ? "at_capacity" : "active" }, waiting: 0, expiringSoon: 0 } });
    }
    if (path.endsWith("/referrer-preferences") && init?.method === "PUT") return ok({ preferences: { ...preferences, ...JSON.parse(String(init.body)) } });
    if (path.endsWith("/referrer-preferences")) return ok({ preferences });
    if (path.endsWith("/profile/me")) {
      if (options.profileDown) return unavailable();
      return ok({ profile: { workEmailVerifiedAt: options.reverifyDays === undefined ? iso(now - 20 * DAY) : iso(now - (30 - options.reverifyDays) * DAY), referralCapacity: 3, ...(options.profileHandle ? { handle: options.profileHandle } : {}) } });
    }
    if (path.endsWith("/referrer-impact/me")) return ok({ summary: { reviewed: options.neverReviewed ? 0 : 2, approved: 1, introductions: 1, interviews: 0, offers: 0, repliedWithin3DaysPct: 100 } });
    if (path.includes("scope=new")) return ok({ requests: options.fresh ?? [ask(31, now - 2 * DAY), ask(32, now - 2 * DAY, { expiresAt: iso(now + 5 * HOUR) })], hasEverReviewed: options.neverReviewed === null ? undefined : !options.neverReviewed });
    if (path.includes("scope=saved")) return ok({ requests: [] });
    if (path.includes("scope=completed")) return ok({ requests: options.neverReviewed ? [] : [{ id: 40, companyDomain: "wipro.com", status: "approved", isClaimedByYou: true, unreadMessageCount: 0, createdAt: iso(now - 10 * DAY) }] });
    return ok({});
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}
const HOUR = 3600000;

beforeEach(() => { onlineManager.setOnline(true); authState.isSignedIn = true; colleagueInvite.enabled = false; impactCard.enabled = false; });
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  if (originalOnlineDescriptor) Object.defineProperty(window.navigator, "onLine", originalOnlineDescriptor);
  else Reflect.deleteProperty(window.navigator, "onLine");
  window.dispatchEvent(new Event("online"));
  onlineManager.setOnline(true);
});

describe("Goal /referrer-home retirement", () => {
  it("renders the goal page without a surface override", async () => {
    stubHome();
    const { container } = renderWithQuery(<ReferrerHome />);
    expect(await screen.findByText(HOME_GOAL.goalLine)).toBeTruthy();
    expect(screen.queryByText("Waiting for you")).toBeNull();
    assertGoalPage(container, HOME_GOAL);
  });
});

describe("Goal /referrer-home", () => {
  it("leads referrer home and setup with the referral desk pitch (D-553, REFERRER-desk-pitch)", () => {
    expect(HOME_GOAL.goalLine).toBe(REFERRAL_DESK_PITCH);
    expect(SETUP_GOAL.goalLine).toBe(REFERRAL_DESK_PITCH);
  });

  it("recognizes only parsed saved areas as completed preferences", () => {
    expect(hasReferrerPreferences(null)).toBe(false);
    expect(hasReferrerPreferences(undefined)).toBe(false);
    expect(hasReferrerPreferences(referrerPreferencesSchema.parse({ referralCapacity: 8, preferLevels: ["Senior"] }))).toBe(false);
    expect(hasReferrerPreferences(referrerPreferencesSchema.parse({ preferAreas: ["Retired area"] }))).toBe(false);
    expect(hasReferrerPreferences(referrerPreferencesSchema.parse({ preferAreas: ["Design"], notifyNewAsk: false, paused: true }))).toBe(true);
  });

  it.each([true, false])("D-492: keeps saved idle referrers set up with notifyNewAsk=%s", async notifyNewAsk => {
    stubHome({ fresh: [], capacity: 8, neverReviewed: true, notifyNewAsk, atCapacity: false });
    const { container } = renderWithQuery(<ReferrerHome />);
    expect(await screen.findByText("Verified at Wipro")).toBeTruthy();
    expect(screen.getByRole("progressbar").getAttribute("aria-valuetext")).toBe("8 of 8 remaining");
    expect(screen.queryByRole("link", { name: "Set referral preferences" })).toBeNull();
    expect(screen.getByText("Your referral preferences are saved. You can update them whenever you need.")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Edit referral settings" }).getAttribute("href")).toBe("/referrer-setup");
    // REFER-home-verify-inline-targets (D-1360): the saved-preferences empty-queue link needs a 44x44 phone hit box.
    expect(screen.getByRole("link", { name: "Edit referral settings" }).className.split(/\s+/)).toContain("g-hit");
    expect(container.querySelectorAll("[data-g-primary]")).toHaveLength(0);
    expect(screen.getAllByRole("heading", { name: "Your next step" })).toHaveLength(1);
    expect(container.textContent).not.toMatch(/we.?ll email you/i);
  });

  it.each([{ areas: [] }, { areas: ["Retired area"] }])("D-492: offers setup without parsed saved areas despite capacity 8 ($areas)", async ({ areas }) => {
    stubHome({ fresh: [], areas, capacity: 8, neverReviewed: true });
    const { container } = renderWithQuery(<ReferrerHome />);
    const setup = await screen.findByRole("link", { name: "Set referral preferences" });
    expect(setup.getAttribute("href")).toBe("/referrer-setup");
    expect(screen.queryByRole("link", { name: "Edit referral settings" })).toBeNull();
    assertGoalPage(container, HOME_GOAL);
  });

  it.each([
    { paused: true, atCapacity: true, waiting: false, label: "Review referral settings", href: "/referrer-setup" },
    { paused: true, atCapacity: false, waiting: true, label: "Open referral queue", href: "/queue" },
    { paused: true, atCapacity: false, waiting: false, label: "Review referral settings", href: "/referrer-setup" },
  ])("D-492: preserves the next-step priority for $label", async ({ paused, atCapacity, waiting, label, href }) => {
    stubHome({ paused, atCapacity, fresh: waiting ? [ask(31, Date.now() - DAY)] : [] });
    const { container } = renderWithQuery(<ReferrerHome />);
    expect((await screen.findByRole("link", { name: label })).getAttribute("href")).toBe(href);
    expect(screen.queryByRole("link", { name: "Set referral preferences" })).toBeNull();
    expect(container.textContent).not.toMatch(/we.?ll email you/i);
    assertGoalPage(container, HOME_GOAL);
  });

  it("mounts the optional impact card only for enabled, verified access", async () => {
    const fetchMock = stubHome();
    const off = renderWithQuery(<ReferrerHome />);
    await screen.findByText("Your private record");
    expect(fetchMock.mock.calls.some(([path]) => path === "/api/referrer/impact-card")).toBe(false);
    off.unmount();
    impactCard.enabled = true;
    const verified = renderWithQuery(<ReferrerHome />);
    expect(await screen.findByRole("heading", { name: "Your impact, shareable" })).toBeTruthy();
    await waitFor(() => expect(fetchMock.mock.calls.some(([path]) => path === "/api/referrer/impact-card")).toBe(true));
    verified.unmount();
    const unverifiedFetch = stubHome({ verified: false });
    renderWithQuery(<ReferrerHome />);
    await screen.findByText("Verify a work email to begin.");
    expect(screen.queryByRole("heading", { name: "Your impact, shareable" })).toBeNull();
    expect(unverifiedFetch.mock.calls.some(([path]) => path === "/api/referrer/impact-card")).toBe(false);
  });
  it("uses the goal-page contract, verified and count primitives, and approved no-payout copy", async () => {
    stubHome();
    const { container } = renderWithQuery(<ReferrerHome />);
    expect(await screen.findByText("Referral requests waiting for your review")).toBeTruthy();
    expect(screen.getByText(HOME_GOAL.goalLine)).toBeTruthy();
    expect(screen.getByText("Referral requests waiting for your review")).toBeTruthy();
    expect(screen.getByText("Expiring soon")).toBeTruthy();
    expect((await screen.findByRole("link", { name: /^Private referral request\s*R-8F3K2/ })).getAttribute("href")).toBe("/queue?request=31");
    expect(screen.getByText("Your private record")).toBeTruthy();
    expect(screen.getByText("Never ranked. Never public.")).toBeTruthy();
    expect(screen.getByTestId("goal-verified-mark")).toBeTruthy();
    expect(screen.getAllByTestId("goal-num").length).toBeGreaterThan(0);
    expect(screen.getByText(REFERRER_MONEY_SENTENCE)).toBeTruthy();
    assertGoalPage(container, HOME_GOAL);
    expect(container.querySelector('[data-skipwait-screen="referrer-home"].g-scope')).toBeTruthy();
    expect(container.querySelector("main.bg-white")).toBeNull();
    const userCopy = (container.textContent ?? "").replace(REFERRER_MONEY_SENTENCE, "");
    expect(userCopy).not.toMatch(/\basks?\b/i);
    expect(container.textContent).not.toMatch(/\bcredits?\b/i);
  });

  it("keeps the current invite while off, then offers only the verified company's colleague link when on", async () => {
    const fetch = stubHome();
    const first = renderWithQuery(<ReferrerHome />);
    const inviteLink = await screen.findByRole("link", { name: "Invite someone inside" });
    expect(inviteLink).toBeTruthy();
    // REFER-home-verify-inline-targets (D-1360): the colleague-invite fallback link needs a 44x44 phone hit box.
    expect(inviteLink.className.split(/\s+/)).toContain("g-hit");
    expect(fetch.mock.calls.some(([path]) => path === "/api/referrer/colleague-invite")).toBe(false);
    first.unmount();
    colleagueInvite.enabled = true;
    renderWithQuery(<ReferrerHome />);
    expect(await screen.findByRole("heading", { name: "Bring a colleague at Wipro" })).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Invite someone inside" })).toBeNull();
    expect(screen.getByRole("link", { name: "Open company sign-in" }).getAttribute("href")).toBe("https://skipwait.me/referrer?company=wipro.com");
  });

  it("gives the Open your inbox link a 44px phone hit box when notes are only in conversations (D-1360)", async () => {
    stubHome({ thankYouTotal: 2 });
    renderWithQuery(<ReferrerHome />);
    const inbox = await screen.findByRole("link", { name: "Open your inbox" });
    expect(inbox.getAttribute("href")).toBe("/inbox");
    expect(inbox.className.split(/\s+/)).toContain("g-hit");
  });

  // BUG #3154 (live QA): the demo referrer is a verified account whose domain is not a listed company and is
  // excluded from Open to referrals. The cards route answers 403 by design, so the home must not ask it.
  it("does not request open referral cards for a verified referrer the server says cannot see them", async () => {
    const fetchMock = stubHome({ verified: true, domain: "reviewer.skipwait.me", companyName: null, openReferralsAvailable: false });
    renderWithQuery(<ReferrerHome />);
    expect(await screen.findByText("Referral requests waiting for your review")).toBeTruthy();
    await waitFor(() => expect(fetchMock.mock.calls.some(([path]) => String(path).includes("/company-referrals/access"))).toBe(true));
    expect(fetchMock.mock.calls.some(([path]) => String(path).includes("/api/open-referrals/referrer/cards"))).toBe(false);
    expect(screen.queryByTestId("open-candidates")).toBeNull();
  });

  it("does not request open referral cards when the server has not granted availability", async () => {
    const fetchMock = stubHome({ verified: true });
    renderWithQuery(<ReferrerHome />);
    expect(await screen.findByText("Referral requests waiting for your review")).toBeTruthy();
    await waitFor(() => expect(fetchMock.mock.calls.some(([path]) => String(path).includes("/company-referrals/access"))).toBe(true));
    expect(fetchMock.mock.calls.some(([path]) => String(path).includes("/api/open-referrals/referrer/cards"))).toBe(false);
  });

  it("requests open referral cards once the server grants availability", async () => {
    const fetchMock = stubHome({ verified: true, openReferralsAvailable: true });
    renderWithQuery(<ReferrerHome />);
    expect(await screen.findByTestId("open-candidates")).toBeTruthy();
    await waitFor(() => expect(fetchMock.mock.calls.some(([path]) => String(path).includes("/api/open-referrals/referrer/cards"))).toBe(true));
  });

  // BUG-3347 (live QA): the demo/sandbox referrer is verified but the candidate-search routes answer 403 by design.
  // The home must mount no entry and make no aggregate request unless the server grants availability.
  it("does not request candidate search for a verified demo referrer the server says cannot use it (BUG-3347)", async () => {
    const fetchMock = stubHome({ verified: true, domain: "reviewer.skipwait.me", companyName: null, referrerSearchAvailable: false });
    renderWithQuery(<ReferrerHome />);
    expect(await screen.findByText("Referral requests waiting for your review")).toBeTruthy();
    await waitFor(() => expect(fetchMock.mock.calls.some(([path]) => String(path).includes("/company-referrals/access"))).toBe(true));
    expect(fetchMock.mock.calls.some(([path]) => String(path).includes("/referrer-search/aggregate"))).toBe(false);
    expect(screen.queryByTestId("find-candidates-entry")).toBeNull();
  });

  it("does not request candidate search when the server has not granted availability", async () => {
    const fetchMock = stubHome({ verified: true });
    renderWithQuery(<ReferrerHome />);
    expect(await screen.findByText("Referral requests waiting for your review")).toBeTruthy();
    await waitFor(() => expect(fetchMock.mock.calls.some(([path]) => String(path).includes("/company-referrals/access"))).toBe(true));
    expect(fetchMock.mock.calls.some(([path]) => String(path).includes("/referrer-search/aggregate"))).toBe(false);
    expect(screen.queryByTestId("find-candidates-entry")).toBeNull();
  });

  it("requests candidate search once the server grants availability", async () => {
    const fetchMock = stubHome({ verified: true, referrerSearchAvailable: true });
    renderWithQuery(<ReferrerHome />);
    expect(await screen.findByTestId("find-candidates-entry")).toBeTruthy();
    await waitFor(() => expect(fetchMock.mock.calls.some(([path]) => String(path).includes("/referrer-search/aggregate"))).toBe(true));
  });

  it("routes signed-out requests through the employer-policy door; only the public passkey availability probe runs", async () => {
    authState.isSignedIn = false;
    const fetchMock = vi.fn(async (..._args: unknown[]) => ({ ok: true, status: 200, json: async () => ({ enabled: false }) }));
    vi.stubGlobal("fetch", fetchMock);
    renderWithQuery(<ReferrerHome />);
    const link = screen.getByRole("link", { name: "Sign in with work email" });
    expect(link.getAttribute("href")).toBe("/refer?returnTo=%2Freferrer-home");
    // PERF-phone-budget-2500-next: the probe loads with the signed-out branch's lazy chunk.
    await waitFor(() => expect(fetchMock.mock.calls.map(call => String(call[0]))).toEqual(["/api/auth/passkey/referrer/availability"]));
  });

  it("gates unverified employees on work-email verification", async () => {
    stubHome({ verified: false });
    renderWithQuery(<ReferrerHome />);
    expect(await screen.findByText("Verify a work email to begin.")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Verify work email" }).getAttribute("href")).toBe("/verify?returnTo=%2Freferrer-home");
    expect(screen.queryByTestId("goal-referrer-sample-rows")).toBeNull();
  });

  it("offers Verified work history and Share a referral drive to a verified referrer", async () => {
    stubHome({ fresh: [] });
    renderWithQuery(<ReferrerHome />);
    expect(await screen.findByText("Verified at Wipro")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Verified work history" }).getAttribute("href")).toBe("/verified-history");
    expect(screen.getByRole("link", { name: "Share a referral drive" }).getAttribute("href")).toBe("/drives/new");
  });

  it("offers the public referrals link to a verified referrer", async () => {
    stubHome({ fresh: [] });
    renderWithQuery(<ReferrerHome />);
    expect(await screen.findByText("Verified at Wipro")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Public referrals link" }).getAttribute("href")).toBe("/referrer/wall-link");
  });

  it("gives the four quick links a 44px phone target", async () => {
    stubHome({ fresh: [] });
    renderWithQuery(<ReferrerHome />);
    expect(await screen.findByText("Verified at Wipro")).toBeTruthy();
    for (const name of ["Verified work history", "Share a referral drive", "Public referrals link", "Full referral queue"]) {
      expect(screen.getByRole("link", { name }).className, name).toContain("max-gdesk:min-h-11");
    }
  });

  it("shows the Become a referrer link only before verification", async () => {
    stubHome({ verified: false });
    const { unmount } = renderWithQuery(<ReferrerHome />);
    expect(await screen.findByText("Verify a work email to begin.")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Become a referrer" }).getAttribute("href")).toBe("/verify?returnTo=%2Freferrer-home");
    unmount();
    stubHome({ fresh: [] });
    renderWithQuery(<ReferrerHome />);
    expect(await screen.findByText("Verified at Wipro")).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Become a referrer" })).toBeNull();
  });

  it("never shows sample rows: a verified referrer who has never reviewed sees the honest empty state (D-371)", async () => {
    stubHome({ fresh: [], neverReviewed: true });
    renderWithQuery(<ReferrerHome />);
    expect(await screen.findByTestId("goal-empty-state")).toBeTruthy();
    expect(screen.queryByTestId("goal-referrer-sample-rows")).toBeNull();
    expect(screen.queryByText("SAMPLE · NOT REAL REFERRAL REQUESTS")).toBeNull();
    expect(screen.queryAllByText("SAMPLE")).toHaveLength(0);
    expect(screen.queryByText(/Examples only/)).toBeNull();
    expect(screen.queryByText(/A\. Sample|B\. Example/)).toBeNull();
    expect(screen.queryByRole("link", { name: /Sample/ })).toBeNull();
    expect(document.body.textContent).not.toMatch(/NOT REAL/);
    expect(screen.getByText("Referral requests waiting").parentElement?.textContent).toBe("0Referral requests waiting");
    expect(screen.getByRole("progressbar").getAttribute("aria-valuetext")).toBe("3 of 3 remaining");
  });

  it("says new referral requests reach verified referrers privately", async () => {
    const fetchMock = stubHome({ fresh: [] });
    const homeImplementation = fetchMock.getMockImplementation();
    if (!homeImplementation) throw new Error("Expected the home stub implementation.");
    // New by impact, but not the explicit sample state (hasEverReviewed=false).
    fetchMock.mockImplementation((url, init) => String(url).endsWith("/referrer-impact/me")
      ? Promise.resolve(ok({ summary: { reviewed: 0, approved: 0, introductions: 0, interviews: 0, offers: 0, repliedWithin3DaysPct: 0 } }))
      : homeImplementation(url, init));
    renderWithQuery(<ReferrerHome />);
    expect(await screen.findByText("Your first referral request will appear here.")).toBeTruthy();
    expect(screen.getByTestId("goal-empty-state").textContent).toContain("Referral requests for Wipro now reach you privately. Share your profile when you are ready.");
    expect(screen.queryByText(/People can find verified referrers/)).toBeNull();
  });

  it("links the first-time empty state to the public profile when the handle is known", async () => {
    stubHome({ fresh: [], neverReviewed: true, profileHandle: "kavya-menon" });
    renderWithQuery(<ReferrerHome />);
    expect(await screen.findByText("Your first referral request will appear here.")).toBeTruthy();
    expect(screen.getByTestId("goal-empty-state").textContent).toContain("Referral requests for Wipro now reach you privately. Share your profile when you are ready.");
    expect(screen.getByRole("link", { name: "Share my profile" }).getAttribute("href")).toBe("/p/kavya-menon");
  });

  it("links the first-time empty state to the handle step when no handle is set", async () => {
    stubHome({ fresh: [], neverReviewed: true });
    renderWithQuery(<ReferrerHome />);
    expect(await screen.findByText("Your first referral request will appear here.")).toBeTruthy();
    expect(screen.getByTestId("goal-empty-state")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Share my profile" }).getAttribute("href")).toBe("/profile?focus=handle");
  });

  it("keeps the first-time empty state and handle-step link when the profile read fails", async () => {
    stubHome({ fresh: [], neverReviewed: true, profileDown: true });
    renderWithQuery(<ReferrerHome />);
    expect(await screen.findByText("Your first referral request will appear here.")).toBeTruthy();
    expect(screen.getByTestId("goal-empty-state")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Share my profile" }).getAttribute("href")).toBe("/profile?focus=handle");
  });

  it("resumes a paused queue with a real preferences write", async () => {
    const fetchMock = stubHome({ paused: true });
    renderWithQuery(<ReferrerHome />);
    expect(await screen.findByText("New referral requests are paused. Open conversations remain available.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Resume$/ }));
    await waitFor(() => expect(fetchMock.mock.calls.some(call => String(call[0]).endsWith("/referrer-preferences") && call[1]?.method === "PUT" && String(call[1]?.body).includes('"paused":false'))).toBeTruthy());
  });

  // REFER-home-paused-empty-copy (D-153): a paused first-time employee must not read that
  // referral requests "now reach" them; the first-use body reflects the pause and keeps the profile action.
  it("tells a paused first-time employee that new referral requests are paused", async () => {
    stubHome({ fresh: [], neverReviewed: true, paused: true, profileHandle: "kavya-menon" });
    renderWithQuery(<ReferrerHome />);
    const empty = await screen.findByTestId("goal-empty-state");
    expect(empty.textContent).toContain("Your first referral request will appear here.");
    expect(empty.textContent).toContain("New referral requests are paused. Resume when you are ready. Open conversations remain available.");
    expect(empty.textContent).not.toContain("now reach you privately");
    expect(screen.getByText("New referral requests are paused. Open conversations remain available.")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Share my profile" }).getAttribute("href")).toBe("/p/kavya-menon");
  });

  it("replaces the paused first-use sentence with the active one after Resume succeeds", async () => {
    const fetchMock = stubHome({ fresh: [], neverReviewed: true, paused: true });
    renderWithQuery(<ReferrerHome />);
    const empty = await screen.findByTestId("goal-empty-state");
    expect(empty.textContent).toContain("New referral requests are paused. Resume when you are ready. Open conversations remain available.");
    fireEvent.click(screen.getByRole("button", { name: /Resume$/ }));
    await waitFor(() => expect(screen.getByTestId("goal-empty-state").textContent).toContain("Referral requests for Wipro now reach you privately. Share your profile when you are ready."));
    expect(screen.getByTestId("goal-empty-state").textContent).not.toContain("Resume when you are ready");
    expect(fetchMock.mock.calls.some(call => String(call[0]).endsWith("/referrer-preferences") && call[1]?.method === "PUT" && String(call[1]?.body).includes('"paused":false'))).toBeTruthy();
  });

  it("keeps the paused first-use sentence when Resume fails", async () => {
    const fetchMock = stubHome({ fresh: [], neverReviewed: true, paused: true });
    const homeImplementation = fetchMock.getMockImplementation();
    if (!homeImplementation) throw new Error("Expected the home stub implementation.");
    fetchMock.mockImplementation((url, init) => String(url).endsWith("/referrer-preferences") && init?.method === "PUT"
      ? Promise.resolve({ ok: false, status: 500, json: async () => ({ error: "We could not save your referrer settings" }) })
      : homeImplementation(url, init));
    renderWithQuery(<ReferrerHome />);
    const empty = await screen.findByTestId("goal-empty-state");
    expect(empty.textContent).toContain("New referral requests are paused. Resume when you are ready. Open conversations remain available.");
    fireEvent.click(screen.getByRole("button", { name: /Resume$/ }));
    expect(await screen.findByText("We could not save your referrer settings")).toBeTruthy();
    const after = screen.getByTestId("goal-empty-state");
    expect(after.textContent).toContain("New referral requests are paused. Resume when you are ready. Open conversations remain available.");
    expect(after.textContent).not.toContain("now reach you privately");
  });

  it("keeps pending rows visible while paused", async () => {
    stubHome({ fresh: [ask(31, Date.now() - DAY)], paused: true });
    renderWithQuery(<ReferrerHome />);
    expect(await screen.findByText("New referral requests are paused. Open conversations remain available.")).toBeTruthy();
    expect(screen.getByRole("link", { name: /R-8F3K2/ })).toBeTruthy();
    expect(screen.queryByTestId("goal-empty-state")).toBeNull();
  });

  it.each([false, null])("shows an honest empty state without samples when neverReviewed is %s", async (neverReviewed) => {
    stubHome({ fresh: [], neverReviewed });
    renderWithQuery(<ReferrerHome />);
    expect(await screen.findByTestId("goal-empty-state")).toBeTruthy();
    expect(screen.getByText("No referral requests right now.")).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Share my profile" })).toBeNull();
    expect(screen.queryByTestId("goal-referrer-sample-rows")).toBeNull();
  });

  it("keeps the loading state visible while the home request is stalled", () => {
    vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>(() => {})));
    renderWithQuery(<ReferrerHome />);
    expect(screen.getByTestId("goal-skeleton-rows")).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Set referral preferences" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Edit referral settings" })).toBeNull();
  });

  it("renders the error state and retries the real home query", async () => {
    const fetchMock = stubHome();
    const successImplementation = fetchMock.getMockImplementation();
    if (!successImplementation) throw new Error("Expected the home stub implementation.");
    let shouldFail = true;
    fetchMock.mockImplementation((url, init) => shouldFail ? unavailable() : successImplementation(url, init));
    renderWithQuery(<ReferrerHome />);
    expect(await screen.findByTestId("goal-error-state")).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Set referral preferences" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Edit referral settings" })).toBeNull();
    const callsBeforeRetry = fetchMock.mock.calls.length;
    shouldFail = false;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText(HOME_GOAL.goalLine)).toBeTruthy();
    expect(fetchMock.mock.calls.length).toBeGreaterThan(callsBeforeRetry);
  });

  it("keeps verified referrers out of setup when only the preferences read fails", async () => {
    const fetchMock = stubHome({ fresh: [] });
    const homeImplementation = fetchMock.getMockImplementation();
    if (!homeImplementation) throw new Error("Expected the home stub implementation.");
    fetchMock.mockImplementation((url, init) => String(url).endsWith("/referrer-preferences") ? unavailable() : homeImplementation(url, init));
    renderWithQuery(<ReferrerHome />);
    expect(await screen.findByTestId("goal-error-state")).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Set referral preferences" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Edit referral settings" })).toBeNull();
    expect(screen.queryByText("Verify a work email to begin.")).toBeNull();
  });

  it("R1: the capacity bar shows what remains and states it in its aria-label", async () => {
    stubHome({ allocated: 1 });
    renderWithQuery(<ReferrerHome />);
    expect(await screen.findByText("Referral capacity remaining")).toBeTruthy();
    // Stub: capacity 3, one allocated slot, so 2 of 3 remain.
    const bar = screen.getByRole("progressbar");
    expect(bar.getAttribute("aria-label")).toBe("2 of 3 referral capacity remaining");
    expect(bar.getAttribute("aria-valuenow")).toBe("2");
    expect(bar.getAttribute("aria-valuemin")).toBe("0");
    expect(bar.getAttribute("aria-valuemax")).toBe("3");
    expect(bar.getAttribute("aria-valuetext")).toBe("2 of 3 remaining");
    const fill = bar.firstElementChild as HTMLElement | null;
    expect(fill?.style.width).toBe(`${(2 / 3) * 100}%`);
  });

  it("describes a complete request by its checks and warns on a different field, never claiming Strong", async () => {
    stubHome({ fresh: [ask(31, Date.now() - DAY, { askStrength: "strong", differentField: true })] });
    renderWithQuery(<ReferrerHome />);
    const meta = await screen.findByTestId("goal-referrer-row-meta");
    expect(meta.textContent).toContain("Request complete");
    expect(meta.textContent).toContain("Different field");
    expect(meta.textContent).not.toMatch(/Strong|referral fit/i);
  });

  it("keeps a partial request free of any fit or strength claim", async () => {
    stubHome({ fresh: [ask(31, Date.now() - DAY, { askStrength: "good", differentField: false })] });
    renderWithQuery(<ReferrerHome />);
    const meta = await screen.findByTestId("goal-referrer-row-meta");
    expect(meta.textContent).not.toMatch(/Strong|Good|Basic|referral fit|Request complete/i);
  });

  it("R2: a titled referral request keeps its Ref ID first in the row metadata, visible at mobile width", async () => {
    const now = Date.now();
    stubHome({ fresh: [ask(31, now - 2 * DAY, { jobTitle: "Senior Product Designer", jobFunction: "design" })] });
    renderWithQuery(<ReferrerHome />);
    const link = await screen.findByRole("link", { name: /^Senior Product Designer\s*R-8F3K2/ });
    expect(link.textContent).toContain("Senior Product Designer");
    // WCAG 2.5.3 label in name (#2065): the row is named by the text a person sees, never a different aria-label.
    expect(link.hasAttribute("aria-label")).toBe(false);
    const meta = link.querySelector('[data-testid="goal-referrer-row-meta"]') as HTMLElement | null;
    expect(meta).toBeTruthy();
    expect((meta?.textContent ?? "").startsWith("R-8F3K2")).toBe(true);
    // No responsive class may hide the Ref ID below the desktop breakpoint (390px).
    const ref = meta?.querySelector('[data-testid="goal-referrer-row-ref"]') as HTMLElement | null;
    expect(ref?.textContent).toBe("R-8F3K2");
    for (let node: HTMLElement | null = ref; node && node !== link; node = node.parentElement) {
      expect(node.className).not.toMatch(/(^|\s)(hidden|sr-only)(\s|$)/);
    }
    // The longer metadata line must truncate inside its column, never widen the row past it
    // (seen in the 1280/390 captures): the grid item opts out of its min-content minimum.
    expect(link.parentElement?.tagName).toBe("LI");
    expect(link.parentElement?.className).toMatch(/(^|\s)min-w-0(\s|$)/);
  });

  it("R2: an untitled referral request also leads its metadata with the Ref ID, named once (390 truncates the title)", async () => {
    const now = Date.now();
    stubHome({ fresh: [ask(31, now - 2 * DAY)] });
    renderWithQuery(<ReferrerHome />);
    const link = await screen.findByRole("link", { name: /^Private referral request\s*R-8F3K2/ });
    expect(link.querySelector("strong")?.textContent).toBe("Private referral request");
    expect(link.hasAttribute("aria-label")).toBe(false);
    const meta = link.querySelector('[data-testid="goal-referrer-row-meta"]') as HTMLElement | null;
    expect((meta?.textContent ?? "").startsWith("R-8F3K2")).toBe(true);
    expect((link.textContent ?? "").match(/R-8F3K2/g)?.length).toBe(1);
  });

  it("R2: omits the ref when an older server omits publicRef instead of inventing a sequential id", async () => {
    const now = Date.now();
    stubHome({ fresh: [ask(31, now - 2 * DAY, { publicRef: undefined })] });
    renderWithQuery(<ReferrerHome />);
    const link = await screen.findByRole("link", { name: /^Private referral request/ });
    const meta = link.querySelector('[data-testid="goal-referrer-row-meta"]') as HTMLElement | null;
    expect(meta).toBeTruthy();
    expect(meta?.querySelector('[data-testid="goal-referrer-row-ref"]')).toBeNull();
    expect(meta?.textContent ?? "").not.toMatch(/Ref-\d+|1031|R-[0-9A-HJKMNP-TV-Z]{5}/);
    expect(meta?.textContent).toBe("Wipro · 1 attached file");
  });

  it("announces an offline connection after the page has loaded", async () => {
    stubHome();
    renderWithQuery(<ReferrerHome />);
    expect(await screen.findByText("Your private record")).toBeTruthy();
    setOffline();
    expect(await screen.findByTestId("goal-offline-state")).toBeTruthy();
  });
});

const SETUP_PREFS = { preferences: { preferAreas: ["Design"], preferLevels: ["Mid-level"], referralCapacity: 3, referrerVisibility: "anon", notifyNewAsk: true, notifyDigest: false, paused: false } };
function stubSetup(preferences: Record<string, unknown> = SETUP_PREFS) {
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    const path = String(url);
    if (path.endsWith("/access")) return ok({ verifiedCompanyAccess: true, workEmailDomain: "wipro.com", companyName: "Wipro", companyInitials: "W" });
    if (path.endsWith("/referrer-preferences") && init?.method === "PUT") return ok({ preferences: { preferAreas: ["Design"], preferLevels: ["Mid-level"], referralCapacity: 5, notifyNewAsk: true, paused: false } });
    if (path.endsWith("/referrer-preferences")) return ok(preferences);
    if (path.endsWith("/profile/me")) return ok({ profile: { handle: "aya-d" } });
    return ok({});
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

describe("Goal /referrer-setup", () => {
  it("renders the goal setup without a surface override", async () => {
    stubSetup();
    const { container } = renderWithQuery(<ReferrerSetup />);
    expect(await screen.findByText(SETUP_GOAL.goalLine)).toBeTruthy();
    assertGoalPage(container, SETUP_GOAL);
  });

  it("routes signed-out setup through the employer-policy door; only the public passkey availability probe runs", async () => {
    authState.isSignedIn = false;
    const fetchMock = vi.fn(async (..._args: unknown[]) => ({ ok: true, status: 200, json: async () => ({ enabled: false }) }));
    vi.stubGlobal("fetch", fetchMock);
    renderWithQuery(<ReferrerSetup />);
    const link = await screen.findByRole("link", { name: "Sign in with work email" });
    expect(link.getAttribute("href")).toBe("/refer?returnTo=%2Freferrer-setup");
    expect(fetchMock.mock.calls.map(call => String(call[0]))).toEqual(["/api/auth/passkey/referrer/availability"]);
  });

  it("gates setup behind verification without inventing state", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ok({ verifiedCompanyAccess: false, workEmailDomain: null })));
    renderWithQuery(<ReferrerSetup />);
    expect(await screen.findByText("Verify first.")).toBeTruthy();
    expect(screen.getByRole("link", { name: /Verify work email/ }).getAttribute("href")).toBe("/verify");
    expect(screen.queryByText("Which roles can you judge?")).toBeNull();
    expect(screen.getByTestId("goal-empty-state")).toBeTruthy();
  });

  it("walks the four steps and saves through the real preferences write", async () => {
    const fetchMock = stubSetup();
    const { container } = renderWithQuery(<ReferrerSetup />);
    expect(await screen.findByText("Verified at Wipro")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    assertGoalPage(container, SETUP_GOAL);
    expect(screen.getByTestId("goal-verified-mark")).toBeTruthy();
    expect(screen.getByText(REFERRER_MONEY_SENTENCE)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Design" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("button", { name: "Engineering" }).getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(screen.getByRole("button", { name: /Continue/ }));
    expect(await screen.findByText("How many referral requests can you review each month?")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Monthly referral capacity"), { target: { value: "5" } });
    fireEvent.click(screen.getByRole("button", { name: /Continue/ }));
    expect(await screen.findByText("When should we notify you?")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Finish/ }));
    expect(await screen.findByText("You’re ready to review referral requests.")).toBeTruthy();
    const put = fetchMock.mock.calls.find(call => String(call[0]).endsWith("/referrer-preferences") && call[1]?.method === "PUT");
    expect(String(put?.[1]?.body)).toContain('"referralCapacity":5');
    expect(screen.getByRole("link", { name: "Share my profile" }).getAttribute("href")).toBe("/p/aya-d");
    expect(screen.getByRole("link", { name: /Go to referrer home/ }).getAttribute("href")).toBe("/referrer-home");
  });

  it("requires at least one area before continuing", async () => {
    stubSetup({ preferences: { preferAreas: [], preferLevels: [], referralCapacity: 3, referrerVisibility: "anon", notifyNewAsk: true, paused: false } });
    renderWithQuery(<ReferrerSetup />);
    expect(await screen.findByText("Which roles can you judge?")).toBeTruthy();
    const next = screen.getByRole("button", { name: /Continue/ });
    fireEvent.click(next);
    expect(screen.queryByText("How many referral requests can you review each month?")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Design" }));
    fireEvent.click(screen.getByRole("button", { name: /Continue/ }));
    expect(await screen.findByText("How many referral requests can you review each month?")).toBeTruthy();
  });

  it("keeps the setup loading state visible while its verification request is stalled", () => {
    vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>(() => {})));
    renderWithQuery(<ReferrerSetup />);
    expect(screen.getByTestId("goal-skeleton-rows")).toBeTruthy();
  });

  it("renders the setup error state and retries the real setup query", async () => {
    const fetchMock = stubSetup();
    const successImplementation = fetchMock.getMockImplementation();
    if (!successImplementation) throw new Error("Expected the setup stub implementation.");
    let shouldFail = true;
    fetchMock.mockImplementation((url, init) => shouldFail ? unavailable() : successImplementation(url, init));
    renderWithQuery(<ReferrerSetup />);
    expect(await screen.findByTestId("goal-error-state")).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Set referral preferences" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Edit referral settings" })).toBeNull();
    const callsBeforeRetry = fetchMock.mock.calls.length;
    shouldFail = false;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    fireEvent.click(await screen.findByRole("button", { name: "Edit" }));
    expect(await screen.findByText("Which roles can you judge?")).toBeTruthy();
    expect(fetchMock.mock.calls.length).toBeGreaterThan(callsBeforeRetry);
  });

  it("announces an offline connection after setup has loaded", async () => {
    stubSetup();
    renderWithQuery(<ReferrerSetup />);
    fireEvent.click(await screen.findByRole("button", { name: "Edit" }));
    expect(await screen.findByText("Which roles can you judge?")).toBeTruthy();
    setOffline();
    expect(await screen.findByTestId("goal-offline-state")).toBeTruthy();
  });
});

// D-057 / D-901: a verified referrer signed in with a personal login has no work-email proof in this session.
// The home shows the in-session work-email step-up in place, never the load error and its unreachable
// Try again; once the code is confirmed the home opens for the same account in place.
describe("Goal /referrer-home in a personal-login session", () => {
  const preferences = { referralCapacity: 3, preferAreas: ["Design"], preferLevels: [], referrerVisibility: "anon", notifyNewAsk: true, paused: false };
  const refused = { ok: false, status: 403, json: async () => ({ error: "Confirm your work email with a code to continue.", code: "work_email_code_required" }) };

  it("shows the work-email step-up instead of the load error and never reads the gated inbox", async () => {
    const fetchMock = vi.fn(async (url: string) => {
      const path = String(url);
      if (path.includes("/company-referrals/access")) return ok({ verifiedCompanyAccess: true, workEmailDomain: "wipro.com", companyName: "Wipro", companyInitials: "W", codeRequired: true });
      if (path.includes("home-bundle")) return refused;
      return ok({ preferences, requests: [] });
    });
    vi.stubGlobal("fetch", fetchMock);
    renderWithQuery(<ReferrerHome />);
    expect(await screen.findByText("Confirm you still work at Wipro with a code to your work email.")).toBeTruthy();
    expect(screen.queryByText("We could not load your referral home.")).toBeNull();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
    expect(screen.queryByText(/Check your connection and try again/)).toBeNull();
    const urls = fetchMock.mock.calls.map(([url]) => String(url));
    expect(urls.some(url => url.includes("/api/company-referrals/inbox") || url.includes("/referrer-preferences"))).toBe(false);
  });

  it("opens the home in place after the work-email code is confirmed", async () => {
    let codeRequired = true;
    const fetchMock = vi.fn(async (url: string) => {
      const path = String(url);
      if (path.endsWith("/api/referrer/step-up/send")) return ok({ sent: true, challengeId: "c".repeat(43), expiresAt: "2026-12-20T12:10:00.000Z" });
      if (path.endsWith("/api/referrer/step-up/verify")) { codeRequired = false; return ok({ verified: true, expiresAt: "2026-12-21T00:00:00.000Z" }); }
      if (path.includes("/company-referrals/access")) return ok({ verifiedCompanyAccess: true, workEmailDomain: "wipro.com", companyName: "Wipro", companyInitials: "W", ...(codeRequired ? { codeRequired: true } : {}) });
      if (path.includes("home-bundle")) {
        if (codeRequired) return refused;
        return ok({ access: { verifiedCompanyAccess: true, workEmailDomain: "wipro.com", companyName: "Wipro", companyInitials: "W" }, preferences, inboxNew: { requests: [] }, inboxCompleted: { requests: [] }, profile: { profile: { workEmailVerifiedAt: iso(Date.now() - 20 * DAY), referralCapacity: 3 } }, impact: null, thankYous: null, home: { capacity: { total: 3, allocated: 0, usedThisMonth: 0, left: 3 }, routing: { state: "active" }, waiting: 0, expiringSoon: 0 }, failed: [] });
      }
      return ok({ preferences, requests: [] });
    });
    vi.stubGlobal("fetch", fetchMock);
    renderWithQuery(<ReferrerHome />);
    fireEvent.change(await screen.findByLabelText("Work email"), { target: { value: "ref@wipro.com" } });
    fireEvent.click(screen.getByRole("button", { name: "Send code" }));
    fireEvent.change(await screen.findByLabelText("Code"), { target: { value: "123456" } });
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
    expect(await screen.findByText("Your referral preferences are saved. You can update them whenever you need.")).toBeTruthy();
    expect(screen.queryByText("Confirm you still work at Wipro with a code to your work email.")).toBeNull();
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes("/api/auth/otp"))).toBe(false);
  });
});

// REFER-home-prefetch-zero-stuck (D-1440; red first): the page-load prefetch (sw-prefetch.js) hands the home a
// bundle whose empty waiting list HOME-unconfirmed-zero treats as unconfirmed until a read made on this visit lands.
// Nothing started that read, so the page sat on "Checking…" for good. The home now starts exactly one confirming
// read for a prefetched zero bundle, then renders the confirmed 0 and the first-timer state.
describe("Goal /referrer-home prefetched zero confirms with one fresh read (D-1440)", () => {
  const preferences = { referralCapacity: 3, preferAreas: ["Design"], preferLevels: [], referrerVisibility: "anon", notifyNewAsk: true, paused: false };
  const bundle = (over: Record<string, unknown> = {}) => ({
    access: { verifiedCompanyAccess: true, workEmailDomain: "wipro.com", companyName: "Wipro", companyInitials: "W" },
    preferences,
    inboxNew: { requests: [], hasEverReviewed: false },
    inboxSaved: { requests: [] },
    inboxCompleted: { requests: [] },
    profile: { profile: { workEmailVerifiedAt: iso(Date.now() - 20 * DAY), referralCapacity: 3, handle: "quiet-falcon" } },
    impact: { reviewed: 0, approved: 0, introductions: 0, interviews: 0, offers: 0, repliedWithin3DaysPct: null },
    thankYous: null,
    home: { capacity: { total: 3, allocated: 0, usedThisMonth: 0, left: 3 }, routing: { state: "active" }, waiting: 0, expiringSoon: 0 },
    failed: [],
    ...over,
  });
  const putPrefetch = (value: unknown) => { (globalThis as unknown as { __swHomeBundle?: unknown }).__swHomeBundle = { at: Date.now(), response: Promise.resolve(ok(value)) }; };
  const stubBundleFetch = (confirm: unknown = bundle()) => {
    const fetchMock = vi.fn(async (url: string) => {
      const path = String(url);
      if (path.includes("/company-referrals/access")) return ok({ verifiedCompanyAccess: true, workEmailDomain: "wipro.com", companyName: "Wipro", companyInitials: "W", openReferralsAvailable: true, referrerSearchAvailable: true });
      if (path.includes("home-bundle")) return ok(confirm);
      if (path.endsWith("/referrer/thank-yous")) return ok({ thankYous: [], total: 0 });
      if (path.includes("/open-referrals/referrer/cards")) return ok({ companySlug: "wipro", companyName: "Wipro", cards: [], nextCursor: null });
      if (path.endsWith("/profile/me")) return ok({ profile: { workEmailVerifiedAt: iso(Date.now() - 20 * DAY), referralCapacity: 3, handle: "quiet-falcon" } });
      if (path.endsWith("/referrer-impact/me")) return ok({ summary: { reviewed: 0, approved: 0, introductions: 0, interviews: 0, offers: 0, repliedWithin3DaysPct: null } });
      if (path.endsWith("/referrer/home")) return ok({ home: { capacity: { total: 3, allocated: 0, usedThisMonth: 0, left: 3 }, routing: { state: "active" }, waiting: 0, expiringSoon: 0 } });
      if (path.endsWith("/referrer-preferences")) return ok({ preferences });
      return ok({});
    });
    vi.stubGlobal("fetch", fetchMock);
    return fetchMock;
  };
  const bundleReads = (fetchMock: ReturnType<typeof vi.fn>) => fetchMock.mock.calls.filter(([url]) => String(url).includes("home-bundle")).length;

  afterEach(() => { delete (globalThis as unknown as { __swHomeBundle?: unknown }).__swHomeBundle; });

  it("starts exactly one confirming read for a prefetched empty bundle, then renders the confirmed 0 and the first-timer state", async () => {
    putPrefetch(bundle());
    const fetchMock = stubBundleFetch();
    renderWithQuery(<ReferrerHome />);
    expect(await screen.findByText("Your first referral request will appear here.")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Share my profile" }).getAttribute("href")).toBe("/p/quiet-falcon");
    expect(screen.queryByTestId("goal-count-checking")).toBeNull();
    expect(screen.queryByTestId("goal-waiting-checking")).toBeNull();
    expect(screen.getByText("Expiring soon").parentElement?.textContent).toBe("0Expiring soon");
    expect(bundleReads(fetchMock)).toBe(1);
  });

  it("shows Checking… on the Expiring soon card while a prefetched empty bundle awaits its confirming read", async () => {
    putPrefetch(bundle());
    const fetchMock = vi.fn(async (url: string) => {
      const path = String(url);
      if (path.includes("home-bundle")) return new Promise<Response>(() => {});
      if (path.includes("/company-referrals/access")) return ok({ verifiedCompanyAccess: true, workEmailDomain: "wipro.com", companyName: "Wipro", companyInitials: "W", openReferralsAvailable: true, referrerSearchAvailable: true });
      if (path.endsWith("/referrer/thank-yous")) return ok({ thankYous: [], total: 0 });
      if (path.includes("/open-referrals/referrer/cards")) return ok({ companySlug: "wipro", companyName: "Wipro", cards: [], nextCursor: null });
      if (path.endsWith("/profile/me")) return ok({ profile: { workEmailVerifiedAt: iso(Date.now() - 20 * DAY), referralCapacity: 3, handle: "quiet-falcon" } });
      if (path.endsWith("/referrer-impact/me")) return ok({ summary: { reviewed: 0, approved: 0, introductions: 0, interviews: 0, offers: 0, repliedWithin3DaysPct: null } });
      if (path.endsWith("/referrer/home")) return ok({ home: { capacity: { total: 3, allocated: 0, usedThisMonth: 0, left: 3 }, routing: { state: "active" }, waiting: 0, expiringSoon: 0 } });
      if (path.endsWith("/referrer-preferences")) return ok({ preferences });
      return ok({});
    });
    vi.stubGlobal("fetch", fetchMock);
    renderWithQuery(<ReferrerHome />);
    expect(await screen.findByText("Referral requests waiting")).toBeTruthy();
    expect(screen.getByText("Referral requests waiting").parentElement?.textContent).toBe("Checking…Referral requests waiting");
    expect(screen.getByText("Expiring soon").parentElement?.textContent).toBe("Checking…Expiring soon");
    expect(screen.queryByText("Your first referral request will appear here.")).toBeNull();
  });

  it("renders a prefetched non-zero bundle as it is and starts no confirming read", async () => {
    const now = Date.now();
    putPrefetch(bundle({ inboxNew: { requests: [ask(31, now - 2 * DAY)], hasEverReviewed: false } }));
    const fetchMock = stubBundleFetch();
    renderWithQuery(<ReferrerHome />);
    expect(await screen.findByText("Private referral request")).toBeTruthy();
    expect(screen.getByRole("link", { name: /Private referral request/ }).getAttribute("href")).toBe("/queue?request=31");
    expect(screen.queryByTestId("goal-waiting-checking")).toBeNull();
    expect(bundleReads(fetchMock)).toBe(0);
  });

  it("keeps the failed saved-read retry state and starts no confirming read when the prefetched bundle has no saved section", async () => {
    putPrefetch(bundle({ inboxSaved: null }));
    const fetchMock = stubBundleFetch();
    renderWithQuery(<ReferrerHome />);
    expect(await screen.findByText("We could not load your referral requests.")).toBeTruthy();
    expect(screen.getAllByRole("button", { name: "Try again" }).length).toBeGreaterThan(0);
    expect(bundleReads(fetchMock)).toBe(0);
  });
});
