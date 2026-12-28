// @vitest-environment jsdom
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type * as ReferralCirclesContract from "@shared/referralCircles";
import { AccountMenu } from "./AccountMenu";

const signOut = vi.fn().mockResolvedValue(undefined);
const getToken = vi.fn().mockResolvedValue("t");
// CIRCLE-release (D-565): the Circles entry follows the shared switch, so a rollback leaves no dead link.
const circles = vi.hoisted(() => ({ on: true }));
vi.mock("@shared/referralCircles", async importOriginal => ({
  ...await importOriginal<typeof ReferralCirclesContract>(),
  get REFERRAL_CIRCLES_ENABLED() { return circles.on; },
}));
// workEmailOnSession: the sign-in account itself carries a company address. It never decides the referrer links.
const authUser = vi.hoisted(() => ({ imageUrl: "https://images.example.test/avery.png" as string | null, workEmailOnSession: false }));
vi.mock("@/_core/auth", () => ({
  useAuth: () => ({ isLoaded: true, isSignedIn: true, userId: "12", getToken, signOut }),
  useUser: () => ({ user: authUser.imageUrl ? { imageUrl: authUser.imageUrl, emailAddresses: authUser.workEmailOnSession ? [{ emailAddress: "employee@acme.com", verification: { status: "verified" } }] : [{ emailAddress: "avery@gmail.com", verification: { status: "verified" } }] } : null }),
}));

// The server's verified-referrer verdict (GET /api/company-referrals/access) decides the referrer links.
const ACCESS_PATH = "/api/company-referrals/access";
// SKIPPY-surface (D-540): the seeker assistant entry shows only when the server reports access.
const SKIPPY_ACCESS_PATH = "/api/skippie/access";
// FIRSTVISIT-inbox-alerts: the employer dashboard entry shows only when the account has an employer account.
const EMPLOYER_ACCOUNT_PATH = "/api/employer/account";
const VERIFIED = { status: 200, body: { verifiedCompanyAccess: true, workEmailDomain: "acme.com", companyName: "Acme", companyInitials: "A" } };
const CODE_REQUIRED = { status: 200, body: { ...VERIFIED.body, codeRequired: true } };
const UNVERIFIED = { status: 200, body: { verifiedCompanyAccess: false, workEmailDomain: null, companyName: null, companyInitials: null } };
let accessReply: { status: number; body: unknown };
let skippyReply: { status: number; body: unknown };
let employerReply: { status: number; body: unknown };
const fetchMock = vi.fn(async (url: string) => {
  const target = String(url);
  const reply = target === ACCESS_PATH ? accessReply : target === SKIPPY_ACCESS_PATH ? skippyReply : target === EMPLOYER_ACCOUNT_PATH ? employerReply : { status: 200, body: { notifications: [] } };
  return { ok: reply.status < 400, status: reply.status, json: async () => reply.body };
});
const accessCalls = () => fetchMock.mock.calls.filter(([url]) => String(url) === ACCESS_PATH).length;
const skippyAccessCalls = () => fetchMock.mock.calls.filter(([url]) => String(url) === SKIPPY_ACCESS_PATH).length;

function renderMenu() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, retryDelay: 0 } } });
  return render(<QueryClientProvider client={client}><AccountMenu /></QueryClientProvider>);
}

function openMenu() {
  fireEvent.pointerDown(screen.getByRole("button", { name: "Account menu" }), { button: 0, ctrlKey: false });
}

/** Opens the menu and waits until the verdict has been answered and rendered. */
async function openMenuAndSettle() {
  openMenu();
  await screen.findByRole("menuitem", { name: "Settings" });
  await waitFor(() => expect(accessCalls()).toBeGreaterThan(0));
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 30)); });
}

describe("AccountMenu", () => {
  beforeEach(() => { accessReply = UNVERIFIED; skippyReply = { status: 200, body: { available: false } }; employerReply = { status: 200, body: { account: null } }; circles.on = true; fetchMock.mockClear(); vi.stubGlobal("fetch", fetchMock); });
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); signOut.mockReset(); signOut.mockResolvedValue(undefined); localStorage.clear(); sessionStorage.clear(); authUser.imageUrl = "https://images.example.test/avery.png"; authUser.workEmailOnSession = false; circles.on = true; window.history.replaceState({}, "", "/"); });

  it("uses the signed-in profile image as the compact menu trigger", () => {
    renderMenu();
    const image = screen.getByRole("button", { name: "Account menu" }).querySelector("img");
    expect(image?.getAttribute("src")).toBe("https://images.example.test/avery.png");
  });

  it("falls back to the compact user icon when the signed-in profile has no image", () => {
    authUser.imageUrl = null;
    renderMenu();
    expect(screen.getByRole("button", { name: "Account menu" }).querySelector("img")).toBeNull();
  });

  it("opens Settings and keeps My Company Inbox and My impact hidden when the server says not verified", async () => {
    renderMenu();
    await openMenuAndSettle();
    expect(screen.queryByRole("menuitem", { name: "My Company Inbox" })).toBeNull();
    expect(screen.queryByRole("menuitem", { name: "My impact" })).toBeNull();
    fireEvent.click(await screen.findByRole("menuitem", { name: "Settings" }));
    expect(window.location.pathname).toBe("/settings");
  });

  it("shows Groups only while VITE_GROUP_PLAN is on and opens /groups", async () => {
    renderMenu();
    openMenu();
    await screen.findByRole("menuitem", { name: "Settings" });
    expect(screen.queryByRole("menuitem", { name: "Groups" })).toBeNull();
    cleanup();
    vi.stubEnv("VITE_GROUP_PLAN", "true");
    renderMenu();
    openMenu();
    fireEvent.click(await screen.findByRole("menuitem", { name: "Groups" }));
    expect(window.location.pathname).toBe("/groups");
  });

  it("routes My requests from the profile menu", async () => {
    renderMenu();
    openMenu();
    fireEvent.click(await screen.findByRole("menuitem", { name: "My requests" }));
    expect(window.location.pathname).toBe("/requests");
  });

  it("shows Billing beside Settings and routes to /billing", async () => {
    renderMenu();
    openMenu();
    fireEvent.click(await screen.findByRole("menuitem", { name: "Billing" }));
    expect(window.location.pathname).toBe("/billing");
  });

  it("shows Referral proofs and Verified work history for a signed-in person and routes to their pages", async () => {
    renderMenu();
    openMenu();
    fireEvent.click(await screen.findByRole("menuitem", { name: "Referral proofs" }));
    expect(window.location.pathname).toBe("/referral-proof");
    cleanup();
    window.history.replaceState({}, "", "/");
    renderMenu();
    openMenu();
    fireEvent.click(await screen.findByRole("menuitem", { name: "Verified work history" }));
    expect(window.location.pathname).toBe("/verified-history");
  });

  it("shows Circles for a signed-in person and routes to /circles", async () => {
    renderMenu();
    openMenu();
    fireEvent.click(await screen.findByRole("menuitem", { name: "Circles" }));
    expect(window.location.pathname).toBe("/circles");
  });

  it("keeps Circles out of the menu when the circles switch is off (D-153 zero dead links)", async () => {
    circles.on = false;
    renderMenu();
    openMenu();
    await screen.findByRole("menuitem", { name: "Settings" });
    expect(screen.queryByRole("menuitem", { name: "Circles" })).toBeNull();
  });

  it("shows Share a referral drive only for a server-verified referrer and opens /drives/new", async () => {
    renderMenu();
    await openMenuAndSettle();
    expect(screen.queryByRole("menuitem", { name: "Share a referral drive" })).toBeNull();
    cleanup();
    accessReply = VERIFIED;
    renderMenu();
    openMenu();
    fireEvent.click(await screen.findByRole("menuitem", { name: "Share a referral drive" }));
    await waitFor(() => expect(window.location.pathname).toBe("/drives/new"));
  });

  it("routes Internal openings to the employee-shared wall for a server-verified referrer", async () => {
    accessReply = VERIFIED;
    renderMenu();
    openMenu();
    fireEvent.click(await screen.findByRole("menuitem", { name: "Internal openings" }));
    expect(window.location.pathname).toBe("/wall");
  });

  it("keeps Internal openings and Employer dashboard hidden for an ordinary account (D-153 zero dead links)", async () => {
    renderMenu();
    await openMenuAndSettle();
    expect(screen.queryByRole("menuitem", { name: "Internal openings" })).toBeNull();
    expect(screen.queryByRole("menuitem", { name: "Employer dashboard" })).toBeNull();
  });

  it("shows Employer dashboard only when the account has an employer account, and opens /employer", async () => {
    employerReply = { status: 200, body: { account: { id: 3, companyName: "Acme", billingEmail: "avery@example.com", credits: 0, budgetMonthlyUsdCents: 0 } } };
    renderMenu();
    openMenu();
    fireEvent.click(await screen.findByRole("menuitem", { name: "Employer dashboard" }));
    await waitFor(() => expect(window.location.pathname).toBe("/employer"));
  });

  it("shows My Company Inbox and My impact for a Google sign-in whose work email the server verified by code (D-019)", async () => {
    accessReply = VERIFIED;
    renderMenu();
    openMenu();
    expect(await screen.findByRole("menuitem", { name: "My Company Inbox" })).toBeTruthy();
    fireEvent.click(await screen.findByRole("menuitem", { name: "My impact" }));
    await waitFor(() => expect(window.location.pathname).toBe("/referrer/impact"));
  });

  it("opens the company inbox from My Company Inbox for a server-verified referrer", async () => {
    accessReply = VERIFIED;
    renderMenu();
    openMenu();
    fireEvent.click(await screen.findByRole("menuitem", { name: "My Company Inbox" }));
    await waitFor(() => expect(window.location.pathname).toBe("/inbox"));
  });

  it("shows Referrer home only for a server-verified referrer and opens /referrer-home (D-894)", async () => {
    renderMenu();
    await openMenuAndSettle();
    expect(screen.queryByRole("menuitem", { name: "Referrer home" })).toBeNull();
    cleanup();
    accessReply = VERIFIED;
    renderMenu();
    openMenu();
    fireEvent.click(await screen.findByRole("menuitem", { name: "Referrer home" }));
    await waitFor(() => expect(window.location.pathname).toBe("/referrer-home"));
  });

  it("keeps Referrer home hidden when the verification check fails (D-894)", async () => {
    accessReply = { status: 500, body: { error: "We could not check your company-email access" } };
    renderMenu();
    await openMenuAndSettle();
    expect(screen.queryByRole("menuitem", { name: "Referrer home" })).toBeNull();
  });

  it("shows Public referrals link for a verified or code-required referrer and opens /referrer/wall-link", async () => {
    for (const reply of [VERIFIED, CODE_REQUIRED]) {
      accessReply = reply;
      renderMenu();
      openMenu();
      fireEvent.click(await screen.findByRole("menuitem", { name: "Public referrals link" }));
      await waitFor(() => expect(window.location.pathname).toBe("/referrer/wall-link"));
      cleanup();
      window.history.replaceState({}, "", "/");
    }
  });

  it("keeps Public referrals link hidden for an unverified account or a failed check", async () => {
    renderMenu();
    await openMenuAndSettle();
    expect(screen.queryByRole("menuitem", { name: "Public referrals link" })).toBeNull();
    cleanup();
    accessReply = { status: 500, body: { error: "We could not check your company-email access" } };
    renderMenu();
    await openMenuAndSettle();
    expect(screen.queryByRole("menuitem", { name: "Public referrals link" })).toBeNull();
  });

  it("does not trust a company address on the sign-in account when the server says not verified", async () => {
    authUser.workEmailOnSession = true;
    renderMenu();
    await openMenuAndSettle();
    expect(screen.queryByRole("menuitem", { name: "My Company Inbox" })).toBeNull();
    expect(screen.queryByRole("menuitem", { name: "My impact" })).toBeNull();
  });

  it("keeps the referrer links hidden when the verification check fails, and the rest of the menu works", async () => {
    accessReply = { status: 500, body: { error: "We could not check your company-email access" } };
    renderMenu();
    await openMenuAndSettle();
    expect(screen.queryByRole("menuitem", { name: "My Company Inbox" })).toBeNull();
    fireEvent.click(screen.getByRole("menuitem", { name: "Settings" }));
    expect(window.location.pathname).toBe("/settings");
  });

  it("shows Skippy only when the server reports assistant access, and opens /skippy", async () => {
    skippyReply = { status: 200, body: { available: true } };
    renderMenu();
    openMenu();
    fireEvent.click(await screen.findByRole("menuitem", { name: "Skippy" }));
    await waitFor(() => expect(window.location.pathname).toBe("/skippy"));
    expect(skippyAccessCalls()).toBe(1);
  });

  it("keeps Skippy out of the menu when the assistant is off or the check fails (D-153 zero dead links)", async () => {
    renderMenu();
    await openMenuAndSettle();
    expect(screen.queryByRole("menuitem", { name: "Skippy" })).toBeNull();
    cleanup();
    skippyReply = { status: 404, body: { error: "Not found" } };
    renderMenu();
    await openMenuAndSettle();
    expect(screen.queryByRole("menuitem", { name: "Skippy" })).toBeNull();
  });

  it("checks the verdict only when the menu opens, not on every page that shows the menu", async () => {
    accessReply = VERIFIED;
    renderMenu();
    // PERF-jobs-cold: the bell's read follows first paint (idle callback, 1.2 s fallback).
    await waitFor(() => expect(fetchMock).toHaveBeenCalled(), { timeout: 3000 });
    expect(accessCalls()).toBe(0);
    openMenu();
    expect(await screen.findByRole("menuitem", { name: "My impact" })).toBeTruthy();
    expect(accessCalls()).toBe(1);
  });

  it("signs out from the menu for a server-verified referrer", async () => {
    accessReply = VERIFIED;
    renderMenu();
    openMenu();
    await screen.findByRole("menuitem", { name: "My Company Inbox" });
    fireEvent.click(await screen.findByRole("menuitem", { name: "Sign out" }));
    await waitFor(()=>expect(signOut).toHaveBeenCalledTimes(1));
  });

  it("clears private browser data before sign-out and keeps it cleared on rejection", async () => {
    localStorage.setItem("bridge-company-confirmation","private"); localStorage.setItem("bridge-target-compensation","private"); localStorage.setItem("theme","dark"); sessionStorage.setItem("skipwait.pending-chargebee-checkout","private");
    signOut.mockRejectedValueOnce(new Error("network")); renderMenu(); openMenu(); fireEvent.click(await screen.findByRole("menuitem",{name:"Sign out"}));
    await waitFor(()=>expect(signOut).toHaveBeenCalledTimes(1)); expect(localStorage.getItem("bridge-company-confirmation")).toBeNull(); expect(localStorage.getItem("bridge-target-compensation")).toBeNull(); expect(sessionStorage.getItem("skipwait.pending-chargebee-checkout")).toBeNull(); expect(localStorage.getItem("theme")).toBe("dark"); expect((await screen.findByRole("alert")).textContent).toContain("Sign out failed. Try again.");
  });
});
