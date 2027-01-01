// @vitest-environment jsdom
// D-057-session-gate (§0b.6; red first): goal /referrer/impact renders the in-session work-email
// step-up for a verified referrer whose session needs a code, never the code sign-in.
import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { REFERRAL_DESK_PITCH } from "@shared/referralDesk";
import Page from "./GoalReferrerImpact";

const accessHook = vi.hoisted(() => ({ real: false }));
vi.mock("@/hooks/useReferrerAccess", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/hooks/useReferrerAccess")>();
  return {
    ...actual,
    referrerAccessKey: (userId: string | null) => ["referrer-access", userId],
    useReferrerAccess: (...args: Parameters<typeof actual.useReferrerAccess>) =>
      accessHook.real
        ? actual.useReferrerAccess(...args)
        : { status: "code_required" as const, access: { verified: true, domain: "acme.com", companyName: "Acme", companyInitials: "AC", codeRequired: true } },
  };
});
vi.mock("@/_core/auth", () => ({
  useAuth: () => ({ isLoaded: true, isSignedIn: true, userId: "12", getToken: vi.fn().mockResolvedValue("t") }),
  useUser: () => ({ user: { id: "12", emailAddresses: [{ emailAddress: "p@gmail.com", verification: { status: "verified" } }] } }),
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

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(async (url: string) => String(url).includes("/api/notifications") ? { ok: true, status: 200, json: async () => ({ notifications: [] }) } : new Promise<never>(() => undefined)));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("goal /referrer/impact in a personal-login session", () => {
  it("shows the work-email step-up in place", async () => {
    render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><Page /></QueryClientProvider>);
    expect(await screen.findByText("Confirm you still work at Acme with a code to your work email.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Send code" })).toBeTruthy();
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(REFERRAL_DESK_PITCH);
    expect(document.querySelector('a[href*="/api/auth/otp"]')).toBeNull();
  });

  it("shows the step-up after a verified summary read is refused with work_email_code_required", async () => {
    accessHook.real = true;
    let accessCalls = 0;
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      const target = String(url);
      if (target.includes("/api/company-referrals/access")) {
        accessCalls += 1;
        return { ok: true, status: 200, json: async () => ({ verifiedCompanyAccess: true, workEmailDomain: "acme.com", companyName: "Acme", companyInitials: "AC", codeRequired: accessCalls > 1 }) };
      }
      if (target.includes("/api/referrer/impact-summary")) return { ok: false, status: 403, json: async () => ({ error: "Confirm your work email with a code to continue.", code: "work_email_code_required" }) };
      return { ok: true, status: 200, json: async () => ({ notifications: [] }) };
    }));
    render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><Page /></QueryClientProvider>);
    await waitFor(() => expect(accessCalls).toBeGreaterThanOrEqual(2));
    expect(await screen.findByText("Confirm you still work at Acme with a code to your work email.")).toBeTruthy();
    expect(document.querySelector('[data-skipwait-screen="referrer-impact-step-up"]')).toBeTruthy();
    accessHook.real = false;
  });
});
