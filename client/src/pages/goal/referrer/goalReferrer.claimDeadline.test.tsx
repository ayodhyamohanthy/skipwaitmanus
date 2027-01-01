// @vitest-environment jsdom
// REFER-claim-deadline-refresh (D-200000000000000000000): on /referrer?request=:id a pending
// directly assigned request is claimed on open (D-4600), which starts the 48-hour decision
// clock. The page must re-read the request after the claim so ClaimedReview renders the
// server's own "Decide within N hours" line without a reload; a refusal keeps its alert and a
// failed or empty re-read invents no deadline.
import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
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
  useSearch: () => "request=901",
  Redirect: () => null,
}));
vi.mock("@/components/AccountMenu", () => ({ AccountMenu: () => <div>Account</div> }));
vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }));

const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const DEADLINE = new Date(Date.now() + 48 * 3_600_000).toISOString();
const pending = { id: 901, status: "pending", targetRoleUrl: "https://careers.acme.com/jobs/901", companyDomain: "acme.com", candidateName: null, attachments: [] };

let claimPosts = 0;
let detailReads = 0;

function scenario(over: { refuseClaim?: boolean; postClaimDue?: string | null } = {}) {
  let claimed = false;
  claimPosts = 0;
  detailReads = 0;
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const path = String(url);
    if (path.endsWith("/api/company-referrals/901/claim") && init?.method === "POST") {
      claimPosts += 1;
      if (over.refuseClaim) return reply({ error: "You can hold 5 asks at once. Accept or pass one of them first." }, 409);
      claimed = true;
      return reply({ requestId: 901, claimed: true, replayed: false });
    }
    if (path.endsWith("/api/company-referrals/901/pre-accept-question")) return reply({ state: "unavailable" });
    if (path.endsWith("/api/company-referrals/901")) {
      detailReads += 1;
      const due = claimed ? over.postClaimDue : null;
      return reply({ request: due ? { ...pending, decisionDueAt: due } : pending });
    }
    if (path.includes("/api/notifications")) return reply({ notifications: [] });
    return new Promise<never>(() => undefined);
  }));
}

const renderPage = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><Page /></QueryClientProvider>);

beforeEach(() => { scenario(); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("GoalReferrer post-claim decision deadline (REFER-claim-deadline-refresh)", () => {
  it("shows the server's deadline after the claim re-reads the request, without a reload", async () => {
    scenario({ postClaimDue: DEADLINE });
    renderPage();
    expect(await screen.findByText("Decide within 48 hours")).toBeTruthy();
    expect(claimPosts).toBe(1);
    await waitFor(() => expect(detailReads).toBeGreaterThanOrEqual(2));
  });

  it("keeps the refusal alert and shows no deadline when the claim is refused", async () => {
    scenario({ refuseClaim: true, postClaimDue: DEADLINE });
    renderPage();
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect((await screen.findByRole("alert")).textContent).toContain("You can hold 5 asks at once. Accept or pass one of them first.");
    expect(screen.queryByText(/Decide within/)).toBeNull();
    expect(claimPosts).toBe(1);
    expect(detailReads).toBe(1);
    expect(screen.getByRole("button", { name: /Approve referral/ })).toBeTruthy();
  });

  it("shows no invented deadline and keeps deciding usable when the re-read carries none", async () => {
    scenario({ postClaimDue: null });
    renderPage();
    expect(await screen.findByRole("button", { name: /Approve referral/ })).toBeTruthy();
    await waitFor(() => expect(claimPosts).toBe(1));
    await waitFor(() => expect(detailReads).toBeGreaterThanOrEqual(2));
    expect(screen.queryByText(/Decide within/)).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
