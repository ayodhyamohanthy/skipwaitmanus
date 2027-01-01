// @vitest-environment jsdom
// D-057-referrer-continuity.ui: the aggregate private record is readable by its signed-in owner before
// step-up and during a gap, while every active action and sensitive path stays gated by work-email proof.
import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type * as ContinuityContract from "@shared/referrerContinuity";
import { REFERRER_CONTINUITY_PATHS } from "@shared/referrerContinuity";
import Page from "./GoalReferrerImpact";

const { access, flags, fetchCalls } = vi.hoisted(() => ({
  access: { status: "unverified" as "verified" | "unverified" | "code_required" | "error" },
  flags: { enabled: true },
  fetchCalls: [] as string[],
}));
vi.mock("@shared/referrerContinuity", async importOriginal => ({
  ...await importOriginal<typeof ContinuityContract>(),
  get REFERRER_CONTINUITY_ENABLED() { return flags.enabled; },
}));
vi.mock("@/hooks/useReferrerAccess", () => ({
  referrerAccessKey: (userId: string | null) => ["referrer-access", userId],
  useReferrerAccess: () => access.status === "code_required"
    ? { status: "code_required", access: { verified: true, domain: "acme.com", companyName: "Acme", companyInitials: "AC", codeRequired: true } }
    : access.status === "error"
      ? { status: "error", error: new Error("down"), retrying: false, retry: vi.fn() }
      : access.status === "verified"
        ? { status: "verified", access: { verified: true, domain: "acme.com", companyName: "Acme", companyInitials: "AC" } }
        : { status: "unverified", access: { verified: false, domain: "", companyName: null, companyInitials: null } },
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

const GAP_STATE = {
  version: 1, personalLogin: "linked", employment: "gap", companyDomain: null, companyName: null,
  companyInitials: null, employmentVersion: 4, canChangeEmployment: true, history: { acceptedCount: 7, referredCount: 3 },
};

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}><Page /></QueryClientProvider>);
}

beforeEach(() => {
  flags.enabled = true;
  access.status = "unverified";
  fetchCalls.length = 0;
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    fetchCalls.push(url);
    if (url === REFERRER_CONTINUITY_PATHS.state) return { ok: true, status: 200, json: async () => GAP_STATE } as unknown as Response;
    if (url.includes("/api/notifications")) return { ok: true, status: 200, json: async () => ({ notifications: [] }) } as unknown as Response;
    return { ok: false, status: 404, json: async () => ({}) } as unknown as Response;
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("GoalReferrerImpact continuity private record", () => {
  it("shows the owner's aggregate record during a gap while active actions stay gated", async () => {
    renderPage();
    expect(await screen.findByText("7")).toBeTruthy();
    expect(screen.getByText("3")).toBeTruthy();
    expect(screen.getByText(/between companies/)).toBeTruthy();
    expect(screen.getByText("Verify your work email.")).toBeTruthy();
    expect(screen.getByRole("link", { name: /Add work email/ }).getAttribute("href")).toBe("/verify?returnTo=%2Freferrer%2Fimpact");
    expect(screen.queryByText(/Open my inbox/)).toBeNull();
    expect(screen.queryByText(/private impact at a glance/)).toBeNull();
    expect(screen.queryByText(/Recent referrals/)).toBeNull();
    expect(document.querySelectorAll("[data-g-primary]").length).toBe(1);
  });

  it("shows the private record before step-up without unlocking the queue or sensitive paths", async () => {
    access.status = "code_required";
    renderPage();
    expect(await screen.findByText("7")).toBeTruthy();
    expect(await screen.findByRole("button", { name: "Send code" })).toBeTruthy();
    expect(screen.getByText("Confirm you still work at Acme with a code to your work email.")).toBeTruthy();
    expect(screen.queryByText(/Open my inbox/)).toBeNull();
    expect(document.querySelector('a[href*="/api/auth/otp"]')).toBeNull();
    expect(fetchCalls.filter(url => url.startsWith("/api/company-referrals/access")).length).toBe(0);
  });

  it("reads nothing and renders no record while REFERRER_CONTINUITY_ENABLED is off", async () => {
    flags.enabled = false;
    renderPage();
    await waitFor(() => expect(screen.getByText("Verify your work email.")).toBeTruthy());
    expect(screen.queryByTestId("private-referrer-history")).toBeNull();
    expect(fetchCalls).not.toContain(REFERRER_CONTINUITY_PATHS.state);
  });
});
