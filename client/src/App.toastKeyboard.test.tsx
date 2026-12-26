// @vitest-environment jsdom
// BUG-3159: AppToaster sat before Router in #root, so with any toast visible Sonner returned
// focus to the skip link after the toast list and forward Tab looped forever. The toast region
// now follows the routed page; Tab reaches page controls while the toast stays visible.
import type { ReactNode } from "react";
import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "@/App";

vi.mock("@/_core/auth", () => ({
  useAuth: () => ({ isLoaded: true, isSignedIn: false, userId: null, user: null, getToken: async () => null, signOut: async () => {}, openSignIn: () => {} }),
  useUser: () => ({ isLoaded: true, isSignedIn: false, user: null }),
  SignInButton: ({ children }: { children?: ReactNode }) => <button type="button">{children ?? "Sign in"}</button>,
}));

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  window.history.replaceState(null, "", "/sign-in?intent=referrer");
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: false, media: query, addEventListener: () => {}, removeEventListener: () => {},
    addListener: () => {}, removeListener: () => {}, onchange: null, dispatchEvent: () => false,
  }));
  document.body.innerHTML = '<a id="sw-skip-link" href="#main-content">Skip to main content</a><div id="root"></div>';
});

afterEach(() => {
  cleanup();
  toast.dismiss();
  vi.unstubAllGlobals();
  document.body.innerHTML = "";
  window.history.replaceState(null, "", "/");
});

describe("app toast focus order", () => {
  it("lets Tab reach page controls while a toast is visible", async () => {
    const user = userEvent.setup();
    render(<QueryClientProvider client={new QueryClient()}><App /></QueryClientProvider>);
    const giveReferral = await screen.findByRole("button", { name: /Give a referral/i }, { timeout: 10_000 });
    // PERF-phone-budget-2500-next: the toaster mounts after the route's first paint (DeferredMount).
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 2000)); });
    expect(document.querySelector('section[aria-label^="Notifications"]')).toBeTruthy();
    act(() => {
      toast.error("We couldn't reach SkipWait to finish Google sign-in. Check your connection and try again.", {
        action: { label: "Other ways to sign in", onClick: () => {} },
      });
    });
    // AppToaster is a lazy component behind Suspense (PERF-phone-budget-2500), so the toast cannot render until its
    // chunk resolves. The default 1s findBy window is shorter than that on a loaded runner, which is how this went red
    // on 3804bda40 without anything in that merge touching a toast. Wait as long as the page does above.
    const toastItem = await screen.findByText(/We couldn't reach SkipWait/, undefined, { timeout: 10_000 });
    // DOM order is the forward tab order: the routed page and its controls come before the toast region.
    expect(giveReferral.compareDocumentPosition(toastItem) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    document.getElementById("sw-skip-link")?.focus();
    let reached = false;
    for (let tabs = 0; tabs < 30; tabs += 1) {
      await user.tab();
      const active = document.activeElement;
      if (active === giveReferral || (active && giveReferral.contains(active))) { reached = true; break; }
    }
    expect(reached).toBe(true);
  });
});
