// @vitest-environment jsdom
// PLANS-claim-band (D-32027010200000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000004263):
// On a first-visit phone the pinned cookie consent card covers the /plans page's one black commit
// ("Claim Mid to Senior") at the repo's 390x664 check width. The page pays the published band
// (--sw-consent-height) in its phone top spacing, bottom reserve and action scroll margins, and on
// short phones while the card is open the featured primary card leads the phone grid; a stored
// choice (0px band) leaves today's spacing, card order and layout exactly.
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PLAN_FAMILY } from "@shared/planFamily";
import type { BandedSales } from "@/components/plans/bandedSales";
import PlansV2 from "./PlansV2";

vi.mock("@/_core/auth", () => ({
  useAuth: () => ({ isLoaded: true, isSignedIn: false, userId: null, getToken: async () => null, openSignIn: () => undefined }),
}));

const BAND_PT = "max-gdesk:pt-[max(0px,calc(0.5rem-var(--sw-consent-height,0px)))]";
const BAND_PB = "max-gdesk:pb-[calc(0.5rem+var(--sw-consent-height,0px))]";
const BAND_MT = "max-gdesk:mt-[max(0px,calc(0.75rem-var(--sw-consent-height,0px)))]";
const BAND_SCROLL = "max-gdesk:scroll-mb-[calc(0.75rem+var(--sw-consent-height,0px))]";
const BAND_ORDER = "max-gdesk:[@media(max-height:832px)]:order-first";

const offer = {
  onSale: true,
  memberPlan: null,
  plans: PLAN_FAMILY.map(plan => ({ planId: plan.id, byApplication: plan.byApplication === true, foundingPlacesLeft: 5 })),
};
const sales: BandedSales = {
  offer: { status: "ready", offer },
  book: "INR",
  buying: null,
  failure: null,
  buyPlan: async () => undefined,
  buyReferrals: async () => undefined,
};

afterEach(() => {
  cleanup();
  document.documentElement.style.removeProperty("--sw-consent-height");
});

describe("the /plans page pays the published consent band on phones", () => {
  it("pins the band in the page top spacing and bottom reserve, the heading/grid spacing and the action scroll margins", () => {
    const { container } = render(<PlansV2 book="INR" sales={sales} />);
    const root = container.firstElementChild as HTMLElement;
    expect(root.className).toContain("py-2");
    expect(root.className).toContain(BAND_PT);
    expect(root.className).toContain(BAND_PB);

    const heading = screen.getByRole("heading", { level: 1, name: "Choose your referrers." });
    expect(heading.parentElement?.className).toContain("mt-3");
    expect(heading.parentElement?.className).toContain(BAND_MT);

    const grid = screen.getByRole("region", { name: "Free" }).parentElement as HTMLElement;
    expect(grid.className).toContain("mt-3 grid grid-cols-2 gap-2 gdesk:mt-6 min-[1024px]:grid-cols-4");
    expect(grid.className).toContain(BAND_MT);

    const primary = screen.getByRole("button", { name: "Claim Mid to Senior" });
    expect(primary.getAttribute("data-g-primary")).toBe("true");
    expect(primary.className).toContain(BAND_SCROLL);
    expect(screen.getByRole("link", { name: "Start with your first request free" }).className).toContain(BAND_SCROLL);
    expect(screen.getByRole("link", { name: "Apply" }).className).toContain(BAND_SCROLL);
  });

  it("with the notice open, puts the featured primary card first on short phones only and keeps the DOM/focus order", () => {
    document.documentElement.style.setProperty("--sw-consent-height", "197px");
    render(<PlansV2 book="INR" sales={sales} />);
    const grid = screen.getByRole("region", { name: "Free" }).parentElement as HTMLElement;
    const labels = Array.from(grid.querySelectorAll(":scope > section")).map(section => section.getAttribute("aria-label"));
    expect(labels).toEqual(["Free", "Early to Mid", "Mid to Senior", "Senior to Executive"]);
    expect(screen.getByRole("region", { name: "Mid to Senior" }).className).toContain(BAND_ORDER);
    expect(screen.getByRole("region", { name: "Early to Mid" }).className).not.toContain("order-first");
    expect(screen.getByRole("region", { name: "Free" }).className).not.toContain("order-first");
  });

  it("a stored consent choice (no published band) keeps today's layout and card order", () => {
    render(<PlansV2 book="INR" sales={sales} />);
    const root = screen.getByRole("heading", { level: 1, name: "Choose your referrers." }).closest("div.mx-auto") as HTMLElement;
    expect(root.className).toContain("py-2");
    const grid = screen.getByRole("region", { name: "Free" }).parentElement as HTMLElement;
    expect(grid.className).toContain("mt-3 grid grid-cols-2 gap-2 gdesk:mt-6 min-[1024px]:grid-cols-4");
    const mid = screen.getByRole("region", { name: "Mid to Senior" });
    expect(mid.className).not.toContain("order-first");
    expect(mid.getAttribute("data-featured")).toBe("true");
  });
});
