// @vitest-environment jsdom
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import ReferrerImpact from "./ReferrerImpact";
// Warm the real chunk; assertions still exercise the lazy route entrypoint.
import "./goal/referrer/GoalReferrerImpact";
import { referDoorHref } from "@/lib/referrerSignIn";

const authState = vi.hoisted(() => ({ isSignedIn: false }));
vi.mock("@/_core/auth", () => ({
  useAuth: () => ({ isLoaded: true, isSignedIn: authState.isSignedIn, userId: "12", getToken: vi.fn().mockResolvedValue("test-token") }),
  SignInButton: ({ children }: { children: React.ReactNode }) => children,
}));
vi.mock("@/components/AccountMenu", () => ({ AccountMenu: () => <div>Account</div> }));

const renderImpact = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><ReferrerImpact /></QueryClientProvider>);

function stubFetch(handler: (url: string) => { ok: boolean; status?: number; json: () => Promise<unknown> }) {
  vi.stubGlobal("fetch", vi.fn(async (input: string) => handler(String(input))));
}

/** Read one stat by its label. A bare getByText("3") passes on any stat, so it cannot prove a number is in the right slot. */
function statValue(label: string): string | undefined {
  const node = Array.from(screen.getByLabelText("Your private impact").children).find(stat => stat.textContent?.endsWith(label));
  return node?.querySelector("strong")?.textContent;
}

beforeEach(() => { authState.isSignedIn = false; });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("ReferrerImpact dashboard", () => {
  it("asks unauthenticated visitors to sign in with their work email before showing any impact", async () => {
    renderImpact();
    expect(await screen.findByText("Sign in with your work email to see your referral impact.")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Sign in with work email" }).getAttribute("href")).toBe(referDoorHref("/referrer/impact"));
    expect(document.querySelector('[data-skipwait-screen="referrer-impact-sign-in"]')).toBeTruthy();
    // The released sign-in door uses a direct goal link, not nested buttons.
    expect(document.querySelector("button button")).toBeNull();
  });

  it("routes signed-in members without a verified work email to the work-email setup", async () => {
    authState.isSignedIn = true;
    stubFetch(url => url.endsWith("/api/company-referrals/access") ? { ok: true, json: async () => ({ verifiedCompanyAccess: false, workEmailDomain: null }) } : { ok: true, json: async () => ({}) });
    renderImpact();
    expect(await screen.findByText("Verify your work email.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Set up as a referrer/ })).toBeNull();
    const addWorkEmail = screen.getByRole("link", { name: "Add work email" });
    expect(addWorkEmail.getAttribute("href")).toBe("/verify?returnTo=%2Freferrer%2Fimpact");
    expect(addWorkEmail.getAttribute("href")).not.toContain("/sign-in");
    expect(screen.queryByText(/Accepted referrals/)).toBeNull();
  });

  it("greets verified referrers with a friendly empty state before their first acceptance", async () => {
    authState.isSignedIn = true;
    stubFetch(url => {
      if (url.endsWith("/api/company-referrals/access")) return { ok: true, json: async () => ({ verifiedCompanyAccess: true, workEmailDomain: "acme.com" }) };
      if (url.endsWith("/api/referrer/impact-summary")) return { ok: true, json: async () => ({ acceptedReferrals: 0, introductions: 0, activeConversations: 0, outcomesShared: 0, pendingRequests: 0, declinedRequests: 0, unreadMessages: 0, creditsRemaining: 3, recentAccepted: [] }) };
      return { ok: true, json: async () => ({}) };
    });
    renderImpact();
    // Goal impact keeps honest zeros from the real summary, never invented numbers.
    expect(await screen.findByText("No invented scoreboards.")).toBeTruthy();
    expect(screen.getByText("YOUR IMPACT STARTS AT ZERO")).toBeTruthy();
    const stats = screen.getByLabelText("Your private impact");
    expect(Array.from(stats.querySelectorAll("strong")).map(node => node.textContent)).toEqual(["0", "0", "0"]);
    // Read the existing goal stat labels in their displayed order.
    expect(Array.from(stats.children).map(node => node.querySelector("span")?.textContent)).toEqual(["introductions", "active conversations", "outcomes shared"]);
    expect(screen.queryByRole("region", { name: "Recent referrals" })).toBeNull();
    // A verified referrer is already set up: no setup button in the workspace header.
    expect(screen.queryByRole("button", { name: /Set up as a referrer/ })).toBeNull();
    expect(screen.getByRole("link", { name: "See how a request looks" }).getAttribute("href")).toBe("/queue");
  });

  it("renders the real stat numbers and recent accepted referrals once data exists", async () => {
    authState.isSignedIn = true;
    const twoDaysAgo = new Date(Date.now() - 2 * 86_400_000).toISOString();
    stubFetch(url => {
      if (url.endsWith("/api/company-referrals/access")) return { ok: true, json: async () => ({ verifiedCompanyAccess: true, workEmailDomain: "acme.com" }) };
      if (url.endsWith("/api/referrer/impact-summary")) return { ok: true, json: async () => ({ acceptedReferrals: 4, introductions: 2, activeConversations: 1, outcomesShared: 3, pendingRequests: 5, declinedRequests: 1, unreadMessages: 6, creditsRemaining: 3, recentAccepted: [{ id: 9, companyDomain: "acme.com", acceptedAt: twoDaysAgo }] }) };
      return { ok: true, json: async () => ({}) };
    });
    renderImpact();
    expect(await screen.findByRole("region", { name: "Recent referrals" })).toBeTruthy();
    // Read each history-derived metric by its label, not whichever number renders first.
    expect(statValue("introductions")).toBe("2");
    expect(statValue("active conversations")).toBe("1");
    expect(statValue("outcomes shared")).toBe("3");
    expect(statValue("referrals accepted")).toBe("4");
    expect(statValue("pending decisions")).toBe("5");
    expect(statValue("unread messages")).toBe("6");
    // D-055: recognition only. The server still sends creditsRemaining; a referrer is never shown a credit balance.
    expect(screen.queryByText(/credits remaining/i)).toBeNull();
    expect(screen.getByText(/skipwait.me never pays referrers\./)).toBeTruthy();
    expect(screen.getByText("acme.com")).toBeTruthy();
    expect(screen.getByText("Accepted 2 days ago")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Open my inbox" }).getAttribute("href")).toBe("/inbox");
    expect(screen.getByRole("link", { name: "Share skipwait.me" }).getAttribute("href")).toBe("/share");
  });

  it("shows a verified referrer's waiting request count and the queue next step when no referral is accepted yet (D-1903)", async () => {
    authState.isSignedIn = true;
    stubFetch(url => {
      if (url.endsWith("/api/company-referrals/access")) return { ok: true, json: async () => ({ verifiedCompanyAccess: true, workEmailDomain: "skipwait.me", companyName: "skipwait.me", companyInitials: "SW" }) };
      if (url.endsWith("/api/referrer/impact-summary")) return { ok: true, json: async () => ({ acceptedReferrals: 0, pendingRequests: 1, declinedRequests: 0, unreadMessages: 0, creditsRemaining: 3, recentAccepted: [] }) };
      return { ok: true, json: async () => ({}) };
    });
    renderImpact();
    expect(await screen.findByText("Your private impact at a glance.")).toBeTruthy();
    expect(screen.queryByText("No invented scoreboards.")).toBeNull();
    expect(screen.queryByText("Verify your work email.")).toBeNull();
    expect(statValue("referrals accepted")).toBe("0");
    expect(statValue("pending decisions")).toBe("1");
    expect(statValue("unread messages")).toBe("0");
    // Older payloads still normalize missing metrics to honest zeros, never undefined.
    expect(statValue("introductions")).toBe("0");
    expect(screen.getByRole("link", { name: "Review your referral requests" }).getAttribute("href")).toBe("/queue");
    expect(screen.getByText(/never pays referrers/)).toBeTruthy();
    expect(screen.queryByText(/credits remaining/i)).toBeNull();
  });

  it("shows unread messages and the inbox next step when no referral is accepted yet (D-1903)", async () => {
    authState.isSignedIn = true;
    stubFetch(url => {
      if (url.endsWith("/api/company-referrals/access")) return { ok: true, json: async () => ({ verifiedCompanyAccess: true, workEmailDomain: "acme.com" }) };
      if (url.endsWith("/api/referrer/impact-summary")) return { ok: true, json: async () => ({ acceptedReferrals: 0, introductions: 0, activeConversations: 0, outcomesShared: 0, pendingRequests: 0, declinedRequests: 0, unreadMessages: 2, creditsRemaining: 3, recentAccepted: [] }) };
      return { ok: true, json: async () => ({}) };
    });
    renderImpact();
    expect(await screen.findByText("Your private impact at a glance.")).toBeTruthy();
    expect(screen.queryByText("No invented scoreboards.")).toBeNull();
    expect(statValue("referrals accepted")).toBe("0");
    expect(statValue("pending decisions")).toBe("0");
    expect(statValue("unread messages")).toBe("2");
    expect(screen.getByRole("link", { name: "Open my inbox" }).getAttribute("href")).toBe("/inbox");
    expect(screen.queryByRole("link", { name: "See how a request looks" })).toBeNull();
  });

  it("shows a retryable error, never the work-email setup, when the verification check fails", async () => {
    authState.isSignedIn = true;
    let accessFails = true;
    stubFetch(url => {
      if (url.endsWith("/api/company-referrals/access")) return accessFails ? { ok: false, status: 500, json: async () => ({ error: "We could not check your company-email access" }) } : { ok: true, json: async () => ({ verifiedCompanyAccess: true, workEmailDomain: "acme.com" }) };
      if (url.endsWith("/api/referrer/impact-summary")) return { ok: true, json: async () => ({ acceptedReferrals: 0, pendingRequests: 0, declinedRequests: 0, unreadMessages: 0, creditsRemaining: 3, recentAccepted: [] }) };
      return { ok: true, json: async () => ({}) };
    });
    renderImpact();
    expect(await screen.findByText("We could not check your verification.", undefined, { timeout: 4000 })).toBeTruthy();
    expect(document.querySelector('[data-skipwait-screen="referrer-impact-access-error"] [role="alert"]')?.textContent).toContain("We could not check your company-email access");
    expect(screen.queryByText("Verify your work email.")).toBeNull();
    accessFails = false;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("No invented scoreboards.")).toBeTruthy();
  });

  it("offers a Try again card when the impact summary fails to load", async () => {
    authState.isSignedIn = true;
    stubFetch(url => {
      if (url.endsWith("/api/company-referrals/access")) return { ok: true, json: async () => ({ verifiedCompanyAccess: true, workEmailDomain: "acme.com" }) };
      return { ok: false, status: 500, json: async () => ({ error: "We could not load your referral impact" }) };
    });
    const { container } = renderImpact();
    await waitFor(() => expect(document.querySelector('[data-skipwait-screen="referrer-impact-error"]')).toBeTruthy());
    expect(container.querySelector('[role="alert"]')).toBeTruthy();
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
  });
});
