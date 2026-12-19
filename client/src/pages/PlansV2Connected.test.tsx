// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import { planCatalogResponse } from "@shared/billingCatalog";
import { EARLY_BIRD_OFFER_COPY } from "@shared/earlyBirdOffer";
import { PLAN_FAMILY } from "@shared/planFamily";
import PlansV2Connected from "./PlansV2Connected";

const auth = vi.hoisted(() => ({
  isLoaded: true,
  isSignedIn: false,
  getToken: vi.fn().mockResolvedValue("test-token"),
  openSignIn: vi.fn(),
}));
vi.mock("@/_core/auth", () => ({ useAuth: () => auth }));
vi.mock("@shared/earlyBirdOffer", async importOriginal => ({
  ...(await importOriginal<typeof import("@shared/earlyBirdOffer")>()),
  EARLY_BIRD_OFFER_ENABLED: true,
}));
vi.mock("@/lib/chargebeeCheckout", () => ({ openChargebeeCheckout: vi.fn() }));
vi.mock("@/lib/trpc", () => ({ trpc: {
  useUtils: () => ({ profile: { level: { invalidate: vi.fn() } } }),
  profile: {
    level: { useQuery: () => ({ data: null }) },
    setLevel: { useMutation: () => ({ mutate: vi.fn() }) },
  },
} }));

const clients: QueryClient[] = [];
function renderConnected() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  clients.push(client);
  render(<QueryClientProvider client={client}><PlansV2Connected /></QueryClientProvider>);
  return client;
}

function stubOnSale(region: "IN" | "INTL" = "INTL") {
  const catalog = planCatalogResponse({
    region,
    available: () => false,
    usdRecurringConfirmed: false,
    sessionsStaffed: false,
    indiaGstRegistered: false,
  });
  const offer = {
    onSale: true,
    memberPlan: null,
    plans: PLAN_FAMILY.map(plan => ({
      planId: plan.id,
      byApplication: plan.byApplication === true,
      foundingPlacesLeft: 5,
    })),
  };
  const fetchMock = vi.fn(async (url: RequestInfo | URL, _init?: RequestInit) => {
    const payload = String(url) === "/api/plans/catalog" ? catalog : offer;
    return new Response(JSON.stringify(payload), { status: 200, headers: { "Content-Type": "application/json" } });
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

afterEach(() => {
  cleanup();
  clients.splice(0).forEach(client => client.clear());
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  window.history.pushState({}, "", "/");
});

const sessions = [
  { label: "signed-out", isSignedIn: false },
  { label: "signed-in", isSignedIn: true },
];

describe("PlansV2Connected early bird audience boundary (D-055, D-474)", () => {
  it.each(sessions)("keeps $label referrers read-only without the highlighted offer", async ({ isSignedIn }) => {
    auth.isSignedIn = isSignedIn;
    window.history.pushState({}, "", "/plans?role=referrer&offer=early-bird");
    const fetchMock = stubOnSale();
    const client = renderConnected();
    await waitFor(() => expect(client.isFetching()).toBe(0));

    expect(screen.getByRole("heading", { level: 1, name: "Choose your referrers." })).toBeTruthy();
    expect(screen.queryByRole("region", { name: "Beta early bird offer" })).toBeNull();
    expect(screen.queryByText(EARLY_BIRD_OFFER_COPY.heading)).toBeNull();
    expect(document.body.textContent).not.toMatch(/early bird|most popular/i);
    expect(screen.getAllByText("Checkout not switched on yet")).toHaveLength(PLAN_FAMILY.length);
    const purchaseAction = /^(claim|buy|apply)\b/i;
    expect(screen.queryAllByRole("button", { name: purchaseAction })).toEqual([]);
    expect(screen.queryAllByRole("link", { name: purchaseAction })).toEqual([]);
    expect(fetchMock.mock.calls.some(([url]) => String(url).startsWith("/api/chargebee/"))).toBe(false);
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === "POST")).toBe(false);
    expect(auth.openSignIn).not.toHaveBeenCalled();
  });

  it.each(sessions)("keeps the highlighted offer and on-sale claim actions for $label seekers", async ({ isSignedIn }) => {
    auth.isSignedIn = isSignedIn;
    window.history.pushState({}, "", "/plans?role=job_seeker&offer=early-bird");
    const fetchMock = stubOnSale();
    renderConnected();

    expect(screen.getByRole("region", { name: "Beta early bird offer" })).toBeTruthy();
    expect(screen.getByText(EARLY_BIRD_OFFER_COPY.heading)).toBeTruthy();
    expect(await screen.findByRole("button", { name: "Claim Early to Mid" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Claim Mid to Senior" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Apply" })).toBeTruthy();
    expect(fetchMock.mock.calls.some(([url]) => String(url) === "/api/chargebee/banded/offer")).toBe(true);
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === "POST")).toBe(false);
    expect(auth.openSignIn).not.toHaveBeenCalled();
  });
});

describe("PlansV2Connected automatic location pricing (D-122)", () => {
  it.each([
    { region: "IN" as const, param: "USD", price: "₹229", other: "$4.49" },
    { region: "INTL" as const, param: "INR", price: "$4.49", other: "₹229" },
  ])("uses the server's $region price book and ignores ?currency=$param", async ({ region, param, price, other }) => {
    auth.isSignedIn = false;
    window.history.pushState({}, "", `/plans?currency=${param}`);
    stubOnSale(region);
    renderConnected();
    await waitFor(() => expect(screen.getByRole("region", { name: "Early to Mid" }).textContent).toContain(price));
    expect(screen.getByRole("region", { name: "Early to Mid" }).textContent).not.toContain(other);
    expect(screen.queryByRole("tablist", { name: "Currency" })).toBeNull();
    expect(screen.queryByRole("tab")).toBeNull();
  });
});
