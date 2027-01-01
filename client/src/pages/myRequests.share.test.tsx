// @vitest-environment jsdom
// SHARE-ui: My Requests offers the secondary Share this request action only while sharing is enabled.
import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const share = vi.hoisted(() => ({ enabled: true }));
vi.mock("@shared/requestSharing", async importOriginal => {
  const actual = await importOriginal<typeof import("@shared/requestSharing")>();
  return { ...actual, get REQUEST_SHARING_ENABLED() { return share.enabled; } };
});
const auth = vi.hoisted(() => ({ isLoaded: true, isSignedIn: true, userId: 4106 as number | null, getToken: vi.fn().mockResolvedValue("test-token"), openSignIn: vi.fn() }));
vi.mock("@/_core/auth", () => ({
  useAuth: () => auth,
  useUser: () => ({ user: { fullName: "Ada Byron", primaryEmailAddress: { emailAddress: "ada@example.com" }, emailAddresses: [] } }),
  SignInButton: ({ children }: { children?: React.ReactNode }) => <>{children}</>,
}));
vi.mock("@/hooks/useReferrerAccess", () => ({ useReferrerAccess: () => ({ status: "unverified" }) }));
vi.mock("wouter", () => ({
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
  useLocation: () => ["/requests", vi.fn()],
}));
vi.mock("sonner", () => ({ toast: vi.fn() }));
vi.mock("@/components/AccountMenu", () => ({ AccountMenu: () => <button type="button" aria-label="Account menu">AB</button> }));

import { MyRequestsView } from "./MyRequests";

const DAY = 24 * 60 * 60 * 1000;
const iso = (ms: number) => new Date(ms).toISOString();
const base = { targetRoleUrl: "https://careers.acme.com/jobs/design", companyDomain: "acme.com", companyName: null, companyInitials: null, queueStatus: null, referrerMessage: null, unreadMessageCount: 0, attachmentCount: 1 };
const openAsk = { ...base, id: 42, title: "Product Designer", status: "pending", referrerId: null, createdAt: iso(Date.now() - DAY), updatedAt: iso(Date.now() - DAY) };
const TEXT = "Anyone at Acme who can refer me for Product Designer? I'm on SkipWait.";

function stub() {
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    const path = String(url);
    if (path.endsWith("/share-link/preview")) return { ok: true, status: 200, json: async () => ({ companyName: "Acme", roleTitle: "Product Designer", text: TEXT, publicationDigest: "c".repeat(64) }) };
    if (path.endsWith("/share-link")) return { ok: true, status: 200, json: async () => ({ state: "none", expiresAt: null, canCreate: true }) };
    if (path.includes("/api/credits/summary")) return { ok: true, status: 200, json: async () => ({ summary: { totalAvailable: 4 } }) };
    if (init?.method === "POST" && path.includes("/share-link")) return { ok: true, status: 201, json: async () => ({ state: "created", companyName: "Acme", roleTitle: "Product Designer", text: TEXT, url: `https://skipwait.me/request-share/${"D".repeat(42)}A`, expiresAt: "2026-12-24T09:00:00.000Z" }) };
    return { ok: true, status: 200, json: async () => ({ requests: [openAsk], slots: { plan: "free", planLabel: "Free", open: 1, cap: 3, full: false, nextPlan: null } }) };
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

const renderPage = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MyRequestsView openToReferralsEnabled={false} /></QueryClientProvider>);

afterEach(() => { cleanup(); vi.unstubAllGlobals(); share.enabled = true; });

describe("My Requests share action", () => {
  it("offers the secondary Share this request action and opens the preview without changing Track", async () => {
    stub();
    renderPage();
    await screen.findByText("Product Designer");
    expect(screen.getByRole("link", { name: /View referral/ }).getAttribute("href")).toBe("/conversation/42");
    // PERF-phone-budget-2500-next: the share sheet loads on demand, so wait for its chunk.
    const shareButton = await screen.findByRole("button", { name: "Share this request" });
    expect(shareButton.className).not.toMatch(/bg-g-primary/);
    fireEvent.click(shareButton);
    await screen.findByText(TEXT);
  });

  it("renders no share action and makes no share request while the switch is off", async () => {
    share.enabled = false;
    const fetchMock = stub();
    renderPage();
    await screen.findByText("Product Designer");
    expect(screen.queryByRole("button", { name: "Share this request" })).toBeNull();
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes("share-link"))).toBe(false);
  });
});
