// @vitest-environment jsdom
// PlansV2 render for the FROZEN banded model (owner freeze Oct 25 2026,
// phonemsg-01M5SNVZEY1P8K169J48T2HGTJ). Number-to-config pins live in
// plansV2.config-guard.test.tsx; this file pins the page structure and the
// read-only checkout state.
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import { planCatalogResponse } from "@shared/billingCatalog";
import { BAND_LEVELS, LEVEL_DISPLAY_NAME, PLAN_FAMILY, planFeeMinor } from "@shared/planFamily";
import { FREE_ALLOWANCE_LINE } from "@shared/moneyCopy";
import { money } from "@/components/plans/format";
import PlansV2 from "./PlansV2";
import PlansV2Connected from "./PlansV2Connected";

vi.mock("@/_core/auth", () => ({ useAuth: () => ({ isLoaded: true, isSignedIn: true, getToken: async () => "test-token", openSignIn: () => undefined }) }));
vi.mock("@/lib/chargebeeCheckout", () => ({ openChargebeeCheckout: vi.fn() }));
vi.mock("@/lib/trpc", () => ({ trpc: {
  useUtils: () => ({ profile: { level: { invalidate: vi.fn() } } }),
  profile: { level: { useQuery: () => ({ data: null }) }, setLevel: { useMutation: () => ({ mutate: vi.fn() }) } },
} }));

afterEach(() => { cleanup(); vi.unstubAllGlobals(); window.history.pushState({}, "", "/"); });

describe("PlansV2 frozen banded render", () => {
  it("opens with 'Choose your referrers.' and renders one card per frozen band", () => {
    render(<PlansV2 book="INR" />);
    expect(screen.getByRole("heading", { level: 1, name: "Choose your referrers." })).toBeTruthy();
    for (const plan of PLAN_FAMILY) {
      expect(screen.getByRole("region", { name: plan.label })).toBeTruthy();
    }
  });

  it("names the band's referrer levels on every card", () => {
    render(<PlansV2 book="INR" />);
    for (const plan of PLAN_FAMILY) {
      const row = screen.getByTestId(`band-${plan.id}`);
      for (const level of BAND_LEVELS[plan.id]) {
        expect(row.textContent).toContain(LEVEL_DISPLAY_NAME[level]);
      }
    }
  });

  it("renders the extra-referrals table with one price cell per level", () => {
    render(<PlansV2 book="INR" />);
    for (const level of ["early", "mid", "senior", "executive"] as const) {
      expect(screen.getByTestId(`topup-${level}`).textContent).toMatch(/^₹/);
    }
  });

  it("USD book renders dollar prices", () => {
    render(<PlansV2 book="USD" />);
    for (const level of ["early", "mid", "senior", "executive"] as const) {
      expect(screen.getByTestId(`topup-${level}`).textContent).toMatch(/^\$/);
    }
  });

  it("shows the founding-member terms (caps counted as issued, lock while active, lapse ends lock)", () => {
    render(<PlansV2 book="INR" />);
    const terms = screen.getByRole("region", { name: "Founding-member terms" });
    expect(terms.textContent).toContain("does not reopen its spot");
    expect(terms.textContent).toContain("continuously active");
    expect(terms.textContent).toContain("the lock ends");
    expect(terms.textContent).not.toMatch(/after the cap.*regular price/i);
  });

  it("read-only: every card shows a disabled non-transactional checkout state inline, no purchase CTA", () => {
    render(<PlansV2 book="INR" />);
    const off = screen.getAllByText("Checkout not switched on yet");
    expect(off.length).toBe(PLAN_FAMILY.length);
    for (const el of off) expect(el.getAttribute("aria-disabled")).toBe("true");
    // BUG-1760: the one button is the phone-only "How plans work" disclosure; nothing on the page buys.
    expect(screen.queryAllByRole("button").map(button => button.textContent)).toEqual(["How plans work"]);
    expect(document.body.textContent).not.toContain("checkoutUrl");
    expect(document.body.textContent).not.toMatch(/Start Early|Start Mid|Apply for/);
  });

  it("states queue-fairness: reach sets who you can ask, never your place in a queue (F2, D-006/D-040)", () => {
    render(<PlansV2 book="INR" />);
    expect(document.body.textContent).toContain("Reach sets who you can ask. It never changes your place in a queue.");
  });

  it("states that counts are referral requests that reach a verified employee and never guarantee acceptance (F1, D-219)", () => {
    render(<PlansV2 book="INR" />);
    expect(document.body.textContent).toMatch(/referral requests that reach a verified employee/i);
    expect(document.body.textContent).toMatch(/never promise or guarantee an accepted/i);
  });

  it("reads the free-card condition from shared/planFamily.ts: a verified card is required while the card switch is on (D-079)", () => {
    render(<PlansV2 book="INR" />);
    const free = screen.getByRole("region", { name: "Free" });
    // FIRST-REQUEST-FREE: the Free card states the free first request; the verified-card condition is in the body below it.
    expect(free.textContent).toContain("₹0 / month · no card for your first request");
    expect(document.body.textContent).toMatch(/verified card/i);
  });
});

describe("PlansV2 on a phone: every price in one glimpse (owner, Dec 19 2026)", () => {
  it("shows all four plan prices together without a plan picker", () => {
    render(<PlansV2 book="INR" />);
    expect(screen.queryByRole("group", { name: "Show plan" })).toBeNull();
    expect(screen.queryAllByRole("radio")).toEqual([]);
    for (const plan of PLAN_FAMILY) {
      const card = screen.getByRole("region", { name: plan.label });
      expect(card.className).not.toContain("max-gdesk:hidden");
      expect(card.textContent).toContain(money(planFeeMinor(plan.id, "INR"), "INR"));
    }
    expect(screen.getByRole("region", { name: "Free" }).textContent).toContain("₹0");
    expect(screen.getByRole("region", { name: "Extra referrals" }).textContent).toContain("₹49");
  });

  it("keeps each card's price, action and details together", () => {
    render(<PlansV2 book="INR" />);
    const card = screen.getByRole("region", { name: "Mid to Senior" });
    expect(within(card).getByRole("heading", { level: 2 }).textContent).toBe("Mid to Senior");
    expect(within(card).getByText("₹899")).toBeTruthy();
    expect(within(card).getByText("Checkout not switched on yet")).toBeTruthy();
    expect(within(card).getByTestId("band-mid_to_senior").textContent).toContain("Mid + Senior");
  });

  it("keeps every explanation line, word for word, behind 'How plans work' on a phone", () => {
    render(<PlansV2 book="INR" />);
    const toggle = screen.getByRole("button", { name: "How plans work" });
    const lines = screen.getByTestId("how-plans-work");
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(toggle.getAttribute("aria-controls")).toBe(lines.id);
    expect(lines.className).toContain("max-gdesk:hidden");
    for (const line of [FREE_ALLOWANCE_LINE + " Plans add monthly referrals inside a band of referrer levels.", "Founding-member prices for India", "Plan names say which referrers you can reach, not how senior you are.", "Reach sets who you can ask. It never changes your place in a queue.", "Bands overlap at Mid and Senior on purpose.", "they never promise or guarantee an accepted, submitted or completed referral."]) {
      expect(lines.textContent).toContain(line);
    }
    expect(lines.textContent).toMatch(/verified card/i);
    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(lines.className).not.toContain("max-gdesk:hidden");
  });

  it("says the price book follows the internet connection's country, not a profile location, in both books", () => {
    for (const book of ["INR", "USD"] as const) {
      const { unmount } = render(<PlansV2 book={book} />);
      fireEvent.click(screen.getByRole("button", { name: "How plans work" }));
      const lines = screen.getByTestId("how-plans-work");
      const sentence = book === "INR"
        ? "Founding-member prices for India - set by your internet connection's country, confirmed against your card's billing country at checkout."
        : "Founding-member global prices - set by your internet connection's country, confirmed against your card's billing country at checkout.";
      expect(lines.textContent).toContain(sentence);
      expect(lines.textContent).not.toContain("profile location");
      unmount();
    }
  });
});

describe("PlansV2Connected sells from the server's banded offer (BANDED-ui)", () => {
  const offer = { onSale: true, memberPlan: null, plans: PLAN_FAMILY.map(plan => ({ planId: plan.id, byApplication: plan.byApplication === true, foundingPlacesLeft: 5 })) };
  function stubFetch(body: unknown) {
    const fetchMock = vi.fn(async (url: RequestInfo | URL) => new Response(JSON.stringify(String(url).startsWith("/api/chargebee/banded/offer") ? body : { error: "offline" }), { status: String(url).startsWith("/api/chargebee/banded/offer") ? 200 : 503, headers: { "Content-Type": "application/json" } }));
    vi.stubGlobal("fetch", fetchMock);
    return fetchMock;
  }
  const renderConnected = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><PlansV2Connected /></QueryClientProvider>);

  it("turns the plan buttons on when the offer says on sale", async () => {
    window.history.pushState({}, "", "/plans?currency=INR");
    stubFetch(offer);
    renderConnected();
    await waitFor(() => expect(screen.getAllByRole("button", { name: /^(?:Buy|Claim) / }).length).toBe(2));
    expect(screen.queryAllByText("Checkout not switched on yet")).toEqual([]);
  });

  it("keeps the not-on-sale state when the offer says off", async () => {
    window.history.pushState({}, "", "/plans?currency=INR");
    const fetchMock = stubFetch({ onSale: false });
    renderConnected();
    await waitFor(() => expect(fetchMock.mock.calls.some(([url]) => String(url).startsWith("/api/chargebee/banded/offer"))).toBe(true));
    expect(screen.getAllByText("Checkout not switched on yet").length).toBe(PLAN_FAMILY.length);
    expect(screen.queryAllByRole("button", { name: /^(?:Buy|Claim) / })).toEqual([]);
  });

  it("offers no purchase on the referrer role and never reads the offer (D-055)", async () => {
    window.history.pushState({}, "", "/plans?role=referrer");
    const fetchMock = stubFetch(offer);
    renderConnected();
    expect(screen.getAllByText("Checkout not switched on yet").length).toBe(PLAN_FAMILY.length);
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes("/api/chargebee/"))).toBe(false);
    expect(screen.queryAllByRole("button", { name: /^(?:Buy|Claim) / })).toEqual([]);
  });

  it("D-477: shows 4 columns (Free + 3 bands), BETA Early bird pill, highlighted Mid to Senior, and no currency toggle", () => {
    window.history.pushState({}, "", "/plans");
    const { rerender } = render(<PlansV2 book="INR" earlyBirdEnabled />);
    expect(screen.getByText(/Early bird pricing/)).toBeTruthy();
    expect(screen.getByRole("region", { name: "Free" }).textContent).toContain("₹0");
    expect(screen.getByRole("region", { name: "Mid to Senior" }).getAttribute("data-featured")).toBe("true");
    expect(screen.getByRole("region", { name: "Early to Mid" }).textContent).toContain("₹229");
    expect(screen.queryByRole("tablist", { name: "Currency" })).toBeNull();
    expect(screen.queryByRole("tab")).toBeNull();
    rerender(<PlansV2 book="USD" earlyBirdEnabled />);
    expect(screen.getByRole("region", { name: "Free" }).textContent).toContain("$0");
    expect(screen.getByRole("region", { name: "Early to Mid" }).textContent).toContain("$4.49");
  });

  it("OFFER-early-bird-pricing-ui: shows offer callout strip and Claim CTAs when earlyBirdEnabled is true", () => {
    render(
      <PlansV2
        book="INR"
        earlyBirdEnabled
        offerHighlight
        sales={{
          offer: { status: "ready", offer },
          book: "INR",
          buying: null,
          failure: null,
          buyPlan: async () => undefined,
          buyReferrals: async () => undefined,
        }}
      />,
    );
    expect(screen.getByRole("region", { name: "Beta early bird offer" })).toBeTruthy();
    expect(screen.getAllByRole("button", { name: /^Claim / }).length).toBe(2);
    expect(document.body.textContent).not.toMatch(/most popular/i);
    const terms = screen.getByRole("region", { name: "Beta early bird offer" }).querySelector("details");
    expect(terms?.open).toBe(false);
    expect(screen.getByRole("region", { name: "Beta early bird offer" }).textContent).toContain("A lapse ends the rate lock.");
    expect(screen.getByRole("region", { name: "Free" })).toBeTruthy();
  });

  it("keeps all early-bird promotion off when disabled, including a carried offer link", () => {
    render(<PlansV2 book="INR" earlyBirdEnabled={false} offerHighlight />);
    expect(screen.queryByRole("region", { name: "Beta early bird offer" })).toBeNull();
    expect(document.body.textContent).not.toMatch(/early bird|most popular/i);
    expect(screen.getByRole("region", { name: "Mid to Senior" }).getAttribute("data-featured")).toBe("true");
  });

  it.each([
    { region: "IN" as const, param: "USD", price: "₹229", other: "$4.49" },
    { region: "INTL" as const, param: "INR", price: "$4.49", other: "₹229" },
  ])("uses the server's $region price book and ignores ?currency=$param (D-122)", async ({ region, param, price, other }) => {
    const catalog = planCatalogResponse({ region, available: () => false, usdRecurringConfirmed: false, sessionsStaffed: false, indiaGstRegistered: false });
    vi.stubGlobal("fetch", vi.fn(async (url: RequestInfo | URL) => new Response(
      JSON.stringify(String(url) === "/api/plans/catalog" ? catalog : offer),
      { status: 200, headers: { "Content-Type": "application/json" } },
    )));
    window.history.pushState({}, "", `/plans?currency=${param}`);
    renderConnected();
    await waitFor(() => expect(screen.getByRole("region", { name: "Early to Mid" }).textContent).toContain(price));
    expect(screen.getByRole("region", { name: "Early to Mid" }).textContent).not.toContain(other);
    expect(screen.queryByRole("tablist", { name: "Currency" })).toBeNull();
    expect(screen.queryByRole("tab")).toBeNull();
  });
});

describe("PlansV2 minimal copy (owner, Dec 19 2026)", () => {
  it("keeps the default view short: no repeated card bullets or taglines, and details stay behind How plans work", () => {
    render(<PlansV2 book="INR" />);
    expect(screen.queryByText(/Start your search with early/)).toBeNull();
    expect(screen.queryByText(/Reach mid and senior professionals/)).toBeNull();
    expect(screen.queryByText(/Founding member 500 spots/)).toBeNull();
    expect(screen.queryByText(/Every seniority level unlocked/)).toBeNull();
    const toggle = screen.getByRole("button", { name: "How plans work" });
    expect(toggle.className).not.toContain("gdesk:hidden");
    const lines = screen.getByTestId("how-plans-work");
    expect(lines.className).toContain("hidden");
    expect(lines.className).toContain("max-gdesk:hidden");
    fireEvent.click(toggle);
    expect(lines.className).toBe("");
  });

  it("shows one compact early-bird disclosure on the offer link instead of a duplicate top pill", () => {
    render(<PlansV2 book="INR" earlyBirdEnabled offerHighlight />);
    expect(screen.getByRole("region", { name: "Beta early bird offer" })).toBeTruthy();
    expect(screen.queryByText(/lock in founding rates/)).toBeNull();
    expect(screen.getAllByText(/Early bird pricing/)).toHaveLength(1);
  });
});

describe("PlansV2 narrow desktop (FIRSTVISIT-speed-a11y §2.28)", () => {
  it("uses two columns from 641px until the 1024px four-column layout", () => {
    render(<PlansV2 book="INR" />);
    const planGrid = screen.getByRole("region", { name: "Free" }).parentElement;
    expect(planGrid?.className).toContain("grid-cols-2");
    expect(planGrid?.className).toContain("min-[1024px]:grid-cols-4");
    expect(planGrid?.className).not.toContain("gdesk:grid-cols-4");
    const topUpGrid = screen.getByRole("region", { name: "Extra referrals" }).querySelector("div.grid");
    expect(topUpGrid?.className).toContain("min-[1024px]:grid-cols-4");
    expect(topUpGrid?.className).not.toContain("gdesk:grid-cols-4");
  });
});
