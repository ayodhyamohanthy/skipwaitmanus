// @vitest-environment jsdom
// Refs #1798: employer account recovery stays reachable independently of account data.
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import GoalEmployer from "./GoalEmployer";

const { auth, signOut, clearPrivate } = vi.hoisted(() => ({
  auth: { isLoaded: true, isSignedIn: true },
  signOut: vi.fn(),
  clearPrivate: vi.fn(),
}));
vi.mock("@/_core/auth", () => ({
  useAuth: () => ({ ...auth, userId: "12", getToken: async () => null, signOut }),
  useUser: () => ({ user: null }),
  SignInButton: ({ children }: { children: React.ReactNode }) => children,
}));
vi.mock("@/hooks/useReferrerAccess", () => ({ useReferrerAccess: () => ({ status: "unverified" }) }));
vi.mock("@/lib/logoutPrivacy", () => ({ clearPrivateReferralBrowserData: clearPrivate }));
vi.mock("@/components/NotificationBell", () => ({ NotificationBell: () => null }));
vi.mock("wouter", () => ({ useLocation: () => ["/employer", () => undefined] }));

const account = { id: 7, companyName: "Northwind Robotics", billingEmail: "hire@northwind.example", credits: 0, budgetMonthlyUsdCents: 0 };
let client: QueryClient;

function renderEmployer(state: "loading" | "empty" | "error" | "overview") {
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
    const path = String(input).split("?")[0];
    if (path === "/api/employer/account") {
      if (state === "loading") return new Promise<Response>(() => undefined);
      return new Response(JSON.stringify(state === "error" ? { error: "Employer data unavailable" } : { account: state === "empty" ? null : account }), { status: state === "error" ? 500 : 200, headers: { "content-type": "application/json" } });
    }
    if (path === "/api/employer/opportunities") return Response.json({ opportunities: [] });
    if (path === "/api/employer/spend-history") return Response.json({ spend: [] });
    // EMPLOYER-signup-company: the open-account form's directory picker asks for suggestions.
    if (path === "/api/companies/search") return Response.json({ companies: [] });
    throw new Error(`Unexpected request: ${path}`);
  }));
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}><GoalEmployer /></QueryClientProvider>);
}

beforeEach(() => {
  auth.isLoaded = true;
  auth.isSignedIn = true;
  signOut.mockReset().mockResolvedValue(undefined);
  clearPrivate.mockReset().mockResolvedValue(undefined);
});
afterEach(() => { cleanup(); client.clear(); vi.unstubAllGlobals(); });

describe("employer account menu (#1798)", () => {
  it.each(["loading", "empty", "error", "overview"] as const)("keeps Sign out reachable with %s account data", async state => {
    renderEmployer(state);
    // EMPLOYER-signup-company: the open-account field is the directory picker, labelled "Company".
    if (state === "empty") await screen.findByLabelText("Company");
    if (state === "error") await screen.findByRole("alert");
    if (state === "overview") await screen.findByRole("link", { name: "Overview" });
    const trigger = screen.getByRole("button", { name: "Account menu" });
    fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false });
    expect(await screen.findByRole("menuitem", { name: "Sign out" })).toBeTruthy();
    expect(screen.getByRole("menuitem", { name: "Settings" })).toBeTruthy();
  });

  it("returns focus on Escape and clears private data before ending the session", async () => {
    renderEmployer("overview");
    const trigger = screen.getByRole("button", { name: "Account menu" });
    trigger.focus();
    fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false });
    const signOutItem = await screen.findByRole("menuitem", { name: "Sign out" });
    // ASK-assertion-method (31 Dec 2026): the harness focused the trigger, so "focus is back on the trigger" after
    // Escape would pass even if the menu never took focus. The menu taking focus is the precondition.
    await waitFor(() => expect(document.activeElement).not.toBe(trigger));
    fireEvent.keyDown(signOutItem, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("menuitem", { name: "Sign out" })).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(trigger));
    expect(signOut).not.toHaveBeenCalled();
    fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false });
    fireEvent.click(await screen.findByRole("menuitem", { name: "Sign out" }));
    await waitFor(() => expect(signOut).toHaveBeenCalledTimes(1));
    expect(clearPrivate).toHaveBeenCalledTimes(1);
    expect(clearPrivate.mock.invocationCallOrder[0]).toBeLessThan(signOut.mock.invocationCallOrder[0]);
  });

  it.each([
    { isLoaded: true, isSignedIn: false },
    { isLoaded: false, isSignedIn: false },
    { isLoaded: false, isSignedIn: true },
  ])("does not expose account controls for $isLoaded/$isSignedIn auth", state => {
    Object.assign(auth, state);
    renderEmployer("empty");
    expect(screen.queryByRole("button", { name: "Account menu" })).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });
});
