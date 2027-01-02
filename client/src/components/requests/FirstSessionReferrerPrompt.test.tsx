// @vitest-environment jsdom
// BOTH-ROLES-SESSION mount: the first-session offer belongs on the signed-in landing surface and
// nowhere else (owner, 1 Jan 2027). These pin the four reasons it must not appear - a route a person
// chose, a signed-out visitor, the switch off, the server saying no - and the redirect case, where a
// person signs in on /sign-in and lands on / without remounting this component.
import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { state, auth } = vi.hoisted(() => ({
  state: { bothRoles: true, path: "/" },
  auth: { isLoaded: true, isSignedIn: true },
}));

vi.mock("@shared/bothRolesPrompt", async importOriginal => {
  const actual = await importOriginal<typeof import("@shared/bothRolesPrompt")>();
  return { ...actual, get BOTH_ROLES_PROMPT() { return state.bothRoles; } };
});
vi.mock("@/_core/auth", () => ({
  useAuth: () => ({ isLoaded: auth.isLoaded, isSignedIn: auth.isSignedIn, userId: auth.isSignedIn ? "user-7" : null, getToken: async () => "test-token" }),
}));
vi.mock("wouter", () => ({ useLocation: () => [state.path, () => {}] }));
vi.mock("@/lib/clarity", async importOriginal => ({ ...await importOriginal<typeof import("@/lib/clarity")>(), trackClarityEvent: vi.fn() }));

import { FirstSessionReferrerPrompt } from "./FirstSessionReferrerPrompt";

const wrapper = () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return ({ children }: { children: React.ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
};
const renderPrompt = () => render(<FirstSessionReferrerPrompt />, { wrapper: wrapper() });
const sheet = () => screen.queryByTestId("both-roles-sheet");
const sessionReads = () => (globalThis.fetch as unknown as { mock: { calls: unknown[][] } }).mock.calls
  .filter(([url]) => String(url).includes("trigger=first_session"));

beforeEach(() => {
  state.bothRoles = true;
  state.path = "/";
  auth.isLoaded = true;
  auth.isSignedIn = true;
  globalThis.fetch = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ show: true }) })) as unknown as typeof fetch;
});
afterEach(cleanup);

describe("first-session prompt mount", () => {
  it("offers the sheet on the signed-in landing surface", async () => {
    renderPrompt();
    await waitFor(() => expect(sheet()).not.toBeNull());
    expect(sessionReads()).toHaveLength(1);
  });

  it("renders nothing on a route a person chose, and does not even ask the server", async () => {
    for (const path of ["/settings", "/admin", "/jobs/945770-go-to-market-gtm-associate", "/explore", "/ask", "/sign-in"]) {
      state.path = path;
      renderPrompt();
      await waitFor(() => expect(sheet()).toBeNull());
      expect(sessionReads(), `${path} must not read the prompt`).toHaveLength(0);
      cleanup();
    }
  });

  it("stays quiet for a signed-out visitor, while auth loads, and with the switch off", async () => {
    auth.isSignedIn = false;
    renderPrompt();
    await waitFor(() => expect(sheet()).toBeNull());
    cleanup();

    auth.isSignedIn = true;
    auth.isLoaded = false;
    renderPrompt();
    await waitFor(() => expect(sheet()).toBeNull());
    cleanup();

    auth.isLoaded = true;
    state.bothRoles = false;
    renderPrompt();
    await waitFor(() => expect(sheet()).toBeNull());
    expect(sessionReads()).toHaveLength(0);
  });

  it("appears when a sign-in redirect lands the person on /", async () => {
    state.path = "/sign-in";
    const view = renderPrompt();
    await waitFor(() => expect(sheet()).toBeNull());
    expect(sessionReads()).toHaveLength(0);

    state.path = "/";
    view.rerender(<FirstSessionReferrerPrompt />);
    await waitFor(() => expect(sheet()).not.toBeNull());
  });

  it("shows nothing when the server says this person is not to be asked", async () => {
    globalThis.fetch = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ show: false }) })) as unknown as typeof fetch;
    renderPrompt();
    await waitFor(() => expect(sessionReads()).toHaveLength(1));
    expect(sheet()).toBeNull();
  });
});
