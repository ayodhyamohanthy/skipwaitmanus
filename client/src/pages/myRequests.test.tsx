// @vitest-environment jsdom
// GROUP-candidate-ui (D-413 §6.10, D-475): the candidate's approval entry on /requests.
// It appears only when the Group Plan API is on and a buyer proposal waits for this candidate's decision.
import React from "react";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MyRequestsView } from "./MyRequests";

const { go, getToken, auth, access } = vi.hoisted(() => ({
  go: vi.fn(),
  getToken: vi.fn().mockResolvedValue("test-token"),
  auth: { isLoaded: true, isSignedIn: true, openSignIn: vi.fn() },
  access: { status: "unverified" as "unverified" | "verified" | "signed-out" },
}));
vi.mock("@/_core/auth", () => ({
  useAuth: () => ({ isLoaded: auth.isLoaded, isSignedIn: auth.isSignedIn, userId: auth.isSignedIn ? 4106 : null, getToken, openSignIn: auth.openSignIn }),
  useUser: () => ({ user: auth.isSignedIn ? { fullName: "Ada Byron", primaryEmailAddress: { emailAddress: "ada@example.com" }, emailAddresses: [] } : null }),
  SignInButton: ({ children }: { children?: React.ReactNode }) => <>{children}</>,
}));
vi.mock("@/hooks/useReferrerAccess", () => ({ useReferrerAccess: () => access }));
vi.mock("wouter", () => ({
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode } & Record<string, unknown>) => <a href={href} {...rest}>{children}</a>,
  useLocation: () => ["/requests", go],
}));
vi.mock("sonner", () => ({ toast: vi.fn() }));
vi.mock("@/components/AccountMenu", () => ({ AccountMenu: () => <button type="button" aria-label="Account menu">AB</button> }));

const slots = { plan: "free", planLabel: "Free", open: 0, cap: 3, full: false, nextPlan: null };
const proposal = (over: Record<string, unknown> = {}) => ({
  version: 1, id: "33333333-3333-4333-8333-333333333333", groupId: "44444444-4444-4444-8444-444444444444",
  delegationId: "22222222-2222-4222-8222-222222222222", delegationRevision: 1, buyerId: 11, candidateId: 22,
  jobUrl: "https://jobs.example.invalid/role/1", companySlug: "cedar-labs", candidateMessage: "I shipped the billing rewrite.",
  documentIds: [], acceptedCost: { units: 1, band: "mid", source: [{ bucket: "free", units: 1, cycleKey: "2026-12" }] },
  quoteFingerprint: "a".repeat(64), idempotencyKey: "b".repeat(64),
  createdAt: "2026-12-19T10:00:00.000Z", expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
  state: "proposed", approvedAt: null, requestId: null, ...over,
});

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}><MyRequestsView openToReferralsEnabled={false} /></QueryClientProvider>);
}

function stub(proposals: unknown[] | null) {
  const fetchMock = vi.fn(async (url: string) => {
    const path = String(url);
    if (path.includes("/api/credits/summary")) return new Response(JSON.stringify({ summary: { totalAvailable: 4 } }), { status: 200 });
    if (path === "/api/group-plans/proposals") {
      return proposals === null
        ? new Response(JSON.stringify({ error: "Not found" }), { status: 404 })
        : new Response(JSON.stringify({ proposals }), { status: 200 });
    }
    if (path.includes("/api/company-referrals/mine")) return new Response(JSON.stringify({ requests: [], slots }), { status: 200 });
    return new Response(JSON.stringify({ error: "Not found" }), { status: 404 });
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

afterEach(() => { cleanup(); go.mockClear(); auth.openSignIn.mockClear(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); auth.isLoaded = true; auth.isSignedIn = true; access.status = "unverified"; });

describe("Group Plan approval entry on My referrals", () => {
  beforeEach(() => { vi.stubEnv("VITE_GROUP_PLAN", "true"); });

  it("BUG-3680: makes no Group Plan proposals request while VITE_GROUP_PLAN is off", async () => {
    vi.stubEnv("VITE_GROUP_PLAN", "false");
    const fetchMock = stub([proposal()]);
    renderPage();
    await screen.findByText("No referral requests yet.");
    expect(fetchMock.mock.calls.map(([url]) => String(url)).some(url => url.includes("/api/group-plans/proposals"))).toBe(false);
    expect(screen.queryByText("Group Plan proposals waiting for you")).toBeNull();
  });

  it("shows the entry and the permissions link when a buyer proposal waits for the candidate", async () => {
    stub([proposal(), proposal({ id: "55555555-5555-4555-8555-555555555555", state: "sent", requestId: 91 })]);
    renderPage();
    expect(await screen.findByText("Group Plan proposals waiting for you")).toBeTruthy();
    expect(screen.getByText(/1 buyer proposal needs your decision\./)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Review proposals" }).getAttribute("href")).toBe("/groups/permissions");
  });

  it("shows nothing when the Group Plan API is off (404) or no proposal waits", async () => {
    stub(null);
    renderPage();
    await screen.findByText("No referral requests yet.");
    expect(screen.queryByText("Group Plan proposals waiting for you")).toBeNull();
    cleanup();
    stub([proposal({ state: "sent", requestId: 91 })]);
    renderPage();
    await screen.findByText("No referral requests yet.");
    expect(screen.queryByText("Group Plan proposals waiting for you")).toBeNull();
  });

  it("does not count an expired proposal as waiting", async () => {
    stub([proposal({ expiresAt: new Date(Date.now() - 60_000).toISOString() })]);
    renderPage();
    await screen.findByText("No referral requests yet.");
    expect(screen.queryByText("Group Plan proposals waiting for you")).toBeNull();
  });
});
