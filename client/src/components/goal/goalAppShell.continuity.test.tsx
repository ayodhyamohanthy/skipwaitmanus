// @vitest-environment jsdom
// D-057-referrer-continuity.find, moved (owner, 1 Jan 2027): the app shell does NOT carry the Find nudge any more.
//
// The old assertions in this file required the nudge to mount once inside GoalAppShell on Find/discovery entry. That was
// the defect: mounting it there, lazily, inserted a card above the list after paint, and returning from Find no longer
// restored the scroll position (e2e/mobile-app-shell-release.e2e.ts, three phone widths). The offer now lives on the
// referrer's own landing surface as a sheet (FindLoginPrompt, mounted at the router root), so the shell must never
// render it on any path - and the page body must still render, because removing the mount must not remove the screen.
import React from "react";
import { cleanup, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GoalAppShell } from "./GoalAppShell";
import type { ReferrerAccessState } from "@/hooks/useReferrerAccess";

const { state } = vi.hoisted(() => ({
  state: {
    path: "/explore",
    signedIn: true,
    user: { fullName: "Priya Sharma", imageUrl: null, primaryEmailAddress: { emailAddress: "priya@gmail.com" } },
    access: { status: "verified", access: { verified: true, domain: "acme.com", companyName: "Acme", companyInitials: "AC", codeRequired: false } } as ReferrerAccessState,
  },
}));

vi.mock("@/_core/auth", () => ({
  useAuth: () => ({ isLoaded: true, isSignedIn: state.signedIn, userId: state.signedIn ? "12" : null, getToken: async () => "tok", signOut: vi.fn() }),
  useUser: () => ({ user: state.user }),
}));
vi.mock("@/hooks/useReferrerAccess", () => ({ useReferrerAccess: () => state.access }));
vi.mock("@/hooks/useCreditBalance", () => ({ useCreditBalance: () => null }));
vi.mock("@/lib/logoutPrivacy", () => ({ clearPrivateReferralBrowserData: vi.fn() }));
vi.mock("wouter", () => ({
  useLocation: () => [state.path, () => undefined],
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
}));
vi.mock("@/components/NotificationBell", () => ({ NotificationBell: () => <div data-testid="bell" /> }));
// Still mocked on purpose: if the shell ever mounted it again, the test id would appear and this file would fail.
vi.mock("@/components/continuity/ReferrerFindNudge", () => ({ ReferrerFindNudge: () => <div data-testid="find-nudge" /> }));

function renderShell(active: "find" | "queue" | "asks" = "find") {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}><GoalAppShell active={active} pageTitle="Find"><p>page</p></GoalAppShell></QueryClientProvider>);
}

beforeEach(() => {
  window.sessionStorage.clear();
  state.path = "/explore";
  state.signedIn = true;
  state.user = { fullName: "Priya Sharma", imageUrl: null, primaryEmailAddress: { emailAddress: "priya@gmail.com" } };
});
afterEach(cleanup);

describe("GoalAppShell does not carry the Find prompt (D-057-referrer-continuity.find, moved)", () => {
  it.each(["/explore", "/explore/acme", "/companies/acme.com"])("never mounts it in the shell on Find path %s", async path => {
    state.path = path;
    renderShell("find");
    // Let any lazy chunk settle: the old defect was a card resolving after paint, so a synchronous null is not enough.
    await vi.dynamicImportSettled();
    expect(screen.queryByTestId("find-nudge")).toBeNull();
    expect(screen.getByText("page")).toBeTruthy();
  });

  it("never mounts it on the Ask composer even though it uses the Find nav id", async () => {
    state.path = "/ask";
    renderShell("find");
    await vi.dynamicImportSettled();
    expect(screen.queryByTestId("find-nudge")).toBeNull();
  });

  it.each(["/requests", "/queue", "/wall", "/jobs", "/referrer-home"])("never mounts it in the shell on %s", async path => {
    state.path = path;
    renderShell(path === "/queue" ? "queue" : "asks");
    await vi.dynamicImportSettled();
    expect(screen.queryByTestId("find-nudge")).toBeNull();
    expect(screen.getByText("page")).toBeTruthy();
  });
});
