// @vitest-environment jsdom
// REFER-claimed-review-clarify (D-23000): the released pre-accept anonymous question on the claimed review page
// (/referrer?request=:id) the "A referral request is waiting for you" email lands on. Opening a pending request
// claims it once (the server's idempotent claim:<userId> operation) and mounts the existing PreAcceptQuestionPanel
// after the claim, so the panel reads can_ask instead of unavailable; a refusal stays visible and never blocks
// reading or deciding.
import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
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
const deadline = new Date(Date.now() + 30 * 3_600_000).toISOString();
const pending = { id: 901, status: "pending", targetRoleUrl: "https://careers.acme.com/jobs/901", companyDomain: "acme.com", candidateName: null, attachments: [], decisionDueAt: deadline };
let detail: Record<string, unknown>;
let readState: unknown;
let refuseClaim = false;
let claimed = false;
const claimPosts: Array<{ url: string; method?: string }> = [];
const questionReads: string[] = [];

beforeEach(() => {
  detail = pending;
  readState = { state: "can_ask", claimEventId: 7, replyDeadlineAt: deadline };
  refuseClaim = false;
  claimed = false;
  claimPosts.length = 0;
  questionReads.length = 0;
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const path = String(url);
    if (path.endsWith("/api/company-referrals/901/claim") && init?.method === "POST") {
      claimPosts.push({ url: path, method: init.method });
      if (refuseClaim) return reply({ error: "You can hold 5 asks at once. Accept or pass one of them first." }, 409);
      claimed = true;
      return reply({ requestId: 901, claimed: true, replayed: false });
    }
    if (path.endsWith("/api/company-referrals/901/pre-accept-question")) {
      questionReads.push(path);
      return reply(claimed && readState ? readState : { state: "unavailable" });
    }
    if (path.endsWith("/api/company-referrals/901")) return reply({ request: detail });
    if (path.includes("/api/notifications")) return reply({ notifications: [] });
    return new Promise<never>(() => undefined);
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const renderPage = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><Page /></QueryClientProvider>);

describe("claimed review pre-accept question (REFER-claimed-review-clarify, D-23000)", () => {
  it("claims the pending request exactly once and then offers the released anonymous question", async () => {
    renderPage();
    const ask = await screen.findByRole("button", { name: "Ask one anonymous question" });
    expect(ask).toBeTruthy();
    expect(claimPosts).toHaveLength(1);
    expect(claimPosts[0]).toMatchObject({ url: "/api/company-referrals/901/claim", method: "POST" });
    expect(questionReads.length).toBeGreaterThan(0);
    // Opening the composer and re-rendering the same review posts no second claim.
    fireEvent.click(ask);
    expect(await screen.findByLabelText("Your question")).toBeTruthy();
    await waitFor(() => expect(claimPosts).toHaveLength(1));
  });

  it("a 409 cap refusal shows the server's message in the page alert and keeps Approve and Decline usable", async () => {
    refuseClaim = true;
    renderPage();
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("You can hold 5 asks at once. Accept or pass one of them first.");
    expect(screen.getByRole("button", { name: /Approve referral/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Decline respectfully" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Ask one anonymous question" })).toBeNull();
    expect(claimPosts).toHaveLength(1);
  });

  it("a claim that succeeds with an unavailable read renders no panel and no error", async () => {
    readState = { state: "unavailable" };
    renderPage();
    expect(await screen.findByRole("button", { name: /Approve referral/ })).toBeTruthy();
    await waitFor(() => expect(claimPosts).toHaveLength(1));
    expect(document.querySelector('[data-testid="pre-accept-question"]')).toBeNull();
    expect(screen.queryByRole("button", { name: "Ask one anonymous question" })).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("an accepted detail posts no claim and makes no pre-accept-question read", async () => {
    detail = { ...pending, status: "approved", candidateName: "Maya Rao", vouchBasis: "known_work", attachments: [] };
    renderPage();
    expect(await screen.findByText("Referral approved.")).toBeTruthy();
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    expect(claimPosts).toHaveLength(0);
    expect(questionReads).toHaveLength(0);
  });
});
