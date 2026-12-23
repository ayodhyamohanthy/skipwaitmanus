// @vitest-environment jsdom
import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { CLAIM_OFFER_HREF, EARLY_BIRD_OFFER_ENABLED } from "@shared/earlyBirdOffer";
import { PLAN_FAMILY } from "@shared/planFamily";
import { GoalClaimOfferButton, LandingClaimOfferPill, useClaimOfferPaidPlanBlocked, useShellClaimOfferSlots } from "./GoalClaimOfferButton";

vi.mock("wouter", () => ({
  useLocation: () => ["/explore", vi.fn()],
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
}));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.localStorage.removeItem("skipwait:cookie-consent");
});

const stableGetToken = async () => "token";

function PaidPlanProbe({
  enabled,
  isLoaded,
  isSignedIn,
  onReferrerSurface = false,
  currentPath = "/explore",
}: {
  enabled: boolean;
  isLoaded: boolean;
  isSignedIn: boolean;
  onReferrerSurface?: boolean;
  currentPath?: string;
}) {
  const blocked = useClaimOfferPaidPlanBlocked({
    enabled,
    isLoaded,
    isSignedIn,
    getToken: stableGetToken,
    onReferrerSurface,
    currentPath,
  });
  return <div data-testid="blocked">{String(blocked)}</div>;
}

async function renderFreeSeekerSlots() {
  const fetchSpy = vi.fn(async (url: RequestInfo | URL) => {
    if (String(url) === "/api/credits/summary?role=job_seeker") {
      return Response.json({ summary: {
        plan: "free", monthlyAllowance: 3, monthlyCreditsRemaining: 3, totalAvailable: 3,
        subscriptionStatus: null, subscriptionCurrentTermEnd: null,
      } });
    }
    if (String(url) !== "/api/chargebee/banded/offer") return new Response(null, { status: 404 });
    return Response.json({
      onSale: true, memberPlan: null,
      plans: PLAN_FAMILY.map(plan => ({ planId: plan.id, byApplication: plan.byApplication === true, foundingPlacesLeft: 5 })),
    });
  });
  vi.stubGlobal("fetch", fetchSpy);
  function ShellProbe() {
    const { desktop, mobile } = useShellClaimOfferSlots({
      isLoaded: true, isSignedIn: true, getToken: stableGetToken, onReferrerSurface: false,
    });
    return <>{desktop}{mobile}</>;
  }
  await act(async () => { render(<ShellProbe />); });
  return fetchSpy;
}

describe("useShellClaimOfferSlots (BUG-4921)", () => {
  it("checks eligibility only when the shell has room for an offer and withdraws both slots below 500px", async () => {
    type Listener = (event: { matches: boolean }) => void;
    const listeners = new Set<Listener>();
    const media = {
      matches: false,
      addEventListener(type: string, listener: Listener) { if (type === "change") listeners.add(listener); },
      removeEventListener(type: string, listener: Listener) { if (type === "change") listeners.delete(listener); },
    };
    vi.stubGlobal("matchMedia", (query: string) => {
      expect(query).toBe("(min-width: 500px)");
      return media;
    });
    const resize = (matches: boolean) => act(async () => {
      media.matches = matches;
      listeners.forEach(listener => listener({ matches }));
    });

    const fetchSpy = await renderFreeSeekerSlots();
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(screen.queryAllByRole("link")).toHaveLength(0);

    await resize(true);
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(screen.getByRole("link", { name: /^Claim offer\s*BETA$/ })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Claim offer" })).toBeTruthy();

    await resize(false);
    expect(screen.queryAllByRole("link")).toHaveLength(0);
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    cleanup();
    expect(listeners.size).toBe(0);
  });

  it("keeps eligibility checks and both slots when matchMedia is unavailable", async () => {
    vi.stubGlobal("matchMedia", undefined);
    const fetchSpy = await renderFreeSeekerSlots();
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(screen.getAllByRole("link", { name: /Claim offer/ })).toHaveLength(2);
  });
});

describe("GoalClaimOfferButton (OFFER-claim-button-shell)", () => {
  it("shows on release behind EARLY_BIRD_OFFER_ENABLED and stays hidden when the switch is off", () => {
    expect(EARLY_BIRD_OFFER_ENABLED).toBe(true);
    const live = render(<GoalClaimOfferButton />);
    expect(screen.getByTestId("goal-claim-offer-button")).toBeTruthy();
    live.unmount();
    render(<GoalClaimOfferButton enabled={false} />);
    expect(screen.queryByTestId("goal-claim-offer-button")).toBeNull();
  });

  it("renders rounded outline pill linking to /plans?offer=early-bird without data-g-primary when enabled", () => {
    render(<GoalClaimOfferButton enabled variant="sidebar" />);
    const link = screen.getByRole("link", { name: /Claim offer/i });
    expect(link.getAttribute("href")).toBe(CLAIM_OFFER_HREF);
    expect(link.hasAttribute("data-g-primary")).toBe(false);
    expect(link.className).toContain("rounded-full");
    expect(link.className).toContain("border-g-ink");
    expect(link.textContent).toContain("BETA");
  });

  it("keeps the phone compact pill icon-only with an accessible name so the top bar fits 390 px", () => {
    render(<GoalClaimOfferButton enabled variant="compact" />);
    const link = screen.getByRole("link", { name: "Claim offer" });
    expect(link.getAttribute("href")).toBe(CLAIM_OFFER_HREF);
    expect(link.textContent).toBe("");
    expect(link.querySelector("svg")).toBeTruthy();
    expect(link.className).toContain("min-w-11");
  });

  it("suppresses cleanly on referrer surfaces, /plans routes, and active paid subscribers", () => {
    const cases = [
      { onReferrerSurface: true },
      { onPlansRoute: true },
      { hasActivePaidPlan: true },
    ];
    for (const props of cases) {
      const { unmount } = render(<GoalClaimOfferButton enabled {...props} />);
      expect(screen.queryByTestId("goal-claim-offer-button")).toBeNull();
      unmount();
    }
  });

  it("supports dismissing the floating desktop landing pill and hides while cookie consent is open", () => {
    window.localStorage.removeItem("skipwait:cookie-consent");
    const view = render(<LandingClaimOfferPill enabled />);
    expect(screen.queryByTestId("goal-claim-offer-button")).toBeNull();
    view.unmount();

    window.localStorage.setItem("skipwait:cookie-consent", "essential");
    render(<LandingClaimOfferPill enabled />);
    expect(screen.getByTestId("goal-claim-offer-button")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Dismiss early bird offer" }));
    expect(screen.queryByTestId("goal-claim-offer-button")).toBeNull();
  });

  it("fails closed when signed-in subscription check detects an active plan, and makes zero requests when off or signed out", async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);

    const { rerender } = render(<PaidPlanProbe enabled={false} isLoaded={true} isSignedIn={true} />);
    expect(screen.getByTestId("blocked").textContent).toBe("true");
    expect(fetchSpy).not.toHaveBeenCalled();

    rerender(<PaidPlanProbe enabled={true} isLoaded={true} isSignedIn={false} />);
    expect(screen.getByTestId("blocked").textContent).toBe("false");
    expect(fetchSpy).not.toHaveBeenCalled();

    fetchSpy
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          summary: {
            plan: "free",
            monthlyAllowance: 3,
            monthlyCreditsRemaining: 3,
            totalAvailable: 3,
            subscriptionStatus: null,
            subscriptionCurrentTermEnd: null,
          },
        }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ onSale: true, memberPlan: null, plans: PLAN_FAMILY.map(plan => ({ planId: plan.id, byApplication: plan.byApplication === true, foundingPlacesLeft: 5 })) }),
      });

    rerender(<PaidPlanProbe enabled={true} isLoaded={true} isSignedIn={true} />);
    expect(screen.getByTestId("blocked").textContent).toBe("true");
    await waitFor(() => expect(screen.getByTestId("blocked").textContent).toBe("false"));

    cleanup();
    fetchSpy.mockReset();
    fetchSpy
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          summary: {
            plan: "mid_to_senior",
            monthlyAllowance: 5,
            monthlyCreditsRemaining: 5,
            totalAvailable: 8,
            subscriptionStatus: "active",
            subscriptionCurrentTermEnd: null,
          },
        }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ onSale: false }),
      });
    render(<PaidPlanProbe enabled={true} isLoaded={true} isSignedIn={true} />);
    await waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(2));
    expect(screen.getByTestId("blocked").textContent).toBe("true");
  });

  it.each([
    { label: "failed offer read", response: () => new Response("unavailable", { status: 503 }), visible: false },
    { label: "invalid JSON", response: () => new Response("<html>unavailable</html>"), visible: false },
    { label: "incomplete membership proof", response: () => Response.json({ onSale: true }), visible: false },
    { label: "sales off", response: () => Response.json({ onSale: false }), visible: false },
    { label: "active banded membership", response: () => Response.json({ onSale: true, memberPlan: "mid_to_senior", plans: PLAN_FAMILY.map(plan => ({ planId: plan.id, byApplication: plan.byApplication === true, foundingPlacesLeft: 5 })) }), visible: false },
    { label: "verified nonmember", response: () => Response.json({ onSale: true, memberPlan: null, plans: PLAN_FAMILY.map(plan => ({ planId: plan.id, byApplication: plan.byApplication === true, foundingPlacesLeft: 5 })) }), visible: true },
  ])("offers Claim offer only with complete nonmember proof: $label", async ({ response, visible }) => {
    const fetchSpy = vi.fn(async (url: RequestInfo | URL) => String(url).startsWith("/api/credits/summary")
      ? Response.json({ summary: { plan: "free", subscriptionStatus: null } })
      : response());
    vi.stubGlobal("fetch", fetchSpy);
    function OfferProbe() {
      const blocked = useClaimOfferPaidPlanBlocked({ enabled: true, isLoaded: true, isSignedIn: true, getToken: stableGetToken, onReferrerSurface: false, currentPath: "/explore" });
      return <GoalClaimOfferButton enabled hasActivePaidPlan={blocked} />;
    }
    await act(async () => { render(<OfferProbe />); });
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole("link", { name: /Claim offer/ }) !== null).toBe(visible);
  });
});
