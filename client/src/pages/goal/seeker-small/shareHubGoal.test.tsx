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

  it("never says the link is ready before it exists (first paint, before any effect runs)", () => {
    // The lazy goal body can paint once before its load effect starts; that
    // paint said "Your link is ready." with no link (main red at dc7f71a8, eb0fd8cd).
    const html = renderToStaticMarkup(<GoalShareHub />);
    expect(html).toContain("Creating your link…");
    expect(html).not.toContain("Your link is ready.");
  });

  it("a locked account (invite null) never hears the link is ready and sees the unlock policy", async () => {
    // D-155: a locked account gets 200 { invite: null, locked: true }, never an error.
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ invite: null, locked: true }) }) as Response));
    const paints: string[] = [];
    render(<Painted paints={paints} />);
    await waitFor(() => expect(document.body.textContent ?? "").not.toContain("Creating your link…"));
    expect(claimsReadyWithoutLink(paints)).toEqual([]);
    expect(document.body.textContent ?? "").not.toContain("Your link is ready.");
    expect(document.body.textContent ?? "").not.toMatch(/invite=/);
    expect(screen.getByText("Referrals unlock after your first paid invoice. Once you've made a payment, come back here to get your referral link.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Copy link" })).toBeNull();
    // Referral and policy wording stay exactly as they are.
    expect(screen.getByText(/When a friend joins with it, you each get 1 extra referral request\./)).toBeTruthy();
    expect(screen.getByText(/Yours unlocks when your next private referral request goes out; theirs unlocks when their first one goes out\./)).toBeTruthy();
    expect(screen.getByText("Rewards apply once per verified new account. Self-invites and duplicate accounts are not eligible.")).toBeTruthy();
  });

  it("signing in on the same mount never paints ready before the link exists", async () => {
    authState.isSignedIn = false;
    let resolveInvite: (response: Response) => void = () => undefined;
    const pending = new Promise<Response>(resolve => { resolveInvite = resolve; });
    vi.stubGlobal("fetch", vi.fn(() => pending));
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

  it("gives a verified referrer the referrer invite instead of the paid-invoice lock", async () => {
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => String(input) === "/api/company-referrals/access"
      ? { ok: true, status: 200, json: async () => ({ verifiedCompanyAccess: true, workEmailDomain: "acme.com", companyName: "Acme", companyInitials: "A" }) } as Response
      : { ok: true, status: 200, json: async () => ({ invite: null, locked: true }) } as Response));
    render(<ShareHub />);
    expect(await screen.findByRole("heading", { name: "Invite someone inside." })).toBeTruthy();
    expect(screen.queryByText(/first paid invoice/i)).toBeNull();
    expect(screen.getByText(/\/verify$/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Copy link" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Email invite" })).toBeTruthy();
  });

  it("keeps the unlocked personal verify link for a verified referrer who has one", async () => {
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => String(input) === "/api/company-referrals/access"
      ? { ok: true, status: 200, json: async () => ({ verifiedCompanyAccess: true, workEmailDomain: "acme.com", companyName: "Acme", companyInitials: "A" }) } as Response
      : { ok: true, status: 200, json: async () => ({ invite: { inviteCode: "REF-9" }, locked: false }) } as Response));
    render(<ShareHub />);
    expect(await screen.findByRole("heading", { name: "Invite someone inside." })).toBeTruthy();
    expect(screen.getByText(/\/verify\?invite=REF-9/)).toBeTruthy();
    expect(screen.queryByText(/first paid invoice/i)).toBeNull();
  });
});

const emptyRewards = { verifiedReferrersBroughtIn: 0, pendingFirstDecisionCount: 0, peopleHelpedByThem: 0, activeRewardRequestsRemaining: 0, nextExpiresAt: null, monthlyCompaniesUnlocked: 0, monthlyCompaniesCap: 3 };
const earnedRewards = { ...emptyRewards, verifiedReferrersBroughtIn: 4, pendingFirstDecisionCount: 1, peopleHelpedByThem: 12, activeRewardRequestsRemaining: 6, nextExpiresAt: "2027-02-01T00:00:00.000Z", monthlyCompaniesUnlocked: 2 };

function supplyFetch(read: () => Promise<Response>) {
  return vi.fn(async (input: RequestInfo | URL) => String(input) === "/api/supply-rewards/me"
    ? read() : new Response(JSON.stringify({ invite: { inviteCode: "PAL-123" } })));
}

function renderRewards() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const tree = () => <QueryClientProvider client={client}><GoalShareHub /></QueryClientProvider>;
  return { ...render(tree()), refresh: tree };
}

describe("private supply rewards", () => {
  beforeEach(() => { supplySwitch.enabled = true; authState.isSignedIn = true; authState.userId = "seeker-one"; onlineManager.setOnline(true); });
  afterEach(() => { cleanup(); supplySwitch.enabled = false; vi.unstubAllGlobals(); vi.restoreAllMocks(); onlineManager.setOnline(true); });

  it("keeps the existing friend reward and performs no supply read while off", async () => {
    supplySwitch.enabled = false;
    const fetcher = supplyFetch(async () => new Response(JSON.stringify(earnedRewards)));
    vi.stubGlobal("fetch", fetcher);
    render(<GoalShareHub />);
    await screen.findByText(/Your link is ready/);
    expect(screen.getByText(/you each get 1 extra referral request/)).toBeTruthy();
    expect(screen.queryByRole("region", { name: "People you brought in" })).toBeNull();
    expect(fetcher.mock.calls.map(([path]) => path)).not.toContain("/api/supply-rewards/me");
  });

  it("requires sign-in before exposing terms or reading private totals", () => {
    authState.isSignedIn = false;
    const fetcher = vi.fn(); vi.stubGlobal("fetch", fetcher);
    render(<GoalShareHub />);
    expect(screen.getByRole("button", { name: "Sign in to continue" })).toBeTruthy();
    expect(screen.queryByText("Bring an employee")).toBeNull();
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("shows loading, never an invented zero, and places all terms before sharing", () => {
    vi.stubGlobal("fetch", supplyFetch(() => Promise.withResolvers<Response>().promise));
    const { container } = renderRewards();
    const region = screen.getByRole("region", { name: "People you brought in" });
    expect(within(region).getByText("Loading your referral rewards…")).toBeTruthy();
    expect(within(region).queryByRole("definition")).toBeNull();
    const terms = screen.getByRole("region", { name: "Company invitation rewards" });
    expect(terms.textContent).toMatch(/first decision.*once per company.*3 companies a month.*90 days, non-refundable/);
    expect(terms.textContent).toMatch(/No cash value; cannot be transferred or converted/);
    expect(terms.textContent).toContain("not the personal friend link below");
    expect(terms.compareDocumentPosition(screen.getByRole("button", { name: /Copy link/ })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(container.querySelectorAll('[data-g-primary="true"]')).toHaveLength(1);
  });

  it.each([emptyRewards, earnedRewards])("renders only validated totals and an honest next expiry: %j", async payload => {
    const fetcher = supplyFetch(async () => new Response(JSON.stringify(payload)));
    vi.stubGlobal("fetch", fetcher); renderRewards();
    const region = screen.getByRole("region", { name: "People you brought in" });
    await within(region).findByText("Verified referrers");
    expect(within(region).getAllByRole("definition").map(node => node.textContent)).toEqual([String(payload.verifiedReferrersBroughtIn), String(payload.peopleHelpedByThem), String(payload.activeRewardRequestsRemaining), `${payload.monthlyCompaniesUnlocked} / 3`]);
    expect(region.querySelector("time")?.getAttribute("dateTime") ?? null).toBe(payload.nextExpiresAt);
    if (payload.pendingFirstDecisionCount) expect(within(region).getByText(/employee has verified; rewards wait for their first decision/)).toBeTruthy();
    else expect(within(region).getByText(/No verified employees have joined/)).toBeTruthy();
    expect(fetcher).toHaveBeenCalledWith("/api/supply-rewards/me", expect.objectContaining({ credentials: "include", cache: "no-store", headers: { Authorization: "Bearer test-token" } }));
  });

  it.each([401, 404, 503, "network", "invalid"])("does not replace a failed %s read with zero and recovers on explicit retry", async failure => {
    let attempts = 0;
    vi.stubGlobal("fetch", supplyFetch(async () => {
      if (++attempts > 1) return new Response(JSON.stringify(earnedRewards));
      if (failure === "network") throw new Error("private provider body");
      return new Response(JSON.stringify(failure === "invalid" ? { ...earnedRewards, employeeName: "must-not-render" } : {}), { status: typeof failure === "number" ? failure : 200 });
    }));
    renderRewards(); const region = screen.getByRole("region", { name: "People you brought in" });
    const retry = await within(region).findByRole("button", { name: "Retry referral rewards" });
    expect(within(region).queryByRole("definition")).toBeNull();
    expect(region.textContent).not.toMatch(/private provider body|must-not-render/);
    fireEvent.click(retry); await within(region).findByText("Verified referrers");
    expect(attempts).toBe(2);
  });

  it("hides stale totals offline and checks them again on reconnect", async () => {
    vi.stubGlobal("fetch", supplyFetch(async () => new Response(JSON.stringify(earnedRewards))));
    renderRewards(); const region = screen.getByRole("region", { name: "People you brought in" });
    await within(region).findByText("Verified referrers");
    act(() => { onlineManager.setOnline(false); window.dispatchEvent(new Event("offline")); });
    expect(within(region).getByText(/You’re offline/)).toBeTruthy();
    expect(within(region).queryByRole("definition")).toBeNull();
    act(() => { onlineManager.setOnline(true); window.dispatchEvent(new Event("online")); });
    await within(region).findByText("Verified referrers");
  });

  it("does not expose a previous account's in-flight totals after an account switch", async () => {
    const old = Promise.withResolvers<Response>();
    let calls = 0;
    vi.stubGlobal("fetch", supplyFetch(() => ++calls === 1 ? old.promise : Promise.resolve(new Response(JSON.stringify(emptyRewards)))));
    const view = renderRewards();
    await waitFor(() => expect(calls).toBe(1));
    authState.userId = "seeker-two"; view.rerender(view.refresh());
    await screen.findByText(/No verified employees have joined/);
    await act(async () => { old.resolve(new Response(JSON.stringify(earnedRewards))); });
    const region = screen.getByRole("region", { name: "People you brought in" });
    expect(within(region).getAllByRole("definition").map(node => node.textContent)).toEqual(["0", "0", "0", "0 / 3"]);
  });
});
