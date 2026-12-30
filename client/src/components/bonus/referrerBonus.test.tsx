// @vitest-environment jsdom
// REFERRER-why-bonus: the signed-in referrer's employer-bonus fact and private tracker.
// Written before the components: red first with the module missing.
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { REFERRAL_BONUS_HONESTY } from "@shared/moneyCopy";
import { ReferrerBonusSetup, ReferrerBonusTracker } from "./referrerBonus";

const flags = vi.hoisted(() => ({ bonusPages: true }));
vi.mock("@/lib/flags", () => ({ get BONUS_PAGES() { return flags.bonusPages; } }));
const auth = vi.hoisted(() => ({ isSignedIn: true, userId: "u-1", getToken: vi.fn().mockResolvedValue("test-token") }));
vi.mock("@/_core/auth", () => ({ useAuth: () => auth }));

const SOURCE = "https://www.wipro.com/careers/referrals";
const freshBonus = {
  amountMinor: 5_000_000,
  currency: "INR",
  upTo: false,
  scopeNote: "Engineering roles",
  sourceUrl: SOURCE,
  sourceHost: "www.wipro.com",
  checkedAt: new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString(),
};
const staleBonus = { ...freshBonus, checkedAt: new Date(Date.now() - 400 * 24 * 60 * 60 * 1000).toISOString() };
const response = (payload: unknown, status = 200) => ({ ok: status >= 200 && status < 300, status, json: async () => payload });

function stubTracker(payload: unknown = { tracker: { referred: 4, interview: 3, hired: 1 }, bonus: freshBonus }) {
  const fetchMock = vi.fn(async () => response(payload));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function mount(ui: React.ReactElement) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

const originalOnlineDescriptor = Object.getOwnPropertyDescriptor(window.navigator, "onLine");
beforeEach(() => { flags.bonusPages = true; auth.isSignedIn = true; });
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  if (originalOnlineDescriptor) Object.defineProperty(window.navigator, "onLine", originalOnlineDescriptor);
  else Reflect.deleteProperty(window.navigator, "onLine");
  window.dispatchEvent(new Event("online"));
});

describe("ReferrerBonusTracker (REFERRER-why-bonus)", () => {
  it("renders and fetches nothing while BONUS_PAGES is off", () => {
    flags.bonusPages = false;
    const fetchMock = stubTracker();
    const { container } = mount(<ReferrerBonusTracker companyName="Wipro" />);
    expect(container.innerHTML).toBe("");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("shows the referrer's own four counts and their employer's published bonus fact", async () => {
    const fetchMock = stubTracker();
    mount(<ReferrerBonusTracker companyName="Wipro" />);
    expect(await screen.findByRole("heading", { name: "Your referral tracker" })).toBeTruthy();
    expect(screen.getByText("Only you can see your tracker. Never ranked, never public.")).toBeTruthy();
    expect(await screen.findByText("4")).toBeTruthy();
    expect(screen.getByText("3")).toBeTruthy();
    expect(screen.getByText("Referred")).toBeTruthy();
    expect(screen.getByText("Interview")).toBeTruthy();
    expect(screen.getByText("Hired")).toBeTruthy();
    expect(screen.getByText("Bonus due")).toBeTruthy();
    expect(screen.getByText("Bonus due").parentElement?.querySelector("dd")?.textContent).toBe("₹50,000");
    expect(screen.getByText(/Wipro's own referral programme:/).textContent).toContain("₹50,000");
    expect(screen.getByText(REFERRAL_BONUS_HONESTY)).toBeTruthy();
    expect(screen.getByRole("link", { name: "www.wipro.com" }).getAttribute("href")).toBe(SOURCE);
    expect(screen.getByRole("link", { name: "www.wipro.com" }).classList.contains("g-hit")).toBe(true);
    expect(fetchMock).toHaveBeenCalledWith("/api/referrer/bonus-tracker", expect.objectContaining({ credentials: "include", headers: expect.objectContaining({ Authorization: "Bearer test-token" }) }));
  });

  it("shows None yet for Bonus due when no referral was hired, while keeping the employer fact", async () => {
    stubTracker({ tracker: { referred: 1, interview: 0, hired: 0 }, bonus: freshBonus });
    mount(<ReferrerBonusTracker companyName="Wipro" />);
    expect(await screen.findByText("None yet")).toBeTruthy();
    expect(screen.getByText(/Wipro's own referral programme:/)).toBeTruthy();
  });

  it("tells the referrer to ask their employer, never SkipWait, when no fresh employer figure exists", async () => {
    stubTracker({ tracker: { referred: 2, interview: 1, hired: 1 }, bonus: null });
    mount(<ReferrerBonusTracker companyName="Wipro" />);
    expect(await screen.findByText("Ask your employer")).toBeTruthy();
    expect(screen.getByText(REFERRAL_BONUS_HONESTY)).toBeTruthy();
    expect(screen.queryByText(/own referral programme:/)).toBeNull();
  });

  it("shows an honest error state with a working Try again", async () => {
    let calls = 0;
    vi.stubGlobal("fetch", vi.fn(async () => {
      calls += 1;
      return calls === 1 ? response({ error: "down" }, 503) : response({ tracker: { referred: 2, interview: 1, hired: 1 }, bonus: null });
    }));
    mount(<ReferrerBonusTracker companyName="Wipro" />);
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toContain("We could not load your referral progress");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(screen.getByText("2")).toBeTruthy());
  });

  it("shows an offline state without inventing numbers", async () => {
    stubTracker();
    Object.defineProperty(window.navigator, "onLine", { configurable: true, value: false });
    window.dispatchEvent(new Event("offline"));
    mount(<ReferrerBonusTracker companyName="Wipro" />);
    expect(await screen.findByText(/You’re offline\. Reconnect to load your referral progress\./)).toBeTruthy();
  });
});

describe("ReferrerBonusSetup (REFERRER-why-bonus)", () => {
  it("shows the employer's own fact on verified referrer setup, with no call to action", async () => {
    stubTracker();
    mount(<ReferrerBonusSetup companyName="Wipro" verified />);
    expect(await screen.findByText(/Wipro's own referral programme:/)).toBeTruthy();
    expect(screen.getByText(REFERRAL_BONUS_HONESTY)).toBeTruthy();
    expect(screen.getByRole("link", { name: "www.wipro.com" }).classList.contains("g-hit")).toBe(true);
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.queryByText("Bonus due")).toBeNull();
  });

  it("renders nothing and makes no request for an unverified or missing account", () => {
    const fetchMock = stubTracker();
    const { container } = mount(<ReferrerBonusSetup companyName="Wipro" verified={false} />);
    expect(container.innerHTML).toBe("");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("renders nothing when the employer has no published fresh figure", async () => {
    stubTracker({ tracker: { referred: 0, interview: 0, hired: 0 }, bonus: null });
    const { container } = mount(<ReferrerBonusSetup companyName="Wipro" verified />);
    await waitFor(() => expect(vi.mocked(fetch)).toHaveBeenCalled());
    expect(container.innerHTML).toBe("");
  });
});

describe("bonusDueOf", () => {
  it("is none before any hire, the employer's own published figure after a hire, and a prompt to ask the employer without one", async () => {
    const { bonusDueOf } = await import("./referrerBonus");
    expect(bonusDueOf({ hired: 0 }, freshBonus)).toEqual({ kind: "none" });
    expect(bonusDueOf({ hired: 1 }, freshBonus)).toEqual({ kind: "published", bonus: freshBonus });
    expect(bonusDueOf({ hired: 1 }, null)).toEqual({ kind: "ask" });
    expect(bonusDueOf({ hired: 1 }, staleBonus)).toEqual({ kind: "ask" });
  });
});
