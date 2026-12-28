// @vitest-environment jsdom
// REFER-claimed-review-load-error (D-1345): a failed GET /api/company-referrals/<id> on the claimed review
// (/referrer?request=:id) keeps the server's honest message (or a network sentence) with a Try again that
// re-reads the same request; only a 404 says the request is not available to this account.
import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Page from "./GoalReferrer";

vi.mock("@/lib/clarity", () => ({ trackClarityEvent: vi.fn() }));
vi.mock("@/hooks/useReferrerAccess", () => ({
  referrerAccessKey: (userId: string | null) => ["referrer-access", userId],
  useReferrerAccess: () => ({ status: "verified", access: { verified: true, domain: "acme.com", companyName: "Acme", companyInitials: "AC" } }),
}));
vi.mock("@/_core/auth", () => ({
  useAuth: () => ({ isLoaded: true, isSignedIn: true, userId: "12", getToken: vi.fn().mockResolvedValue("t") }),
  useUser: () => ({ user: { id: "12", emailAddresses: [{ emailAddress: "p@acme.com", verification: { status: "verified" } }] } }),
  SignInButton: ({ children }: { children?: React.ReactNode }) => <button type="button">{children}</button>,
}));
vi.mock("wouter", () => ({
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
  useLocation: () => ["/referrer", vi.fn()],
  useSearch: () => "request=77",
  Redirect: () => null,
}));
vi.mock("@/components/AccountMenu", () => ({ AccountMenu: () => <div>Account</div> }));
vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }));

const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const pending = { id: 77, status: "pending", targetRoleUrl: "https://careers.acme.com/jobs/1", companyDomain: "acme.com", candidateName: null, attachments: [{ mimeType: "application/pdf", fileSize: 10 }] };
const UNAVAILABLE = "This private request is not available to your verified employee account.";
const HONEST_500 = "We could not load this private referral request";
let read: () => Response | Promise<Response>;
let reads = 0;

beforeEach(() => {
  reads = 0;
  read = () => reply({ request: pending });
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    const path = String(url);
    if (path.endsWith("/api/company-referrals/77")) { reads += 1; return read(); }
    if (path.includes("/api/notifications")) return reply({ notifications: [] });
    return new Promise<never>(() => undefined);
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const renderPage = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><Page /></QueryClientProvider>);

describe("claimed review load failure (REFER-claimed-review-load-error, D-1345)", () => {
  it("a 500 keeps the server's own message and offers Try again, never the not-available sentence", async () => {
    read = () => reply({ error: HONEST_500 }, 500);
    renderPage();
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain(HONEST_500);
    expect(screen.queryByText(UNAVAILABLE)).toBeNull();
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
  });

  it("Try again re-reads the same request and opens the claimed review on success", async () => {
    read = () => (reads === 1 ? reply({ error: HONEST_500 }, 500) : reply({ request: pending }));
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("button", { name: /Approve referral/ })).toBeTruthy();
    expect(reads).toBe(2);
  });

  it("a 404 keeps the request-not-available sentence and shows no Try again", async () => {
    read = () => reply({ error: "This private request is not assigned to your verified employee account" }, 404);
    renderPage();
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toBe(UNAVAILABLE);
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });

  it("a dropped connection shows the honest network sentence with Try again", async () => {
    read = () => { throw new TypeError("Failed to fetch"); };
    renderPage();
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toBe("Unable to reach the server. Please check your connection and try again.");
    expect(screen.queryByText(UNAVAILABLE)).toBeNull();
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
  });
});

describe("claimed review passed state (REFER-claimed-review-passed-state, D-4250)", () => {
  it("the account's own open pass shows You passed privately and Return to My Company Inbox, never the not-available sentence", async () => {
    read = () => reply({ request: null, passedByYou: true, stillOpen: true });
    renderPage();
    expect(await screen.findByRole("heading", { name: "You passed privately." })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Return to My Company Inbox" }).getAttribute("href")).toBe("/inbox");
    expect(screen.queryByText(UNAVAILABLE)).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("a pass whose request is no longer open says so truthfully and still offers the inbox", async () => {
    read = () => reply({ request: null, passedByYou: true, stillOpen: false });
    renderPage();
    expect(await screen.findByRole("heading", { name: "You passed privately." })).toBeTruthy();
    expect(screen.getByText(/no longer open/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Return to My Company Inbox" }).getAttribute("href")).toBe("/inbox");
    expect(screen.queryByText(UNAVAILABLE)).toBeNull();
  });
});
