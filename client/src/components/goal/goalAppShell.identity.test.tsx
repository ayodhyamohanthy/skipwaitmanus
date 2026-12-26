// @vitest-environment jsdom
// SHELL-who-signed-in (D-493): the desktop sidebar shows who is signed in and their role
// (from the server verdict only) beside the avatar; the first landing shows one quiet
// welcome line; nothing is guessed while checking or on error.
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { GoalAppShell } from "./GoalAppShell";
import type { ReferrerAccessState } from "@/hooks/useReferrerAccess";

const { state } = vi.hoisted(() => ({
  state: {
    signedIn: true,
    path: "/explore",
    user: { fullName: "Priya Sharma", imageUrl: null, primaryEmailAddress: { emailAddress: "priya@gmail.com" } } as { fullName: string | null; imageUrl: string | null; primaryEmailAddress: { emailAddress: string } | null; emailAddresses?: Array<{ emailAddress: string }> } | null,
    access: { status: "unverified" } as ReferrerAccessState,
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

const accessOf = (status: ReferrerAccessState["status"], companyName: string | null = null): ReferrerAccessState => {
  if (status === "error") return { status: "error", error: new Error("x"), retrying: false, retry: () => undefined };
  if (status === "signed-out" || status === "checking") return { status };
  return { status, access: { verified: status !== "unverified", domain: "acme.com", companyName, companyInitials: null, codeRequired: status === "code_required" } } as ReferrerAccessState;
};

function renderShell() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}><GoalAppShell active="find" pageTitle="Find"><p>page</p></GoalAppShell></QueryClientProvider>);
}

beforeEach(() => {
  window.sessionStorage.clear();
  state.signedIn = true;
  state.path = "/explore";
  state.user = { fullName: "Priya Sharma", imageUrl: null, primaryEmailAddress: { emailAddress: "priya@gmail.com" } };
  state.access = accessOf("unverified");
});
afterEach(() => {
  cleanup();
  window.history.replaceState({}, "", "/");
});

describe("GoalAppShell identity (D-493)", () => {
  it("desktop sidebar shows the name and job seeker role beside the avatar", () => {
    renderShell();
    const block = screen.getByTestId("signed-in-as");
    expect(block.textContent).toContain("Priya Sharma");
    expect(block.textContent).toContain("Job seeker");
    expect(block.getAttribute("aria-label") ?? screen.getByRole("group").getAttribute("aria-label")).toBe("Signed in as Priya Sharma, job seeker");
  });

  it("a verified referrer sees both roles with the server's company", () => {
    state.access = accessOf("verified", "Acme");
    renderShell();
    expect(screen.getByTestId("signed-in-as").textContent).toContain("Job seeker and referrer · Acme");
  });

  it.each(["checking", "error"] as const)("while %s it shows the name with no role line", status => {
    state.access = accessOf(status);
    renderShell();
    expect(screen.getByTestId("signed-in-as").textContent).toContain("Priya Sharma");
    expect(screen.getByTestId("signed-in-as").textContent).not.toMatch(/job seeker|referrer/i);
  });

  it("falls back to the email local part when there is no name", () => {
    state.user = { fullName: null, imageUrl: null, primaryEmailAddress: { emailAddress: "priya@gmail.com" } };
    renderShell();
    expect(screen.getByTestId("signed-in-as").textContent).toContain("priya");
  });

  it("the full email is never permanently on the page", () => {
    renderShell();
    expect(screen.queryByText("priya@gmail.com")).toBeNull();
  });

  it("the first landing shows the welcome line once; a later mount does not", async () => {
    const first = renderShell();
    // PERF-phone-budget-2500 (issue 2239): SignedInWelcome is lazy, so wait for its chunk to resolve.
    expect((await screen.findByTestId("signed-in-welcome")).textContent).toContain("Welcome, Priya. You're signed in as job seeker.");
    first.unmount();
    renderShell();
    await waitFor(() => expect(screen.queryByTestId("signed-in-welcome")).toBeNull());
  });

  it("does not add a second black commit to the page", () => {
    const { container } = renderShell();
    expect(container.querySelectorAll("[data-g-primary]")).toHaveLength(0);
  });
});

describe("GoalAppShell signed-out referrer Sign in (REFER-request-verify-return, D-1281)", () => {
  it("keeps the waiting request through the door on /referrer?request=123", () => {
    state.signedIn = false;
    state.path = "/referrer";
    window.history.replaceState({}, "", "/referrer?request=123");
    renderShell();
    const signIn = screen.getAllByRole("link", { name: "Sign in" });
    expect(signIn.length).toBeGreaterThan(0);
    for (const link of signIn) expect(link.getAttribute("href")).toBe("/refer?returnTo=%2Freferrer%3Frequest%3D123");
  });

  it("keeps the referrer setup default on /referrer with no request", () => {
    state.signedIn = false;
    state.path = "/referrer";
    window.history.replaceState({}, "", "/referrer");
    renderShell();
    const signIn = screen.getAllByRole("link", { name: "Sign in" });
    expect(signIn.length).toBeGreaterThan(0);
    for (const link of signIn) expect(link.getAttribute("href")).toBe("/refer?returnTo=%2Freferrer-setup");
  });

  it("falls back to the setup default for an invalid request", () => {
    state.signedIn = false;
    state.path = "/referrer";
    window.history.replaceState({}, "", "/referrer?request=0");
    renderShell();
    const signIn = screen.getAllByRole("link", { name: "Sign in" });
    expect(signIn.length).toBeGreaterThan(0);
    for (const link of signIn) expect(link.getAttribute("href")).toBe("/refer?returnTo=%2Freferrer-setup");
  });
});
