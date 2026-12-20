// @vitest-environment jsdom
// REFER-verify-link-remaining (D-919, D-882, D-057): a signed-in account without a verified work
// email adds its work email in the in-portal /verify enrollment; the standalone work-email sign-in
// stays for signed-out visitors only.
import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ReferrerAccessState } from "@/hooks/useReferrerAccess";
import { referrerSignInHref } from "@/lib/referrerSignIn";
import GoalWallLink from "./GoalWallLink";

const state = vi.hoisted(() => ({
  auth: { isLoaded: true, isSignedIn: true, getToken: vi.fn().mockResolvedValue("test-token") },
  access: { status: "unverified" } as unknown as ReferrerAccessState,
}));

vi.mock("@/_core/auth", () => ({ useAuth: () => state.auth }));
vi.mock("@/hooks/useReferrerAccess", () => ({ useReferrerAccess: () => state.access }));
vi.mock("@/components/goal/GoalAppShell", () => ({ GoalAppShell: ({ children }: { children: React.ReactNode }) => <div>{children}</div> }));
vi.mock("wouter", () => ({
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
  useLocation: () => ["/referrer/wall-link", vi.fn()],
}));

const renderWallLink = () => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <GoalWallLink />
  </QueryClientProvider>,
);

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  state.auth = { isLoaded: true, isSignedIn: true, getToken: vi.fn().mockResolvedValue("test-token") };
  state.access = { status: "unverified" } as unknown as ReferrerAccessState;
});

describe("GoalWallLink work-email verification destination (D-919)", () => {
  it("sends a signed-in unverified account to the in-portal /verify enrollment", () => {
    state.access = { status: "unverified" } as unknown as ReferrerAccessState;
    renderWallLink();
    const link = screen.getByRole("link", { name: "Verify your work email" });
    expect(link.getAttribute("href")).toBe("/verify");
    expect(link.getAttribute("href")).not.toContain("/sign-in");
    expect(screen.queryByRole("link", { name: "Sign in with your work email" })).toBeNull();
    expect(screen.queryAllByRole("link").some(anchor => anchor.getAttribute("href")?.includes("/sign-in"))).toBe(false);
  });

  it("keeps the signed-out visitor on the work-email sign-in", () => {
    state.auth = { isLoaded: true, isSignedIn: false, getToken: vi.fn().mockResolvedValue("test-token") };
    state.access = { status: "signed-out" };
    renderWallLink();
    const link = screen.getByRole("link", { name: "Sign in with your work email" });
    expect(link.getAttribute("href")).toBe(referrerSignInHref("/referrer/wall-link"));
    expect(screen.queryByRole("link", { name: "Verify your work email" })).toBeNull();
  });

  it("keeps the verified state on the public-link controls", async () => {
    state.access = { status: "verified", access: { verified: true, verifiedCompanyAccess: true, workEmailDomain: "acme.com", companyName: "Acme", companyInitials: "A", codeRequired: false } } as unknown as ReferrerAccessState;
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ enabled: false, url: null, shareLine: "", showFirstName: false, companyName: "Acme" }) })));
    renderWallLink();
    expect(await screen.findByRole("button", { name: "Turn on my public link" })).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Verify your work email" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Sign in with your work email" })).toBeNull();
  });
});
