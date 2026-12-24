// @vitest-environment jsdom
// ADMIN-bonuses-next-step (D-150, D-528): /admin/bonuses opens with the goal line,
// one "Your next step" block and exactly one black commit that opens the first
// listed company's Edit form and focuses it. Synthetic fixtures only.
import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { assertGoalPage } from "@/test/goalPageContract";
import GoalAdminBonuses, { GOAL_PAGE } from "./GoalAdminBonuses";

const { authState } = vi.hoisted(() => ({
  authState: { isSignedIn: true, getToken: vi.fn().mockResolvedValue("test-token"), openSignIn: vi.fn() },
}));
vi.mock("@/_core/auth", () => ({ useAuth: () => ({ isLoaded: true, ...authState }) }));

const rows = [
  { company: { id: 10, slug: "wipro", name: "Wipro", initials: "W", status: "listed" }, bonus: { amountMinor: 5_000_000, currency: "INR", upTo: false, scopeNote: null, sourceUrl: "https://www.wipro.com/careers/referrals", sourceHost: "www.wipro.com", checkedAt: "2026-11-01T00:00:00.000Z", stale: false }, openReports: 1 },
  { company: { id: 11, slug: "tcs", name: "TCS", initials: "T", status: "listed" }, bonus: null, openReports: 0 },
];

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}><GoalAdminBonuses /></QueryClientProvider>);
}

function stubFetch({ bonuses = rows, reports = [], status = 200 }: { bonuses?: unknown[]; reports?: unknown[]; status?: number } = {}) {
  const fetchMock = vi.fn(async (url: string, _init?: RequestInit) => {
    if (status !== 200) return { ok: false, status, json: async () => ({ error: "Administrator access is required" }) } as Response;
    if (url === "/api/admin/company-bonuses") return { ok: true, status: 200, json: async () => ({ bonuses }) } as Response;
    if (url.startsWith("/api/admin/company-bonus-reports")) return { ok: true, status: 200, json: async () => ({ reports }) } as Response;
    return { ok: true, status: 200, json: async () => ({ ok: true }) } as Response;
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

beforeEach(() => {
  authState.isSignedIn = true;
  authState.openSignIn.mockClear();
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("goal /admin/bonuses (ADMIN-bonuses-next-step)", () => {
  it("signed out: goal line, one next step to sign in, nothing fetched", () => {
    authState.isSignedIn = false;
    const fetchMock = stubFetch();
    const { container } = renderPage();
    expect(screen.getByRole("heading", { level: 1, name: GOAL_PAGE.goalLine })).toBeTruthy();
    assertGoalPage(container, GOAL_PAGE);
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect(authState.openSignIn).toHaveBeenCalledTimes(1);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("a 403 keeps the honest denial and never shows a bonus figure", async () => {
    const fetchMock = stubFetch({ status: 403 });
    renderPage();
    await waitFor(() => expect(screen.getAllByText(/administrator access is required/i).length).toBeGreaterThan(0));
    expect(fetchMock).toHaveBeenCalledWith("/api/admin/company-bonuses", expect.anything());
    expect(screen.queryByText(/₹50,000/)).toBeNull();
  });

  it("after loading, opens with the goal line, one next step and one black commit that focuses the first company's Edit form", async () => {
    const fetchMock = stubFetch();
    const { container } = renderPage();
    await screen.findByText("Wipro");
    assertGoalPage(container, GOAL_PAGE);
    expect(screen.getByText(/skipwait\.me never pays referrers/i)).toBeTruthy();
    const commits = container.querySelectorAll("[data-g-primary]");
    expect(commits).toHaveLength(1);
    const commit = screen.getByRole("button", { name: "Edit Wipro figure" });
    expect(commits[0]).toBe(commit);
    expect(screen.getByText(/Start with Wipro/i)).toBeTruthy();
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === "PUT")).toBe(false);
    fireEvent.click(commit);
    const amount = screen.getByRole<HTMLInputElement>("textbox", { name: /^amount$/i });
    expect(amount.value).toBe("50000");
    await waitFor(() => expect(document.activeElement).toBe(amount));
  });

  it("empty list: the next step stays real and points to the review queue", async () => {
    stubFetch({ bonuses: [] });
    const { container } = renderPage();
    await screen.findByText("No open reports.");
    assertGoalPage(container, GOAL_PAGE);
    const link = screen.getByRole("link", { name: "Open the review queue" });
    expect(link.getAttribute("href")).toBe("/admin-review");
  });

  it("list error: the next step retries the load instead of showing a zero", async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url === "/api/admin/company-bonuses") return { ok: false, status: 500, json: async () => ({ error: "Bonus list unavailable" }) } as Response;
      return { ok: true, status: 200, json: async () => ({ reports: [] }) } as Response;
    });
    vi.stubGlobal("fetch", fetchMock);
    const { container } = renderPage();
    await screen.findByText(/could not load referral bonuses/i);
    assertGoalPage(container, GOAL_PAGE);
    fireEvent.click(screen.getByRole("button", { name: "Reload the company list" }));
    await waitFor(() => expect(fetchMock.mock.calls.filter(([url]) => url === "/api/admin/company-bonuses").length).toBeGreaterThan(1));
  });
});
