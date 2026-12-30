// @vitest-environment jsdom
import React from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { onlineManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ReferrerSetup from "./ReferrerSetup";

const { authState, go } = vi.hoisted(() => ({ authState: { isSignedIn: true, userId: "11", getToken: vi.fn().mockResolvedValue("test-token") }, go: vi.fn() }));

vi.mock("@/_core/auth", () => ({ useAuth: () => authState, SignInButton: ({ children, className }: { children?: React.ReactNode; className?: string }) => <button type="button" className={className}>{children ?? "Sign in"}</button> }));
vi.mock("wouter", () => ({
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
  useLocation: () => ["/referrer-setup", go],
}));

const originalOnlineDescriptor = Object.getOwnPropertyDescriptor(window.navigator, "onLine");
beforeEach(() => { onlineManager.setOnline(true); authState.isSignedIn = true; go.mockReset(); });
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  if (originalOnlineDescriptor) Object.defineProperty(window.navigator, "onLine", originalOnlineDescriptor);
  else Reflect.deleteProperty(window.navigator, "onLine");
  window.dispatchEvent(new Event("online"));
  onlineManager.setOnline(true);
});

const ok = (json: unknown) => ({ ok: true, status: 200, json: async () => json });
const fail = (status: number, json: unknown) => ({ ok: false, status, json: async () => json });
const renderSetup = (client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })) => render(<QueryClientProvider client={client}><ReferrerSetup /></QueryClientProvider>);
const PREFS = { preferAreas: [], preferLevels: [], referralCapacity: 3, referrerVisibility: "anon", notifyNewAsk: true, notifyDigest: false, paused: false };

function stubSetup(preferences: Record<string, unknown> = PREFS) {
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    if (String(url).endsWith("/access")) return ok({ verifiedCompanyAccess: true, workEmailDomain: "wipro.com", companyName: "Wipro", companyInitials: "W" });
    if (String(url).endsWith("/referrer-preferences")) return ok({ preferences });
    if (String(url).includes("/api/company-referrals/inbox")) return ok({ requests: [] });
    return ok({});
  }));
}

describe("ReferrerSetup", () => {
  it.each([false, true])("D-492: opens saved preferences on the summary with paused=%s", async paused => {
    stubSetup({ ...PREFS, preferAreas: ["Design", "Product"], preferLevels: ["Mid-level", "Senior"], referralCapacity: 8, notifyNewAsk: false, paused });
    renderSetup();
    expect(await screen.findByText("Verified at Wipro")).toBeTruthy();
    expect(screen.queryByText("Which roles can you judge?")).toBeNull();
    expect(screen.getByText(paused ? "Your setup is saved. New referral requests are paused." : "You’re ready to review referral requests.")).toBeTruthy();
    expect(screen.getByText(/Design, Product/).textContent).toBe("Design, Product · Mid-level, Senior · 8 per month");
    expect(screen.getByText("New referral-request emails are off.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Edit" })).toBeTruthy();
    expect(screen.getByRole("link", { name: /Go to referrer home/ }).getAttribute("href")).toBe("/referrer-home");
    expect(vi.mocked(fetch).mock.calls.some(([, init]) => init?.method === "PUT")).toBe(false);
  });

  it.each([{ preferAreas: [] }, { preferAreas: ["Retired area"] }])("D-492: starts the wizard without a saved area despite capacity 8 ($preferAreas)", async ({ preferAreas }) => {
    stubSetup({ ...PREFS, preferAreas, preferLevels: ["Senior"], referralCapacity: 8 });
    renderSetup();
    expect(await screen.findByText("Which roles can you judge?")).toBeTruthy();
    expect(screen.queryByText("Saved")).toBeNull();
    expect(screen.getByRole("button", { name: /Continue/ }).getAttribute("aria-disabled")).toBe("true");
  });

  it("gates setup behind verification without inventing state", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ok({ verifiedCompanyAccess: false, workEmailDomain: null })));
    renderSetup();
    expect(await screen.findByText("Verify first.")).toBeTruthy();
    expect(screen.queryByText("Which roles can you judge?")).toBeNull();
    expect(screen.getByRole("link", { name: /Verify work email/ }).getAttribute("href")).toBe("/verify");
  });

  it("seeds the steps from saved preferences and names the verified company", async () => {
    stubSetup({ ...PREFS, preferAreas: ["Design"], preferLevels: ["Mid-level", "Senior"] });
    renderSetup();
    expect(await screen.findByText("Verified at Wipro")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    expect(screen.getByRole("button", { name: "Design" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("button", { name: "Senior" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("button", { name: "Engineering" }).getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(screen.getByRole("button", { name: /Continue/ }));
    expect(screen.getByText("How many referral requests can you review each month?")).toBeTruthy();
    expect(screen.getByRole("button", { name: /Back/ })).toBeTruthy();
  });

  it("walks areas to ready and persists real preferences", async () => {
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (String(url).endsWith("/access")) return ok({ verifiedCompanyAccess: true, workEmailDomain: "wipro.com", companyName: "Wipro", companyInitials: "W" });
      if (String(url).endsWith("/referrer-preferences") && init?.method === "PUT") {
        const body = JSON.parse(String(init.body));
        expect(body).toMatchObject({ referralCapacity: 5, notifyNewAsk: false });
        expect(body).not.toHaveProperty("referrerVisibility");
        expect(body.preferAreas).toEqual(["Design", "Product"]);
        expect(body.preferLevels).toEqual(["Mid-level", "Senior"]);
        return ok({ preferences: body });
      }
      if (String(url).endsWith("/referrer-preferences")) return ok({ preferences: PREFS });
      return ok({});
    });
    vi.stubGlobal("fetch", fetchMock);
    renderSetup();
    expect(await screen.findByText("Which roles can you judge?")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Design" }));
    fireEvent.click(screen.getByRole("button", { name: "Product" }));
    fireEvent.click(screen.getByRole("button", { name: "Mid-level" }));
    fireEvent.click(screen.getByRole("button", { name: "Senior" }));
    fireEvent.click(screen.getByRole("button", { name: /Continue/ }));
    expect(screen.getByText(/minutes of review time/).textContent).toBe("About 15 minutes of review time");
    fireEvent.change(screen.getByRole("slider", { name: "Monthly referral capacity" }), { target: { value: "5" } });
    expect(screen.getByText(/minutes of review time/).textContent).toBe("About 25 minutes of review time");
    fireEvent.click(screen.getByRole("button", { name: /Continue/ }));
    fireEvent.click(screen.getByRole("button", { name: /Email when a new referral request arrives/ }));
    fireEvent.click(screen.getByRole("button", { name: /Finish/ }));
    expect(await screen.findByText("You’re ready to review referral requests.")).toBeTruthy();
    expect(screen.getByRole("link", { name: /Go to referrer home/ }).getAttribute("href")).toBe("/referrer-home");
    // No handle yet: the profile opens on the handle field instead of a dead /p/ link.
    expect(screen.getByRole("link", { name: "Share my profile" }).getAttribute("href")).toBe("/profile?focus=handle");
    expect(fetchMock).toHaveBeenCalledWith("/api/referrer-preferences", expect.objectContaining({ method: "PUT" }));
  });

  it("does not claim setup is ready for new referrals when paused", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      if (String(url).endsWith("/access")) return ok({ verifiedCompanyAccess: true, workEmailDomain: "wipro.com", companyName: "Wipro", companyInitials: "W" });
      if (init?.method === "PUT") return ok({ preferences: { ...PREFS, ...JSON.parse(String(init.body)), paused: true } });
      return ok({ preferences: { ...PREFS, preferAreas: ["Design"], paused: true } });
    }));
    renderSetup();
    fireEvent.click(await screen.findByRole("button", { name: "Edit" }));
    expect(await screen.findByText("Which roles can you judge?")).toBeTruthy();
    for (let i = 0; i < 2; i += 1) fireEvent.click(screen.getByRole("button", { name: /Continue/ }));
    fireEvent.click(screen.getByRole("button", { name: /Finish/ }));
    expect(await screen.findByText("Your setup is saved. New referral requests are paused.")).toBeTruthy();
    expect(screen.queryByText("You’re ready to review referral requests.")).toBeNull();
  });

  it("shares the real public profile handle on the ready step", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      if (String(url).endsWith("/access")) return ok({ verifiedCompanyAccess: true, workEmailDomain: "wipro.com", companyName: "Wipro", companyInitials: "W" });
      if (String(url).endsWith("/profile/me")) return ok({ profile: { handle: "meera-iyer" } });
      if (init?.method === "PUT") return ok({ preferences: { ...PREFS, ...JSON.parse(String(init.body)) } });
      return ok({ preferences: { ...PREFS, preferAreas: ["Design"] } });
    }));
    renderSetup();
    fireEvent.click(await screen.findByRole("button", { name: "Edit" }));
    expect(await screen.findByText("Which roles can you judge?")).toBeTruthy();
    for (let i = 0; i < 2; i += 1) fireEvent.click(screen.getByRole("button", { name: /Continue/ }));
    fireEvent.click(screen.getByRole("button", { name: /Finish/ }));
    expect((await screen.findByRole("link", { name: "Share my profile" })).getAttribute("href")).toBe("/p/meera-iyer");
  });

  it("keeps the steps and shows the server's reason when saving fails", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      if (String(url).endsWith("/access")) return ok({ verifiedCompanyAccess: true, workEmailDomain: "wipro.com", companyName: "Wipro", companyInitials: "W" });
      if (init?.method === "PUT") return fail(400, { error: "Capacity is 1 to 15 asks" });
      return ok({ preferences: { ...PREFS, preferAreas: ["Design"] } });
    }));
    renderSetup();
    fireEvent.click(await screen.findByRole("button", { name: "Edit" }));
    expect(await screen.findByText("Which roles can you judge?")).toBeTruthy();
    for (let i = 0; i < 2; i += 1) fireEvent.click(screen.getByRole("button", { name: /Continue/ }));
    fireEvent.click(screen.getByRole("button", { name: /Finish/ }));
    expect(await screen.findByText("Capacity is 1 to 15 asks")).toBeTruthy();
    expect(screen.getByText("When should we notify you?")).toBeTruthy();
  });

  it("preserves edited saved values across refetch, offline protection, save retry and cache invalidation", async () => {
    let preferences = { ...PREFS, preferAreas: ["Design"], preferLevels: ["Senior"], referralCapacity: 8, notifyNewAsk: false };
    let failing = true;
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (String(url).endsWith("/access")) return ok({ verifiedCompanyAccess: true, workEmailDomain: "wipro.com", companyName: "Wipro", companyInitials: "W" });
      if (String(url).endsWith("/referrer-preferences") && init?.method === "PUT") {
        if (failing) return fail(503, { error: "Preferences could not be saved. Try again." });
        preferences = { ...preferences, ...JSON.parse(String(init.body)) };
        return ok({ preferences });
      }
      if (String(url).endsWith("/referrer-preferences")) return ok({ preferences });
      return ok({});
    });
    vi.stubGlobal("fetch", fetchMock);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    const invalidate = vi.spyOn(client, "invalidateQueries");
    renderSetup(client);
    fireEvent.click(await screen.findByRole("button", { name: "Edit" }));
    fireEvent.click(screen.getByRole("button", { name: "Product" }));
    fireEvent.click(screen.getByRole("button", { name: /Continue/ }));
    expect(screen.getByRole("slider").getAttribute("value")).toBe("8");
    fireEvent.change(screen.getByRole("slider"), { target: { value: "5" } });
    await act(async () => { await client.invalidateQueries({ queryKey: ["referrer-setup"] }); });
    expect(screen.getByRole("slider").getAttribute("value")).toBe("5");
    fireEvent.click(screen.getByRole("button", { name: /Continue/ }));
    expect(screen.getByRole("button", { name: /Email when a new referral request arrives/ }).getAttribute("aria-pressed")).toBe("false");
    act(() => {
      Object.defineProperty(window.navigator, "onLine", { configurable: true, value: false });
      window.dispatchEvent(new Event("offline"));
    });
    expect(screen.getByRole("button", { name: /Finish/ }).getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: /Finish/ }));
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === "PUT")).toBe(false);
    act(() => {
      Object.defineProperty(window.navigator, "onLine", { configurable: true, value: true });
      window.dispatchEvent(new Event("online"));
    });
    fireEvent.click(screen.getByRole("button", { name: /Finish/ }));
    expect(await screen.findByRole("alert")).toHaveProperty("textContent", "Preferences could not be saved. Try again.");
    expect(screen.getByText("When should we notify you?")).toBeTruthy();
    failing = false;
    fireEvent.click(screen.getByRole("button", { name: /Finish/ }));
    expect(await screen.findByText("You’re ready to review referral requests.")).toBeTruthy();
    expect(screen.getByText(/Design, Product/).textContent).toBe("Design, Product · Senior · 5 per month");
    expect(screen.getByText("New referral-request emails are off.")).toBeTruthy();
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["referrer-home"] });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["referrer-setup"] });
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    expect(screen.getByRole("button", { name: "Design" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("button", { name: "Product" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("button", { name: "Senior" }).getAttribute("aria-pressed")).toBe("true");
  });

  it("requires at least one area before continuing", async () => {
    stubSetup();
    renderSetup();
    expect(await screen.findByText("Which roles can you judge?")).toBeTruthy();
    expect(screen.getByRole("button", { name: /Continue/ }).getAttribute("aria-disabled")).toBe("true");
  });

  it("shows a retryable error, not the verify gate, when settings cannot load", async () => {
    let failing = true;
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (String(url).endsWith("/access")) return ok({ verifiedCompanyAccess: true, workEmailDomain: "wipro.com", companyName: "Wipro", companyInitials: "W" });
      if (failing) throw new TypeError("Failed to fetch");
      return ok({ preferences: PREFS });
    }));
    renderSetup();
    expect(await screen.findByText("We could not load your setup.")).toBeTruthy();
    expect(screen.queryByText("Verify first.")).toBeNull();
    failing = false;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(screen.getByText("Which roles can you judge?")).toBeTruthy());
  });

  it("asks signed-out visitors to sign in; only the public passkey availability probe runs", () => {
    authState.isSignedIn = false;
    const fetchMock = vi.fn(async (..._args: unknown[]) => ({ ok: true, status: 200, json: async () => ({ enabled: false }) }));
    vi.stubGlobal("fetch", fetchMock);
    renderSetup();
    expect(screen.getByRole("link", { name: "Sign in with work email" }).getAttribute("href")).toBe("/refer?returnTo=%2Freferrer-setup");
    expect(fetchMock.mock.calls.map(call => String(call[0]))).toEqual(["/api/auth/passkey/referrer/availability"]);
  });

  it("gives every role and level chip a 44px phone target", async () => {
    stubSetup();
    renderSetup();
    expect(await screen.findByText("Which roles can you judge?")).toBeTruthy();
    const chips = screen.getAllByRole("button").filter(button => button.hasAttribute("aria-pressed"));
    expect(chips).toHaveLength(14);
    for (const chip of chips) {
      expect(chip.className, chip.textContent ?? "").toContain("max-gdesk:min-h-11");
      expect(chip.className, chip.textContent ?? "").toContain("min-h-9");
    }
  });

  it("gives the wizard's capacity slider a 44px phone box (D-1364)", async () => {
    stubSetup({ ...PREFS, preferAreas: ["Design"] });
    renderSetup();
    expect(await screen.findByText("Verified at Wipro")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    fireEvent.click(screen.getByRole("button", { name: /Continue/ }));
    expect(screen.getByText("How many referral requests can you review each month?")).toBeTruthy();
    expect(screen.getByRole("slider", { name: "Monthly referral capacity" }).className).toContain("max-gdesk:h-11");
  });
});
