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

function stub(handlers: { landing?: () => Response; resolve?: () => Response } = {}) {
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    const path = String(url);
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
});
