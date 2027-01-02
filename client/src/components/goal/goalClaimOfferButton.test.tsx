// @vitest-environment jsdom
import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { CLAIM_OFFER_HREF, EARLY_BIRD_OFFER_ENABLED } from "@shared/earlyBirdOffer";
import { PLAN_FAMILY } from "@shared/planFamily";
import { GoalClaimOfferButton, LandingClaimOfferPill, useClaimOfferPaidPlanBlocked } from "./GoalClaimOfferButton";
import { saveCookieConsent } from "@/lib/cookieConsent";
import { GoalShell } from "./GoalShell";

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


/** OFFER-pill-clears-the-hero: jsdom has no scrolling, so the page offset is set directly. */
function setScrollY(y: number): void {
  Object.defineProperty(window, "scrollY", { value: y, writable: true, configurable: true });
}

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

  // OFFER-claim-button-shell (25 Dec 2026): the phone landing rendered the bare icon-only compact
  // variant mid-page; the full-width landing has room for the labelled pill the packet §3.1 (2) asks for.
  it("renders the phone landing pill with a visible Claim offer label, not a bare icon", () => {
    render(<GoalClaimOfferButton enabled variant="landing" />);
    const link = screen.getByRole("link", { name: /Claim offer/i });
    expect(link.getAttribute("href")).toBe(CLAIM_OFFER_HREF);
    expect(link.hasAttribute("data-g-primary")).toBe(false);
    expect(link.textContent).toContain("Claim offer");
    expect(link.textContent).toContain("BETA");
    expect(link.querySelector("svg")).toBeTruthy();
    expect(link.className).toContain("min-h-11");
    expect(link.className).not.toContain("w-full");
  });

  // OFFER-claim-button-shell (25 Dec 2026): the phone top-bar pill was hidden below 500px by
  // max-[500px]:hidden (OPEN-release 996acbb33), so /explore at 390 and 320 showed no Claim offer.
  it("shows the phone top-bar claim offer slot at 320 and 390 without the old 500px hide", () => {
    render(
      <GoalShell
        active="find"
        verifiedReferrer={false}
        pageTitle="Find a referral"
        credits={null}
        account={{ initials: "AB" }}
        alertsHref="/alerts"
        phoneClaimOfferSlot={<GoalClaimOfferButton enabled variant="compact" />}
      >
        <p>content</p>
      </GoalShell>,
    );
    const link = screen.getByRole("link", { name: "Claim offer" });
    const wrapper = link.parentElement;
    expect(wrapper?.className).toContain("gdesk:hidden");
    expect(wrapper?.className).not.toContain("max-[500px]:hidden");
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
    // OFFER-pill-clears-the-hero: the pill now waits for the first screen to scroll away, so the test scrolls first.
    setScrollY(1200);
    render(<LandingClaimOfferPill enabled />);
    expect(screen.getByTestId("goal-claim-offer-button")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Dismiss early bird offer" }));
    expect(screen.queryByTestId("goal-claim-offer-button")).toBeNull();
  });

  // OFFER-pill-clears-the-faq (2 Jan 2027): the pill must never render while the FAQ section is inside its own
  // footprint, because a SUMMARY there is the control that opens the answer and the pill was taking the click.
  // Two states only: clear of the section, or not rendered at all.
  it("does not render while the FAQ section is inside the pill's footprint, and comes back once it has passed", () => {
    window.localStorage.setItem("skipwait:cookie-consent", "essential");
    setScrollY(1200);
    Object.defineProperty(window, "innerHeight", { value: 768, writable: true, configurable: true });

    const faq = document.createElement("section");
    faq.setAttribute("data-testid", "landing-faq");
    document.body.appendChild(faq);
    // The pill sits bottom-left, 20px in: at 768 tall its band is roughly 706-748.
    const at = (top: number, bottom: number) => {
      faq.getBoundingClientRect = () => ({ top, bottom, left: 0, right: 1024, width: 1024, height: bottom - top, x: 0, y: top, toJSON: () => ({}) }) as DOMRect;
    };

    at(700, 1200); // the section covers the pill's band
    const overlapping = render(<LandingClaimOfferPill enabled />);
    expect(screen.queryByTestId("goal-claim-offer-button")).toBeNull();
    overlapping.unmount();

    at(1200, 1800); // the section has passed below the pill's band
    render(<LandingClaimOfferPill enabled />);
    expect(screen.getByTestId("goal-claim-offer-button")).toBeTruthy();
    faq.remove();
  });

  it("removes the scroll and resize listeners it added for the FAQ gate", () => {
    window.localStorage.setItem("skipwait:cookie-consent", "essential");
    setScrollY(1200);
    const remove = vi.spyOn(window, "removeEventListener");
    const view = render(<LandingClaimOfferPill enabled />);
    view.unmount();
    const removed = remove.mock.calls.map(([type]) => type);
    expect(removed).toContain("scroll");
    expect(removed).toContain("resize");
    remove.mockRestore();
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

// I18N-claim-offer-own-language: the words stay English (the signed-in app is English, so a Spanish
// label would promise a Spanish experience), so the element declares the language of its own text.
describe("Claim offer declares its own language", () => {
  it("marks the compact pill, whose only text is its accessible name", () => {
    render(<GoalClaimOfferButton enabled variant="compact" />);
    expect(screen.getByTestId("goal-claim-offer-button").getAttribute("lang")).toBe("en");
  });

  // OFFER-pill-clears-the-hero (2 Jan 2027, issue 8323): the pill is fixed bottom-left and the hero fills the first
  // screen, so on desktop it covered the CTA row, a language link and body copy at four measured widths. It waits for
  // the first screen to scroll away now, and comes back if the person scrolls back up to the hero.
  it("stays off the hero on desktop and appears once the first screen has scrolled away", () => {
    saveCookieConsent("essential");
    setScrollY(0);
    const view = render(<LandingClaimOfferPill enabled />);
    expect(screen.queryByTestId("goal-claim-offer-button")).toBeNull();

    setScrollY(window.innerHeight + 1);
    act(() => { window.dispatchEvent(new Event("scroll")); });
    expect(screen.getByTestId("goal-claim-offer-button")).toBeTruthy();

    setScrollY(0);
    act(() => { window.dispatchEvent(new Event("scroll")); });
    expect(screen.queryByTestId("goal-claim-offer-button")).toBeNull();
    view.unmount();
  });

  it("marks the landing pill", () => {
    // The pill stays hidden while the cookie banner is undecided, so two fixed overlays never collide
    // (LandingClaimOfferPill). Without a recorded choice it renders nothing and this assertion would
    // never execute - which is what it did first time round.
    saveCookieConsent("essential");
    setScrollY(1200);
    render(<LandingClaimOfferPill enabled />);
    const pill = screen.getByTestId("goal-claim-offer-button");
    expect(pill.getAttribute("lang")).toBe("en");
    expect(pill.textContent).toContain("Claim offer");
  });
});
