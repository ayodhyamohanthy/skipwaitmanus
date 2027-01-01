// @vitest-environment jsdom
// SHARE-ui (packet §4): the public /request-share/:token landing shows only the safe company/role
// facts, keeps the token out of the title, sends signed-out employees through the work-email sign-in,
// and hands a permitted same-company viewer to the real queue decision.
import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  auth: { isLoaded: true, isSignedIn: false, userId: null as number | null, getToken: vi.fn().mockResolvedValue("test-token"), openSignIn: vi.fn() },
  route: { token: "" },
  navigate: vi.fn(),
}));
vi.mock("@/_core/auth", () => ({ useAuth: () => h.auth }));
vi.mock("wouter", () => ({
  useRoute: () => [true, { token: h.route.token }],
  useLocation: () => [`/request-share/${h.route.token}`, h.navigate],
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
}));

import RequestShare from "./RequestShare";

const TOKEN = `${"B".repeat(42)}A`;
const reply = (body: unknown, status = 200) => ({ ok: status < 400, status, json: async () => body }) as Response;

function stub(handlers: { landing?: () => Response; resolve?: () => Response; access?: () => Response } = {}) {
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    const path = String(url);
    if (path === "/api/company-referrals/access") return handlers.access ? handlers.access() : reply({ error: "not_found" }, 404);
    if (path.endsWith("/resolve") && init?.method === "POST") return handlers.resolve ? handlers.resolve() : reply({ state: "review", nextHref: "/queue?request=42" });
    if (path.startsWith("/api/request-shares/")) {
      if (handlers.landing) return handlers.landing();
      return reply({ state: "open", companyName: "Acme", roleTitle: "Senior Designer" });
    }
    return reply({ error: "not_found" }, 404);
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

const renderPage = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><RequestShare /></QueryClientProvider>);

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  document.title = "";
  h.auth.isLoaded = true;
  h.auth.isSignedIn = false;
  h.auth.userId = null;
  h.auth.getToken.mockResolvedValue("test-token");
  h.route.token = TOKEN;
  h.navigate.mockClear();
  h.auth.openSignIn.mockClear();
});

describe("public request-share landing", () => {
  it("shows only the public company and role and keeps the token out of the title", async () => {
    h.route.token = TOKEN;
    const fetchMock = stub();
    renderPage();
    expect(await screen.findByRole("heading", { name: "Senior Designer" })).toBeTruthy();
    expect(screen.getAllByText(/Acme/).length).toBeGreaterThan(0);
    expect(screen.getByText(/Only verified Acme employees/i)).toBeTruthy();
    expect(document.title).not.toContain(TOKEN);
    const signIn = screen.getByRole("link", { name: /work email/i });
    expect(signIn.getAttribute("href")).toBe(`/refer?returnTo=${encodeURIComponent(`/request-share/${TOKEN}`)}`);
    expect(fetchMock.mock.calls.every(([, init]) => (init as RequestInit | undefined)?.method !== "POST")).toBe(true);
  });

  // PUBLIC-frame-brand-target (D-13000): the frame's 26px brand home link is 44px tall on a phone.
  it("gives the brand home link a 44px phone target with its href and label unchanged", async () => {
    stub();
    renderPage();
    await screen.findByRole("heading", { name: "Senior Designer" });
    const home = screen.getByRole("link", { name: "skipwait.me home" });
    expect(home.getAttribute("href")).toBe("/");
    expect(home.className.split(/\s+/)).toContain("g-hit");
  });

  it("sends a permitted same-company viewer to the real queue decision with replace navigation", async () => {
    h.auth.isSignedIn = true;
    h.auth.userId = 7;
    stub();
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: /review/i }));
    await waitFor(() => expect(h.navigate).toHaveBeenCalledWith("/queue?request=42", { replace: true }));
    expect(document.querySelector('a[href^="/refer"]')).toBeNull();
  });

  it("says a waiting request is still waiting and offers the company inbox", async () => {
    h.auth.isSignedIn = true;
    h.auth.userId = 7;
    stub({ resolve: () => reply({ state: "waiting" }) });
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: /review/i }));
    expect(await screen.findByText(/still waiting/i)).toBeTruthy();
    expect(screen.getByRole("link", { name: /inbox/i }).getAttribute("href")).toBe("/inbox");
  });

  it("explains that the seeker has a next step for a held request without exposing amounts", async () => {
    h.auth.isSignedIn = true;
    h.auth.userId = 7;
    stub({ resolve: () => reply({ state: "held" }) });
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: /review/i }));
    const status = await screen.findByText(/seeker has a next step/i);
    expect(status.textContent).not.toMatch(/credit|money|balance|\$/i);
  });

  it("shows an honest unavailable state for a revoked or missing link without calling the API for a malformed token", async () => {
    h.route.token = "bad";
    const fetchMock = stub();
    renderPage();
    expect(await screen.findByText(/isn.t available/i)).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("shows the unavailable state for a 404 without leaking details", async () => {
    stub({ landing: () => reply({ error: "not_available" }, 404) });
    renderPage();
    expect(await screen.findByText(/isn.t available/i)).toBeTruthy();
    expect(screen.queryByText(/Acme|Senior Designer/)).toBeNull();
  });

  it("offers a Verify your work email link when a signed-in account has no verified work email", async () => {
    h.auth.isSignedIn = true;
    h.auth.userId = 7;
    stub({
      resolve: () => reply({ error: "work_email_code_required" }, 403),
      access: () => reply({ verifiedCompanyAccess: false, workEmailDomain: null, companyName: null, companyInitials: null }),
    });
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: /review/i }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("This share link needs a verified work email");
    expect(screen.getByRole("link", { name: "Verify your work email" }).getAttribute("href")).toBe(
      `/sign-in?intent=referrer&returnTo=${encodeURIComponent(`/request-share/${TOKEN}`)}`,
    );
  });

  it("keeps a failed work-email access read retryable instead of checking forever", async () => {
    h.auth.isSignedIn = true;
    h.auth.userId = 7;
    let accessReads = 0;
    stub({
      resolve: () => reply({ error: "work_email_code_required" }, 403),
      access: () => {
        accessReads += 1;
        return accessReads <= 2
          ? reply({ error: "server_error" }, 500)
          : reply({ verifiedCompanyAccess: false, workEmailDomain: null, companyName: null, companyInitials: null });
      },
    });
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: /review/i }));
    const alert = await screen.findByText(/couldn.t check your work email/i, {}, { timeout: 5000 });
    expect(alert.closest('[role="alert"]')).toBeTruthy();
    expect(screen.queryByText("Checking your work email…")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("link", { name: "Verify your work email" }, { timeout: 5000 })).toBeTruthy();
    expect(accessReads).toBeGreaterThanOrEqual(3);
  });
});
