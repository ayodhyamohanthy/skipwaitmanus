// @vitest-environment jsdom
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
// D-174-no-expiry-release: this suite pins the legacy ask clocks, so it forces the switch off; the
// no-expiry path is pinned in the *.noExpiry tests and e2e/reconfirm-money.e2e.ts (D-411).
vi.mock("../../../shared/askNoExpiry", async importOriginal => ({
  ...await importOriginal<typeof import("../../../shared/askNoExpiry")>(),
  ASK_NO_EXPIRY_ENABLED: false,
}));
import ReferrerHome from "./ReferrerHome";
import { reverifyHref } from "./goal/referrer-home/GoalReferrerHome";
import { deriveReferrerHome, fetchReferrerHome, type ReferrerHomeData } from "@/components/referrer-home/referrerData";

const { authState, go } = vi.hoisted(() => ({ authState: { isSignedIn: true, userId: "11", getToken: vi.fn().mockResolvedValue("test-token") }, go: vi.fn() }));

vi.mock("@/_core/auth", () => ({ useAuth: () => authState, SignInButton: ({ children, className }: { children?: React.ReactNode; className?: string }) => <button type="button" className={className}>{children ?? "Sign in"}</button> }));
vi.mock("wouter", () => ({
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
  useLocation: () => ["/referrer-home", go],
}));

beforeEach(() => { authState.isSignedIn = true; go.mockReset(); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const ok = (json: unknown) => ({ ok: true, status: 200, json: async () => json });
const fail = (status: number, json: unknown) => ({ ok: false, status, json: async () => json });
const renderWithQuery = (ui: React.ReactElement) => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })}>{ui}</QueryClientProvider>);
const DAY = 86400000;
const iso = (ms: number) => new Date(ms).toISOString();
// Server contract: rows and the access check carry the company directory's name and initials.
const publicRefFor = (id: number) => (id === 31 ? "R-8F3K2" : `R-${String(id).padStart(5, "0")}`);
const ask = (id: number, createdMs: number, extra: Record<string, unknown> = {}) => ({ id, publicRef: publicRefFor(id), companyDomain: "wipro.com", companyName: "Wipro", companyInitials: "W", status: "pending", savedAt: null, createdAt: iso(createdMs), updatedAt: iso(createdMs), isClaimedByYou: false, unreadMessageCount: 0, attachmentCount: 1, ...extra });

type HomeStub = { verified?: boolean; reverifyRequired?: boolean; capacity?: number; paused?: boolean; verifiedAt?: string; reviewed?: number; replied?: number | null; fresh?: unknown[]; saved?: unknown[]; savedDown?: boolean; savedFailFirst?: boolean; completed?: unknown[]; wall?: unknown; serverHome?: { total: number; allocated: number; usedThisMonth: number; left: number; state: string } | "down"; impactDown?: boolean; thankYousDown?: boolean; domain?: string; companyName?: string };
function stubHome(options: HomeStub = {}) {
  const now = Date.now();
  let savedReads = 0;
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    const path = String(url);
    if (path.endsWith("/referrer/home")) return options.serverHome === "down" ? fail(500, { error: "down" }) : ok({ home: { capacity: { total: options.serverHome?.total ?? 3, allocated: options.serverHome?.allocated ?? 0, usedThisMonth: options.serverHome?.usedThisMonth ?? 0, left: options.serverHome?.left ?? 3 }, routing: { state: options.serverHome?.state ?? "active" }, waiting: 0, expiringSoon: 0 } });
    if (path.split("?")[0].endsWith("/access")) return ok(options.verified === false ? { verifiedCompanyAccess: false, workEmailDomain: null, companyName: null, companyInitials: null } : { verifiedCompanyAccess: true, workEmailDomain: options.domain ?? "wipro.com", companyName: options.companyName ?? "Wipro", companyInitials: "W", ...(options.reverifyRequired === undefined ? {} : { reverifyRequired: options.reverifyRequired }) });
    if (path.endsWith("/referrer/thank-yous")) return options.thankYousDown ? fail(500, { error: "We could not load your thank-yous" }) : ok(options.wall ?? { thankYous: [], total: 0 });
    if (path.endsWith("/referrer-preferences") && init?.method === "PUT") return ok({ preferences: { referralCapacity: options.capacity ?? 3, paused: JSON.parse(String(init.body)).paused } });
    if (path.endsWith("/referrer-preferences")) return ok({ preferences: { referralCapacity: options.capacity ?? 3, preferAreas: ["Design"], referrerVisibility: "anon", notifyNewAsk: true, paused: options.paused ?? false } });
    if (path.endsWith("/profile/me")) return ok({ profile: { workEmailVerifiedAt: options.verifiedAt ?? iso(now - 20 * DAY), referralCapacity: options.capacity ?? 3 } });
    if (path.endsWith("/referrer-impact/me")) return options.impactDown ? fail(500, { error: "down" }) : ok({ summary: { reviewed: options.reviewed ?? 2, approved: 1, introductions: 1, interviews: 0, offers: 0, repliedWithin3DaysPct: options.replied ?? null } });
    if (path.includes("scope=new")) return ok({ requests: options.fresh ?? [ask(31, now - 2 * DAY), ask(32, now - 2 * DAY)] });
    if (path.includes("scope=saved")) {
      savedReads += 1;
      if (options.savedDown || (options.savedFailFirst && savedReads === 1)) return fail(500, { error: "down" });
      return ok({ requests: options.saved ?? [] });
    }
    if (path.includes("scope=completed")) return ok({ requests: options.completed ?? [] });
    return ok({});
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

describe("ReferrerHome", () => {
  it("shows real waiting referrals, capacity, and private records for verified referrers", async () => {
    stubHome();
    renderWithQuery(<ReferrerHome />);
    expect(await screen.findByText("Verified at Wipro")).toBeTruthy();
    expect(screen.getByText("Referral requests waiting").parentElement?.textContent).toBe("2Referral requests waiting");
    expect(screen.getByRole("progressbar").getAttribute("aria-valuetext")).toBe("3 of 3 remaining");
    expect(screen.getByRole("region", { name: "Your private referral record" })).toBeTruthy();
    expect(screen.queryByText(/Asha/)).toBeNull();
    const wall = screen.getByRole("region", { name: "Your private thank-you notes" });
    expect(within(wall).getByText("Notes from people you help will appear here. Only you can see them.")).toBeTruthy();
    expect(screen.queryByText(/DESIGN PREVIEW|EXAMPLE ASKS/)).toBeNull();
    expect((await screen.findByRole("link", { name: /^Private referral request\s*R-8F3K2/ })).getAttribute("href")).toBe("/queue?request=31");
    expect(screen.queryByRole("link", { name: "Become a referrer" })).toBeNull();
    expect(screen.getAllByTestId("goal-referrer-row-meta").map(row => row.textContent)).toEqual([
      "R-8F3K2 · Wipro · 1 attached file",
      "R-00032 · Wipro · 1 attached file",
    ]);
  });

  it("uses the known job function and falls back to the verified company", async () => {
    const now = Date.now();
    stubHome({ fresh: [ask(31, now - 2 * DAY, { jobFunction: "Design" }), ask(32, now - 2 * DAY, { jobFunction: "Astrology" })] });
    renderWithQuery(<ReferrerHome />);
    const rows = await screen.findAllByTestId("goal-referrer-row-meta");
    expect(rows.map(row => row.textContent)).toEqual([
      "R-8F3K2 · Design · 1 attached file",
      "R-00032 · Wipro · 1 attached file",
    ]);
  });

  it("says the capacity is full and links to settings, never to an empty queue, when all slots are allocated", async () => {
    stubHome({ fresh: [], serverHome: { total: 1, allocated: 1, usedThisMonth: 0, left: 0, state: "at_capacity" } });
    renderWithQuery(<ReferrerHome />);
    expect(await screen.findByText("Your referral capacity is full.")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Review referral settings" }).getAttribute("href")).toBe("/referrer-setup");
    expect(screen.queryByRole("link", { name: "Review open referrals" })).toBeNull();
    expect(screen.getByRole("progressbar", { name: "0 of 1 referral capacity remaining" }).getAttribute("aria-valuenow")).toBe("0");
  });

  it("counts only referrals expiring within a day and labels both real deadlines", async () => {
    const now = Date.now();
    stubHome({ fresh: [ask(51, now - 6.5 * DAY), ask(52, now - 2 * DAY, { expiresAt: iso(now + 5 * DAY) })] });
    renderWithQuery(<ReferrerHome />);
    expect(await screen.findByText("Expiring soon")).toBeTruthy();
    expect(screen.getByText("Expiring soon").parentElement?.textContent).toBe("1Expiring soon");
    const later = screen.getByRole("link", { name: /R-00052/ });
    const soon = screen.getByRole("link", { name: /R-00051/ });
    expect(within(later).getByText(/days left/).textContent).toBe("5 days left");
    expect(within(soon).getByText(/day left/).textContent).toBe("1 day left");
  });

  it("shows private record metrics without ranking generosity and counts only server thank-yous", async () => {
    stubHome({ fresh: [], reviewed: 4, replied: 100 });
    renderWithQuery(<ReferrerHome />);
    const record = await screen.findByRole("region", { name: "Your private referral record" });
    expect(within(record).getByText("People helped")).toBeTruthy();
    expect(within(record).getByText("100%")).toBeTruthy();
    expect(within(record).getByText("Never ranked. Never public.")).toBeTruthy();
    // An empty wall reads 0, and a wall the server did not answer reads "—".
    expect(within(record).getByText("Thank-yous").nextElementSibling?.textContent).toBe("0");
    expect(screen.getByText("No referral requests right now.")).toBeTruthy();
  });

  it("shows the notes a seeker let this referrer keep, with no sample people", async () => {
    stubHome({
      fresh: [],
      wall: { thankYous: [{ id: 5, message: "I start on the 3rd, thanks to you.", seekerName: "Kavya Menon", roleTitle: "Data Analyst", createdAt: "2026-10-10T09:00:00.000Z" }], total: 4 },
    });
    renderWithQuery(<ReferrerHome />);
    expect(await screen.findByText(/I start on the 3rd, thanks to you\./)).toBeTruthy();
    expect(screen.getByText("Kavya Menon · Data Analyst")).toBeTruthy();
    expect(screen.getByText("Thank-yous").nextElementSibling?.textContent).toBe("4");
    expect(screen.queryByText(/Asha|Rahul|example/i)).toBeNull();
  });

  it("shows no thank-you count and an error instead of zero when the wall did not load", async () => {
    stubHome({ fresh: [], thankYousDown: true });
    renderWithQuery(<ReferrerHome />);
    const record = await screen.findByRole("region", { name: "Your private referral record" });
    expect(within(record).getByText("Thank-yous").nextElementSibling?.textContent).toBe("—");
    expect(await screen.findByText("We could not load your thank-you notes.")).toBeTruthy();
    expect(screen.queryByText("Notes from people you help will appear here. Only you can see them.")).toBeNull();
  });

  it("shows an honest first-referral empty state for a brand-new referrer", async () => {
    stubHome({ fresh: [], reviewed: 0 });
    renderWithQuery(<ReferrerHome />);
    expect(await screen.findByText("Your first referral request will appear here.")).toBeTruthy();
    expect(screen.getByText(/Referral requests for Wipro now reach you privately/)).toBeTruthy();
    expect(screen.queryByText(/verified referrer at/)).toBeNull();
    expect(screen.queryByText(/Seekers can now find/)).toBeNull();
    expect(screen.getByText("—")).toBeTruthy();
  });

  it("shows the verify gate without fabricating referrer state", async () => {
    const fetchMock = stubHome({ verified: false });
    renderWithQuery(<ReferrerHome />);
    expect(await screen.findByText("Verify a work email to begin.")).toBeTruthy();
    expect(screen.queryByText("Referral requests waiting")).toBeNull();
    // REFER-home-reverify-context (D-33000): both unverified links keep the referrer home as the return target.
    expect(screen.getByRole("link", { name: "Verify work email" }).getAttribute("href")).toBe("/verify?returnTo=%2Freferrer-home");
    expect(screen.getByRole("link", { name: "Become a referrer" }).getAttribute("href")).toBe("/verify?returnTo=%2Freferrer-home");
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes("/inbox"))).toBe(false);
  });

  it("warns when re-verification approaches, driven by the real verified date", async () => {
    // 25 days into the 30-day window after the grandfathering epoch (2026-10-16) the badge has 5 days left.
    vi.useFakeTimers({ toFake: ["Date"], now: Date.parse("2026-10-16T00:00:00Z") + 25 * DAY });
    try {
      stubHome({ verifiedAt: "2026-10-16T00:00:00.000Z" });
      renderWithQuery(<ReferrerHome />);
      expect(await screen.findByText("Re-verify your Wipro email within 5 days to keep receiving referral requests.")).toBeTruthy();
      // REFER-home-reverify-context (D-33000): the notice carries the company it names and the page it came from.
      expect(screen.getByRole("link", { name: "Re-verify" }).getAttribute("href")).toBe("/verify?company=wipro.com&returnTo=%2Freferrer-home");
    } finally { vi.useRealTimers(); }
  });

  it("shows the paused state with a working resume", async () => {
    const fetchMock = stubHome({ paused: true, fresh: [] });
    renderWithQuery(<ReferrerHome />);
    expect(await screen.findByText("New referral requests are paused. Open conversations remain available.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Resume referral requests" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Resume" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith("/api/referrer-preferences", expect.objectContaining({ method: "PUT", body: JSON.stringify({ paused: false }) })));
    await waitFor(() => expect(screen.queryByText("New referral requests are paused. Open conversations remain available.")).toBeNull());
    expect(screen.getByRole("button", { name: "Pause referral requests" })).toBeTruthy();
  });

  it("keeps the paused state and says so when the pause change fails", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      if (String(url).endsWith("/referrer-preferences") && init?.method === "PUT") return fail(500, { error: "We could not save your referrer settings" });
      if (String(url).split("?")[0].endsWith("/access")) return ok({ verifiedCompanyAccess: true, workEmailDomain: "wipro.com", companyName: "Wipro", companyInitials: "W" });
      if (String(url).endsWith("/referrer-preferences")) return ok({ preferences: { referralCapacity: 3, paused: true } });
      return ok({ requests: [], summary: { reviewed: 1, approved: 0, introductions: 0, interviews: 0, offers: 0 } });
    }));
    renderWithQuery(<ReferrerHome />);
    fireEvent.click(await screen.findByRole("button", { name: "Resume" }));
    expect(await screen.findByText("We could not save your referrer settings")).toBeTruthy();
    expect(screen.getByText("New referral requests are paused. Open conversations remain available.")).toBeTruthy();
  });

  it("shows a retryable error instead of the verify gate when loading fails", async () => {
    let failing = true;
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (String(url).split("?")[0].endsWith("/access")) return ok({ verifiedCompanyAccess: true, workEmailDomain: "wipro.com", companyName: "Wipro", companyInitials: "W" });
      if (String(url).includes("/inbox") && failing) throw new TypeError("Failed to fetch");
      if (String(url).endsWith("/referrer-preferences")) return ok({ preferences: { referralCapacity: 3 } });
      return ok({ requests: [] });
    }));
    renderWithQuery(<ReferrerHome />);
    expect(await screen.findByText("We could not load your referral home.")).toBeTruthy();
    expect(screen.queryByText("Verify a work email to begin.")).toBeNull();
    failing = false;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Referral requests waiting")).toBeTruthy();
  });

  it("asks signed-out visitors to sign in without calling referrer APIs; only the public passkey availability probe runs", async () => {
    authState.isSignedIn = false;
    const fetchMock = vi.fn(async (..._args: unknown[]) => ({ ok: true, status: 200, json: async () => ({ enabled: false }) }));
    vi.stubGlobal("fetch", fetchMock);
    renderWithQuery(<ReferrerHome />);
    expect(screen.getByRole("link", { name: "Sign in with work email" }).getAttribute("href")).toBe("/refer?returnTo=%2Freferrer-home");
    // PERF-phone-budget-2500-next: the probe loads with the signed-out branch's lazy chunk.
    await waitFor(() => expect(fetchMock.mock.calls.map(call => String(call[0]))).toEqual(["/api/auth/passkey/referrer/availability"]));
  });
});

describe("referrer home derivation", () => {
  it("counts only pending asks and keeps capacity unknown without the server read model", () => {
    const now = Date.parse("2026-10-08T04:30:00Z");
    const data: ReferrerHomeData = {
      access: { verified: true, domain: "wipro.com", companyName: "Wipro", companyInitials: "W" },
      preferences: { referralCapacity: 3, preferAreas: [], preferLevels: [], referrerVisibility: "anon", notifyNewAsk: true, paused: false },
      verifiedAt: "2026-09-20T06:00:00.000Z", profileCapacity: 3, impact: null,
      thankYous: null,
      hasEverReviewed: null,
      saved: [],
      fresh: [{ id: 1, companyDomain: "wipro.com", jobFunction: null, status: "pending", createdAt: "2026-10-01T16:30:00.000Z", isClaimedByYou: false, unreadMessageCount: 0 }, { id: 2, companyDomain: "wipro.com", jobFunction: null, status: "approved", createdAt: "2026-10-01T16:30:00.000Z", isClaimedByYou: true, unreadMessageCount: 0 }],
      completed: [{ id: 2, companyDomain: "wipro.com", jobFunction: null, status: "approved", createdAt: "2026-10-01T16:30:00.000Z", isClaimedByYou: true, unreadMessageCount: 0 }, { id: 3, companyDomain: "wipro.com", jobFunction: null, status: "declined", createdAt: "2026-10-01T16:30:00.000Z", isClaimedByYou: true, unreadMessageCount: 0 }],
    };
    const view = deriveReferrerHome(data, now);
    expect(view.waiting.map(row => row.id)).toEqual([1]);
    expect(view.expiringSoon).toBe(1);
    expect([view.capacity, view.used, view.left, view.atCapacity]).toEqual([null, null, null, false]);
    expect(view.company).toEqual({ name: "Wipro", mark: "W" });
    expect(view.reverifyDue).toBe(false);
  });
});

describe("ReferrerHome re-verification notice", () => {
  it.each([
    [29, "Re-verify your Wipro email within 1 day to keep receiving referral requests."],
    [30, "Re-verify your Wipro email now to keep receiving referral requests."],
  ])("uses the verification date when %i days have passed", async (age, message) => {
    const verifiedAt = "2026-10-16T00:00:00.000Z";
    vi.useFakeTimers({ toFake: ["Date"], now: Date.parse(verifiedAt) + age * DAY });
    try {
      stubHome({ verifiedAt });
      renderWithQuery(<ReferrerHome />);
      expect(await screen.findByText(message)).toBeTruthy();
      expect(screen.getByRole("link", { name: "Re-verify" }).getAttribute("href")).toBe("/verify?company=wipro.com&returnTo=%2Freferrer-home");
    } finally { vi.useRealTimers(); }
  });

  it("carries the account's own work domain and the referrer home return path on the Re-verify link", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: Date.parse("2026-10-16T00:00:00Z") + 25 * DAY });
    try {
      stubHome({ verifiedAt: "2026-10-16T00:00:00.000Z", domain: "tcs.com", companyName: "TCS" });
      renderWithQuery(<ReferrerHome />);
      expect(await screen.findByText("Re-verify your TCS email within 5 days to keep receiving referral requests.")).toBeTruthy();
      expect(screen.getByRole("link", { name: "Re-verify" }).getAttribute("href")).toBe("/verify?company=tcs.com&returnTo=%2Freferrer-home");
    } finally { vi.useRealTimers(); }
  });

  it("keeps the return path when no work domain is known", () => {
    expect(reverifyHref(undefined)).toBe("/verify?returnTo=%2Freferrer-home");
    expect(reverifyHref("")).toBe("/verify?returnTo=%2Freferrer-home");
    expect(reverifyHref("wipro.com")).toBe("/verify?company=wipro.com&returnTo=%2Freferrer-home");
  });

  // D-31000: the server's freshness verdict shows the now notice even while the verification date is still fresh.
  it("shows the now notice from the server freshness verdict with a fresh verification date", async () => {
    const now = Date.now();
    stubHome({ verifiedAt: iso(now - 5 * DAY), reverifyRequired: true });
    renderWithQuery(<ReferrerHome />);
    expect(await screen.findByText("Re-verify your Wipro email now to keep receiving referral requests.")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Re-verify" }).getAttribute("href")).toBe("/verify?company=wipro.com&returnTo=%2Freferrer-home");
  });

  it("shows no notice for a current verified referrer the server says is current", async () => {
    const now = Date.now();
    stubHome({ verifiedAt: iso(now - 5 * DAY), reverifyRequired: false });
    renderWithQuery(<ReferrerHome />);
    expect(await screen.findByText("Verified at Wipro")).toBeTruthy();
    expect(screen.queryByText(/Re-verify your Wipro email/)).toBeNull();
  });

  it("carries the freshness verdict from the home bundle into the access the home reads", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ok({
      access: { verifiedCompanyAccess: true, workEmailDomain: "wipro.com", companyName: "Wipro", companyInitials: "W", reverifyRequired: true },
      preferences: { referralCapacity: 3, preferAreas: [], preferLevels: [], referrerVisibility: "anon", notifyNewAsk: true, paused: false },
      inboxNew: { requests: [] }, inboxSaved: { requests: [] }, inboxCompleted: { requests: [] },
      profile: { profile: { workEmailVerifiedAt: iso(Date.now() - 5 * DAY), referralCapacity: 3 } },
      impact: null, thankYous: null, home: null, failed: [],
    })));
    const data = await fetchReferrerHome(async () => null);
    expect(data.access.reverifyRequired).toBe(true);
  });
});

describe("referrer home freshness verdict (D-31000)", () => {
  const now = Date.parse("2026-12-30T00:00:00Z");
  const data = (access: ReferrerHomeData["access"], verifiedAt: string | null): ReferrerHomeData => ({
    access, preferences: null, verifiedAt, profileCapacity: 3, impact: null, thankYous: null, hasEverReviewed: null,
    fresh: [], saved: [], completed: [],
  });

  it("sets reverifyDue and the now wording from the server verdict with a fresh verification date", () => {
    const view = deriveReferrerHome(data({ verified: true, domain: "wipro.com", companyName: "Wipro", companyInitials: "W", reverifyRequired: true }, iso(now - 5 * DAY)), now);
    expect(view.reverifyDue).toBe(true);
    expect(view.reverifyNow).toBe(true);
    expect(view.reverifyDaysLeft).toBe(25);
  });

  it("keeps reverifyDue and reverifyNow false for a current verified referrer", () => {
    const view = deriveReferrerHome(data({ verified: true, domain: "wipro.com", companyName: "Wipro", companyInitials: "W", reverifyRequired: false }, iso(now - 5 * DAY)), now);
    expect(view.reverifyDue).toBe(false);
    expect(view.reverifyNow).toBe(false);
  });

  it("keeps the existing age-warning case: due with 5 days left and the within-N wording", () => {
    const ageNow = Date.parse("2026-10-16T00:00:00Z") + 25 * DAY;
    const view = deriveReferrerHome(data({ verified: true, domain: "wipro.com", companyName: "Wipro", companyInitials: "W" }, "2026-10-16T00:00:00.000Z"), ageNow);
    expect(view.reverifyDue).toBe(true);
    expect(view.reverifyNow).toBe(false);
    expect(view.reverifyDaysLeft).toBe(5);
  });
});

// REFERRER-home-waiting-truth: a referrer who opened a request and has not decided keeps it in scope=saved, where the
// home's old count could not see it - "Referral requests waiting 0" above "Your queue is clear for now" while /queue
// listed the same ask. The home now counts the union of pending new and pending saved-by-you, and the empty state,
// the first-timer copy, the sample rows and the at-capacity branch all follow that one number.
describe("the home counts an ask the referrer opened and has not decided", () => {
  const savedAsk = (id: number, now: number) => ask(id, now - DAY, { savedAt: iso(now - DAY) });

  it("shows the saved ask in the list and the count, and never calls the queue clear over it", async () => {
    const now = Date.now();
    stubHome({ fresh: [], saved: [savedAsk(41, now)] });
    renderWithQuery(<ReferrerHome />);
    expect(await screen.findByText("Verified at Wipro")).toBeTruthy();
    expect(await screen.findByRole("link", { name: /^Private referral request/ })).toBeTruthy();
    expect(screen.getByText("Referral requests waiting").parentElement?.textContent).toBe("1Referral requests waiting");
    expect(screen.queryByText("Your queue is clear for now.")).toBeNull();
    expect(screen.queryByText("No referral requests right now.")).toBeNull();
  });

  it("counts a saved ask once when the same ask is answered by both reads", () => {
    const now = Date.now();
    const row = { id: 7, companyDomain: "wipro.com", jobFunction: null, status: "pending" as const, createdAt: "2026-10-01T16:30:00.000Z", isClaimedByYou: true, unreadMessageCount: 0 };
    const data: ReferrerHomeData = {
      access: { verified: true, domain: "wipro.com", companyName: "Wipro", companyInitials: "W" },
      preferences: null, verifiedAt: null, profileCapacity: 3, impact: null, thankYous: null, hasEverReviewed: null,
      fresh: [row], saved: [row], completed: [],
    };
    const view = deriveReferrerHome(data, now);
    expect(view.waiting.map(item => item.id)).toEqual([7]);
    expect(view.waitingComplete).toBe(true);
  });

  it("does not claim a clear queue when the saved asks could not be read", async () => {
    stubHome({ fresh: [], savedDown: true });
    renderWithQuery(<ReferrerHome />);
    expect(await screen.findByText("Verified at Wipro")).toBeTruthy();
    expect(await screen.findByText("We could not load your referral requests.")).toBeTruthy();
    expect(screen.queryByText("Your queue is clear for now.")).toBeNull();
    expect(screen.queryByText("No referral requests right now.")).toBeNull();
    // REFER-home-expiring-soon-truth: the Expiring soon card follows the waiting card's unread state; it never prints 0.
    expect(screen.getByText("Referral requests waiting").parentElement?.textContent).toBe("—Referral requests waiting");
    expect(screen.getByText("Expiring soon").parentElement?.textContent).toBe("—Expiring soon");
  });

  it("never prints a fresh-only Expiring soon count when the saved asks could not be read", async () => {
    const now = Date.now();
    stubHome({ fresh: [ask(51, now - 6.5 * DAY)], savedDown: true });
    renderWithQuery(<ReferrerHome />);
    expect(await screen.findByText("Verified at Wipro")).toBeTruthy();
    expect(await screen.findByRole("link", { name: /^Private referral request\s*R-00051/ })).toBeTruthy();
    expect(screen.getByText("Referral requests waiting").parentElement?.textContent).toBe("—Referral requests waiting");
    expect(screen.getByText("Expiring soon").parentElement?.textContent).toBe("—Expiring soon");
    expect(screen.queryByText(/^1Expiring soon$/)).toBeNull();
  });
});

describe("HOME-unconfirmed-zero", () => {
  const bundle = (saved: unknown[] | null) => ({
    access: { verified: true, domain: "wipro.com", companyName: "Wipro", companyInitials: "W" },
    preferences: { referralCapacity: 3, preferAreas: [], referrerVisibility: "anon", notifyNewAsk: true, paused: false },
    verifiedAt: iso(Date.now() - 20 * DAY), profileCapacity: 3, impact: null,
    fresh: [], saved, completed: [], hasEverReviewed: true, thankYous: null,
    monthlyCapacity: { total: 3, allocated: 0, usedThisMonth: 0, left: 3, state: "active" },
    profileHandle: null,
  }) as unknown as ReferrerHomeData;

  it("does not confirm a zero the caller could not stand behind", () => {
    expect(deriveReferrerHome(bundle([]), Date.now(), { confirmed: false }).waitingConfirmed).toBe(false);
  });

  it("confirms a zero a read made on this visit returned", () => {
    expect(deriveReferrerHome(bundle([]), Date.now(), { confirmed: true }).waitingConfirmed).toBe(true);
  });

  it("still confirms a zero for a caller that cannot tell, and always confirms a non-zero", () => {
    expect(deriveReferrerHome(bundle([]), Date.now()).waitingConfirmed).toBe(true);
    expect(deriveReferrerHome(bundle([ask(41, Date.now() - DAY)]), Date.now(), { confirmed: false }).waitingConfirmed).toBe(true);
  });

  it("never confirms a zero when the saved read failed", () => {
    expect(deriveReferrerHome(bundle(null), Date.now(), { confirmed: true }).waitingConfirmed).toBe(false);
  });
});

// REFER-home-saved-read-notice (D-2300): a failed scope=saved read with a fresh row already loaded used to render the
// fresh row alone, with no sentence, alert or retry naming the missing saved requests. The rows that did load stay
// visible and the failure is named above them, as /inbox does for its partial failure.
describe("REFER-home-saved-read-notice", () => {
  it("names a failed saved read above the fresh rows and clears the notice once a retry succeeds", async () => {
    const now = Date.now();
    stubHome({
      fresh: [ask(31, now - 2 * DAY)],
      saved: [ask(41, now - 2 * DAY, { savedAt: iso(now - 2 * DAY) })],
      savedFailFirst: true,
    });
    renderWithQuery(<ReferrerHome />);
    expect(await screen.findByText("Verified at Wipro")).toBeTruthy();
    expect(await screen.findByRole("link", { name: /^Private referral request\s*R-8F3K2/ })).toBeTruthy();
    const sentence = await screen.findByText("Some referral requests could not load.");
    const notice = sentence.closest('[role="alert"]');
    expect(notice).toBeTruthy();
    expect(within(notice as HTMLElement).getByText("Check your connection and try again.")).toBeTruthy();
    expect(screen.getByText("Referral requests waiting").parentElement?.textContent).toBe("—Referral requests waiting");
    expect(screen.getByText("Expiring soon").parentElement?.textContent).toBe("—Expiring soon");
    fireEvent.click(within(notice as HTMLElement).getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("link", { name: /^Private referral request\s*R-00041/ })).toBeTruthy();
    await waitFor(() => expect(screen.queryByText("Some referral requests could not load.")).toBeNull());
    expect(screen.getByText("Referral requests waiting").parentElement?.textContent).toBe("2Referral requests waiting");
  });

  it("keeps the empty-list error sentence and its retry when no row loaded at all", async () => {
    stubHome({ fresh: [], savedDown: true });
    renderWithQuery(<ReferrerHome />);
    expect(await screen.findByText("We could not load your referral requests.")).toBeTruthy();
    expect(screen.queryByText("Some referral requests could not load.")).toBeNull();
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
  });
});
