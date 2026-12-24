// @vitest-environment jsdom
// GROUP-buyer-ui (§6.10, D-413): the buyer flow with fictional fixtures only. No real payment,
// candidate identity or provider call is made; every amount and state comes from the mocked API.
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { assertGoalPage } from "@/test/goalPageContract";
import GoalGroups, { GOAL_PAGE } from "./GoalGroups";
import { GROUPS_PAGE_TITLE } from "./groupBuyerCopy";

const auth = vi.hoisted(() => ({
  isLoaded: true,
  isSignedIn: true,
  userId: "12" as string | null,
  getToken: async (): Promise<string | null> => "test-token",
  openSignIn: vi.fn(),
}));
vi.mock("@/_core/auth", () => ({
  useAuth: () => auth,
  useUser: () => ({ user: { fullName: "Avery Buyer", primaryEmailAddress: { emailAddress: "buyer@example.test" } } }),
}));

const GROUP_ID = "44444444-4444-4444-8444-444444444444";
const ORDER_ID = "55555555-5555-4555-8555-555555555555";
const QUOTE_ID = "66666666-6666-4666-8666-666666666666";
const ALLOCATION_A = "11111111-1111-4111-8111-111111111111";
const ALLOCATION_B = "11111111-1111-4111-8111-222222222222";
const COMPONENT_A = "22222222-2222-4222-8222-111111111111";
const COMPONENT_B = "22222222-2222-4222-8222-222222222222";
const NOW = new Date().toISOString();
const EXPIRES = new Date(Date.now() + 15 * 60_000).toISOString();
const EXPIRED = new Date(Date.now() - 60_000).toISOString();
const EMAIL_A = "asha@example.test";
const EMAIL_B = "ravi@example.test";

const POLICY = {
  version: 1, policyVersion: "D-413-v1", decision: "D-413",
  institutionDiscount: { eligibility: "admin_approved_institution_only", percent: 10, combination: "larger_applicable_no_stacking", additions: "same_rule" },
  payer: "buyer", renewer: "buyer", minimumCandidates: 1,
  term: { interval: "monthly", startsAt: "candidate_claim", duration: "full", evidence: "provider_confirmed", proration: "none", additions: "independent_existing_seats_unchanged" },
  unclaimed: "claimable_for_paid_term_existing_refund_policy_only",
  activePaidPlan: "exclude_before_payment_without_buyer_account_disclosure",
  founding: { count: "each_issued_membership_once", recycle: false, priceLock: "continuously_active" },
} as const;

const selection = (email: string, plan: "early_to_mid" | "mid_to_senior" = "mid_to_senior") => ({
  email, plan, extras: plan === "mid_to_senior" ? [{ level: "mid" as const, quantity: 2 }] : [],
});

const draftOrder = (over: Record<string, unknown> = {}) => ({
  version: 1, id: ORDER_ID, groupId: GROUP_ID, site: "skipwait", environment: "test",
  kind: { kind: "initial" }, state: "draft", recipients: [selection(EMAIL_A)],
  currency: "INR", billingRoute: "chargebee_hosted", policyVersion: "D-413-v1", catalogVersion: "banded-v1",
  quoteFingerprint: null, subtotal: 129700, discount: 0, total: 129700,
  createdAt: NOW, updatedAt: NOW, draftFingerprint: "a".repeat(64), paidSeatCount: 0, allocations: [],
  ...over,
});

const allocation = (id: string, email: string, state: string, plan: "early_to_mid" | "mid_to_senior" = "mid_to_senior") => ({
  id, recipientIndex: id === ALLOCATION_A ? 0 : 1, email, plan,
  extras: plan === "mid_to_senior" ? [{ level: "mid", quantity: 2 }] : [],
  currency: "INR", amountShare: { subtotal: plan === "mid_to_senior" ? 129700 : 22900, discount: 0, total: plan === "mid_to_senior" ? 129700 : 22900 },
  state,
});

const confirmedOrder = (over: Record<string, unknown> = {}) => draftOrder({
  state: "quoted", quoteFingerprint: "d".repeat(64), allocations: [allocation(ALLOCATION_A, EMAIL_A, "awaiting_payment")],
  ...over,
});

const quote = (expiresAt = EXPIRES, issuedAt = NOW) => ({
  version: 1,
  fingerprintInput: {
    version: 1, quoteId: QUOTE_ID, intent: { kind: "initial", orderId: ORDER_ID },
    site: "skipwait", environment: "test", catalog: { version: "banded-v1", fingerprint: "c".repeat(64) },
    policy: POLICY, recipients: [selection(EMAIL_A)], currency: "INR", billingRoute: "chargebee_hosted",
    lines: [
      { email: EMAIL_A, price: { kind: "banded_plan", plan: "mid_to_senior", interval: "monthly", currency: "INR", amount: 89900, itemPriceId: "skipwait_mid_to_senior_monthly-INR" }, quantity: 1, subtotal: 89900, discount: 0, total: 89900 },
      { email: EMAIL_A, price: { kind: "banded_referral", level: "mid", currency: "INR", amount: 19900, itemPriceId: "skipwait_referral_mid-INR" }, quantity: 2, subtotal: 39800, discount: 0, total: 39800 },
    ],
    subtotal: 129700, discount: 0, total: 129700, issuedAt, expiresAt,
  },
  fingerprint: "d".repeat(64),
});

const recovery = (over: Record<string, unknown> = {}) => ({
  order: {
    orderId: ORDER_ID, state: "partially_paid", currency: "INR", total: 152600, requiresReview: false,
    components: [
      { id: COMPONENT_A, purpose: "plan", kind: "recurring", state: "paid", hasInvoice: true, hasSubscription: true },
      { id: COMPONENT_B, purpose: "referrals", kind: "one_time", state: "pending_payment", hasInvoice: false, hasSubscription: false },
    ],
    allocations: [
      { id: ALLOCATION_A, recipientIndex: 0, plan: "mid_to_senior", state: "paid" },
      { id: ALLOCATION_B, recipientIndex: 1, plan: "early_to_mid", state: "awaiting_payment" },
    ],
    ...over,
  },
});

type Reply = { status: number; body: unknown };
type Handler = (init?: RequestInit) => Reply;
const ok = (body: unknown, status = 200): Reply => ({ status, body });
const calls: { method: string; path: string; body: unknown }[] = [];
let routes: Record<string, Handler>;
const pathOf = (input: RequestInfo | URL) => new URL(String(input), "http://localhost").pathname;
const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
  const method = init?.method ?? "GET";
  const path = pathOf(input);
  const body = init?.body ? JSON.parse(String(init.body)) as unknown : undefined;
  calls.push({ method, path, body });
  const handler = routes[`${method} ${path}`];
  const reply = handler ? handler(init) : ok({ code: "not_found", error: "Not found" }, 404);
  return new Response(JSON.stringify(reply.body), { status: reply.status, headers: { "Content-Type": "application/json" } });
});

function mount() {
  return render(<GoalGroups />);
}
function signedOut() {
  auth.isLoaded = true; auth.isSignedIn = false; auth.userId = null;
}
function signedIn() {
  auth.isLoaded = true; auth.isSignedIn = true; auth.userId = "12";
}
function callsTo(method: string, path: string) {
  return calls.filter(call => call.method === method && call.path === path);
}
function pageContract() {
  return { ...GOAL_PAGE, title: GROUPS_PAGE_TITLE };
}

beforeEach(() => {
  signedIn();
  auth.openSignIn.mockClear();
  calls.length = 0;
  routes = {
    [`POST /api/group-plans/orders`]: () => ok({ order: draftOrder() }, 201),
    [`PUT /api/group-plans/orders/${ORDER_ID}`]: () => ok({ order: draftOrder() }),
    [`POST /api/group-plans/orders/${ORDER_ID}/quote`]: () => ok({ quote: quote(), draftFingerprint: "a".repeat(64) }),
    [`POST /api/group-plans/orders/${ORDER_ID}/confirm`]: () => ok({ order: confirmedOrder() }),
    [`POST /api/group-plans/orders/${ORDER_ID}/checkout`]: () => ok({
      ok: true, orderId: ORDER_ID, checkoutIntentId: "checkout-1", checkoutUrl: "https://skipwait.chargebee.com/pay/1",
      hostedPageId: "page-1", replayed: false, pages: [{ hostedPageId: "page-1", checkoutUrl: "https://skipwait.chargebee.com/pay/1", componentId: COMPONENT_A, state: "pending_payment" }],
    }),
    [`GET /api/group-plans/orders/${ORDER_ID}`]: () => ok({ order: confirmedOrder() }),
    [`GET /api/group-plans/orders/${ORDER_ID}/recovery`]: () => ok(recovery()),
    // As server/groupPlanReviewRoutes.ts parseJson: anything but a JSON body is refused before recovery runs.
    [`POST /api/group-plans/orders/${ORDER_ID}/recovery`]: init => (new Headers(init?.headers).get("Content-Type") === "application/json" && init?.body !== undefined
      ? ok({ ok: true, order: recovery().order, results: [] })
      : ok({ error: "Send a JSON body." }, 400)),
  };
  fetchMock.mockClear();
  vi.stubGlobal("fetch", fetchMock);
  window.history.replaceState({}, "", "/groups");
  Object.defineProperty(navigator, "onLine", { configurable: true, value: true });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); window.history.replaceState({}, "", "/"); });

describe("GoalGroups signed out and loading", () => {
  it("opens with the goal line, one next step, one sign-in commit and no request", () => {
    signedOut();
    const { container } = mount();
    assertGoalPage(container, pageContract());
    expect(screen.getByRole("button", { name: "Sign in" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect(auth.openSignIn).toHaveBeenCalledTimes(1);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("shows a loading state while the session is not loaded", () => {
    auth.isLoaded = false;
    mount();
    expect(screen.getAllByText("Checking your session…").length).toBeGreaterThan(0);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("GoalGroups recipients and plans", () => {
  it("previews valid, invalid and duplicate entries and requires explicit review", () => {
    mount();
    const textarea = screen.getByLabelText("Candidate emails");
    fireEvent.change(textarea, { target: { value: `${EMAIL_A}\nnot-an-email\n${EMAIL_A}\n${EMAIL_B}` } });
    const preview = screen.getByRole("status").textContent ?? "";
    expect(preview).toContain("2 valid emails");
    expect(preview).toContain("1 invalid");
    expect(preview).toContain("1 duplicate");
    expect(screen.getByText(/Entry 2: not an email address/)).toBeTruthy();
    expect(screen.getByText(/Entry 3 repeats entry 1/)).toBeTruthy();
    const next = screen.getByRole("button", { name: "Continue to plans" });
    expect(next.getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(screen.getByRole("checkbox"));
    expect(next.getAttribute("aria-disabled")).toBeNull();
    fireEvent.click(next);
    expect(screen.getByText(EMAIL_A)).toBeTruthy();
    expect(screen.getByText(EMAIL_B)).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("quotes the selected plans and extras, shows the total and renewal terms, confirms and opens the provider page", async () => {
    mount();
    fireEvent.change(screen.getByLabelText("Candidate emails"), { target: { value: EMAIL_A } });
    fireEvent.click(screen.getByRole("button", { name: "Continue to plans" }));
    const planSelect = screen.getByLabelText("Plan");
    expect((planSelect as HTMLSelectElement).value).toBe("early_to_mid");
    fireEvent.change(planSelect, { target: { value: "mid_to_senior" } });
    fireEvent.change(screen.getByLabelText("Extra Mid referrals"), { target: { value: "2" } });
    fireEvent.click(screen.getByRole("button", { name: "Get a quote" }));
    await screen.findByText("Your quote");
    const create = callsTo("POST", "/api/group-plans/orders");
    expect(create).toHaveLength(1);
    expect(create[0]?.body).toMatchObject({
      request: {
        kind: "initial", recipientInput: EMAIL_A, diagnosticsReviewed: false, currency: "INR",
        recipients: [{ email: EMAIL_A, plan: "mid_to_senior", extras: [{ level: "mid", quantity: 2 }] }],
      },
    });
    expect(callsTo("POST", `/api/group-plans/orders/${ORDER_ID}/quote`)).toHaveLength(1);
    expect(screen.getAllByText("INR 1297").length).toBeGreaterThan(0);
    expect(screen.getByText("Renewal and refund terms")).toBeTruthy();
    expect(screen.getByText(/You are the payer and renewer/)).toBeTruthy();
    expect(screen.getByText(/No proration/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Confirm and continue to payment" }));
    await screen.findByText("Confirmed order");
    expect(callsTo("POST", `/api/group-plans/orders/${ORDER_ID}/confirm`)).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Continue to payment" }));
    await screen.findByText("Payment page");
    expect(callsTo("POST", `/api/group-plans/orders/${ORDER_ID}/checkout`)).toHaveLength(1);
    const links = screen.getAllByRole("link", { name: "Open payment page" });
    expect(links.length).toBeGreaterThan(0);
    expect(links[0]?.getAttribute("href")).toBe("https://skipwait.chargebee.com/pay/1");
    expect(screen.getAllByText(/Waiting for payment/).length).toBeGreaterThan(0);
  });

  it("shows the expired quote state and refreshes the quote", async () => {
    const issued = new Date(Date.now() - 20 * 60_000).toISOString();
    routes[`POST /api/group-plans/orders/${ORDER_ID}/quote`] = () => ok({ quote: quote(EXPIRED, issued), draftFingerprint: "a".repeat(64) });
    mount();
    fireEvent.change(screen.getByLabelText("Candidate emails"), { target: { value: EMAIL_A } });
    fireEvent.click(screen.getByRole("button", { name: "Continue to plans" }));
    fireEvent.click(screen.getByRole("button", { name: "Get a quote" }));
    await screen.findByText("Your quote");
    expect(screen.getByText("This quote expired. Get a fresh quote before paying.")).toBeTruthy();
    const confirm = screen.getByRole("button", { name: "Confirm and continue to payment" });
    expect(confirm.getAttribute("aria-disabled")).toBe("true");
    routes[`POST /api/group-plans/orders/${ORDER_ID}/quote`] = () => ok({ quote: quote(), draftFingerprint: "a".repeat(64) });
    fireEvent.click(screen.getByRole("button", { name: "Get a fresh quote" }));
    await waitFor(() => expect(callsTo("POST", `/api/group-plans/orders/${ORDER_ID}/quote`)).toHaveLength(2));
    expect(screen.queryByText("This quote expired. Get a fresh quote before paying.")).toBeNull();
  });
});

describe("GoalGroups checkout and progress", () => {
  it("shows a refused checkout plainly and never claims a charge", async () => {
    routes[`POST /api/group-plans/orders/${ORDER_ID}/checkout`] = () => ok({ code: "group_terms_unconfirmed", error: "Group Plan terms are not confirmed yet." }, 409);
    mount();
    fireEvent.change(screen.getByLabelText("Candidate emails"), { target: { value: EMAIL_A } });
    fireEvent.click(screen.getByRole("button", { name: "Continue to plans" }));
    fireEvent.click(screen.getByRole("button", { name: "Get a quote" }));
    await screen.findByText("Your quote");
    fireEvent.click(screen.getByRole("button", { name: "Confirm and continue to payment" }));
    await screen.findByText("Confirmed order");
    fireEvent.click(screen.getByRole("button", { name: "Continue to payment" }));
    expect(await screen.findByText("Group Plan terms are not confirmed yet. Nothing has been charged.")).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Open payment page" })).toBeNull();
  });

  it("resumes a partially paid order, shows the activation-email retry line and refreshes provider status", async () => {
    window.history.replaceState({}, "", `/groups?groupId=${GROUP_ID}&orderId=${ORDER_ID}`);
    routes[`GET /api/group-plans/orders/${ORDER_ID}`] = () => ok({
      order: confirmedOrder({
        state: "partially_paid", paidSeatCount: 1,
        allocations: [allocation(ALLOCATION_A, EMAIL_A, "paid"), allocation(ALLOCATION_B, EMAIL_B, "awaiting_payment", "early_to_mid")],
      }),
    });
    mount();
    await screen.findByText("Order progress");
    expect(screen.getByText(/Partially paid/)).toBeTruthy();
    // A paid seat names what is true now; it never claims an email was sent (the view carries no send record).
    expect(screen.getByText("Paid — waiting for the candidate to claim. We email the candidate to claim their seat; our team retries a failed activation email.")).toBeTruthy();
    expect(screen.queryByText(/activation email sent/)).toBeNull();
    expect(screen.getByText(/Waiting for payment\. We update this seat when the payment provider confirms the payment\./)).toBeTruthy();
    expect(screen.getByText(/Monthly plan · Recurring monthly/)).toBeTruthy();
    expect(screen.getByText(/Extra referrals · One-time/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Refresh status" }));
    await waitFor(() => expect(callsTo("POST", `/api/group-plans/orders/${ORDER_ID}/recovery`)).toHaveLength(1));
    expect(await screen.findByText("Status refreshed.")).toBeTruthy();
  });

  it("adds one seat from the original group's page with an addition request", async () => {
    window.history.replaceState({}, "", `/groups?groupId=${GROUP_ID}&orderId=${ORDER_ID}`);
    routes[`GET /api/group-plans/orders/${ORDER_ID}`] = () => ok({
      order: confirmedOrder({ state: "complete", paidSeatCount: 1, allocations: [allocation(ALLOCATION_A, EMAIL_A, "active")] }),
    });
    routes[`GET /api/group-plans/orders/${ORDER_ID}/recovery`] = () => ok(recovery({ state: "complete", allocations: [{ id: ALLOCATION_A, recipientIndex: 0, plan: "mid_to_senior", state: "active" }] }));
    mount();
    await screen.findByText("Order progress");
    fireEvent.click(screen.getByRole("button", { name: "Add one seat" }));
    fireEvent.change(screen.getByLabelText("Candidate emails"), { target: { value: EMAIL_B } });
    fireEvent.click(screen.getByRole("button", { name: "Continue to plans" }));
    expect(screen.getByText(/Adding seats to your existing group/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Get a quote" }));
    await waitFor(() => expect(callsTo("POST", "/api/group-plans/orders")).toHaveLength(1));
    expect(callsTo("POST", "/api/group-plans/orders")[0]?.body).toMatchObject({
      request: { kind: "addition", groupId: GROUP_ID, recipients: [{ email: EMAIL_B, plan: "early_to_mid", extras: [] }] },
    });
  });

  it("shows the offline state and disables the commit", () => {
    Object.defineProperty(navigator, "onLine", { configurable: true, value: false });
    mount();
    expect(screen.getByText(/You’re offline\. Connect to load or change your group order\./)).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Candidate emails"), { target: { value: EMAIL_A } });
    expect(screen.getByRole("button", { name: "Continue to plans" }).getAttribute("aria-disabled")).toBe("true");
  });

  it("shows a network error without losing the recipient list", async () => {
    fetchMock.mockRejectedValueOnce(new Error("offline"));
    mount();
    fireEvent.change(screen.getByLabelText("Candidate emails"), { target: { value: EMAIL_A } });
    fireEvent.click(screen.getByRole("button", { name: "Continue to plans" }));
    fireEvent.click(screen.getByRole("button", { name: "Get a quote" }));
    expect(await screen.findByText("We could not reach skipwait.me. Check your connection and try again.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Back to emails" }));
    expect((screen.getByLabelText("Candidate emails") as HTMLTextAreaElement).value).toBe(EMAIL_A);
  });
});
