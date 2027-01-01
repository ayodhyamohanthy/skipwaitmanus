// @vitest-environment jsdom
// AGENT-PAY-ui (D-443, D-475): spend-budget and checkout-preparation controls on /agents.
// FICTIONAL grants only; the agent never sees card data and nothing charges a saved card.
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AGENT_PAYMENT_GRANTS_ENABLED } from "@shared/agentPaymentGrants";
import { AgentSpendGrantControls, DISABLED_PAYMENT_GRANT, type AgentSpendGrantState } from "./AgentSpendGrantControls";

const { auth } = vi.hoisted(() => ({
  auth: { isLoaded: true, isSignedIn: true, getToken: vi.fn().mockResolvedValue("fixture-token") },
}));
vi.mock("@/_core/auth", () => ({ useAuth: () => auth }));

const SPEND: AgentSpendGrantState["settings"] = { scopes: ["spend:referrals"], allowPaidBalanceSpend: true, maxReferralsPerGrant: 3, allowedBands: ["mid"], allowedPlanIds: [] };
const response = (body: object, status = 200) => ({ ok: status < 400, status, json: async () => body });
const originalOnline = Object.getOwnPropertyDescriptor(window.navigator, "onLine");

function stubServer(initial: { settings?: object; spentReferrals?: number } = {}, postResponse?: () => object) {
  let current = { settings: initial.settings ?? DISABLED_PAYMENT_GRANT, spentReferrals: initial.spentReferrals ?? 0 };
  const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
    if (init?.method === "POST") {
      const body = JSON.parse(String(init.body)) as { settings: typeof current.settings };
      if (postResponse) return response(postResponse());
      current = { ...current, settings: body.settings };
      return response(current);
    }
    return response(current);
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

beforeEach(() => {
  auth.getToken.mockClear();
  Object.defineProperty(window.navigator, "onLine", { configurable: true, value: true });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  if (originalOnline) Object.defineProperty(window.navigator, "onLine", originalOnline);
  else Reflect.deleteProperty(window.navigator, "onLine");
});

describe("agent spend grant controls", () => {
  it("renders nothing while the contract switch is off", () => {
    const fetchMock = stubServer();
    expect(AGENT_PAYMENT_GRANTS_ENABLED).toBe(false);
    const { container } = render(<AgentSpendGrantControls agentId={7} agentName="Fictional helper" />);
    expect(container.innerHTML).toBe("");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("keeps the persisted switch-driven privacy promise and shows the exact cap and spend so far", async () => {
    stubServer({ settings: SPEND, spentReferrals: 2 });
    const { container } = render(<AgentSpendGrantControls agentId={7} agentName="Fictional helper" enabled />);
    expect(await screen.findByRole("heading", { name: "Payment and checkout limits for Fictional helper" })).toBeTruthy();
    expect(screen.getByText("Payment access on")).toBeTruthy();
    expect(container.textContent).toContain("Used 2 of 3 referrals from this cap.");
    expect(screen.getByText(/Card entry and 3-D Secure stay on Chargebee's hosted page/)).toBeTruthy();
    expect(screen.getByText(/cannot charge a saved card/)).toBeTruthy();
    expect((screen.getByLabelText(/Most referrals it may spend in total/) as HTMLInputElement).value).toBe("3");
    expect((screen.getByLabelText("Mid") as HTMLInputElement).checked).toBe(true);
  });

  it("saves explicit paid-spend consent with its cap and referral levels", async () => {
    const fetchMock = stubServer();
    render(<AgentSpendGrantControls agentId={7} agentName="Fictional helper" enabled />);
    await screen.findByRole("heading", { name: "Payment and checkout limits for Fictional helper" });
    fireEvent.click(screen.getByLabelText("Let this agent spend referrals from my balance"));
    fireEvent.change(screen.getByLabelText(/Most referrals it may spend in total/), { target: { value: "4" } });
    fireEvent.click(screen.getByLabelText("Senior"));
    fireEvent.click(screen.getByRole("button", { name: "Save spend limits" }));
    await waitFor(() => expect(fetchMock.mock.calls.some(([, init]) => init?.method === "POST")).toBe(true));
    const post = fetchMock.mock.calls.find(([, init]) => init?.method === "POST");
    expect(JSON.parse(String(post?.[1]?.body))).toEqual({
      settings: { scopes: ["spend:referrals"], allowPaidBalanceSpend: true, maxReferralsPerGrant: 4, allowedBands: ["senior"], allowedPlanIds: [] },
    });
    expect(await screen.findByText(/Saved\. The new limits apply/)).toBeTruthy();
  });

  it("keeps checkout preparation independent and never implies paid-balance consent", async () => {
    const fetchMock = stubServer();
    render(<AgentSpendGrantControls agentId={7} agentName="Fictional helper" enabled />);
    await screen.findByRole("heading", { name: "Payment and checkout limits for Fictional helper" });
    fireEvent.click(screen.getByLabelText("Let this agent prepare a checkout link for me to complete"));
    fireEvent.click(screen.getByLabelText("Mid to Senior"));
    fireEvent.click(screen.getByRole("button", { name: "Save spend limits" }));
    await waitFor(() => expect(fetchMock.mock.calls.some(([, init]) => init?.method === "POST")).toBe(true));
    const post = fetchMock.mock.calls.find(([, init]) => init?.method === "POST");
    expect(JSON.parse(String(post?.[1]?.body))).toEqual({
      settings: { scopes: ["checkout:prepare"], allowPaidBalanceSpend: false, maxReferralsPerGrant: 0, allowedBands: [], allowedPlanIds: ["mid_to_senior"] },
    });
    expect(screen.getByText(/Nothing is charged until you complete checkout/)).toBeTruthy();
  });

  it("refuses contradictory settings before any request", async () => {
    const fetchMock = stubServer();
    render(<AgentSpendGrantControls agentId={7} agentName="Fictional helper" enabled />);
    await screen.findByRole("heading", { name: "Payment and checkout limits for Fictional helper" });
    fireEvent.click(screen.getByLabelText("Let this agent spend referrals from my balance"));
    fireEvent.change(screen.getByLabelText(/Most referrals it may spend in total/), { target: { value: "0" } });
    fireEvent.click(screen.getByRole("button", { name: "Save spend limits" }));
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === "POST")).toBe(false);
  });

  it("refuses a cap below what this agent already spent, and saves the same number as a cap", async () => {
    const fetchMock = stubServer({ settings: SPEND, spentReferrals: 2 });
    render(<AgentSpendGrantControls agentId={7} agentName="Fictional helper" enabled />);
    await screen.findByRole("heading", { name: "Payment and checkout limits for Fictional helper" });
    const field = screen.getByLabelText(/Most referrals it may spend in total/) as HTMLInputElement;
    expect(field.min).toBe("2");
    fireEvent.change(field, { target: { value: "1" } });
    fireEvent.click(screen.getByRole("button", { name: "Save spend limits" }));
    expect((await screen.findByRole("alert")).textContent).toContain("You have already used 2 referrals from this cap. Choose 2 or more, or turn paid spending off.");
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === "POST")).toBe(false);

    fireEvent.change(field, { target: { value: "2" } });
    fireEvent.click(screen.getByRole("button", { name: "Save spend limits" }));
    await waitFor(() => expect(fetchMock.mock.calls.some(([, init]) => init?.method === "POST")).toBe(true));
    const post = fetchMock.mock.calls.find(([, init]) => init?.method === "POST");
    expect(JSON.parse(String(post?.[1]?.body))).toEqual({ settings: { ...SPEND, maxReferralsPerGrant: 2 } });
  });

  it("stops payment access in one click with the exact disabled settings", async () => {
    const fetchMock = stubServer({ settings: SPEND });
    render(<AgentSpendGrantControls agentId={7} agentName="Fictional helper" enabled />);
    await screen.findByRole("heading", { name: "Payment and checkout limits for Fictional helper" });
    fireEvent.click(screen.getByRole("button", { name: "Turn off payment access now" }));
    await waitFor(() => expect(fetchMock.mock.calls.some(([, init]) => init?.method === "POST")).toBe(true));
    const post = fetchMock.mock.calls.find(([, init]) => init?.method === "POST");
    expect(JSON.parse(String(post?.[1]?.body))).toEqual({ settings: DISABLED_PAYMENT_GRANT });
    expect(await screen.findByText(/Payment access is off/)).toBeTruthy();
    expect(screen.getByText("Payment access off")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Turn off payment access now" })).toBeNull();
  });

  it("shows a reload path when loading fails and stays offline-safe", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => response({ error: "Server error" }, 500)));
    render(<AgentSpendGrantControls agentId={7} agentName="Fictional helper" enabled />);
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Check payment limits again" })).toBeTruthy();
  });

  it("keeps a server refusal visible and sends no card or charge field", async () => {
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => (init?.method === "POST"
      ? response({ error: "Payment controls are not turned on yet." }, 500)
      : response({ settings: DISABLED_PAYMENT_GRANT, spentReferrals: 0 })));
    vi.stubGlobal("fetch", fetchMock);
    render(<AgentSpendGrantControls agentId={7} agentName="Fictional helper" enabled />);
    await screen.findByRole("heading", { name: "Payment and checkout limits for Fictional helper" });
    fireEvent.click(screen.getByLabelText("Let this agent spend referrals from my balance"));
    fireEvent.change(screen.getByLabelText(/Most referrals it may spend in total/), { target: { value: "2" } });
    fireEvent.click(screen.getByLabelText("Mid"));
    fireEvent.click(screen.getByRole("button", { name: "Save spend limits" }));
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.getByText("Payment controls are not turned on yet.")).toBeTruthy();
    const body = String(fetchMock.mock.calls.find(([, init]) => init?.method === "POST")?.[1]?.body);
    expect(body).not.toMatch(/card|charge|price|amount|currency|customer/i);
  });

  it("BUG-7986: uses the list's starter state and makes no per-agent GET of its own", () => {
    const fetchMock = stubServer();
    const { container } = render(<AgentSpendGrantControls agentId={7} agentName="Fictional helper" enabled initialState={{ settings: SPEND, spentReferrals: 2 }} />);
    expect(screen.getByRole("heading", { name: "Payment and checkout limits for Fictional helper" })).toBeTruthy();
    expect(screen.getByText("Payment access on")).toBeTruthy();
    expect(container.textContent).toContain("Used 2 of 3 referrals from this cap.");
    expect((screen.getByLabelText(/Most referrals it may spend in total/) as HTMLInputElement).value).toBe("3");
    expect((screen.getByLabelText("Mid") as HTMLInputElement).checked).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
