// @vitest-environment jsdom
import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { CLAIM_OFFER_HREF, EARLY_BIRD_OFFER_ENABLED } from "@shared/earlyBirdOffer";
import { GoalClaimOfferButton, LandingClaimOfferPill, useClaimOfferPaidPlanBlocked } from "./GoalClaimOfferButton";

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

describe("GoalClaimOfferButton (OFFER-claim-button-shell)", () => {
  it("stays dark behind EARLY_BIRD_OFFER_ENABLED by default", () => {
    expect(EARLY_BIRD_OFFER_ENABLED).toBe(false);
    render(<GoalClaimOfferButton />);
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
        json: async () => ({ onSale: false }),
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
});
