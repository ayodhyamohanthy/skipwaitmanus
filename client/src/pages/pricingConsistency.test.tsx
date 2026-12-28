// @vitest-environment jsdom
// FIRSTVISIT-pricing-consistency (packet §2.13): /plans, /pricing and /premium
// read the same switches (BANDED_SALES_ENABLED, FREE_CREDITS_REQUIRE_CARD_VALIDATION)
// and the same sentences from shared/planFamily.ts and shared/moneyCopy.ts, so
// every surface says the same true thing about what is on sale.
import React from "react";
import { cleanup, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import { EARLY_BIRD_OFFER_ENABLED } from "@shared/earlyBirdOffer";
import { BANDED_SALES_ON, FREE_ALLOWANCE_REQUIRES_VERIFIED_CARD, PLAN_FAMILY } from "@shared/planFamily";
import {
  EXTRA_REFERRALS_SALE_LINE,
  FREE_ALLOWANCE_LINE,
  LEGACY_PACKS_PAUSED_LINE,
  PAID_PLANS_SENTENCE,
  PLANS_ON_SALE_LINE,
  PREMIUM_EXTRAS_LABEL,
  PREMIUM_NEXT_HREF,
  PREMIUM_NEXT_LABEL,
  PREMIUM_PAGE_DESCRIPTION,
  PRICING_PAGE_DESCRIPTION,
} from "@shared/moneyCopy";
import { publicRoute } from "@shared/publicRoutes";
import PlansV2 from "./PlansV2";
import Plans from "./Plans";
import GoalPricing from "./goal/pricing/GoalPricing";
import GoalPremium from "./goal/premium/GoalPremium";

vi.mock("@/_core/auth", () => ({ useAuth: () => ({ isLoaded: true, isSignedIn: false, userId: null, getToken: async () => null, openSignIn: vi.fn() }) }));
vi.mock("wouter", () => ({ Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a> }));

afterEach(() => { cleanup(); });

const offer = { onSale: true, memberPlan: null, plans: PLAN_FAMILY.map(plan => ({ planId: plan.id, byApplication: plan.byApplication === true, foundingPlacesLeft: 5 })) };
const sales = { offer: { status: "ready", offer }, book: "USD", buying: null, failure: null, buyPlan: vi.fn(), buyReferrals: vi.fn() };

describe("every pricing surface reads one source and says the same true thing", () => {
  it("states the deployed sale state: banded plans on, legacy packs paused, a verified card on the free allowance", () => {
    expect(BANDED_SALES_ON).toBe(true);
    expect(FREE_ALLOWANCE_REQUIRES_VERIFIED_CARD).toBe(true);
    expect(PLANS_ON_SALE_LINE).toMatch(/on sale/);
    expect(EXTRA_REFERRALS_SALE_LINE).toMatch(/can be bought/);
    expect(LEGACY_PACKS_PAUSED_LINE).toMatch(/paused/);
    expect(PAID_PLANS_SENTENCE).toMatch(/on sale/);
    expect(publicRoute("/plans")?.description).toBe(PAID_PLANS_SENTENCE);
    expect(publicRoute("/premium")?.description).toBe(PREMIUM_PAGE_DESCRIPTION);
    expect(publicRoute("/pricing")?.description).toBe(PRICING_PAGE_DESCRIPTION);
  });

  it("/plans sells the banded plans and asks for a verified card on the free allowance", () => {
    render(<PlansV2 book="USD" sales={sales as never} />);
    // The released early bird offer changes the on-sale CTA from Buy to Claim (D-474, D-477).
    const cta = EARLY_BIRD_OFFER_ENABLED ? "Claim" : "Buy";
    expect(screen.getByRole("button", { name: `${cta} Early to Mid` })).toBeTruthy();
    expect(screen.getByRole("button", { name: `${cta} Mid to Senior` })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Apply" })).toBeTruthy();
    expect(screen.queryByText("Checkout not switched on yet")).toBeNull();
    const free = screen.getByRole("region", { name: "Free" });
    expect(free.textContent).toMatch(/verified card/i);
    expect(free.textContent).not.toMatch(/no card needed/i);
  });

  it("/pricing and /premium say the same thing and point to /plans", () => {
    const { container } = render(<GoalPricing />);
    expect(container.textContent).toContain(PLANS_ON_SALE_LINE);
    expect(container.textContent).toContain(EXTRA_REFERRALS_SALE_LINE);
    expect(container.textContent).toContain(LEGACY_PACKS_PAUSED_LINE);
    expect(container.textContent).toContain(FREE_ALLOWANCE_LINE);
    expect(container.textContent).toMatch(/verified card/i);
    expect(container.textContent).not.toMatch(/Checkout is not switched on|not switched on yet/i);
    cleanup();
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<QueryClientProvider client={client}><GoalPremium /></QueryClientProvider>);
    expect(screen.getByText(PREMIUM_EXTRAS_LABEL)).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/are paused/i);
    expect(screen.getByRole("link", { name: PREMIUM_NEXT_LABEL }).getAttribute("href")).toBe(PREMIUM_NEXT_HREF);
    expect(PREMIUM_NEXT_HREF).toBe("/plans");
    expect(PREMIUM_EXTRAS_LABEL).toBe("Extra referrals come with a plan.");
  });
});

// The legacy plans page is reachable by setting VITE_PLAN_FAMILY_V2=false, so its copy is one env change from being the
// page a reader sees. It used to hard-code "no card needed" while the server requires a verified card; it now reads the
// same mirror every other pricing surface reads.
describe("the legacy plans page tells the same truth as the banded one", () => {
  it("states the card requirement the mirror carries instead of hard-coding its opposite", () => {
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })}>
        <Plans />
      </QueryClientProvider>,
    );
    const copy = document.body.textContent ?? "";
    if (FREE_ALLOWANCE_REQUIRES_VERIFIED_CARD) {
      expect(copy).toContain("a verified card is required");
      expect(copy).not.toContain("no card needed");
    } else {
      expect(copy).toContain("no card needed");
    }
  });
});
