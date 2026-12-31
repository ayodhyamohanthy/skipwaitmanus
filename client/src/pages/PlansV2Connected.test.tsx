// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import { planCatalogResponse } from "@shared/billingCatalog";
import { EARLY_BIRD_OFFER_COPY } from "@shared/earlyBirdOffer";
import { PLAN_FAMILY } from "@shared/planFamily";
import { BANDED_OFFER_PATH, bandedOfferKey } from "@/components/plans/bandedSales";
import PlansV2Connected from "./PlansV2Connected";

const auth = vi.hoisted(() => ({
  isLoaded: true,
  isSignedIn: false,
  getToken: vi.fn().mockResolvedValue("test-token"),
  openSignIn: vi.fn(),
}));
const redirect = vi.hoisted(() => vi.fn());
vi.mock("@/_core/auth", () => ({ useAuth: () => auth }));
vi.mock("@shared/earlyBirdOffer", async importOriginal => ({
  ...(await importOriginal<typeof import("@shared/earlyBirdOffer")>()),
  EARLY_BIRD_OFFER_ENABLED: true,
}));
vi.mock("@/lib/chargebeeCheckout", () => ({ openChargebeeCheckout: redirect }));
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
  const page = () => <QueryClientProvider client={client}><PlansV2Connected /></QueryClientProvider>;
  const { rerender } = render(page());
  return { client, rerender: () => rerender(page()) };
}

function stubOnSale() {
  const catalog = planCatalogResponse({
    region: "INTL",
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
  auth.isLoaded = true;
  auth.isSignedIn = false;
  auth.getToken.mockResolvedValue("test-token");
  window.history.pushState({}, "", "/");
});

const sessions = [
  { label: "signed-out", isSignedIn: false },
  { label: "signed-in", isSignedIn: true },
];

it.each(sessions)("reads the offer once after auth resolves an initially unknown $label session", async ({ isSignedIn }) => {
  auth.isLoaded = false;
  auth.isSignedIn = false;
  auth.getToken.mockResolvedValue(null);
  window.history.pushState({}, "", "/plans");
  const fetchMock = stubOffer({ onSale: false });
  const offers = () => fetchMock.mock.calls.filter(([url]) => url === BANDED_OFFER_PATH);
  const { client, rerender } = renderConnected();
  expect(screen.getByRole("button", { name: "Claim Mid to Senior" }).matches(":disabled")).toBe(false);
  await waitFor(() => expect(client.isFetching()).toBe(0));
  expect.soft(offers()).toHaveLength(0);
  expect(auth.getToken).not.toHaveBeenCalled();
  expect(planPosts(fetchMock)).toEqual([]);

  auth.isLoaded = true;
  auth.isSignedIn = isSignedIn;
  rerender();
  expect(await screen.findAllByText("Checkout not switched on yet")).toHaveLength(PLAN_FAMILY.length);
  expect(offers()).toHaveLength(1);
  const init = offers()[0]?.[1];
  expect(init?.credentials).toBe("include");
  expect(new Headers(init?.headers).has("Authorization")).toBe(false);
  expect(auth.getToken).toHaveBeenCalledTimes(isSignedIn ? 1 : 0);
  expect(client.getQueryData(bandedOfferKey(isSignedIn))).toEqual({ onSale: false });
  expect(fetchMock.mock.calls.every(([, request]) => (request?.method ?? "GET") === "GET")).toBe(true);
  expect(screen.queryByRole("alert")).toBeNull();
  expect(screen.queryAllByRole("button", { name: /^(claim|buy)\b/i })).toEqual([]);
  expect(screen.queryByRole("link", { name: "Apply" })).toBeNull();
});

describe("PlansV2Connected early bird audience boundary (D-055, D-474)", () => {
  it.each(sessions)("keeps $label referrers read-only without the highlighted offer", async ({ isSignedIn }) => {
    auth.isSignedIn = isSignedIn;
    window.history.pushState({}, "", "/plans?role=referrer&offer=early-bird");
    const fetchMock = stubOnSale();
    const { client } = renderConnected();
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

const HOSTED = { checkoutUrl: "https://skipwait-test.chargebee.com/pages/v4/synthetic/checkout", hostedPageId: "synthetic-hosted-page" };
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const offerOf = (over: { onSale?: boolean; memberPlan?: string | null; places?: Partial<Record<string, number>>; byApplication?: string[] } = {}) => ({
  onSale: over.onSale ?? true,
  memberPlan: over.memberPlan ?? null,
  plans: PLAN_FAMILY.map(plan => ({
    planId: plan.id,
    byApplication: over.byApplication?.includes(plan.id) ?? plan.byApplication === true,
    foundingPlacesLeft: over.places?.[plan.id] ?? 5,
  })),
});
function stubOffer(offer: unknown, checkout: () => Response | Promise<Response> = () => json(200, HOSTED)) {
  const catalog = planCatalogResponse({
    region: "INTL",
    available: () => false,
    usdRecurringConfirmed: false,
    sessionsStaffed: false,
    indiaGstRegistered: false,
  });
  const fetchMock = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
    const path = String(url);
    if (path === "/api/plans/catalog") return json(200, catalog);
    if (path === "/api/chargebee/banded/offer") return json(200, offer);
    if (path === "/api/chargebee/banded/plan-checkout" && init?.method === "POST") return checkout();
    throw new Error(`unexpected fetch ${path}`);
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}
const planPosts = (fetchMock: ReturnType<typeof stubOffer>) =>
  fetchMock.mock.calls.filter(([url, init]) => String(url) === "/api/chargebee/banded/plan-checkout" && init?.method === "POST").map(([, init]) => JSON.parse(String(init?.body)));

describe("PLANS-claim-signin-return: a signed-in claim resumes its hosted checkout once (D-776)", () => {
  it("posts the claimed plan once, opens the hosted page and strips the marker", async () => {
    auth.isSignedIn = true;
    window.history.pushState({}, "", "/plans?claim=mid_to_senior");
    const fetchMock = stubOffer(offerOf());
    renderConnected();
    await waitFor(() => expect(planPosts(fetchMock)).toHaveLength(1));
    expect(planPosts(fetchMock)[0]).toMatchObject({ planId: "mid_to_senior", billingCountry: "INTL" });
    await waitFor(() => expect(redirect).toHaveBeenCalledWith(HOSTED.checkoutUrl));
    expect(window.location.search).toBe("");
    // A re-render after the buying state settles never repeats the POST.
    await new Promise(resolve => setTimeout(resolve, 30));
    expect(planPosts(fetchMock)).toHaveLength(1);
  });

  it("keeps the offer query while stripping only the claim marker", async () => {
    auth.isSignedIn = true;
    window.history.pushState({}, "", "/plans?offer=early-bird&claim=early_to_mid");
    const fetchMock = stubOffer(offerOf());
    renderConnected();
    await waitFor(() => expect(planPosts(fetchMock)).toHaveLength(1));
    expect(planPosts(fetchMock)[0]).toMatchObject({ planId: "early_to_mid" });
    expect(window.location.search).toBe("?offer=early-bird");
  });

  it.each([
    ["malformed", "/plans?claim=free", offerOf()],
    ["by-application", "/plans?claim=senior_to_executive", offerOf({ byApplication: ["senior_to_executive"] })],
  ])("strips a %s claim with no POST", async (_label, url, offer) => {
    auth.isSignedIn = true;
    window.history.pushState({}, "", url);
    const fetchMock = stubOffer(offer);
    const { client } = renderConnected();
    await waitFor(() => expect(client.isFetching()).toBe(0));
    expect(planPosts(fetchMock)).toEqual([]);
    expect(window.location.search).toBe("");
    expect(redirect).not.toHaveBeenCalled();
  });

  // P0-plans-cart (22 Dec 2026): a claim that arrives before the availability answer is no longer pre-judged
  // on the client. It posts once and the server's own refusal (off sale, cap full, already a member) is shown.
  it.each([
    ["off-sale", { onSale: false }, 409, "not_on_sale"],
    ["cap-full", offerOf({ places: { mid_to_senior: 0 } }), 409, "founding_full"],
    ["member-plan", offerOf({ memberPlan: "early_to_mid" }), 409, "active_subscription"],
  ])("a %s claim posts once and shows the server's refusal", async (_label, offer, status, code) => {
    auth.isSignedIn = true;
    window.history.pushState({}, "", "/plans?claim=mid_to_senior");
    let release: (value: Response) => void = () => undefined;
    const pending = new Promise<Response>(resolve => { release = resolve; });
    const fetchMock = stubOffer(offer, () => json(status, { code, error: "server words" }));
    const original = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation(async (url: RequestInfo | URL, init?: RequestInit) => {
      if (String(url) === "/api/chargebee/banded/offer") return pending;
      return original(url, init);
    });
    renderConnected();
    await waitFor(() => expect(planPosts(fetchMock)).toHaveLength(1));
    expect(await screen.findByText(/Nothing has been charged\.$/)).toBeTruthy();
    expect(window.location.search).toBe("");
    expect(redirect).not.toHaveBeenCalled();
    release(json(200, offer));
    await new Promise(resolve => setTimeout(resolve, 30));
    expect(planPosts(fetchMock)).toHaveLength(1);
  });

  it("strips a claim on a referrer visit without reading the offer or posting", async () => {
    auth.isSignedIn = true;
    window.history.pushState({}, "", "/plans?role=referrer&claim=mid_to_senior");
    const fetchMock = stubOffer(offerOf());
    const { client } = renderConnected();
    await waitFor(() => expect(client.isFetching()).toBe(0));
    expect(planPosts(fetchMock)).toEqual([]);
    expect(fetchMock.mock.calls.some(([url]) => String(url).startsWith("/api/chargebee/"))).toBe(false);
    expect(window.location.search).toBe("?role=referrer");
  });

  it("resumes while the offer is still loading, so a slow check never blocks the claim", async () => {
    auth.isSignedIn = true;
    window.history.pushState({}, "", "/plans?claim=mid_to_senior");
    let release: (value: Response) => void = () => undefined;
    const pending = new Promise<Response>(resolve => { release = resolve; });
    const fetchMock = stubOffer(offerOf(), () => json(200, HOSTED));
    const original = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation(async (url: RequestInfo | URL, init?: RequestInit) => {
      if (String(url) === "/api/chargebee/banded/offer") return pending;
      return original(url, init);
    });
    renderConnected();
    await waitFor(() => expect(fetchMock.mock.calls.some(([url]) => String(url) === "/api/chargebee/banded/offer")).toBe(true));
    await waitFor(() => expect(planPosts(fetchMock)).toHaveLength(1));
    expect(window.location.search).toBe("");
    await waitFor(() => expect(redirect).toHaveBeenCalledWith(HOSTED.checkoutUrl));
    release(json(200, offerOf()));
    await new Promise(resolve => setTimeout(resolve, 30));
    expect(planPosts(fetchMock)).toHaveLength(1);
  });
});

describe("PLANS-cancelled-return-notice: a cancelled hosted checkout says nothing was charged", () => {
  // The server returns a cancelled hosted checkout to /plans?payment=cancelled (bandedCheckoutRoutes.ts urlsFor).
  // Production mounts PlansV2Connected; the legacy Plans body that carried the notice is the rollback only.
  it.each(sessions)("shows one status line on /plans?payment=cancelled ($label)", async ({ isSignedIn }) => {
    auth.isSignedIn = isSignedIn;
    window.history.pushState({}, "", "/plans?payment=cancelled");
    stubOffer(offerOf());
    const { client } = renderConnected();
    await waitFor(() => expect(client.isFetching()).toBe(0));
    expect(screen.getByRole("heading", { level: 1, name: "Choose your referrers." })).toBeTruthy();
    const statuses = screen.getAllByRole("status");
    expect(statuses).toHaveLength(1);
    expect(statuses[0].textContent).toBe("Checkout was cancelled. Nothing was charged.");
  });

  it.each(sessions)("shows no cancellation status on a plain /plans visit ($label)", async ({ isSignedIn }) => {
    auth.isSignedIn = isSignedIn;
    window.history.pushState({}, "", "/plans");
    stubOffer(offerOf());
    const { client } = renderConnected();
    await waitFor(() => expect(client.isFetching()).toBe(0));
    expect(screen.queryByText("Checkout was cancelled. Nothing was charged.")).toBeNull();
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("keeps the pending return on the legacy recovery screen without a cancelled status", async () => {
    window.history.pushState({}, "", "/plans?payment=pending");
    stubOffer(offerOf());
    renderConnected();
    expect(await screen.findByText("Access starts only after the verified payment event reaches our server.")).toBeTruthy();
    expect(screen.queryByText("Checkout was cancelled. Nothing was charged.")).toBeNull();
    expect(screen.queryByRole("status")).toBeNull();
  });
});
