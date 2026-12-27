// @vitest-environment jsdom
// BANDED-ui: /plans sells only from the server's answer to
// GET /api/chargebee/banded/offer (never a client flag or a guess). Every
// checkout is stubbed: no real payment, no provider call.
import React from "react";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PLAN_FAMILY, type PlanFamilyId, type PlanPriceBook } from "@shared/planFamily";
import { BANDED_REFUSALS, bandedReferralQuote, bandedReferralCheckoutRequestSchema, bandedPlanCheckoutRequestSchema } from "@shared/subscriptionManagement";
import { REFERRER_PURCHASE_REFUSED_CODE } from "@shared/referrerPurchases";
import PlansV2 from "@/pages/PlansV2";
import { money } from "./format";
import { BANDED_OFFER_ERROR, BANDED_OFFER_PATH, BANDED_OFFER_TIMEOUT, BANDED_OFFER_TIMEOUT_MS, BANDED_PLAN_CHECKOUT_PATH, BANDED_REFERRAL_CHECKOUT_PATH, BANDED_REFUSAL_COPY, fetchBandedOffer, useBandedSales } from "./bandedSales";

const redirect = vi.hoisted(() => vi.fn());
vi.mock("@/lib/chargebeeCheckout", () => ({ openChargebeeCheckout: redirect }));
vi.mock("@/_core/auth", () => ({ useAuth: () => ({ isLoaded: true, isSignedIn: false, userId: null, getToken: async () => null, openSignIn: vi.fn() }) }));

const auth = { isSignedIn: true, getToken: vi.fn(async () => "test-token"), openSignIn: vi.fn() };

function Harness({ book }: { book: PlanPriceBook }) {
  const sales = useBandedSales({ book, isSignedIn: auth.isSignedIn, getToken: auth.getToken, openSignIn: auth.openSignIn });
  return <PlansV2 book={book} sales={sales} />;
}

function show(book: PlanPriceBook = "INR") {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}><Harness book={book} /></QueryClientProvider>);
}

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
type Places = Partial<Record<PlanFamilyId, number>>;
const onSale = (memberPlan: PlanFamilyId | null = null, places: Places = {}) => ({
  onSale: true,
  memberPlan,
  plans: PLAN_FAMILY.map(plan => ({ planId: plan.id, byApplication: plan.byApplication === true, foundingPlacesLeft: places[plan.id] ?? 37 })),
});
const HOSTED = { checkoutUrl: "https://skipwait-test.chargebee.com/pages/v4/synthetic/checkout", hostedPageId: "synthetic-hosted-page" };

type Handler = (init: RequestInit | undefined, call: number) => Response | Promise<Response>;
function routes(table: Record<string, Handler>) {
  const counts: Record<string, number> = {};
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const path = Object.keys(table).find(key => url.startsWith(key));
    if (!path) throw new Error(`unexpected fetch ${url}`);
    counts[path] = (counts[path] ?? 0) + 1;
    return table[path](init, counts[path]);
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}
const posts = (fetchMock: ReturnType<typeof routes>, path: string) =>
  fetchMock.mock.calls.filter(([url, init]) => String(url) === path && init?.method === "POST").map(([, init]) => JSON.parse(String(init?.body)));
function expectOnlyOfferReads(fetchMock: ReturnType<typeof routes>, count: number) {
  expect(fetchMock).toHaveBeenCalledTimes(count);
  for (const [url, init] of fetchMock.mock.calls) {
    expect([url, init?.method ?? "GET"]).toEqual([BANDED_OFFER_PATH, "GET"]);
  }
}
async function advance(ms: number) {
  await act(async () => { await vi.advanceTimersByTimeAsync(ms); });
}
const card = (label: string) => screen.getByRole("region", { name: label });
const buyIn = (label: string) => within(card(label)).queryByRole("button", { name: /^(?:Buy|Claim) / });

beforeEach(() => {
  auth.isSignedIn = true;
  auth.openSignIn.mockClear();
  redirect.mockClear();
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); window.sessionStorage.clear(); window.history.pushState({}, "", "/"); });

describe("BANDED-ui: the offer decides what /plans sells", () => {
  it("off: the server says not on sale, so every card keeps the honest not-on-sale state and nothing can be bought", async () => {
    const fetchMock = routes({ [BANDED_OFFER_PATH]: () => json(200, { onSale: false }) });
    show();
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    await waitFor(() => expect(screen.getAllByText("Checkout not switched on yet").length).toBe(PLAN_FAMILY.length));
    expect(screen.queryAllByRole("button", { name: /^(?:Buy|Claim) / })).toEqual([]);
    expect(screen.queryByRole("link", { name: /Apply/ })).toBeNull();
    expect(fetchMock.mock.calls.every(([, init]) => (init?.method ?? "GET") === "GET")).toBe(true);
  });

  it("off: a 409 not_on_sale answer from the offer route is the same off state, not an error", async () => {
    routes({ [BANDED_OFFER_PATH]: () => json(409, { code: BANDED_REFUSALS.notOnSale, error: "These plans are not on sale yet." }) });
    show();
    await waitFor(() => expect(screen.getAllByText("Checkout not switched on yet").length).toBe(PLAN_FAMILY.length));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  // P0-plans-cart (22 Dec 2026): the plans and their prices are static, so a slow availability read must not
  // remove the only way to a cart. The card offers its action at once and says the check is still running.
  it("loading: every buyable card offers its action and says the check is still running", () => {
    routes({ [BANDED_OFFER_PATH]: () => new Promise<Response>(() => undefined) });
    show();
    expect(screen.getAllByText("Checking availability…").length).toBe(PLAN_FAMILY.filter(plan => !plan.byApplication).length);
    expect(buyIn("Early to Mid")).toBeTruthy();
    expect(buyIn("Mid to Senior")).toBeTruthy();
    // By application never needed the check: it keeps its Apply action, now a form summary (27 Dec 2026).
    expect(within(card("Senior to Executive")).getByText("Apply")).toBeTruthy();
    expect(screen.queryAllByText("Checkout not switched on yet")).toEqual([]);
    // One black commit on the page (DESIGN.md rule 1), on the featured plan while the answer is unknown.
    expect(document.querySelectorAll("[data-g-primary]").length).toBe(1);
    expect(document.querySelector("[data-g-primary]")?.textContent).toBe("Claim Mid to Senior");
  });

  it("loading: the buyer reaches the hosted checkout without waiting for the availability answer", async () => {
    const fetchMock = routes({
      [BANDED_OFFER_PATH]: () => new Promise<Response>(() => undefined),
      [BANDED_PLAN_CHECKOUT_PATH]: () => json(200, HOSTED),
    });
    show("INR");
    fireEvent.click(buyIn("Early to Mid")!);
    await waitFor(() => expect(redirect).toHaveBeenCalledWith(HOSTED.checkoutUrl));
    expect(posts(fetchMock, BANDED_PLAN_CHECKOUT_PATH)[0]).toMatchObject({ planId: "early_to_mid", billingCountry: "IN" });
  });

  it("retries the GET 1.5 seconds after a 503 without showing a temporary failure", async () => {
    vi.useFakeTimers();
    auth.getToken.mockClear();
    const first = Promise.withResolvers<Response>();
    const fetchMock = routes({ [BANDED_OFFER_PATH]: (_init, call) => call === 1 ? first.promise : json(200, onSale(null, { early_to_mid: 411 })) });
    show();
    await advance(800);
    first.resolve(json(503, {}));
    await advance(1_499);
    expectOnlyOfferReads(fetchMock, 1);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(within(card("Early to Mid")).getByText("Checking availability…")).toBeTruthy();
    await advance(1);
    expectOnlyOfferReads(fetchMock, 2);
    await advance(BANDED_OFFER_TIMEOUT_MS);
    expect(within(card("Early to Mid")).getByTestId("places-left-early_to_mid").textContent).toBe("411");
    expect(screen.queryByRole("alert")).toBeNull();
    expectOnlyOfferReads(fetchMock, 2);
    expect(auth.getToken).toHaveBeenCalledTimes(1);
    for (const [, init] of fetchMock.mock.calls) {
      expect(init?.credentials).toBe("include");
      expect(new Headers(init?.headers).get("Authorization")).toBe("Bearer test-token");
    }
  });

  it("stops after two 503s, keeps Claim and lets the buyer retry manually", async () => {
    vi.useFakeTimers();
    const fetchMock = routes({ [BANDED_OFFER_PATH]: (_init, call) => call <= 2 ? json(503, {}) : json(200, onSale()) });
    show();
    await advance(1_501);
    const alert = screen.getByRole("alert");
    expect(alert.textContent).toContain("We couldn’t check availability just now.");
    expect(alert.textContent).toContain("You can still claim a plan");
    expect(buyIn("Early to Mid")?.textContent).toBe("Claim Early to Mid");
    expect(within(card("Early to Mid")).getByText("We check availability again before you pay.")).toBeTruthy();
    await advance(BANDED_OFFER_TIMEOUT_MS);
    expectOnlyOfferReads(fetchMock, 2);
    fireEvent.click(within(alert).getByRole("button", { name: "Try again" }));
    await advance(1);
    expectOnlyOfferReads(fetchMock, 3);
    expect(within(card("Early to Mid")).getByTestId("places-left-early_to_mid")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("error: the buyer still reaches the hosted checkout, and the server's refusal lands in the card", async () => {
    const fetchMock = routes({
      [BANDED_OFFER_PATH]: () => json(503, { error: "Plan checkout is not available right now." }),
      [BANDED_PLAN_CHECKOUT_PATH]: () => json(409, { code: BANDED_REFUSALS.foundingFull, error: "Founding places are taken." }),
    });
    vi.useFakeTimers();
    show();
    await advance(1_501);
    expect(screen.getByRole("alert")).toBeTruthy();
    fireEvent.click(within(card("Early to Mid")).getByRole("button", { name: "Claim Early to Mid" }));
    await advance(1);
    expect(within(card("Early to Mid")).getByText(BANDED_REFUSAL_COPY.founding_full)).toBeTruthy();
    expect(posts(fetchMock, BANDED_PLAN_CHECKOUT_PATH)).toHaveLength(1);
    expect(redirect).not.toHaveBeenCalled();
  });

  it("network failure: a thrown fetch says so in plain words, keeps the action and offers a retry", async () => {
    const fetchMock = routes({ [BANDED_OFFER_PATH]: () => { throw new TypeError("Failed to fetch"); } });
    show();
    const alert = await screen.findByRole("alert");
    expectOnlyOfferReads(fetchMock, 1);
    expect(alert.textContent).toContain("We couldn’t reach skipwait.me. Check your connection and try again.");
    expect(within(alert).getByRole("button", { name: "Try again" })).toBeTruthy();
    expect(buyIn("Early to Mid")).toBeTruthy();
  });

  it("on sale: plan cards buy, Senior to Executive shows Apply with no checkout, places left come from the offer", async () => {
    const fetchMock = routes({ [BANDED_OFFER_PATH]: () => json(200, onSale(null, { early_to_mid: 412, mid_to_senior: 9, senior_to_executive: 3 })) });
    show();
    await waitFor(() => expect(within(card("Early to Mid")).getByTestId("places-left-early_to_mid")).toBeTruthy());
    expect(buyIn("Mid to Senior")).toBeTruthy();
    expect(buyIn("Senior to Executive")).toBeNull();
    // PLAN-application-form (owner ruling, 27 Dec 2026): this assertion used to require a mailto. That pinned
    // the behaviour being replaced - an application that left the product through the applicant's mail client
    // and could not be tracked - so it now requires the form that replaced it: a summary labelled Apply that
    // opens real fields, and no mailto anywhere in the card.
    const apply = within(card("Senior to Executive")).getByText("Apply");
    expect(apply.tagName).toBe("SUMMARY");
    expect(apply.closest("details")?.querySelector("form")).not.toBeNull();
    expect(within(card("Senior to Executive")).queryByText(/mailto/i)).toBeNull();
    expect(within(card("Early to Mid")).getByTestId("places-left-early_to_mid").textContent).toBe("412");
    expect(within(card("Mid to Senior")).getByTestId("places-left-mid_to_senior").textContent).toBe("9");
    expect(within(card("Senior to Executive")).getByTestId("places-left-senior_to_executive").textContent).toBe("3");
    expect(screen.queryAllByText("Checkout not switched on yet")).toEqual([]);
    // One black commit on the page (DESIGN.md rule 1).
    expect(document.querySelectorAll("[data-g-primary]").length).toBe(1);
    expect(posts(fetchMock, BANDED_PLAN_CHECKOUT_PATH)).toEqual([]);
  });

  it("cap full: a band with no founding places left says so, with no buy", async () => {
    routes({ [BANDED_OFFER_PATH]: () => json(200, onSale(null, { mid_to_senior: 0 })) });
    show();
    await waitFor(() => expect(within(card("Early to Mid")).getByTestId("places-left-early_to_mid")).toBeTruthy());
    expect(within(card("Mid to Senior")).getByText("Founding places for this plan are taken")).toBeTruthy();
    expect(buyIn("Mid to Senior")).toBeNull();
    expect(within(card("Mid to Senior")).queryByTestId("places-left-mid_to_senior")).toBeNull();
    expect(document.querySelectorAll("[data-g-primary]").length).toBe(1);
  });

  it("Buy posts the plan checkout with a fresh key and the billing country, then opens the hosted page", async () => {
    const fetchMock = routes({ [BANDED_OFFER_PATH]: () => json(200, onSale()), [BANDED_PLAN_CHECKOUT_PATH]: () => json(200, HOSTED) });
    window.sessionStorage.setItem("skipwait.pending-chargebee-checkout", JSON.stringify({ hostedPageId: "older-legacy-page", role: "job_seeker", kind: "plan" }));
    show("INR");
    await waitFor(() => expect(buyIn("Mid to Senior")).toBeTruthy());
    fireEvent.click(buyIn("Mid to Senior")!);
    await waitFor(() => expect(redirect).toHaveBeenCalledWith(HOSTED.checkoutUrl));
    const [body] = posts(fetchMock, BANDED_PLAN_CHECKOUT_PATH);
    expect(bandedPlanCheckoutRequestSchema.parse(body)).toEqual(body);
    expect(body).toMatchObject({ planId: "mid_to_senior", billingCountry: "IN" });
    // The legacy pass recovery must not run against a banded hosted page on return.
    expect(window.sessionStorage.getItem("skipwait.pending-chargebee-checkout")).toBeNull();
  });

  it("USD prices buy on the international billing route", async () => {
    const fetchMock = routes({ [BANDED_OFFER_PATH]: () => json(200, onSale()), [BANDED_PLAN_CHECKOUT_PATH]: () => json(200, HOSTED) });
    show("USD");
    await waitFor(() => expect(buyIn("Early to Mid")).toBeTruthy());
    fireEvent.click(buyIn("Early to Mid")!);
    await waitFor(() => expect(redirect).toHaveBeenCalled());
    expect(posts(fetchMock, BANDED_PLAN_CHECKOUT_PATH)[0]).toMatchObject({ planId: "early_to_mid", billingCountry: "INTL" });
  });

  it("a network retry reuses the same key; a refused attempt starts the next one with a new key", async () => {
    const fetchMock = routes({
      [BANDED_OFFER_PATH]: () => json(200, onSale()),
      [BANDED_PLAN_CHECKOUT_PATH]: (_init, call) => {
        if (call === 1) throw new TypeError("Failed to fetch");
        if (call === 2) return json(409, { code: BANDED_REFUSALS.checkoutKeyUsed, error: "This checkout was already started." });
        return json(200, HOSTED);
      },
    });
    show();
    await waitFor(() => expect(buyIn("Early to Mid")).toBeTruthy());
    fireEvent.click(buyIn("Early to Mid")!);
    expect(await within(card("Early to Mid")).findByText(/Check your connection/)).toBeTruthy();
    fireEvent.click(buyIn("Early to Mid")!);
    expect(await within(card("Early to Mid")).findByText(BANDED_REFUSAL_COPY.checkout_key_used)).toBeTruthy();
    fireEvent.click(buyIn("Early to Mid")!);
    await waitFor(() => expect(redirect).toHaveBeenCalled());
    const keys = posts(fetchMock, BANDED_PLAN_CHECKOUT_PATH).map(body => body.idempotencyKey);
    expect(keys).toHaveLength(3);
    expect(keys[1]).toBe(keys[0]);
    expect(keys[2]).not.toBe(keys[1]);
  });

  it("signed out: Buy opens seeker sign-in with the chosen plan and posts nothing", async () => {
    auth.isSignedIn = false;
    const fetchMock = routes({ [BANDED_OFFER_PATH]: () => json(200, onSale()) });
    show();
    await waitFor(() => expect(buyIn("Early to Mid")).toBeTruthy());
    fireEvent.click(buyIn("Early to Mid")!);
    expect(auth.openSignIn).toHaveBeenCalledTimes(1);
    expect(auth.openSignIn).toHaveBeenCalledWith({ returnTo: "/plans?claim=early_to_mid" });
    expect(posts(fetchMock, BANDED_PLAN_CHECKOUT_PATH)).toEqual([]);
  });

  it("signed out: the claim return keeps the existing offer query", async () => {
    auth.isSignedIn = false;
    window.history.pushState({}, "", "/plans?offer=early-bird");
    const fetchMock = routes({ [BANDED_OFFER_PATH]: () => json(200, onSale()) });
    show();
    await waitFor(() => expect(buyIn("Mid to Senior")).toBeTruthy());
    fireEvent.click(buyIn("Mid to Senior")!);
    expect(auth.openSignIn).toHaveBeenCalledWith({ returnTo: "/plans?offer=early-bird&claim=mid_to_senior" });
    expect(posts(fetchMock, BANDED_PLAN_CHECKOUT_PATH)).toEqual([]);
  });

  it("a 401 on a plan checkout opens sign-in with the same claim return", async () => {
    const fetchMock = routes({ [BANDED_OFFER_PATH]: () => json(200, onSale()), [BANDED_PLAN_CHECKOUT_PATH]: () => json(401, { error: "Sign in required" }) });
    show();
    await waitFor(() => expect(buyIn("Early to Mid")).toBeTruthy());
    fireEvent.click(buyIn("Early to Mid")!);
    expect(await within(card("Early to Mid")).findByText(/Sign in to continue/)).toBeTruthy();
    expect(auth.openSignIn).toHaveBeenCalledWith({ returnTo: "/plans?claim=early_to_mid" });
    expect(posts(fetchMock, BANDED_PLAN_CHECKOUT_PATH)).toHaveLength(1);
  });

  // REL-plans-signed-out-token (incident #1439): a signed-out offer read must not ask WorkOS for a token. The SDK
  // answers getAccessToken() with a refresh request that WorkOS refuses with 400, which fails live release verification.
  it("signed out: the offer read asks for no token and sends no Authorization header", async () => {
    auth.isSignedIn = false;
    auth.getToken.mockClear();
    const fetchMock = routes({ [BANDED_OFFER_PATH]: () => json(200, { onSale: false }) });
    show();
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toBe(BANDED_OFFER_PATH);
    expect(init?.credentials).toBe("include");
    expect(new Headers(init?.headers).has("Authorization")).toBe(false);
    expect(auth.getToken).not.toHaveBeenCalled();
  });

  it("signed in: the offer read still sends the bearer token and the cookie", async () => {
    auth.getToken.mockClear();
    const fetchMock = routes({ [BANDED_OFFER_PATH]: () => json(200, { onSale: false }) });
    show();
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const [, init] = fetchMock.mock.calls[0];
    expect(init?.credentials).toBe("include");
    expect(new Headers(init?.headers).get("Authorization")).toBe("Bearer test-token");
    expect(auth.getToken).toHaveBeenCalled();
  });

  it("a member sees their plan named and no plan checkout anywhere", async () => {
    routes({ [BANDED_OFFER_PATH]: () => json(200, onSale("early_to_mid")) });
    show();
    expect(await within(card("Early to Mid")).findByText("Your plan")).toBeTruthy();
    expect(screen.queryAllByRole("button", { name: /^Buy (Early|Mid|Senior) to / })).toEqual([]);
    expect(within(card("Mid to Senior")).getByText("You already have a plan")).toBeTruthy();
  });

  it("a founding_full refusal refreshes the offer so the card shows the real cap state", async () => {
    routes({
      [BANDED_OFFER_PATH]: (_init, call) => json(200, onSale(null, call === 1 ? {} : { mid_to_senior: 0 })),
      [BANDED_PLAN_CHECKOUT_PATH]: () => json(409, { code: BANDED_REFUSALS.foundingFull, error: "Founding places are taken." }),
    });
    show();
    await waitFor(() => expect(buyIn("Mid to Senior")).toBeTruthy());
    fireEvent.click(buyIn("Mid to Senior")!);
    expect(await within(card("Mid to Senior")).findByText("Founding places for this plan are taken")).toBeTruthy();
    expect(buyIn("Mid to Senior")).toBeNull();
  });
});

describe("BANDED-ui: extra referrals inside the member's band", () => {
  it("a member can buy only at levels inside the band; the quote equals the POST body and opens the hosted page", async () => {
    const fetchMock = routes({ [BANDED_OFFER_PATH]: () => json(200, onSale("early_to_mid")), [BANDED_REFERRAL_CHECKOUT_PATH]: () => json(200, HOSTED) });
    show("INR");
    const extras = await screen.findByRole("region", { name: "Buy extra referrals" });
    expect(within(extras).getByLabelText("Early referral requests")).toBeTruthy();
    expect(within(extras).getByLabelText("Mid referral requests")).toBeTruthy();
    expect(within(extras).queryByLabelText("Senior referral requests")).toBeNull();
    expect(within(extras).queryByLabelText("Executive referral requests")).toBeNull();
    const buy = within(extras).getByRole("button", { name: /^Buy extra referrals/ });
    expect(buy.getAttribute("aria-disabled")).toBe("true");

    fireEvent.change(within(extras).getByLabelText("Early referral requests"), { target: { value: "10" } });
    fireEvent.click(within(extras).getByRole("button", { name: "Add one Mid referral request" }));
    fireEvent.click(within(extras).getByRole("button", { name: "Add one Mid referral request" }));
    const quote = bandedReferralQuote([{ level: "early", quantity: 10 }, { level: "mid", quantity: 2 }], "INR");
    expect(quote.discountPct).toBeGreaterThan(0);
    expect(within(extras).getByTestId("extras-total").textContent).toBe(money(quote.total, "INR"));
    expect(within(extras).getByTestId("extras-discount").textContent).toBe(`${quote.discountPct}% · −${money(quote.discount, "INR")}`);
    expect(within(extras).getByTestId("extras-subtotal").textContent).toBe(money(quote.subtotal, "INR"));

    fireEvent.click(within(extras).getByRole("button", { name: /^Buy extra referrals/ }));
    await waitFor(() => expect(redirect).toHaveBeenCalledWith(HOSTED.checkoutUrl));
    const [body] = posts(fetchMock, BANDED_REFERRAL_CHECKOUT_PATH);
    expect(bandedReferralCheckoutRequestSchema.parse(body)).toEqual(body);
    expect(body.items).toEqual([{ level: "early", quantity: 10 }, { level: "mid", quantity: 2 }]);
    expect(body.billingCountry).toBe("IN");
    expect(bandedReferralQuote(body.items, "INR")).toEqual(quote);
  });

  it("a Senior to Executive member sees only Senior and Executive", async () => {
    routes({ [BANDED_OFFER_PATH]: () => json(200, onSale("senior_to_executive")) });
    show("USD");
    const extras = await screen.findByRole("region", { name: "Buy extra referrals" });
    expect(within(extras).getByLabelText("Senior referral requests")).toBeTruthy();
    expect(within(extras).getByLabelText("Executive referral requests")).toBeTruthy();
    expect(within(extras).queryByLabelText("Early referral requests")).toBeNull();
  });

  it("a non-member is told extra referrals come with a plan, with no extras checkout", async () => {
    routes({ [BANDED_OFFER_PATH]: () => json(200, onSale()) });
    show();
    const extras = await screen.findByRole("region", { name: "Buy extra referrals" });
    expect(extras.textContent).toContain("Extra referrals are for plan members. Choose a plan first.");
    expect(within(extras).queryByRole("button", { name: /^Buy extra referrals/ })).toBeNull();
  });

  it("off: no extras checkout is offered", async () => {
    routes({ [BANDED_OFFER_PATH]: () => json(200, { onSale: false }) });
    show();
    await waitFor(() => expect(screen.getAllByText("Checkout not switched on yet").length).toBe(PLAN_FAMILY.length));
    expect(screen.queryByRole("region", { name: "Buy extra referrals" })).toBeNull();
  });
});

describe("BANDED-ui: every refusal code has one plain line", () => {
  const codes = Object.values(BANDED_REFUSALS);

  it("the copy table covers exactly the contract's codes and uses referral words only", () => {
    expect(Object.keys(BANDED_REFUSAL_COPY).sort()).toEqual([...codes, REFERRER_PURCHASE_REFUSED_CODE].sort());
    for (const line of Object.values(BANDED_REFUSAL_COPY)) {
      expect(line).not.toMatch(/\bcredits?\b|\basks?\b/i);
      expect(line.length).toBeGreaterThan(0);
    }
  });

  it.each(codes)("plan checkout refusal %s shows its line", async code => {
    routes({ [BANDED_OFFER_PATH]: () => json(200, onSale()), [BANDED_PLAN_CHECKOUT_PATH]: () => json(code === BANDED_REFUSALS.applicationRequired ? 403 : 409, { code, error: "server words" }) });
    show();
    await waitFor(() => expect(buyIn("Early to Mid")).toBeTruthy());
    await act(async () => { fireEvent.click(buyIn("Early to Mid")!); });
    expect(await screen.findByText(BANDED_REFUSAL_COPY[code])).toBeTruthy();
    expect(redirect).not.toHaveBeenCalled();
  });

  it.each(codes)("extra-referral refusal %s shows its line", async code => {
    routes({ [BANDED_OFFER_PATH]: () => json(200, onSale("mid_to_senior")), [BANDED_REFERRAL_CHECKOUT_PATH]: () => json(409, { code, error: "server words" }) });
    show();
    const extras = await screen.findByRole("region", { name: "Buy extra referrals" });
    fireEvent.click(within(extras).getByRole("button", { name: "Add one Senior referral request" }));
    await act(async () => { fireEvent.click(within(extras).getByRole("button", { name: /^Buy extra referrals/ })); });
    expect(await screen.findByText(BANDED_REFUSAL_COPY[code])).toBeTruthy();
    expect(redirect).not.toHaveBeenCalled();
  });

  it("an outage, a rejected body and a provider failure each say nothing was charged", async () => {
    for (const [status, pattern] of [[503, /Payments are not available right now/], [400, /Refresh the page/], [502, /couldn’t open the secure checkout/]] as const) {
      const fetchMock = routes({ [BANDED_OFFER_PATH]: () => json(200, onSale()), [BANDED_PLAN_CHECKOUT_PATH]: () => json(status, { error: "server words" }) });
      show();
      await waitFor(() => expect(buyIn("Early to Mid")).toBeTruthy());
      fireEvent.click(buyIn("Early to Mid")!);
      const line = await within(card("Early to Mid")).findByText(pattern);
      expect(line.textContent).toContain("Nothing has been charged.");
      expect(posts(fetchMock, BANDED_PLAN_CHECKOUT_PATH)).toHaveLength(1);
      cleanup();
      vi.unstubAllGlobals();
    }
  });
});

// SCORECARD-plans-check (owner, 21 Dec 2026): /plans was live with every card stuck on "Checking whether
// this plan is on sale…" because the offer read never settled. A check that cannot answer must end in a
// sentence a person can act on, so the read is abandoned and answered as a failure.
describe("the offer read has one ten-second deadline", () => {
  beforeEach(() => { vi.useFakeTimers(); });

  it.each([1, 2])("abandons a hanging GET on attempt %i at the original deadline and never retries a timeout", async attempt => {
    const fetchMock = routes({ [BANDED_OFFER_PATH]: (init, call) => call < attempt ? json(503, {}) : new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")));
    }) });
    const failed = vi.fn();
    void fetchBandedOffer(async () => null).catch(failed);
    await vi.advanceTimersByTimeAsync(BANDED_OFFER_TIMEOUT_MS - 1);
    expect(failed).not.toHaveBeenCalled();
    expectOnlyOfferReads(fetchMock, attempt);
    await vi.advanceTimersByTimeAsync(1);
    expect(failed).toHaveBeenCalledWith(expect.objectContaining({ message: BANDED_OFFER_TIMEOUT }));
    expect(fetchMock.mock.calls[attempt - 1][1]?.signal?.aborted).toBe(true);
    await vi.advanceTimersByTimeAsync(BANDED_OFFER_TIMEOUT_MS);
    expectOnlyOfferReads(fetchMock, attempt);
  });

  it("does not wait for a retry that would start exactly at the deadline", async () => {
    const first = Promise.withResolvers<Response>();
    const fetchMock = routes({ [BANDED_OFFER_PATH]: () => first.promise });
    const failed = vi.fn();
    void fetchBandedOffer(async () => null).catch(failed);
    await vi.advanceTimersByTimeAsync(BANDED_OFFER_TIMEOUT_MS - 1_500);
    first.resolve(json(503, {}));
    await vi.advanceTimersByTimeAsync(0);
    expect(failed).toHaveBeenCalledWith(expect.objectContaining({ message: BANDED_OFFER_ERROR }));
    await vi.advanceTimersByTimeAsync(1_500);
    expectOnlyOfferReads(fetchMock, 1);
  });

  it("does not send a retry if the tab wakes after the deadline but before its timeout callback", async () => {
    const fetchMock = routes({ [BANDED_OFFER_PATH]: () => json(503, {}) });
    const failed = vi.fn();
    void fetchBandedOffer(async () => null).catch(failed);
    await vi.advanceTimersByTimeAsync(0);
    vi.setSystemTime(Date.now() + BANDED_OFFER_TIMEOUT_MS);
    await vi.advanceTimersByTimeAsync(1_500);
    expectOnlyOfferReads(fetchMock, 1);
    expect(failed).toHaveBeenCalledWith(expect.objectContaining({ message: BANDED_OFFER_TIMEOUT }));
  });

  it("times out a stuck token and never sends a request when it arrives late", async () => {
    const token = Promise.withResolvers<string>();
    const fetchMock = routes({});
    const failed = vi.fn();
    void fetchBandedOffer(() => token.promise).catch(failed);
    await vi.advanceTimersByTimeAsync(BANDED_OFFER_TIMEOUT_MS);
    expect(failed).toHaveBeenCalledWith(expect.objectContaining({ message: BANDED_OFFER_TIMEOUT }));
    token.resolve("late-token");
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("keeps the deadline running while reading the response body", async () => {
    const response = json(200, onSale());
    vi.spyOn(response, "json").mockReturnValue(new Promise(() => undefined));
    const fetchMock = routes({ [BANDED_OFFER_PATH]: () => response });
    const failed = vi.fn();
    void fetchBandedOffer(async () => null).catch(failed);
    await vi.advanceTimersByTimeAsync(BANDED_OFFER_TIMEOUT_MS);
    expect(failed).toHaveBeenCalledWith(expect.objectContaining({ message: BANDED_OFFER_TIMEOUT }));
    expectOnlyOfferReads(fetchMock, 1);
  });

  it.each([502, 200])("does not retry a non-503 failure or malformed offer (HTTP %i)", async status => {
    const fetchMock = routes({ [BANDED_OFFER_PATH]: () => json(status, {}) });
    const failed = expect(fetchBandedOffer(async () => null)).rejects.toThrow(BANDED_OFFER_ERROR);
    await vi.advanceTimersByTimeAsync(BANDED_OFFER_TIMEOUT_MS);
    await failed;
    expectOnlyOfferReads(fetchMock, 1);
  });
});
