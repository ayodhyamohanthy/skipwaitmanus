// @vitest-environment jsdom
// SHELL-one-list (owner, 21 Dec 2026): the signed-in sidebar is one component with one list. This adapter
// used to pass fewer slots than AppShell, so a page that renders GoalAppShell (/ask, /explore) showed a
// shorter sidebar than a page that renders AppShell (/inbox): "My radar" was missing, and the bottom bar
// was not hidden on an opened request. Which item a person sees is a role or permission decision, never a
// consequence of which wrapper the page happens to use.
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { GoalAppShell } from "./GoalAppShell";
import type { ReferrerAccessState } from "@/hooks/useReferrerAccess";

const { state } = vi.hoisted(() => ({ state: { signedIn: true, access: { status: "unverified", access: { verified: false, domain: "", companyName: null, companyInitials: null } } as ReferrerAccessState } }));

vi.mock("@/_core/auth", () => ({
  useAuth: () => ({ isLoaded: true, isSignedIn: state.signedIn, userId: state.signedIn ? "12" : null, getToken: async () => "tok", signOut: vi.fn() }),
  useUser: () => ({ user: state.signedIn ? { fullName: "Priya Sharma", primaryEmailAddress: { emailAddress: "priya@gmail.com" } } : null }),
}));
vi.mock("@/hooks/useReferrerAccess", () => ({ useReferrerAccess: () => state.access }));
vi.mock("@/hooks/useCreditBalance", () => ({ useCreditBalance: () => null }));
vi.mock("@/lib/logoutPrivacy", () => ({ clearPrivateReferralBrowserData: vi.fn() }));
vi.mock("wouter", () => ({
  useLocation: () => ["/ask", () => undefined],
  useSearch: () => "",
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
}));
vi.mock("@/components/NotificationBell", () => ({ NotificationBell: () => <div data-testid="bell" /> }));

const renderShell = () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}><GoalAppShell active="find" pageTitle="Ask"><p>page</p></GoalAppShell></QueryClientProvider>);
};

beforeEach(() => { window.sessionStorage.clear(); state.signedIn = true; state.access = { status: "unverified", access: { verified: false, domain: "", companyName: null, companyInitials: null } }; });
afterEach(cleanup);

describe("GoalAppShell carries the same sidebar list as AppShell", () => {
  it("shows My radar to a signed-in person, as /inbox does", async () => {
    renderShell();
    await screen.findByText("page");
    // Two navs share the name "Primary" (the 240px sidebar and the phone bar), so the door is read from
    // the document rather than by role.
    const radar = document.querySelector('a[href="/radar"]');
    expect(radar).toBeTruthy();
    expect(radar?.textContent).toContain("My radar");
  });

  it("keeps it out of a signed-out visitor's list", async () => {
    state.signedIn = false;
    state.access = { status: "signed-out" };
    renderShell();
    await screen.findByText("page");
    expect(document.querySelector('a[href="/radar"]')).toBeNull();
  });
});
