// @vitest-environment jsdom
// Goal sharing: reward boundaries, invoice lock, and honest link readiness.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { onlineManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type * as SupplyContract from "@shared/supplyReward";
import React, { Profiler } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const supplySwitch = vi.hoisted(() => ({ enabled: false }));
const authState = { isSignedIn: true, userId: "seeker-one" };
vi.mock("@/_core/auth", () => ({ useAuth: () => ({ ...authState, getToken: async () => "test-token" }), SignInButton: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock("@shared/supplyReward", async importOriginal => ({
  ...await importOriginal<typeof SupplyContract>(),
  get SUPPLY_REWARD_V2_ENABLED() { return supplySwitch.enabled; },
}));
vi.mock("@/const", () => ({ startLogin: vi.fn() }));

import ShareHub from "@/pages/ShareHub";
import GoalShareHub from "@/pages/goal/seeker-small/GoalShareHub";

function stubInvite(code = "PAL-123", ok = true) {
  return vi.fn(async () => ok
    ? { ok: true, status: 200, json: async () => ({ invite: { inviteCode: code } }) } as Response
    : { ok: false, status: 500, json: async () => ({}) } as Response);
}

// Records the page text at every commit of the hub, before passive effects
// run, so a paint that says "ready" for one frame without a link is caught.
function Painted({ paints }: { paints: string[] }) {
  return <Profiler id="goal-share-hub" onRender={() => { paints.push(document.body.textContent ?? ""); }}><GoalShareHub /></Profiler>;
}

function claimsReadyWithoutLink(paints: string[]) {
  return paints.filter(text => text.includes("Your link is ready.") && !/invite=/.test(text));
}

describe("goal share hub", () => {
  beforeEach(() => { authState.isSignedIn = true; supplySwitch.enabled = false; });
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  it("opens on the goal with the copy commit once the link is ready", async () => {
    vi.stubGlobal("fetch", stubInvite());
    render(<ShareHub />);
    expect(await screen.findByTestId("goal-share-hub")).toBeTruthy();
    expect(screen.getByRole("heading", { level: 1, name: "Help a friend find their next role." })).toBeTruthy();
    expect(await screen.findByText(/Your link is ready/)).toBeTruthy();
    expect(screen.getByText(/invite=PAL-123/)).toBeTruthy();
    // Referral-only reward copy (D-180/D-055): the unit is a referral request, and each
    // party's reward is tied to that party's own request, never to one shared trigger.
    expect(screen.getByText(/you each get 1 extra referral request/)).toBeTruthy();
    expect(screen.getByText(/Yours unlocks when your next private referral request goes out/)).toBeTruthy();
    expect(screen.getByText(/theirs unlocks when their first one goes out/)).toBeTruthy();
    expect(document.body.textContent ?? "").not.toMatch(/referral credit/i);
    expect(document.body.textContent ?? "").not.toMatch(/it unlocks when you send/i);
    const commit = screen.getByRole("button", { name: "Copy link" });
    expect(commit.getAttribute("aria-disabled")).not.toBe("true");
  });

  it("tells the friend which request unlocks which reward in the sent message", async () => {
    vi.stubGlobal("fetch", stubInvite());
    render(<ShareHub />);
    expect(await screen.findByText(/Your link is ready/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Friend email"), { target: { value: "friend@example.com" } });
    const invite = screen.getByRole("link", { name: "Invite" });
    const href = invite.getAttribute("href") ?? "";
    expect(href.startsWith("mailto:friend@example.com")).toBe(true);
    const body = decodeURIComponent(href.split("&body=")[1] ?? "");
    // Each person's reward is unlocked by that person's own request.
    expect(body).toContain("We each get 1 extra referral request");
    expect(body).toContain("yours unlocks when your first referral request goes out");
    expect(body).toContain("mine when my next one does");
    // The retired single-trigger construction must not come back.
    expect(body).not.toContain("it unlocks with your first referral request");
    expect(body).not.toMatch(/referral credit/i);
  });

  it("sends the same per-party text through the X share intent", async () => {
    vi.stubGlobal("fetch", stubInvite());
    const openSpy = vi.fn();
    vi.stubGlobal("open", openSpy);
    render(<ShareHub />);
    expect(await screen.findByText(/Your link is ready/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "X" }));
    expect(openSpy).toHaveBeenCalledTimes(1);
    const target = String(openSpy.mock.calls[0][0]);
    expect(target.startsWith("https://x.com/intent/post?text=")).toBe(true);
    const text = decodeURIComponent(target.slice("https://x.com/intent/post?text=".length));
    // Same rule as the mailto body: each side's own request unlocks its own reward.
    expect(text).toContain("We each get 1 extra referral request");
    expect(text).toContain("yours unlocks when your first referral request goes out");
    expect(text).toContain("mine when my next one does");
    expect(text).not.toContain("it unlocks with your first referral request");
    expect(text).not.toMatch(/referral credit/i);
  });

  it("gives the share controls a 44px phone target (D-9980)", async () => {
    vi.stubGlobal("fetch", stubInvite());
    render(<ShareHub />);
    expect(await screen.findByText(/Your link is ready/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "X" }).className).toContain("max-gdesk:min-w-11");
    const warm = screen.getByRole("link", { name: "See who you already know at companies on SkipWait" });
    expect(warm.getAttribute("href")).toBe("/warm-paths");
    expect(warm.className).toMatch(/\bg-hit\b/);
    const back = screen.getByRole("link", { name: "Back to my requests" });
    expect(back.getAttribute("href")).toBe("/requests");
    expect(back.className).toMatch(/\bg-hit\b/);
  });

  it("never says the link is ready before it exists (first paint, before any effect runs)", () => {
    // The lazy goal body can paint once before its load effect starts; that
    // paint said "Your link is ready." with no link (main red at dc7f71a8, eb0fd8cd).
    const html = renderToStaticMarkup(<GoalShareHub />);
    expect(html).toContain("Creating your link…");
    expect(html).not.toContain("Your link is ready.");
  });

  it("gives a free account a ready attributed link with no paid-invoice lock", async () => {
    vi.stubGlobal("fetch", stubInvite("r7-abcdef12"));
    const paints: string[] = [];
    render(<Painted paints={paints} />);
    expect(await screen.findByText(/invite=r7-abcdef12/)).toBeTruthy();
    expect(document.body.textContent ?? "").toContain("Your link is ready.");
    expect(document.body.textContent ?? "").not.toMatch(/first paid invoice|unavailable/i);
    expect(claimsReadyWithoutLink(paints)).toEqual([]);
    expect(screen.getByRole("button", { name: "Copy link" }).getAttribute("aria-disabled")).not.toBe("true");
    expect(screen.getByLabelText("Friend email")).toBeTruthy();
    // Referral and policy wording stay exactly as they are.
    expect(screen.getByText(/When a friend joins with it, you each get 1 extra referral request\./)).toBeTruthy();
    expect(screen.getByText(/Yours unlocks when your next private referral request goes out; theirs unlocks when their first one goes out\./)).toBeTruthy();
    expect(screen.getByText("Rewards apply once per verified new account. Self-invites and duplicate accounts are not eligible.")).toBeTruthy();
  });

  it("turns a legacy locked payload (old API during rollout) into a retryable error, never a dead end", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ invite: null, locked: true }) }) as Response));
    const paints: string[] = [];
    render(<Painted paints={paints} />);
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
    expect(claimsReadyWithoutLink(paints)).toEqual([]);
    expect(document.body.textContent ?? "").not.toMatch(/first paid invoice|Your personal link is unavailable/);
  });

  it("signing in on the same mount never paints ready before the link exists", async () => {
    authState.isSignedIn = false;
    let resolveInvite: (response: Response) => void = () => undefined;
    vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>(resolve => { resolveInvite = resolve; })));
    const paints: string[] = [];
    const view = render(<Painted paints={paints} />);
    expect(screen.getByRole("button", { name: "Sign in to continue" })).toBeTruthy();
    authState.isSignedIn = true;
    view.rerender(<Painted paints={paints} />);
    expect(claimsReadyWithoutLink(paints)).toEqual([]);
    expect(screen.getByText(/^Creating your link… When a friend joins with it/)).toBeTruthy();
    resolveInvite({ ok: true, status: 200, json: async () => ({ invite: { inviteCode: "PAL-123" }, locked: false }) } as Response);
    expect(await screen.findByText(/invite=PAL-123/)).toBeTruthy();
    expect(screen.getByText(/Your link is ready\./)).toBeTruthy();
    expect(claimsReadyWithoutLink(paints)).toEqual([]);
  });

  it("offers Try again when the link cannot be created", async () => {
    vi.stubGlobal("fetch", stubInvite("PAL-123", false));
    render(<ShareHub />);
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
  });

  it("gates sharing behind sign-in", async () => {
    authState.isSignedIn = false;
    render(<ShareHub />);
    expect(await screen.findByTestId("goal-share-hub")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Sign in to continue" })).toBeTruthy();
  });

  it("renders the goal hub without a surface override", async () => {
    vi.stubGlobal("fetch", stubInvite());
    render(<ShareHub />);
    expect(await screen.findByRole("heading", { name: "Help a friend find their next role." })).toBeTruthy();
    expect(await screen.findByText(/Your link is ready/)).toBeTruthy();
  });
});

const emptyRewards = { verifiedReferrersBroughtIn: 0, pendingFirstDecisionCount: 0, peopleHelpedByThem: 0, activeRewardRequestsRemaining: 0, nextExpiresAt: null, monthlyCompaniesUnlocked: 0, monthlyCompaniesCap: 3 };
const earnedRewards = { ...emptyRewards, verifiedReferrersBroughtIn: 4, pendingFirstDecisionCount: 1, peopleHelpedByThem: 12, activeRewardRequestsRemaining: 6, nextExpiresAt: "2027-02-01T00:00:00.000Z", monthlyCompaniesUnlocked: 2 };

function supplyFetch(read: () => Promise<Response>) {
  return vi.fn(async (input: RequestInfo | URL) => String(input) === "/api/supply-rewards/me"
    ? read() : new Response(JSON.stringify({ invite: { inviteCode: "PAL-123" } })));
}


describe("no promise the page cannot keep", () => {
  beforeEach(() => { authState.isSignedIn = true; authState.userId = "seeker-one"; onlineManager.setOnline(true); });
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); onlineManager.setOnline(true); });

  // SUPPLY-REWARD promise held (owner, 23 Dec 2026): 3 extra referral requests for bringing a
  // verified employee cannot be started from any live seeker flow (REFER-coverage-invite-sender,
  // D-1004, unbuilt), so the page must not claim it and must not even read the reward state.
  it("claims no company-invitation reward and never reads the reward endpoint", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => String(url).includes("/api/personal-invites/me")
      ? { ok: true, status: 200, json: async () => ({ invite: { inviteCode: "friend-code" } }) }
      : { ok: true, status: 200, json: async () => ({}) }));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<QueryClientProvider client={client}><GoalShareHub /></QueryClientProvider>);
    expect(await screen.findByText(/Share your personal link/)).toBeTruthy();
    const page = screen.getByTestId("goal-share-hub").textContent ?? "";
    expect(page).not.toMatch(/bring an employee|company invitation|extra referral requests once/i);
    expect(screen.queryByRole("region", { name: "People you brought in" })).toBeNull();
    expect(vi.mocked(fetch).mock.calls.filter(([url]) => String(url).includes("/api/supply-rewards"))).toEqual([]);
  });
});
