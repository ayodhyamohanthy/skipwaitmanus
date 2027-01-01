// @vitest-environment jsdom
// REFER-setup-gate (D-936, D-057, D-245; packet docs/plans/REFER-setup-gate.md):
// /referrer-setup reads the server's referrer verdict before it loads or saves preferences.
// A code_required session confirms its work email in place; an unverified account goes to
// /verify; checking and error states make no setup request; only a verified referrer sees
// the setup wizard, bonus panel and wall picks.
import React from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { onlineManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CompanyAccess } from "@/components/referrer-home/referrerData";
import type { ReferrerAccessState } from "@/hooks/useReferrerAccess";
import GoalReferrerSetup from "./GoalReferrerSetup";

const { state } = vi.hoisted(() => ({
  state: {
    signedIn: true,
    access: { status: "verified" } as ReferrerAccessState,
  },
}));
const getToken = vi.fn().mockResolvedValue("test-token");
vi.mock("@/_core/auth", () => ({ useAuth: () => ({ isSignedIn: state.signedIn, userId: "11", getToken }) }));
vi.mock("@/hooks/useReferrerAccess", () => ({ useReferrerAccess: () => state.access }));
vi.mock("wouter", () => ({
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
  useLocation: () => ["/referrer-setup", vi.fn()],
  useSearch: () => "",
}));

const VERIFIED_ACCESS: CompanyAccess = { verified: true, domain: "wipro.com", companyName: "Wipro", companyInitials: "W" };
const UNVERIFIED_ACCESS: CompanyAccess = { verified: false, domain: "", companyName: null, companyInitials: null };
const PREFERENCES = { preferAreas: [], preferLevels: [], referralCapacity: 3, referrerVisibility: "anon", notifyNewAsk: true, paused: false };
const WALL_PAGE = { company: { slug: "wipro", name: "Wipro", domain: "wipro.com" }, jobs: [], totalOpenJobs: 0, openPostCount: 0, maxOpenPosts: 25, facets: { locations: {} } };
const ok = (json: unknown) => ({ ok: true, status: 200, json: async () => json, url: "https://skipwait.me" });

const INBOX_REQUEST = { id: 1, companyDomain: "wipro.com", jobFunction: "Engineering", status: "pending", createdAt: "2026-12-28T10:00:00.000Z" };

function stubSetupFetch(options: { inbox?: unknown; inboxStatus?: number; preferences?: unknown } = {}) {
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const path = String(input);
    if (path.includes("/api/company-referrals/access")) return ok({ verifiedCompanyAccess: true, workEmailDomain: "wipro.com", companyName: "Wipro", companyInitials: "W" });
    if (path === "/api/company-referrals/inbox?scope=new") {
      return options.inboxStatus
        ? { ok: false, status: options.inboxStatus, json: async () => ({ error: "unavailable" }), url: "https://skipwait.me" }
        : ok(options.inbox ?? { requests: [] });
    }
    if (path.endsWith("/api/referrer-preferences")) return ok({ preferences: options.preferences ?? PREFERENCES });
    if (path.endsWith("/api/profile/me")) return ok({ profile: { handle: null, workEmailVerifiedAt: null } });
    if (path.endsWith("/api/referrer/bonus-tracker")) return ok({});
    if (path === "/api/wall/careers-jobs") return ok(WALL_PAGE);
    return ok({});
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

const SETUP_ROUTES = ["/api/company-referrals/access", "/api/referrer-preferences", "/api/profile/me"];
const setupCalls = (fetchMock: { mock: { calls: unknown[][] } }) => fetchMock.mock.calls.filter(call => SETUP_ROUTES.some(route => String(call[0]).includes(route)));

const mount = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })}><GoalReferrerSetup /></QueryClientProvider>);

beforeEach(() => {
  state.signedIn = true;
  state.access = { status: "verified", access: VERIFIED_ACCESS };
  onlineManager.setOnline(true);
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); onlineManager.setOnline(true); });

describe("/referrer-setup referrer access gate", () => {
  it("shows the in-place work-email step-up for a code_required session and makes no setup request", async () => {
    const fetchMock = stubSetupFetch();
    state.access = { status: "code_required", access: { ...VERIFIED_ACCESS, codeRequired: true } };
    mount();
    expect(await screen.findByRole("heading", { name: /Confirm you still work at Wipro with a code to your work email\./ })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Send code" })).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Which roles can you judge?" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Continue" })).toBeNull();
    expect(setupCalls(fetchMock)).toHaveLength(0);
  });

  it("sends an unverified signed-in account to /verify without fetching the setup", async () => {
    const fetchMock = stubSetupFetch();
    state.access = { status: "unverified", access: UNVERIFIED_ACCESS };
    mount();
    const link = await screen.findByRole("link", { name: "Verify work email" });
    expect(link.getAttribute("href")).toBe("/verify");
    expect(screen.queryByRole("heading", { name: "Which roles can you judge?" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Sign in with work email" })).toBeNull();
    expect(setupCalls(fetchMock)).toHaveLength(0);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("shows the loading state while the verdict is checked and makes no setup request", async () => {
    const fetchMock = stubSetupFetch();
    state.access = { status: "checking" };
    mount();
    expect(screen.getByTestId("goal-skeleton-rows")).toBeTruthy();
    expect(screen.getByText("Loading")).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Which roles can you judge?" })).toBeNull();
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
    expect(setupCalls(fetchMock)).toHaveLength(0);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("shows a retryable access error and makes no setup request", () => {
    const fetchMock = stubSetupFetch();
    const retry = vi.fn();
    state.access = { status: "error", error: new Error("The access check failed."), retrying: false, retry };
    mount();
    const alert = screen.getByTestId("goal-error-state");
    expect(alert.textContent).toContain("We could not check your work-email verification.");
    expect(alert.textContent).toContain("The access check failed.");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(retry).toHaveBeenCalledTimes(1);
    expect(setupCalls(fetchMock)).toHaveLength(0);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("opens the setup wizard for a verified referrer", async () => {
    const fetchMock = stubSetupFetch();
    mount();
    expect(await screen.findByRole("heading", { name: "Which roles can you judge?" })).toBeTruthy();
    expect(screen.getByText("Verified at Wipro")).toBeTruthy();
    expect(fetchMock.mock.calls.some(([url]) => String(url) === "/api/referrer-preferences")).toBe(true);
  });

  it("routes the signed-out gate through the employer-policy door", () => {
    const fetchMock = stubSetupFetch();
    state.signedIn = false;
    state.access = { status: "signed-out" };
    mount();
    const link = screen.getByRole("link", { name: "Sign in with work email" });
    expect(link.getAttribute("href")).toBe("/refer?returnTo=%2Freferrer-setup");
    expect(screen.queryByRole("heading", { name: "Which roles can you judge?" })).toBeNull();
    expect(setupCalls(fetchMock)).toHaveLength(0);
  });

  // REFER-verify-waiting-requests (D-9999): verification hands the company's waiting requests to the
  // new referrer at once, so the page names the real count and makes the queue the next step.
  it("tells a verified referrer about a waiting request and makes the queue the primary next step", async () => {
    stubSetupFetch({ preferences: { ...PREFERENCES, preferAreas: ["Engineering"] }, inbox: { requests: [INBOX_REQUEST] } });
    mount();
    expect(await screen.findByText("1 referral request is waiting for your review at Wipro.")).toBeTruthy();
    const review = screen.getByRole("link", { name: /Review the request/ });
    expect(review.getAttribute("href")).toBe("/queue");
    expect(review.hasAttribute("data-g-primary")).toBe(true);
    const home = screen.getByRole("link", { name: /Go to referrer home/ });
    expect(home.getAttribute("href")).toBe("/referrer-home");
    expect(home.hasAttribute("data-g-primary")).toBe(false);
    expect(document.querySelectorAll("[data-g-primary]")).toHaveLength(1);
  });

  it("shows the plural waiting line and Review N requests as the first step's primary, keeping the wizard reachable", async () => {
    stubSetupFetch({ inbox: { requests: [INBOX_REQUEST, { ...INBOX_REQUEST, id: 2 }, { ...INBOX_REQUEST, id: 3 }] } });
    mount();
    expect(await screen.findByText("3 referral requests are waiting for your review at Wipro.")).toBeTruthy();
    const review = screen.getByRole("link", { name: /Review 3 requests/ });
    expect(review.getAttribute("href")).toBe("/queue");
    expect(review.hasAttribute("data-g-primary")).toBe(true);
    expect(screen.getByRole("heading", { name: "Which roles can you judge?" })).toBeTruthy();
    const next = screen.getByRole("button", { name: /Continue/ });
    expect(next.hasAttribute("data-g-primary")).toBe(false);
    expect(document.querySelectorAll("[data-g-primary]")).toHaveLength(1);
  });

  it("keeps today's ready step and referrer home primary when the inbox is empty or its read fails", async () => {
    stubSetupFetch({ preferences: { ...PREFERENCES, preferAreas: ["Engineering"] }, inbox: { requests: [] } });
    mount();
    expect(await screen.findByText("You’re ready to review referral requests.")).toBeTruthy();
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
    expect(screen.queryByText(/referral request is waiting for your review/)).toBeNull();
    const home = screen.getByRole("link", { name: /Go to referrer home/ });
    expect(home.getAttribute("href")).toBe("/referrer-home");
    expect(home.hasAttribute("data-g-primary")).toBe(true);
    cleanup();
    stubSetupFetch({ preferences: { ...PREFERENCES, preferAreas: ["Engineering"] }, inboxStatus: 500 });
    mount();
    expect(await screen.findByText("You’re ready to review referral requests.")).toBeTruthy();
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
    expect(screen.queryByText(/referral request is waiting for your review/)).toBeNull();
    const homeAfterError = screen.getByRole("link", { name: /Go to referrer home/ });
    expect(homeAfterError.getAttribute("href")).toBe("/referrer-home");
    expect(homeAfterError.hasAttribute("data-g-primary")).toBe(true);
  });
});
