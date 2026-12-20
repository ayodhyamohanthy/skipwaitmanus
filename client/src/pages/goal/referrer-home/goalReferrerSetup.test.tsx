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

function stubSetupFetch() {
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const path = String(input);
    if (path.includes("/api/company-referrals/access")) return ok({ verifiedCompanyAccess: true, workEmailDomain: "wipro.com", companyName: "Wipro", companyInitials: "W" });
    if (path.endsWith("/api/referrer-preferences")) return ok({ preferences: PREFERENCES });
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
    const link = await screen.findByRole("link", { name: "Verify your work email" });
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

  it("keeps the signed-out gate on the work-email referrer sign-in", () => {
    const fetchMock = stubSetupFetch();
    state.signedIn = false;
    state.access = { status: "signed-out" };
    mount();
    const link = screen.getByRole("link", { name: "Sign in with work email" });
    expect(link.getAttribute("href")).toContain("/sign-in?intent=referrer&returnTo=%2Freferrer-setup");
    expect(screen.queryByRole("heading", { name: "Which roles can you judge?" })).toBeNull();
    expect(setupCalls(fetchMock)).toHaveLength(0);
  });
});
