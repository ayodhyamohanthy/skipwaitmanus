// @vitest-environment jsdom
// ALERTS-session-expired: GET /api/notifications answers 401 when the server no longer knows the
// session, which is not a failed load. The page hands off to the signed-out state with a working
// Sign in door. A 500, a 403 or a dropped connection keeps the error state, because hiding a
// genuine failure behind "signed out" would be worse than the bug being fixed.
import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Page from "./GoalAlerts";

const { signInSpy } = vi.hoisted(() => ({ signInSpy: vi.fn() }));

vi.mock("@/hooks/useReferrerAccess", () => ({
  referrerAccessKey: (userId: string | null) => ["referrer-access", userId],
  useReferrerAccess: () => ({ status: "verified", access: { verified: true, domain: "acme.com", companyName: "Acme", companyInitials: "AC", codeRequired: false } }),
}));
vi.mock("@/_core/auth", () => ({
  useAuth: () => ({ isLoaded: true, isSignedIn: true, userId: "12", getToken: vi.fn().mockResolvedValue("t") }),
  useUser: () => ({ user: { id: "12", emailAddresses: [{ emailAddress: "p@gmail.com", verification: { status: "verified" } }] } }),
  SignInButton: ({ children }: { children?: React.ReactNode }) => <span data-testid="sign-in-control" onClick={() => signInSpy()}>{children}</span>,
}));
vi.mock("wouter", () => ({
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
  useLocation: () => ["/alerts", vi.fn()],
  useSearch: () => "",
  Redirect: () => null,
}));
vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }));

function answer(status: number, body: unknown): Response {
  return { ok: status >= 200 && status < 300, status, json: async () => body } as unknown as Response;
}

function serve(response: () => Promise<Response> | Response) {
  vi.stubGlobal("fetch", vi.fn(async (url: string) => String(url).includes("/api/notifications") ? response() : new Promise<never>(() => undefined)));
}

function renderPage() {
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><Page /></QueryClientProvider>);
}

const SIGNED_OUT_COPY = "Replies, accepted referral requests and allowance updates land here once you sign in.";

beforeEach(() => { signInSpy.mockClear(); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("goal /alerts when the alerts read answers 401", () => {
  it("renders the signed-out state with a working Sign in door, not the server sentence", async () => {
    serve(() => answer(401, { error: "Sign in to view your private updates" }));
    renderPage();

    expect(await screen.findByText(SIGNED_OUT_COPY)).toBeTruthy();
    expect(document.querySelector('[data-skipwait-screen="alerts-sign-in"]')).not.toBeNull();

    const door = screen.getByRole("button", { name: "Sign in" });
    await userEvent.click(door);
    expect(signInSpy).toHaveBeenCalledTimes(1);

    // The server's 401 sentence is never shown as an error, and there is no error card or retry.
    expect(screen.queryByText("Sign in to view your private updates")).toBeNull();
    expect(screen.queryByText(/We could not load your alerts/)).toBeNull();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });
});

describe("goal /alerts when the alerts read fails for a real reason", () => {
  it("keeps the error state for a 500", async () => {
    serve(() => answer(500, { error: "We could not load your private updates" }));
    renderPage();

    expect(await screen.findByText(/We could not load your private updates/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
    expect(document.querySelector('[data-skipwait-screen="alerts-sign-in"]')).toBeNull();
    expect(screen.queryByText(SIGNED_OUT_COPY)).toBeNull();
  });

  it("keeps the error state for a 403", async () => {
    serve(() => answer(403, { error: "Sign in to view your private updates" }));
    renderPage();

    expect(await screen.findByRole("button", { name: "Try again" })).toBeTruthy();
    expect(document.querySelector('[data-skipwait-screen="alerts-sign-in"]')).toBeNull();
  });

  it("keeps the error state when the connection drops", async () => {
    serve(() => { throw new TypeError("Failed to fetch"); });
    renderPage();

    expect(await screen.findByText(/We could not reach skipwait.me. Check your connection and try again./)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
    expect(document.querySelector('[data-skipwait-screen="alerts-sign-in"]')).toBeNull();
  });
});
