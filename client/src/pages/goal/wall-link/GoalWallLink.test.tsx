// @vitest-environment jsdom
// REFER-verify-link-remaining (D-919, D-882, D-057): a signed-in account without a verified work
// email adds its work email in the in-portal /verify enrollment; the standalone work-email sign-in
// stays for signed-out visitors only.
import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ReferrerAccessState } from "@/hooks/useReferrerAccess";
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
    expect(link.getAttribute("href")).toBe("/verify?returnTo=%2Freferrer%2Fwall-link");
    expect(link.getAttribute("href")).not.toContain("/sign-in");
    expect(screen.queryByRole("link", { name: "Sign in with your work email" })).toBeNull();
    expect(screen.queryAllByRole("link").some(anchor => anchor.getAttribute("href")?.includes("/sign-in"))).toBe(false);
  });

  it("keeps the signed-out visitor on the work-email sign-in", () => {
    state.auth = { isLoaded: true, isSignedIn: false, getToken: vi.fn().mockResolvedValue("test-token") };
    state.access = { status: "signed-out" };
    renderWallLink();
    const link = screen.getByRole("link", { name: "Sign in with your work email" });
    expect(link.getAttribute("href")).toBe("/refer?returnTo=%2Freferrer%2Fwall-link");
    expect(screen.queryByRole("link", { name: "Verify your work email" })).toBeNull();
  });

  it("keeps the verified state on the public-link controls", async () => {
    state.access = { status: "verified", access: { verified: true, verifiedCompanyAccess: true, workEmailDomain: "acme.com", companyName: "Acme", companyInitials: "A", codeRequired: false } } as unknown as ReferrerAccessState;
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ enabled: false, url: null, shareLine: "", showFirstName: false, companyName: "Acme" }) })));
    renderWallLink();
    expect(await screen.findByRole("button", { name: "Turn on my public link" })).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Verify your work email" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Sign in with your work email" })).toBeNull();
    expect(document.querySelector('a[href^="/refer"]')).toBeNull();
  });
});

describe("GoalWallLink access gate (D-935)", () => {
  const codeRequiredAccess = { verified: true, verifiedCompanyAccess: true, workEmailDomain: "acme.com", companyName: "Acme", companyInitials: "A", codeRequired: true };

  it("shows the in-session work-email step-up for a code_required session and never the verify card or manage fetch", () => {
    const fetchMock = vi.fn(async (_url: string) => ({ ok: false, status: 404, json: async () => ({}) }));
    vi.stubGlobal("fetch", fetchMock);
    state.access = { status: "code_required", access: codeRequiredAccess } as unknown as ReferrerAccessState;
    renderWallLink();
    expect(screen.getByText("Confirm you still work at Acme with a code to your work email.")).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Verify your work email" })).toBeNull();
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes("/api/wall/referrer-link/me"))).toBe(false);
  });

  it("shows a loading status while the verdict is checking and no verify card", () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    state.access = { status: "checking" } as unknown as ReferrerAccessState;
    renderWallLink();
    expect(screen.getByRole("status")).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Verify your work email" })).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("shows a retryable access error when the verdict check fails", () => {
    const retry = vi.fn();
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    state.access = { status: "error", error: new Error("Network down"), retrying: false, retry } as unknown as ReferrerAccessState;
    renderWallLink();
    expect(screen.getByRole("alert").textContent).toContain("We could not check your verification.");
    expect(screen.queryByRole("link", { name: "Verify your work email" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(retry).toHaveBeenCalledTimes(1);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("GoalWallLink copy failure feedback (D-019, D-437)", () => {
  const enabledLink = { enabled: true, url: "https://skipwait.me/w/abc123", shareLine: "I refer at Acme", showFirstName: false, companyName: "Acme" };
  const verifiedAccess = { status: "verified", access: { verified: true, verifiedCompanyAccess: true, workEmailDomain: "acme.com", companyName: "Acme", companyInitials: "A", codeRequired: false } } as unknown as ReferrerAccessState;

  const mountEnabled = async () => {
    state.access = verifiedAccess;
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, status: 200, json: async () => enabledLink })));
    renderWallLink();
    await screen.findByRole("button", { name: "Copy link" });
  };

  it("says plainly when the clipboard rejects for the link and the share line", async () => {
    vi.stubGlobal("navigator", { clipboard: { writeText: vi.fn().mockRejectedValue(new Error("denied")) } });
    await mountEnabled();
    fireEvent.click(screen.getByRole("button", { name: "Copy link" }));
    expect(await screen.findByText("Copy is unavailable in this browser. Select the link and copy it.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Copy share line" }));
    expect(await screen.findByText("Copy is unavailable in this browser. Select the line and copy it.")).toBeTruthy();
    expect(screen.queryByText("Link copied.")).toBeNull();
    expect(screen.queryByText("Line copied.")).toBeNull();
  });

  it("says plainly when the browser has no clipboard at all", async () => {
    vi.stubGlobal("navigator", {});
    await mountEnabled();
    fireEvent.click(screen.getByRole("button", { name: "Copy link" }));
    expect(await screen.findByText("Copy is unavailable in this browser. Select the link and copy it.")).toBeTruthy();
  });

  it("keeps the copied confirmation when the clipboard resolves and clears the failure message", async () => {
    const writeText = vi.fn().mockRejectedValueOnce(new Error("denied")).mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    await mountEnabled();
    fireEvent.click(screen.getByRole("button", { name: "Copy link" }));
    expect(await screen.findByText("Copy is unavailable in this browser. Select the link and copy it.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Copy link" }));
    expect(await screen.findByText("Link copied.")).toBeTruthy();
    expect(screen.queryByText("Copy is unavailable in this browser. Select the link and copy it.")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Copy share line" }));
    expect(await screen.findByText("Line copied.")).toBeTruthy();
    expect(writeText).toHaveBeenCalledWith("https://skipwait.me/w/abc123");
    expect(writeText).toHaveBeenCalledWith("I refer at Acme");
  });
});
