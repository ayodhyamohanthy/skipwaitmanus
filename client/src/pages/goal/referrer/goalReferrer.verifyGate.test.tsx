// @vitest-environment jsdom
/**
 * REFER-verify-gate-copy (D-1022, red first): a signed-in referrer whose work email is not verified
 * yet sees the truthful acceptance boundary on /referrer's "Your next step" gate: the role and note can
 * be reviewed before choosing, the seeker's name and resume stay hidden until acceptance, and the resume opens
 * after acceptance only while document access is active. It never promises the resume or a forwardable
 * note before choosing (D-019(e), D-012(3)).
 */
import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Page from "./GoalReferrer";

const GATE_SENTENCE = "Confirm a company email with a one-time code to review the role and note before you choose. The seeker's name and resume stay hidden until you accept. After you accept, you can open the resume only while your document access is active.";
const { search } = vi.hoisted(() => ({ search: { value: "" } }));

vi.mock("@/hooks/useReferrerAccess", () => ({
  referrerAccessKey: (userId: string | null) => ["referrer-access", userId],
  useReferrerAccess: () => ({ status: "unverified", access: { verified: false, domain: "acme.com", companyName: "Acme", companyInitials: "AC" } }),
}));
vi.mock("@/_core/auth", () => ({
  useAuth: () => ({ isLoaded: true, isSignedIn: true, userId: "12", getToken: vi.fn().mockResolvedValue("t") }),
  useUser: () => ({ user: { id: "12", emailAddresses: [{ emailAddress: "p@gmail.com", verification: { status: "verified" } }] } }),
  SignInButton: ({ children }: { children?: React.ReactNode }) => <button type="button">{children}</button>,
}));
vi.mock("wouter", () => ({
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
  useLocation: () => ["/referrer", vi.fn()],
  useSearch: () => search.value,
  Redirect: () => null,
}));
vi.mock("@/components/AccountMenu", () => ({ AccountMenu: () => <div>Account</div> }));
vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }));

const renderGate = () => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><Page /></QueryClientProvider>,
);
beforeEach(() => {
  search.value = "";
  vi.stubGlobal("fetch", vi.fn(async (url: string) => String(url).includes("/api/notifications") ? { ok: true, status: 200, json: async () => ({ notifications: [] }) } : new Promise<never>(() => undefined)));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("goal /referrer verify gate copy (REFER-verify-gate-copy)", () => {
  it("states the acceptance boundary instead of promising the resume before choosing", async () => {
    renderGate();
    expect(await screen.findByText(/review the role and note before you choose/)).toBeTruthy();
    expect(screen.getByText("After you accept, you can open the resume only while your document access is active.", { exact: false })).toBeTruthy();
    expect(screen.queryByText(/see the request, resume/i)).toBeNull();
    expect(screen.queryByText(/forwardable note/i)).toBeNull();
    expect(screen.getByText(GATE_SENTENCE)).toBeTruthy();
  });

  it("does not describe the referrer's own name and resume as hidden", async () => {
    renderGate();
    await screen.findByRole("link", { name: /Verify your work email/ });
    expect(screen.queryByText(/Your name and resume/)).toBeNull();
  });

  it("keeps the /verify link with its accessible name and arrow", async () => {
    renderGate();
    const link = await screen.findByRole("link", { name: /Verify your work email/ });
    expect(link.getAttribute("href")).toBe("/verify");
    expect(link.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
  });

  it.each([
    { query: "company=acme.com", inviteCompany: "acme.com" },
    { query: "company=%20ACME.COM%20", inviteCompany: "acme.com" },
    { query: "company=careers.acme.co.uk&invite=coverage_123-abc", inviteCompany: "careers.acme.co.uk" },
  ])("keeps the encoded company /verify link for $query", async ({ query, inviteCompany }) => {
    search.value = query;
    renderGate();
    const link = await screen.findByRole("link", { name: /Verify your work email/ });
    expect(link.getAttribute("href")).toBe(`/verify?company=${encodeURIComponent(inviteCompany)}`);
    expect(link.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
  });
});
