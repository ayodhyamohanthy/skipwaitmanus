// @vitest-environment jsdom
// D-057-referrer-continuity.find: the Find nudge mounts once on the app shell's Find/discovery
// entry (`/explore`, `/explore/:slug`, discovered company pages), never on Ask, the queue or
// another role's screen.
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
  useSearch: () => "",
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
}));
vi.mock("@/components/NotificationBell", () => ({ NotificationBell: () => <div data-testid="bell" /> }));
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

describe("GoalAppShell Find continuity mount (D-057-referrer-continuity.find)", () => {
  it.each(["/explore", "/explore/acme", "/companies/acme.com"])("mounts the nudge once on Find path %s", async path => {
    state.path = path;
    renderShell("find");
    // PERF-phone-budget-2500-next: the nudge loads on demand, so wait for its chunk.
    expect(await screen.findAllByTestId("find-nudge")).toHaveLength(1);
    expect(screen.getByText("page")).toBeTruthy();
  });

  it("does not mount the nudge on the Ask composer even though it uses the Find nav id", () => {
    state.path = "/ask";
    renderShell("find");
    expect(screen.queryByTestId("find-nudge")).toBeNull();
  });

  it.each(["/requests", "/queue", "/wall", "/jobs"])("does not mount the nudge in the shell on %s", path => {
    state.path = path;
    renderShell(path === "/queue" ? "queue" : "asks");
    expect(screen.queryByTestId("find-nudge")).toBeNull();
  });
});
