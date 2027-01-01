// @vitest-environment jsdom
// BUG-7986: /agents used to fire one GET /api/seeker/agents/:id/payment-grant per agent on mount, plus the shell's
// credits, notifications and offer reads. The request pool's queue filled and refused session reads, so the page
// answered 401/503. The list response now carries each agent's paymentGrant and the panel reads it from there.
import React from "react";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.hoisted(() => { process.env.AGENT_PAYMENT_GRANTS_ENABLED = "true"; });

const { authState } = vi.hoisted(() => ({
  authState: { isLoaded: true, isSignedIn: true, getToken: vi.fn().mockResolvedValue(null), openSignIn: vi.fn(), signOut: vi.fn() },
}));
vi.mock("@/_core/auth", () => ({
  useAuth: () => authState,
  useUser: () => ({ user: { primaryEmailAddress: { emailAddress: "fictional@example.invalid" } } }),
}));
vi.mock("wouter", () => ({
  useLocation: () => ["/agents"],
  Link: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href}>{children}</a>,
}));

import GoalAgents from "./GoalAgents";

const response = (body: object, status = 200) => ({ ok: status < 400, status, json: async () => body });
const DAY = 86400000;
const paymentGrant = (spend: boolean) => ({
  settings: {
    scopes: spend ? ["spend:referrals"] : [],
    allowPaidBalanceSpend: spend,
    maxReferralsPerGrant: spend ? 3 : 0,
    allowedBands: spend ? ["mid"] : [],
    allowedPlanIds: [],
  },
  spentReferrals: 0,
});
const agent = (id: number, name: string, spend: boolean) => ({
  id, name, keyPrefix: `sw_fictional_${id}`, scopes: ["lookup", "draft"],
  limits: { creditsPerAsk: 10, creditsPerDay: 20, creditsPerWeek: 50, asksPerDay: 3 },
  status: "active", expiresAt: new Date(Date.now() + 7 * DAY).toISOString(), lastUsedAt: null, createdAt: new Date().toISOString(),
  paymentGrant: paymentGrant(spend),
});
const originalOnlineDescriptor = Object.getOwnPropertyDescriptor(window.navigator, "onLine");

beforeEach(() => { authState.isLoaded = true; authState.isSignedIn = true; });
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  if (originalOnlineDescriptor) Object.defineProperty(window.navigator, "onLine", originalOnlineDescriptor);
  else Reflect.deleteProperty(window.navigator, "onLine");
});

describe("BUG-7986: /agents payment grant reads ride the list response", () => {
  it("reads the saved payment limits from the starter state and sends no per-agent payment-grant GET", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/api/seeker/agents/access")) return response({ available: true });
      if (url.endsWith("/api/seeker/agents")) return response({ agents: [agent(1, "Fictional helper A", true), agent(2, "Fictional helper B", false)], paused: false });
      return response({});
    });
    vi.stubGlobal("fetch", fetchMock);
    render(<GoalAgents />);
    expect(await screen.findByRole("heading", { name: "Payment and checkout limits for Fictional helper A" })).toBeTruthy();
    expect(screen.getByText("Payment access on")).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Payment and checkout limits for Fictional helper B" })).toBeTruthy();
    expect(screen.getByText("Payment access off")).toBeTruthy();
    await waitFor(() => expect(fetchMock.mock.calls.some(([url]) => String(url).endsWith("/api/seeker/agents"))).toBe(true));
    expect(fetchMock.mock.calls.map(([url]) => String(url)).filter(url => url.includes("/payment-grant"))).toEqual([]);
  });
});
