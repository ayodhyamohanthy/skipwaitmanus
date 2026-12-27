// @vitest-environment jsdom
// SEEKER-request-inline-touch-targets (D-1422, D-1311, D-1350, DEVICE_PRINCIPLES §1 rule 2):
// /requests' full-capacity "See plans" link and the empty-tab circles link are plain inline
// anchors under the 44x44 phone target rule. Both gain a 44px-tall phone box while the
// copy, hrefs and desktop presentation stay unchanged.
import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MyRequestsView } from "./MyRequests";

const { go, getToken, auth } = vi.hoisted(() => ({
  go: vi.fn(),
  getToken: vi.fn().mockResolvedValue("test-token"),
  auth: { isLoaded: true, isSignedIn: true, openSignIn: vi.fn() },
}));

vi.mock("@/_core/auth", () => ({
  useAuth: () => ({ isLoaded: auth.isLoaded, isSignedIn: auth.isSignedIn, userId: auth.isSignedIn ? 4106 : null, getToken, openSignIn: auth.openSignIn }),
  useUser: () => ({ user: auth.isSignedIn ? { fullName: "Ada Byron", primaryEmailAddress: { emailAddress: "ada@example.com" }, emailAddresses: [] } : null }),
  SignInButton: ({ children }: { children?: React.ReactNode }) => <>{children}</>,
}));
vi.mock("@/hooks/useReferrerAccess", () => ({ useReferrerAccess: () => ({ status: "unverified" }) }));
vi.mock("wouter", () => ({
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
  useLocation: () => ["/requests", go],
}));
vi.mock("sonner", () => ({ toast: vi.fn() }));
vi.mock("@/components/AccountMenu", () => ({ AccountMenu: () => <button type="button" aria-label="Account menu">AB</button> }));

const NOW = Date.now();
const iso = (ms: number) => new Date(ms).toISOString();
const base = { targetRoleUrl: "https://careers.acme.com/jobs/role", companyDomain: "acme.com", companyName: null, companyInitials: null, queueStatus: null, referrerMessage: null, unreadMessageCount: 0, attachmentCount: 1 };
const request = (id: number, title: string, status: string) => ({ ...base, id, title, status, referrerId: null, createdAt: iso(NOW - 86_400_000), updatedAt: iso(NOW - 86_400_000) });
const fullSlots = { plan: "free", planLabel: "Free", open: 3, cap: 3, full: true, nextPlan: { id: "start", label: "Early to Mid", openRequests: 12 } };
const json = (body: unknown, status = 200) => ({ ok: status >= 200 && status < 300, status, url: "", json: async () => body });

function stubApi(requests: unknown[], slots: unknown, inboxBody: unknown = { interests: [], resumes: [] }) {
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const path = new URL(String(input), "http://localhost").pathname;
    if (path === "/api/company-referrals/mine") return json({ requests, slots });
    if (path === "/api/open-referrals/seeker/interests") return json(inboxBody);
    if (path === "/api/credits/summary") return json({ summary: { totalAvailable: 4 } });
    return json({});
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MyRequestsView openToReferralsEnabled />
    </QueryClientProvider>,
  );
}

const phoneBox = (link: HTMLElement) => (link.getAttribute("class") ?? "").split(/\s+/);
const expectPhoneBox = (link: HTMLElement) => {
  expect(phoneBox(link)).toEqual(expect.arrayContaining(["max-gdesk:inline-flex", "max-gdesk:min-h-11", "max-gdesk:items-center"]));
};

afterEach(() => {
  cleanup();
  go.mockClear();
  vi.unstubAllGlobals();
  auth.isLoaded = true;
  auth.isSignedIn = true;
});

describe("SEEKER-request-inline-touch-targets: /requests links carry a 44px phone hit area", () => {
  it("gives the full-capacity See plans link the phone hit area and keeps its label and href", async () => {
    stubApi([request(51, "Role A", "pending"), request(52, "Role B", "pending"), request(53, "Role C", "pending")], fullSlots);
    renderPage();
    const link = await screen.findByRole("link", { name: "See plans" });
    expectPhoneBox(link);
    expect(link.getAttribute("href")).toBe("/plans");
    expect(link.textContent).toBe("See plans");
  });

  it("gives the empty-tab circles link the phone hit area and keeps its label and href", async () => {
    stubApi([], { plan: "free", planLabel: "Free", open: 0, cap: 3, full: false, nextPlan: null });
    renderPage();
    const link = await screen.findByRole("link", { name: "Get referred by people you already know in your circles" });
    expectPhoneBox(link);
    expect(link.getAttribute("href")).toBe("/circles");
    expect(link.textContent).toBe("Get referred by people you already know in your circles");
  });
});
