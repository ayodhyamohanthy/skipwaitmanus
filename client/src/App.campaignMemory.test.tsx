// @vitest-environment jsdom
// ANALYTICS-signup-attribution-campaign-memory (D-1535): a visitor landing on a
// campaign URL has the closed labels remembered before sign-in, even with
// analytics consent absent or Essential only (Mixpanel not initialised).
import type { ReactNode } from "react";
import { cleanup, render, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "@/App";

vi.mock("@/_core/auth", () => ({
  useAuth: () => ({ isLoaded: true, isSignedIn: false, userId: null, user: null, getToken: async () => null, signOut: async () => {}, openSignIn: () => {} }),
  useUser: () => ({ isLoaded: true, isSignedIn: false, user: null }),
  SignInButton: ({ children }: { children?: ReactNode }) => <button type="button">{children ?? "Sign in"}</button>,
}));

const stored = () => JSON.parse(sessionStorage.getItem("skipwait:journey-campaign") ?? "null");

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  window.history.replaceState(null, "", "/?utm_campaign=launch&utm_source=linkedin");
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: false, media: query, addEventListener: () => {}, removeEventListener: () => {},
    addListener: () => {}, removeListener: () => {}, onchange: null, dispatchEvent: () => false,
  }));
  document.body.innerHTML = '<a id="sw-skip-link" href="#main-content">Skip to main content</a><div id="root"></div>';
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  document.body.innerHTML = "";
  window.history.replaceState(null, "", "/");
});

describe("landing campaign memory without analytics consent", () => {
  it("remembers the landing campaign labels with Mixpanel uninitialised and keeps them after navigation", async () => {
    render(<QueryClientProvider client={new QueryClient()}><App /></QueryClientProvider>);
    await waitFor(() => expect(stored()).toEqual({ experiment: "launch", channel: "linkedin" }));
    window.history.replaceState(null, "", "/explore?q=stripe");
    window.dispatchEvent(new PopStateEvent("popstate"));
    await waitFor(() => expect(window.location.pathname).toBe("/explore"));
    expect(stored()).toEqual({ experiment: "launch", channel: "linkedin" });
  });
});
