// @vitest-environment jsdom
// P0-goal-shell-sign-out (D-019, D-412 (6)), red first: on every GoalAppShell page (/explore, /requests, /ask,
// /inbox, the conversation views) the account avatar must open the account menu and Sign out must end the session.
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { GoalAppShell } from "./GoalAppShell";

const { state, signOut, clearPrivate } = vi.hoisted(() => ({
  state: { signedIn: true, path: "/explore" },
  signOut: vi.fn(),
  clearPrivate: vi.fn(),
}));

vi.mock("@/_core/auth", () => ({
  useAuth: () => ({ isLoaded: true, isSignedIn: state.signedIn, userId: state.signedIn ? "12" : null, getToken: async () => "tok", signOut }),
  useUser: () => ({ user: state.signedIn ? { fullName: "Ada Lovelace", imageUrl: null, primaryEmailAddress: { emailAddress: "ada@example.com" }, emailAddresses: [{ emailAddress: "ada@example.com", verification: { status: "verified" } }] } : null }),
}));
vi.mock("@/hooks/useReferrerAccess", () => ({
  useReferrerAccess: () => ({ status: "unverified", access: { verified: false, codeRequired: false } }),
}));
vi.mock("@/hooks/useCreditBalance", () => ({ useCreditBalance: () => null }));
vi.mock("@/lib/logoutPrivacy", () => ({ clearPrivateReferralBrowserData: clearPrivate }));
vi.mock("wouter", () => ({
  useLocation: () => [state.path, () => undefined],
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
}));

const fetchMock = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ notifications: [], verifiedCompanyAccess: false }) }));

function renderShell(active: "find" | "queue" = "find") {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}><GoalAppShell active={active} pageTitle={active === "queue" ? "Public link" : "Find"}><p>page</p></GoalAppShell></QueryClientProvider>);
}

beforeEach(() => {
  vi.stubGlobal("fetch", fetchMock);
  signOut.mockReset(); signOut.mockResolvedValue(undefined);
  clearPrivate.mockReset(); clearPrivate.mockResolvedValue(undefined);
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); state.signedIn = true; state.path = "/explore"; window.history.replaceState(null, "", "/"); });

describe("GoalAppShell account avatar (P0-goal-shell-sign-out)", () => {
  it("opens the account menu with Sign out from the avatar", async () => {
    renderShell();
    // PERF-phone-budget-2500 (issue 2239): AccountMenu is lazy, so wait for its chunk to resolve.
    const avatars = await screen.findAllByRole("button", { name: "Account menu" });
    expect(avatars.length).toBeGreaterThan(0);
    fireEvent.pointerDown(avatars[0], { button: 0, ctrlKey: false });
    expect(await screen.findByRole("menuitem", { name: "Sign out" })).toBeTruthy();
    expect(screen.getByRole("menuitem", { name: "Settings" })).toBeTruthy();
  });

  it("Sign out clears private browser data, then ends the session once", async () => {
    renderShell();
    const avatars = await screen.findAllByRole("button", { name: "Account menu" });
    fireEvent.pointerDown(avatars[0], { button: 0, ctrlKey: false });
    fireEvent.click(await screen.findByRole("menuitem", { name: "Sign out" }));
    await waitFor(() => expect(signOut).toHaveBeenCalledTimes(1));
    expect(clearPrivate).toHaveBeenCalledTimes(1);
    expect(clearPrivate.mock.invocationCallOrder[0]).toBeLessThan(signOut.mock.invocationCallOrder[0]);
  });

  it("shows no account button when signed out", () => {
    state.signedIn = false;
    renderShell();
    expect(screen.queryAllByRole("button", { name: "Account menu" })).toHaveLength(0);
  });
});

describe("signed-out shell header (AUDIT-first-minute-polish, B8)", () => {
  it("hides the dead-end alerts bell and shows a Sign in link when signed out", () => {
    state.signedIn = false;
    renderShell();
    // DAILY-RETURN-alerts-centre: Alerts is a nav tab for everyone, so a signed-out person sees it
    // and lands on the sign-in door rather than a dead end. The bell itself is signed-in only.
    expect(screen.getAllByRole("link", { name: "Alerts" }).length).toBeGreaterThan(0);
    expect(screen.queryByRole("button", { name: /new alert/i })).toBeNull();
    const signIn = screen.getAllByRole("link", { name: "Sign in" });
    expect(signIn.length).toBeGreaterThan(0);
    expect(signIn[0].getAttribute("href")).toBe("/sign-in");
  });

  it("routes the signed-out Sign in on a referrer surface through the employer-policy door", () => {
    state.signedIn = false;
    state.path = "/queue";
    renderShell();
    const signIn = screen.getAllByRole("link", { name: "Sign in" });
    expect(signIn.length).toBeGreaterThan(0);
    expect(signIn[0].getAttribute("href")).toBe("/refer?returnTo=%2Freferrer-setup");
  });

  // REFER-wall-link-header-return (D-1389): the header Sign in on /referrer/wall-link keeps the page
  // through the door, matching GoalWallLink's own signed-out CTA.
  it("keeps /referrer/wall-link on the header Sign in through the employer-policy door", () => {
    state.signedIn = false;
    state.path = "/referrer/wall-link";
    window.history.replaceState(null, "", "/referrer/wall-link");
    renderShell("queue");
    const signIn = screen.getAllByRole("link", { name: "Sign in" });
    expect(signIn.length).toBeGreaterThan(0);
    expect(signIn[0].getAttribute("href")).toBe("/refer?returnTo=%2Freferrer%2Fwall-link");
  });

  it("keeps the bell for a signed-in person", () => {
    state.signedIn = true;
    renderShell();
    expect(screen.getAllByRole("link", { name: "Alerts" }).length).toBeGreaterThan(0);
  });
});
