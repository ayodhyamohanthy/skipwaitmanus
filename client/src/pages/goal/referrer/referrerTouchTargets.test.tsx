// @vitest-environment jsdom
// REFER-signin-touch-targets (D-1084, DEVICE_PRINCIPLES §1 rule 2): every interactive target on
// the referrer sign-in surfaces is at least 44x44 on a phone. The disclosure summaries and text
// buttons carry .g-hit (the 44px hit area, index.css:473-474) and the two dialog close buttons
// carry max-gdesk:size-11 (44px on phones, 32px desktop unchanged).
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EMPLOYER_RULES_POINTS } from "@shared/employerRulesCopy";
import { rememberSignInEmail } from "@/lib/rememberedSignInEmail";
import { ReferrerFearsMarks } from "@/components/refer/ReferrerFears";
import { ReferDoorBand } from "@/components/refer/ReferDoorBand";
import { GoalOtpSignIn } from "./GoalOtpSignIn";
import { GoalReferrerCodeForm } from "../sign-in/GoalReferrerCodeForm";
import GoalReferrer from "./GoalReferrer";

const { authState, go, search } = vi.hoisted(() => ({
  authState: { isLoaded: true, isSignedIn: false, userId: "12", getToken: vi.fn().mockResolvedValue("test-token") },
  go: vi.fn(),
  search: { value: "" },
}));
vi.mock("@/_core/auth", () => ({
  useAuth: () => authState,
  useUser: () => ({ user: null }),
  SignInButton: ({ children }: { children?: React.ReactNode }) => <button type="button">{children ?? "Sign in"}</button>,
}));
vi.mock("wouter", () => ({
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
  useLocation: () => ["/referrer", go],
  useSearch: () => search.value,
}));
vi.mock("@simplewebauthn/browser", () => ({
  browserSupportsWebAuthn: () => false,
  browserSupportsWebAuthnAutofill: async () => false,
  startAuthentication: vi.fn(),
  startRegistration: vi.fn(),
}));

const ok = (json: unknown) => ({ ok: true, status: 200, json: async () => json });
const ACCESS = { verifiedCompanyAccess: true, workEmailDomain: "acme.com", companyName: "Acme", companyInitials: "A" };
const PREFS = { preferences: { referralCapacity: 3, preferAreas: ["Design"], referrerVisibility: "anon", notifyNewAsk: true, paused: false } };

function stubFetch() {
  vi.stubGlobal("fetch", vi.fn(async (input: string) => {
    const path = String(input);
    if (path.endsWith("/access")) return ok(ACCESS);
    if (path.endsWith("/referrer-preferences")) return ok(PREFS);
    if (path.includes("/api/auth/passkey/referrer/availability")) return ok({ enabled: false });
    if (path.includes("/api/company-referrals/inbox")) return { ok: false, status: 403, json: async () => ({ error: "Verify your work email to view private company requests." }) };
    return ok({});
  }));
}

const renderWithQuery = (ui: React.ReactElement) =>
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })}>{ui}</QueryClientProvider>);

const classesOf = (el: Element | null) => el?.className ?? "";

beforeEach(() => {
  authState.isLoaded = true;
  authState.isSignedIn = false;
  search.value = "";
  window.localStorage.clear();
  window.sessionStorage.clear();
  stubFetch();
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); go.mockClear(); });

describe("REFER-signin-touch-targets: disclosure summaries and text buttons carry the 44px hit area", () => {
  it("gives every employer-rules summary a 44px hit area", () => {
    const { container } = render(<ReferrerFearsMarks />);
    const summaries = Array.from(container.querySelectorAll("summary"));
    expect(summaries).toHaveLength(EMPLOYER_RULES_POINTS.length);
    for (const summary of summaries) expect(classesOf(summary)).toContain("g-hit");
  });

  it("gives every /refer band summary a 44px hit area", () => {
    const { container } = render(<ReferDoorBand />);
    const summaries = Array.from(container.querySelectorAll('[data-testid="refer-facts"] summary'));
    expect(summaries).toHaveLength(EMPLOYER_RULES_POINTS.length);
    for (const summary of summaries) expect(classesOf(summary)).toContain("g-hit");
  });

  it("gives the /referrer dialog's How it works summary and text buttons a 44px hit area", () => {
    rememberSignInEmail("referrer", "ref@acme.com");
    render(<GoalOtpSignIn />);
    const howItWorks = Array.from(document.querySelectorAll("details")).find(details => details.querySelector("summary")?.textContent === "How it works");
    expect(classesOf(howItWorks?.querySelector("summary") ?? null)).toContain("g-hit");
    expect(classesOf(screen.getByRole("button", { name: "Not you? Forget this email" }))).toContain("g-hit");
    expect(classesOf(screen.getByRole("button", { name: "Sign in with password instead" }))).toContain("g-hit");
  });

  it("gives the /sign-in referrer form's text buttons a 44px hit area", () => {
    rememberSignInEmail("referrer", "ref@acme.com");
    render(<GoalReferrerCodeForm />);
    expect(classesOf(screen.getByRole("button", { name: "Not you? Forget this email" }))).toContain("g-hit");
    expect(classesOf(screen.getByRole("button", { name: "Sign in with password instead" }))).toContain("g-hit");
  });
});

describe("REFER-workspace-nav-touch-targets: the workspace nav and Your private impact link carry the 44px hit area", () => {
  it("gives the three workspace nav links a 44px hit area", async () => {
    renderWithQuery(<GoalReferrer />);
    // The sign-in dialog auto-opens signed out and makes the background inert (D-1094); the links are still there.
    const nav = await screen.findByRole("navigation", { name: "Referrer workspace", hidden: true });
    const links = within(nav).getAllByRole("link", { hidden: true });
    expect(links.map(link => link.textContent)).toEqual(["Overview", "Request queue", "Setup & capacity"]);
    for (const link of links) expect(classesOf(link)).toContain("g-hit");
  });

  it("gives the Your private impact link a 44px hit area", async () => {
    renderWithQuery(<GoalReferrer />);
    const impact = await screen.findByRole("link", { name: /Your private impact/, hidden: true });
    expect(classesOf(impact)).toContain("g-hit");
  });
});

describe("REFER-signin-touch-targets: both /referrer dialog close buttons are 44px on phones", () => {
  it("keeps the 32px desktop box and adds the 44px phone size on the sign-in dialog", async () => {
    renderWithQuery(<GoalReferrer />);
    const close = await screen.findByRole("button", { name: "Close setup" });
    expect(classesOf(close)).toContain("h-8");
    expect(classesOf(close)).toContain("w-8");
    expect(classesOf(close)).toContain("max-gdesk:size-11");
  });

  it("keeps the 32px desktop box and adds the 44px phone size on the setup dialog", async () => {
    authState.isSignedIn = true;
    renderWithQuery(<GoalReferrer />);
    fireEvent.click(await screen.findByRole("button", { name: /Set up as a referrer/ }));
    await waitFor(() => expect(screen.getByRole("dialog")).toBeTruthy());
    const close = screen.getByRole("button", { name: "Close setup" });
    expect(classesOf(close)).toContain("h-8");
    expect(classesOf(close)).toContain("w-8");
    expect(classesOf(close)).toContain("max-gdesk:size-11");
  });
});
