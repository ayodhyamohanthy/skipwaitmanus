// @vitest-environment jsdom
// REFER-conversation-unverified-gate (D-1407; red first): a signed-in account without a verified
// work email who opens /conversation/:id (the server answers preview and detail with 404) sees the
// Verify your work email gate carrying the conversation path through /verify, not the seeker
// "This thread isn't available." card with a Try again that can never pass.
import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ReferralConversation from "../ReferralConversation";

const { authState, userState, meState, go } = vi.hoisted(() => ({
  authState: { isSignedIn: true, userId: "12", getToken: vi.fn().mockResolvedValue("test-token") },
  userState: { user: { fullName: null as string | null } },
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

const ACCESS_UNVERIFIED = { verifiedCompanyAccess: false, workEmailDomain: null };
const ACCESS_VERIFIED = { verifiedCompanyAccess: true, workEmailDomain: "acme.com", companyName: "Acme", companyInitials: "AC" };
const seekerPending = {
  id: 601, title: "Product Designer", pitch: "I have led two end-to-end redesigns.", targetRoleUrl: "https://careers.acme.com/jobs/design",
  companyDomain: "acme.com", status: "pending", referrerId: null, queueStatus: null, referrerMessage: null, unreadMessageCount: 0,
  createdAt: "2026-09-01T08:00:00.000Z", updatedAt: "2026-09-01T08:00:00.000Z", attachmentCount: 0,
};
const NOT_AVAILABLE = "This private request is not available to your verified company account";
const NOT_ASSIGNED = "This private request is not assigned to your verified employee account";

const ok = (json: unknown) => ({ ok: true, status: 200, json: async () => json });
const fail = (status: number, error: string) => ({ ok: false, status, json: async () => ({ error }) });
const renderPage = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><ReferralConversation /></QueryClientProvider>);
const stubApi = (access: unknown, requests: unknown[] = []) => {
  const fetchMock = vi.fn(async (url: string) => {
    const path = String(url);
    if (path.endsWith("/api/company-referrals/access")) return ok(access);
    if (path.endsWith("/api/company-referrals/mine")) return ok({ requests });
    if (path.endsWith("/api/referrer/work-email/renewal")) return ok({ renewalRequired: false });
    if (path.endsWith("/preview")) return fail(404, NOT_AVAILABLE);
    if (path.endsWith("/601")) return fail(404, NOT_ASSIGNED);
    return fail(404, "gone");
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
};

beforeEach(() => {
  authState.isSignedIn = true;
  authState.getToken = vi.fn().mockResolvedValue("test-token");
  meState.data = { id: 9 };
  go.mockReset();
  window.history.replaceState({}, "", "/conversation/601");
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("ReferralConversation unverified work-email gate (REFER-conversation-unverified-gate)", () => {
  it("shows the Verify your work email gate with the conversation return path instead of the dead-end error card", async () => {
    stubApi(ACCESS_UNVERIFIED);
    renderPage();
    expect(await screen.findByText("Verify your work email.")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Add work email" }).getAttribute("href")).toBe("/verify?returnTo=%2Fconversation%2F601");
    expect(screen.queryByText("This thread isn’t available.")).toBeNull();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });

  it("keeps the from=inbox query in the verify return path", async () => {
    window.history.replaceState({}, "", "/conversation/601?from=inbox");
    stubApi(ACCESS_UNVERIFIED);
    renderPage();
    expect(await screen.findByText("Verify your work email.")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Add work email" }).getAttribute("href")).toBe("/verify?returnTo=%2Fconversation%2F601%3Ffrom%3Dinbox");
  });

  it("keeps a seeker's own request as the seeker conversation with no verify gate", async () => {
    stubApi(ACCESS_UNVERIFIED, [seekerPending]);
    renderPage();
    expect(await screen.findByText(/Product Designer/)).toBeTruthy();
    expect(screen.queryByText("Verify your work email.")).toBeNull();
    expect(screen.queryByRole("link", { name: "Add work email" })).toBeNull();
  });

  it("keeps the ordinary retryable error card for a verified account's unavailable thread", async () => {
    stubApi(ACCESS_VERIFIED);
    renderPage();
    expect(await screen.findByText("This thread isn’t available.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
    expect(screen.queryByText("Verify your work email.")).toBeNull();
  });
});
