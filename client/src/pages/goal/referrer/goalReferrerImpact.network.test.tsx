// @vitest-environment jsdom
// REFER-inbox-impact-net (red first): /referrer/impact names a dropped connection on the summary read in plain words,
// never the browser's raw "Failed to fetch" / "Load failed", and a server refusal keeps its own message.
import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Page from "./GoalReferrerImpact";

const { summary } = vi.hoisted(() => ({ summary: { answer: (): Promise<unknown> => Promise.reject(new TypeError("Failed to fetch")) } }));
vi.mock("@/hooks/useReferrerAccess", () => ({
  referrerAccessKey: (userId: string | null) => ["referrer-access", userId],
  useReferrerAccess: () => ({ status: "verified", access: { verified: true, domain: "acme.com", companyName: "Acme", companyInitials: "AC" } }),
}));
vi.mock("@/_core/auth", () => ({
  useAuth: () => ({ isLoaded: true, isSignedIn: true, userId: "12", getToken: vi.fn().mockResolvedValue("t") }),
  useUser: () => ({ user: null }),
  SignInButton: ({ children }: { children?: React.ReactNode }) => <button type="button">{children}</button>,
}));
vi.mock("wouter", () => ({
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
  useLocation: () => ["/referrer/impact", vi.fn()],
  useSearch: () => "",
  Redirect: () => null,
}));
vi.mock("@/components/AccountMenu", () => ({ AccountMenu: () => <div>Account</div> }));
vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }));

const OFFLINE = "You are currently offline. Check your connection and try again.";
const NETWORK = "Unable to reach the server. Please check your connection and try again.";
const setOnline = (value: boolean) => Object.defineProperty(window.navigator, "onLine", { configurable: true, get: () => value });
const json = (body: unknown, status = 200) => ({ ok: status >= 200 && status < 300, status, json: async () => body }) as unknown as Response;
const SUMMARY = { acceptedReferrals: 2, introductions: 1, activeConversations: 1, outcomesShared: 0, pendingRequests: 0, declinedRequests: 0, unreadMessages: 0, recentAccepted: [] };

function renderPage() {
  return render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><Page /></QueryClientProvider>);
}

beforeEach(() => {
  setOnline(true);
  summary.answer = () => Promise.reject(new TypeError("Failed to fetch"));
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes("/api/referrer/impact-summary")) return summary.answer();
    if (url.includes("/api/notifications")) return json({ notifications: [] });
    return json({}, 404);
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); setOnline(true); });

describe("goal /referrer/impact on a dropped connection", () => {
  it("names a dropped connection in plain words, never the browser's raw text", async () => {
    renderPage();
    expect(await screen.findByText("We could not load your referral impact.")).toBeTruthy();
    expect(screen.getByText(NETWORK)).toBeTruthy();
    expect(screen.queryByText(/Failed to fetch/)).toBeNull();
  });

  it("names Safari's dropped connection in the same plain words", async () => {
    summary.answer = () => Promise.reject(new TypeError("Load failed"));
    renderPage();
    expect(await screen.findByText(NETWORK)).toBeTruthy();
    expect(screen.queryByText(/Load failed/)).toBeNull();
  });

  it("says offline when the browser reports no connection", async () => {
    setOnline(false);
    renderPage();
    expect(await screen.findByText(OFFLINE)).toBeTruthy();
    expect(screen.queryByText(/Failed to fetch/)).toBeNull();
  });

  it("keeps a server refusal's own message", async () => {
    summary.answer = async () => json({ error: "Referral impact is paused for maintenance" }, 503);
    renderPage();
    expect(await screen.findByText("Referral impact is paused for maintenance")).toBeTruthy();
  });

  it("recovers on Try again once the connection is back", async () => {
    renderPage();
    expect(await screen.findByText(NETWORK)).toBeTruthy();
    summary.answer = async () => json(SUMMARY);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(screen.queryByText("We could not load your referral impact.")).toBeNull());
    expect(screen.queryByText(NETWORK)).toBeNull();
  });
});
