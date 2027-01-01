// @vitest-environment jsdom
// REFER-claim-deadline-refresh (D-200000000000000000000): opening an unclaimed pending ask on
// /conversation/:id auto-claims it and starts the 48-hour decision clock (D-038-A). The page
// must re-read the preview after the claim and show the server's own "Decide within N hours"
// line without a reload; a refused claim keeps its error and a failed or empty re-read invents
// no deadline.
import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ReferralConversation from "../ReferralConversation";

const { authState, userState, meState, go } = vi.hoisted(() => ({
  authState: { isSignedIn: true, userId: "12", getToken: vi.fn().mockResolvedValue("test-token") },
  userState: { user: { fullName: "Rahul K." as string | null } },
  meState: { data: { id: 9 } as { id: number } | undefined },
  go: vi.fn(),
}));

vi.mock("@/_core/auth", () => ({
  useAuth: () => authState,
  useUser: () => userState,
  SignInButton: ({ children }: { children?: React.ReactNode }) => <>{children}</>,
}));
vi.mock("@/lib/trpc", () => ({ trpc: { profile: { mine: { useQuery: () => ({ data: undefined }) } }, auth: { me: { useQuery: () => meState } } } }));
vi.mock("wouter", () => ({
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
  useLocation: () => ["/conversation/601", go],
  useRoute: () => [true, { requestId: "601" }],
}));
vi.mock("@/lib/sentry", async importOriginal => ({ ...(await importOriginal<typeof import("@/lib/sentry")>()), captureClientError: vi.fn() }));

const ACCESS_VERIFIED = { verifiedCompanyAccess: true, workEmailDomain: "acme.com", companyName: "Acme", companyInitials: "AC" };
const preview = {
  id: 601, title: "Product Designer", targetRoleUrl: "https://careers.acme.com/jobs/design", companyDomain: "acme.com",
  candidateName: "Asha R.", candidateMessage: "I have led two end-to-end redesigns.", status: "pending", attachments: [],
};
const DEADLINE = new Date(Date.now() + 48 * 3_600_000).toISOString();

const ok = (json: unknown) => ({ ok: true, status: 200, json: async () => json });
const fail = (status: number, error: string) => ({ ok: false, status, json: async () => ({ error }) });
const renderPage = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><ReferralConversation /></QueryClientProvider>);

function scenario(over: { refuseClaim?: boolean; initialDue?: string | null; postClaimDue?: string | null } = {}) {
  let claimed = false;
  let claimPosts = 0;
  let previewReads = 0;
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    const path = String(url);
    if (path.endsWith("/api/company-referrals/access")) return ok(ACCESS_VERIFIED);
    if (path.endsWith("/api/company-referrals/mine")) return ok({ requests: [] });
    if (path.endsWith("/api/referrer/work-email/renewal")) return ok({ renewalRequired: false });
    if (path.endsWith("/api/company-referrals/601/claim") && init?.method === "POST") {
      claimPosts += 1;
      if (over.refuseClaim) return fail(409, "You can hold 5 asks at once. Accept or pass one of them first.");
      claimed = true;
      return ok({ requestId: 601, claimed: true, replayed: false });
    }
    if (path.endsWith("/api/company-referrals/601/preview")) {
      previewReads += 1;
      const due = claimed ? over.postClaimDue : over.initialDue;
      return ok({ request: due ? { ...preview, decisionDueAt: due } : preview });
    }
    if (path.includes("/pre-accept-question")) return ok({ state: "unavailable" });
    if (path.includes("/evidence")) return ok({ requestId: 601, pinnedWork: [], pastEmployers: [], aiBrief: { state: "not_requested" } });
    if (path.includes("/conversation")) return ok({ messages: [] });
    return fail(404, "gone");
  });
  vi.stubGlobal("fetch", fetchMock);
  return { fetchMock, claimPosts: () => claimPosts, previewReads: () => previewReads };
}

beforeEach(() => {
  authState.isSignedIn = true;
  authState.getToken = vi.fn().mockResolvedValue("test-token");
  meState.data = { id: 9 };
  go.mockReset();
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("ReferralConversation post-claim decision deadline (REFER-claim-deadline-refresh)", () => {
  it("shows the server's deadline after the auto-claim re-reads the preview, without a reload", async () => {
    const s = scenario({ postClaimDue: DEADLINE });
    renderPage();
    expect(await screen.findByRole("heading", { level: 1, name: "Would you refer this person?" })).toBeTruthy();
    await waitFor(() => expect(document.querySelector('[data-testid="conversation-decision-due"]')?.textContent).toContain("Decide within 48 hours"));
    expect(s.claimPosts()).toBe(1);
    expect(s.previewReads()).toBeGreaterThanOrEqual(2);
  });

  it("renders an already-present deadline from an allocated preview", async () => {
    const s = scenario({ initialDue: DEADLINE, postClaimDue: DEADLINE });
    renderPage();
    expect(await screen.findByRole("heading", { level: 1, name: "Would you refer this person?" })).toBeTruthy();
    await waitFor(() => expect(document.querySelector('[data-testid="conversation-decision-due"]')?.textContent).toContain("Decide within 48 hours"));
    expect(s.claimPosts()).toBe(1);
  });

  it("keeps the original claim error and shows no deadline when the claim is refused", async () => {
    const s = scenario({ refuseClaim: true, postClaimDue: DEADLINE });
    renderPage();
    expect(await screen.findByText("You can hold 5 asks at once. Accept or pass one of them first.")).toBeTruthy();
    expect(document.querySelector('[data-testid="conversation-decision-due"]')).toBeNull();
    expect(s.claimPosts()).toBe(1);
    expect(s.previewReads()).toBe(1);
    expect(screen.getByRole("button", { name: /Accept & connect/ })).toBeTruthy();
  });

  it("shows no invented deadline and never blocks deciding when the re-read carries none", async () => {
    const s = scenario({ postClaimDue: null });
    renderPage();
    expect(await screen.findByRole("heading", { level: 1, name: "Would you refer this person?" })).toBeTruthy();
    await waitFor(() => expect(s.claimPosts()).toBe(1));
    expect(s.previewReads()).toBeGreaterThanOrEqual(2);
    expect(document.querySelector('[data-testid="conversation-decision-due"]')).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByRole("button", { name: /Accept & connect/ })).toBeTruthy();
  });
});
