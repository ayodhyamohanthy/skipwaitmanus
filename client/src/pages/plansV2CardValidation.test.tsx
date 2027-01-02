// @vitest-environment jsdom
// D-1126: only a locked, signed-in free seeker can open card validation from Plans.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { BandedSales } from "@/components/plans/bandedSales";
import PlansV2 from "./PlansV2";
import PlansV2Connected from "./PlansV2Connected";

const flags = vi.hoisted(() => ({ requireCard: true }));
const auth = vi.hoisted(() => ({
  isLoaded: true,
  isSignedIn: true,
  userId: "seeker-1",
  getToken: vi.fn<() => Promise<string | null>>().mockResolvedValue("test-token"),
}));
const useAuth = vi.hoisted(() => vi.fn(() => auth));
vi.mock("@shared/planFamily", async importOriginal => ({
  ...(await importOriginal<typeof import("@shared/planFamily")>()),
  get FREE_ALLOWANCE_REQUIRES_VERIFIED_CARD() { return flags.requireCard; },
}));
vi.mock("@/_core/auth", () => ({ useAuth }));
vi.mock("@/components/plans/plansCatalogApi", () => ({ usePlansCatalog: () => ({ data: { currency: "INR" } }) }));
vi.mock("@/lib/chargebeeCheckout", () => ({ openChargebeeCheckout: vi.fn() }));
vi.mock("@/lib/trpc", () => ({ trpc: {
  useUtils: () => ({ profile: { level: { invalidate: vi.fn() } } }),
  profile: { level: { useQuery: () => ({ data: null }) }, setLevel: { useMutation: () => ({ mutate: vi.fn() }) } },
} }));

const locked = { plan: "free", freeCreditsLocked: true, cardValidated: false };
const summaryPath = "/api/credits/summary?role=job_seeker";
const validationPath = "/api/chargebee/card-validation";
const freeCard = () => within(screen.getByRole("region", { name: "Free" }));
const validate = { name: "Validate your card" };
const start = { name: "Start with your first request free" };

function renderPlans(sales?: BandedSales, client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })) {
  return render(<PlansV2 book="INR" sales={sales} />, {
    wrapper: ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>,
  });
}

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  auth.getToken.mockReset().mockResolvedValue("test-token");
  flags.requireCard = true;
  auth.isSignedIn = true;
  auth.userId = "seeker-1";
  window.history.replaceState({}, "", "/");
});

describe("PlansV2 free card validation entry point (D-1126)", () => {
  it("keeps the original Free link without auth, a query provider or a request while off", () => {
    flags.requireCard = false;
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    render(<PlansV2 book="INR" />);
    expect(freeCard().getByText(/no card for your first request/)).toBeTruthy();
    expect(freeCard().getByRole("link", start).getAttribute("href")).toBe("/explore");
    expect(useAuth).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("replaces the Free link with one action and opens the returned provider-hosted page with cookies alone", async () => {
    auth.getToken.mockResolvedValue(null);
    const assign = vi.fn();
    vi.stubGlobal("location", { ...window.location, assign });
    const url = "https://acme.chargebee.com/manage-payment-sources";
    const fetchMock = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ summary: locked }))
      .mockResolvedValueOnce(Response.json({ url }));
    vi.stubGlobal("fetch", fetchMock);
    renderPlans();
    const button = await freeCard().findByRole("button", validate);
    expect(freeCard().queryByRole("link", start)).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith(summaryPath, expect.objectContaining({
      credentials: "include", headers: {},
    }));
    fireEvent.click(button);
    await waitFor(() => expect(assign).toHaveBeenCalledWith(url));
    expect(fetchMock).toHaveBeenCalledWith(validationPath, { method: "POST", credentials: "include" });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("uses the current bearer token for each request and stays busy through the token read", async () => {
    const assign = vi.fn();
    vi.stubGlobal("location", { ...window.location, assign });
    const url = "https://acme.chargebee.com/manage-payment-sources";
    const fetchMock = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ summary: locked }))
      .mockResolvedValueOnce(Response.json({ url }));
    vi.stubGlobal("fetch", fetchMock);
    renderPlans();
    const button = await freeCard().findByRole("button", validate);
    expect(fetchMock).toHaveBeenCalledWith(summaryPath, expect.objectContaining({
      credentials: "include", headers: { Authorization: "Bearer test-token" },
    }));
    const token = Promise.withResolvers<string>();
    auth.getToken.mockReturnValueOnce(token.promise);
    fireEvent.click(button);
    fireEvent.click(button);
    expect(button.getAttribute("aria-busy")).toBe("true");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    token.resolve("fresh-token");
    await waitFor(() => expect(assign).toHaveBeenCalledWith(url));
    expect(fetchMock).toHaveBeenCalledWith(validationPath, {
      method: "POST", credentials: "include", headers: { Authorization: "Bearer fresh-token" },
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(auth.getToken).toHaveBeenCalledTimes(2);
  });

  it("checks Free once while paid availability is pending and keeps its action after two 503s", async () => {
    vi.useFakeTimers();
    const offerPath = "/api/chargebee/banded/offer";
    const offer = Promise.withResolvers<void>();
    const fetchMock = vi.fn<typeof fetch>(async path => {
      if (path === offerPath) {
        await offer.promise;
        return Response.json({}, { status: 503 });
      }
      if (path === summaryPath) return Response.json({ summary: locked });
      throw new Error("Unexpected request");
    });
    vi.stubGlobal("fetch", fetchMock);
    const client = new QueryClient({ defaultOptions: { queries: { gcTime: 0 } } });
    render(<QueryClientProvider client={client}><PlansV2Connected /></QueryClientProvider>);
    expect(freeCard().getByRole("status").textContent).toBe("Checking your free referrals…");
    await act(async () => { await vi.advanceTimersByTimeAsync(1); });
    const button = freeCard().getByRole("button", validate);
    offer.resolve();
    await act(async () => { await vi.advanceTimersByTimeAsync(1_501); });
    expect(screen.getByText("We couldn’t check availability just now.")).toBeTruthy();
    expect(freeCard().getByRole("button", validate)).toBe(button);
    const requests = fetchMock.mock.calls.map(([path, init]) => `${init?.method ?? "GET"} ${path}`);
    expect(requests.sort()).toEqual([`GET ${summaryPath}`, `GET ${offerPath}`, `GET ${offerPath}`].sort());
  });

  it("explains an unavailable hosted page without leaving Plans", async () => {
    const assign = vi.fn();
    vi.stubGlobal("location", { ...window.location, assign });
    vi.stubGlobal("fetch", vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ summary: locked }))
      .mockResolvedValueOnce(Response.json({}, { status: 503 })));
    renderPlans();
    fireEvent.click(await freeCard().findByRole("button", validate));
    expect((await freeCard().findByRole("alert")).textContent).toBe("Card validation is unavailable right now. Nothing has been charged.");
    expect(assign).not.toHaveBeenCalled();
  });

  it.each([
    { audience: "unlocked", summary: { ...locked, freeCreditsLocked: false, cardValidated: true } },
    { audience: "unlocked without a card", summary: { plan: "free", freeCreditsLocked: false, cardValidated: false } },
    { audience: "legacy", summary: { plan: "free", cardValidated: false } },
    { audience: "missing validation state", summary: { plan: "free", freeCreditsLocked: true } },
    { audience: "already validated", summary: { ...locked, cardValidated: true } },
    { audience: "paid", summary: { ...locked, plan: "mid_to_senior" } },
  ])("keeps the Free link for a $audience seeker after checking the summary", async ({ summary }) => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json({ summary }));
    vi.stubGlobal("fetch", fetchMock);
    renderPlans();
    expect(await freeCard().findByRole("link", start)).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(freeCard().queryByRole("button", validate)).toBeNull();
  });

  it.each(["signed-out", "referrer", "banded member"])("skips the seeker check for a %s visit", audience => {
    auth.isSignedIn = audience !== "signed-out";
    if (audience === "referrer") window.history.replaceState({}, "", "/plans?role=referrer");
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    renderPlans(audience === "banded member" ? {
      book: "INR", buying: null, failure: null, buyPlan: vi.fn(), buyReferrals: vi.fn(),
      offer: { status: "ready", offer: { onSale: true, memberPlan: "early_to_mid", plans: [] } },
    } : undefined);
    expect(freeCard().getByRole("link", start)).toBeTruthy();
    expect(freeCard().queryByRole("button", validate)).toBeNull();
    expect(auth.getToken).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("never carries a locked summary over to another signed-in account", async () => {
    const fetchMock = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ summary: locked }))
      .mockResolvedValueOnce(Response.json({ summary: { ...locked, freeCreditsLocked: false } }));
    vi.stubGlobal("fetch", fetchMock);
    const view = renderPlans();
    await freeCard().findByRole("button", validate);
    auth.userId = "seeker-2";
    view.rerender(<PlansV2 book="INR" />);
    expect(freeCard().queryByRole("button", validate)).toBeNull();
    expect(await freeCard().findByRole("link", start)).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("does not open the first account’s late hosted page after switching accounts", async () => {
    const assign = vi.fn();
    vi.stubGlobal("location", { ...window.location, assign });
    const page = Promise.withResolvers<Response>();
    const fetchMock = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ summary: locked }))
      .mockReturnValueOnce(page.promise)
      .mockResolvedValueOnce(Response.json({ summary: locked }));
    vi.stubGlobal("fetch", fetchMock);
    const view = renderPlans();
    fireEvent.click(await freeCard().findByRole("button", validate));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    auth.userId = "seeker-2";
    view.rerender(<PlansV2 />);
    await freeCard().findByRole("button", validate);
    await act(async () => page.resolve(Response.json({ url: "https://acme.chargebee.com/manage-payment-sources" })));
    expect(assign).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("does not POST if the action unmounts while reading the token", async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json({ summary: locked }));
    vi.stubGlobal("fetch", fetchMock);
    const view = renderPlans();
    const button = await freeCard().findByRole("button", validate);
    const token = Promise.withResolvers<string>();
    auth.getToken.mockReturnValueOnce(token.promise);
    fireEvent.click(button);
    view.unmount();
    await act(async () => token.resolve("old-token"));
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("rechecks on /plans?card-validation=return instead of showing a cached lock", async () => {
    const client = new QueryClient({ defaultOptions: { queries: { staleTime: 60_000, gcTime: Infinity } } });
    const fetchMock = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ summary: locked }))
      .mockResolvedValueOnce(Response.json({ summary: { plan: "free", freeCreditsLocked: false, cardValidated: true } }));
    vi.stubGlobal("fetch", fetchMock);
    const view = renderPlans(undefined, client);
    await freeCard().findByRole("button", validate);
    view.unmount();
    window.history.replaceState({}, "", "/plans?card-validation=return");
    renderPlans(undefined, client);
    expect(freeCard().queryByRole("button", validate)).toBeNull();
    expect(freeCard().getByRole("status")).toBeTruthy();
    expect((await freeCard().findByRole("link", start)).getAttribute("href")).toBe("/explore");
    expect(fetchMock.mock.calls.map(([path]) => path)).toEqual([summaryPath, summaryPath]);
  });

  it.each(["failed", "malformed"])("offers a retry for a %s summary check, including cookie-only sessions", async failure => {
    auth.getToken.mockResolvedValueOnce(null);
    const fetchMock = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(failure === "failed" ? Response.json({}, { status: 503 }) : Response.json({ summary: { ...locked, freeCreditsLocked: "true" } }))
      .mockResolvedValueOnce(Response.json({ summary: locked }));
    vi.stubGlobal("fetch", fetchMock);
    renderPlans();
    const alert = await freeCard().findByRole("alert");
    expect(alert.textContent).toMatch(/couldn’t check your free referrals/i);
    expect(alert.getAttribute("data-testid")).toBe("goal-field-error");
    expect(fetchMock).toHaveBeenCalledWith(summaryPath, expect.objectContaining({ credentials: "include", headers: {} }));
    expect(freeCard().queryByRole("button", validate)).toBeNull();
    const retry = freeCard().getByRole("button", { name: "Try again" });
    expect(freeCard().getAllByRole("button")).toHaveLength(1);
    expect(Array.from(retry.classList)).toEqual(expect.arrayContaining(["min-h-11", "focus-visible:shadow-g-focus"]));
    fireEvent.click(retry);
    expect(await freeCard().findByRole("button", validate)).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
