// @vitest-environment jsdom
// MOBILE-custom-dialog-back (D-217530, docs/MOBILE-PWA-STANDARD.md items 6 and 12): the four remaining
// custom overlay dialogs own one marked history entry through the shared useSheetBackClose hook, so the
// phone's back gesture closes the dialog in place and keeps the screen underneath. Source pins cover the
// four files; two behaviour tests pin the shared contract on the real /referrer setup dialog and a mounted
// payment review confirm row.
import React from "react";
import { readFileSync } from "node:fs";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import GoalReferrer from "@/pages/goal/referrer/GoalReferrer";
import GoalPaymentReviewRow from "@/pages/goal/admin-money/GoalPaymentReviewRow";

const DIALOG_FILES = [
  "client/src/pages/goal/referrer/GoalReferrer.tsx",
  "client/src/pages/goal/employer/GoalEmployerOpportunities.tsx",
  "client/src/pages/goal/admin-money/GoalAdminPayments.tsx",
  "client/src/pages/goal/admin-money/GoalPaymentReviewRow.tsx",
] as const;

vi.mock("@/hooks/useReferrerAccess", () => ({
  referrerAccessKey: (userId: string | null) => ["referrer-access", userId],
  useReferrerAccess: () => ({ status: "verified", access: { verified: true, domain: "acme.com", companyName: "Acme", companyInitials: "AC" } }),
}));
vi.mock("@/_core/auth", () => ({
  useAuth: () => ({ isLoaded: true, isSignedIn: true, userId: "12", getToken: vi.fn().mockResolvedValue("t") }),
  useUser: () => ({ user: { id: "12", emailAddresses: [{ emailAddress: "p@acme.com", verification: { status: "verified" } }] } }),
  SignInButton: ({ children }: { children?: React.ReactNode }) => <button type="button">{children}</button>,
}));
vi.mock("wouter", () => ({
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
  useLocation: () => ["/referrer", vi.fn()],
  useSearch: () => "",
  Redirect: () => null,
}));
vi.mock("@/components/AccountMenu", () => ({ AccountMenu: () => <div>Account</div> }));
vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }));

const ok = (json: unknown) => ({ ok: true, status: 200, json: async () => json });
const ACCESS = { verifiedCompanyAccess: true, workEmailDomain: "acme.com", companyName: "Acme", companyInitials: "A" };
const PREFS = { preferences: { referralCapacity: 3, preferAreas: ["Design"], referrerVisibility: "anon", notifyNewAsk: true, paused: false } };

beforeEach(() => {
  window.sessionStorage.clear();
  window.history.replaceState(null, "", "/explore?q=product+manager");
  window.history.pushState(null, "", "/referrer");
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const path = String(url);
    if (path.endsWith("/access")) return ok(ACCESS);
    if (path.endsWith("/referrer-preferences") && init?.method === "PUT") return ok(PREFS);
    if (path.endsWith("/referrer-preferences")) return ok(PREFS);
    if (path.includes("/api/company-referrals/inbox")) return ok({ requests: [], hasEverReviewed: false });
    if (path.includes("/api/notifications")) return ok({ notifications: [] });
    return ok({});
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const renderReferrer = () => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })}><GoalReferrer /></QueryClientProvider>,
);

describe("MOBILE-custom-dialog-back (D-217530)", () => {
  it("adopts useSheetBackClose in every remaining custom overlay dialog", () => {
    for (const file of DIALOG_FILES) {
      const source = readFileSync(file, "utf8");
      expect(source, file).toMatch(/import\s+\{\s*useSheetBackClose\s*\}\s+from\s+["'][^"']*useSheetBackClose["']/);
      expect(source, file).toMatch(/useSheetBackClose\(/);
    }
  });

  it("Back closes the /referrer setup dialog in place and keeps /referrer", async () => {
    renderReferrer();
    const opener = await screen.findByRole("button", { name: /Set up as a referrer/ });
    const base = window.history.length;
    fireEvent.click(opener);
    expect(await screen.findByRole("dialog")).toBeTruthy();
    expect(window.history.length).toBe(base + 1);
    expect(window.location.pathname).toBe("/referrer");

    act(() => { window.history.back(); });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(window.location.pathname).toBe("/referrer");
    expect(screen.getByRole("button", { name: /Set up as a referrer/ })).toBeTruthy();
  });

  it("explicit Close consumes the setup dialog entry so the next Back leaves the page", async () => {
    renderReferrer();
    const base = window.history.length;
    for (let cycle = 0; cycle < 2; cycle += 1) {
      fireEvent.click(await screen.findByRole("button", { name: /Set up as a referrer/ }));
      expect(await screen.findByRole("dialog")).toBeTruthy();
      expect(window.history.length).toBe(base + 1);
      fireEvent.click(screen.getByRole("button", { name: "Close setup" }));
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
      expect(window.history.length).toBe(base + 1);
      expect(window.location.pathname).toBe("/referrer");
    }
    act(() => { window.history.back(); });
    await waitFor(() => expect(window.location.pathname).toBe("/explore"));
  });

  it("Back closes the payment review take-back confirm and releases the row's commit", async () => {
    window.history.replaceState(null, "", "/admin/payments");
    const onConfirmingChange = vi.fn();
    const submit = vi.fn();
    const payment = { id: 7, provider: "chargebee", userId: 3, role: "job_seeker", tokenCount: 3, amount: 499, currency: "INR", reconciliationReason: null, createdAt: "2026-12-30T00:00:00.000Z", userEmail: null, reviewKind: "refunded_after_credit" };
    render(<ul><GoalPaymentReviewRow payment={payment} submit={submit} onReload={() => {}} onConfirmingChange={onConfirmingChange} /></ul>);
    const base = window.history.length;
    fireEvent.click(screen.getByRole("button", { name: "Take back unused credits" }));
    expect(await screen.findByRole("dialog", { name: "Take back unused credits?" })).toBeTruthy();
    expect(window.history.length).toBe(base + 1);
    expect(onConfirmingChange).toHaveBeenLastCalledWith(true);

    act(() => { window.history.back(); });
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Take back unused credits?" })).toBeNull());
    expect(onConfirmingChange).toHaveBeenLastCalledWith(false);
    expect(submit).not.toHaveBeenCalled();
    expect(window.location.pathname).toBe("/admin/payments");
  });
});
