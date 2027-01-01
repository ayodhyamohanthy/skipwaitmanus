// @vitest-environment jsdom
// OPEN-interest-inbox tabs (D-425 rule 10, D-480): Interested in you · Pending ·
// Shortlisted · Closed, with exact mapping of existing request states and the switch-off
// layout preserved. The inbox panel's own journeys live in interestedInYou.test.tsx.
import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import MyRequests, { MyRequestsView, requestTabFor } from "./MyRequests";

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
const REF = "11111111-1111-4111-8111-111111111111";
const inbox = {
  interests: [{
    interestRef: REF, companySlug: "globex", companyName: "Globex", targetRole: { catalogJobId: 9, title: "Staff Engineer" },
    state: "open", createdAt: "2026-12-17T09:59:00.000Z", expiresAt: "2026-12-31T09:59:00.000Z", referralRequestId: null,
  }],
  resumes: [{ id: 5, fileName: "Resume.pdf" }],
};
const slots = { plan: "free", planLabel: "Free", open: 2, cap: 3, full: false };
const json = (body: unknown, status = 200) => ({ ok: status >= 200 && status < 300, status, url: "", json: async () => body });

function stubApi(requests = [request(42, "Pending Role", "pending"), request(43, "Shortlisted Role", "approved"), request(44, "Referred Role", "intro_made"), request(45, "Declined Role", "declined")], inboxBody: unknown = inbox, inboxStatus = 200) {
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const path = new URL(String(input), "http://localhost").pathname;
    if (path === "/api/company-referrals/mine") return json({ requests, slots });
    if (path === "/api/open-referrals/seeker/interests") return json(inboxBody, inboxStatus);
    if (path === "/api/credits/summary") return json({ summary: { totalAvailable: 4 } });
    if (path === "/api/company-referrals/quote") return json({ level: 3, cost: 1, totalAvailable: 2, shortfall: 0, coverageStatus: "covered", acceptedCost: { units: 1, band: "mid", source: [{ bucket: "free", units: 1, cycleKey: "2026-12" }] } });
    return json({});
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function renderPage(openToReferralsEnabled = true) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MyRequestsView openToReferralsEnabled={openToReferralsEnabled} />
    </QueryClientProvider>,
  );
}

afterEach(() => {
  cleanup();
  go.mockClear();
  vi.unstubAllGlobals();
  auth.isLoaded = true;
  auth.isSignedIn = true;
});

describe("OPEN interest inbox tabs on /requests", () => {
  it("maps request states to the four-tab contract", () => {
    expect(requestTabFor({ status: "pending" })).toBe("Pending");
    expect(requestTabFor({ status: "approved" })).toBe("Shortlisted");
    for (const status of ["intro_made", "declined", "withdrawn", "closed", "interview", "offer"] as const) {
      expect(requestTabFor({ status })).toBe("Closed");
    }
  });

  it("shows all four tabs with live counts and the interested-in-you panel first", async () => {
    stubApi();
    renderPage();
    await screen.findByText("Globex");
    const tabs = screen.getAllByRole("tab");
    expect(tabs.map(tab => tab.textContent)).toEqual(["Interested in you1", "Pending1", "Shortlisted1", "Closed2"]);
    expect(screen.getByText("Staff Engineer")).toBeTruthy();
    expect(screen.getByRole("tab", { name: /Interested in you/ }).getAttribute("aria-selected")).toBe("true");
    expect(document.querySelectorAll("main .bg-g-primary").length).toBeLessThanOrEqual(1);
  });

  it("opens on the seeker's own requests when no interest is waiting", async () => {
    stubApi(undefined, { interests: [], resumes: [] });
    renderPage();
    await screen.findByText("Pending Role");
    expect(screen.getByRole("tab", { name: /Pending/ }).getAttribute("aria-selected")).toBe("true");
    expect(within(screen.getByRole("tabpanel")).getByText("Pending Role")).toBeTruthy();
  });

  it("opens on the first tab that holds a request, such as an accepted one", async () => {
    stubApi([request(43, "Shortlisted Role", "approved")], { interests: [], resumes: [] });
    renderPage();
    await screen.findByText("Shortlisted Role");
    expect(screen.getByRole("tab", { name: /Shortlisted/ }).getAttribute("aria-selected")).toBe("true");
  });

  it("never hides the seeker's requests behind a failed inbox, which stays inside its own tab", async () => {
    stubApi(undefined, { code: "identity_unavailable", error: "Your account is not available for this right now." }, 403);
    renderPage();
    await screen.findByText("Pending Role");
    expect(screen.getByRole("tab", { name: /Pending/ }).getAttribute("aria-selected")).toBe("true");
    expect(screen.queryByRole("alert")).toBeNull();
    fireEvent.click(screen.getByRole("tab", { name: /Interested in you/ }));
    const alert = await within(screen.getByRole("tabpanel")).findByRole("alert");
    expect(within(alert).getByRole("button", { name: "Try again" })).toBeTruthy();
  });

  it("switches tabs by click and arrow key, showing the requests in each state", async () => {
    stubApi();
    renderPage();
    await screen.findByText("Globex");
    fireEvent.click(screen.getByRole("tab", { name: /Pending/ }));
    const panel = screen.getByRole("tabpanel");
    expect(within(panel).getByText("Pending Role")).toBeTruthy();
    expect(within(panel).queryByText("Shortlisted Role")).toBeNull();
    fireEvent.keyDown(screen.getByRole("tab", { name: /Pending/ }), { key: "ArrowRight" });
    expect(screen.getByRole("tab", { name: /Shortlisted/ }).getAttribute("aria-selected")).toBe("true");
    expect(within(screen.getByRole("tabpanel")).getByText("Shortlisted Role")).toBeTruthy();
    fireEvent.click(screen.getByRole("tab", { name: /Closed/ }));
    const closed = screen.getByRole("tabpanel");
    expect(within(closed).getByText("Referred Role")).toBeTruthy();
    expect(within(closed).getByText("Declined Role")).toBeTruthy();
    expect(within(closed).queryByText("Pending Role")).toBeNull();
  });

  it("shows an honest empty state for a tab with no requests", async () => {
    stubApi([request(42, "Pending Role", "pending")]);
    renderPage();
    await screen.findByText("Globex");
    fireEvent.click(screen.getByRole("tab", { name: /Shortlisted/ }));
    expect(screen.getByText("No accepted referrals yet.")).toBeTruthy();
  });

  it("keeps the existing Active and Closed layout and skips the inbox request while the switch is off", async () => {
    const fetchMock = stubApi();
    renderPage(false);
    await screen.findByText("Pending Role");
    expect(screen.queryByRole("tablist")).toBeNull();
    expect(screen.getByRole("heading", { name: /Active/ })).toBeTruthy();
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes("/api/open-referrals/seeker/interests"))).toBe(false);
  });

  it("mounts the released default export with the four tabs and the inbox request", async () => {
    const fetchMock = stubApi();
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<QueryClientProvider client={client}><MyRequests /></QueryClientProvider>);
    await screen.findByText("Globex");
    expect(screen.getAllByRole("tab")).toHaveLength(4);
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes("/api/open-referrals/seeker/interests"))).toBe(true);
  });

  it("renders the next-step block and its Skippy entry as soon as the requests read resolves, without waiting for the open-referrals inbox read (BUG-4356)", async () => {
    let releaseInbox: (() => void) | undefined;
    vi.stubGlobal("fetch", vi.fn((input: RequestInfo | URL) => {
      const path = new URL(String(input), "http://localhost").pathname;
      if (path === "/api/company-referrals/mine") return Promise.resolve(json({ requests: [request(42, "Pending Role", "pending")], slots }));
      if (path === "/api/open-referrals/seeker/interests") return new Promise(resolve => { releaseInbox = () => resolve(json(inbox)); });
      if (path === "/api/skippie/access") return Promise.resolve(json({ available: true }));
      return Promise.resolve(json({}));
    }));
    renderPage();
    expect(await screen.findByRole("heading", { name: "Your next step" })).toBeTruthy();
    expect(await screen.findByTestId("skippy-entry")).toBeTruthy();
    expect(screen.queryByRole("tab")).toBeNull();
    await act(async () => { releaseInbox?.(); });
    expect(await screen.findByRole("tab", { name: /Interested in you/ })).toBeTruthy();
  });
});
