// @vitest-environment jsdom
// ALERTS-badge-error-overwrite (D-2021): a failed GET /api/notifications must keep the page's error
// and Try again after the shell's alerts badge mounts on the same react-query key. Before the fix the
// badge's queryFn answered [] on the failed response and overwrote the page's error with a quiet
// "You are all caught up." / "No notifications yet." empty state.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const authState = { isLoaded: true, isSignedIn: true };
vi.mock("@shared/seekerJobAlerts", async importOriginal => ({
  ...(await importOriginal<typeof import("@shared/seekerJobAlerts")>()),
  get ALERTS_DIGEST_ENABLED() { return false; },
}));
vi.mock("@/_core/auth", () => ({
  useAuth: () => ({ ...authState, userId: "u1", getToken: async () => "tok" }),
  SignInButton: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock("@/hooks/usePersistFn", () => ({ usePersistFn: (fn: unknown) => fn }));
vi.mock("@/hooks/useReferrerAccess", () => ({ useReferrerAccess: () => ({ status: "verified" }) }));
vi.mock("@/components/alerts/SavedAlerts", () => ({ SavedAlerts: () => <div data-testid="saved-alerts" /> }));
vi.mock("wouter", async (importOriginal) => {
  const actual = await importOriginal<typeof import("wouter")>();
  return { ...actual, useLocation: () => ["/alerts", vi.fn()] };
});

const serverState = {
  mode: "error" as "error" | "malformed" | "ok",
  items: [] as unknown[],
  calls: 0,
};
vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
  const url = typeof input === "string" ? input : input.toString();
  if (url === "/api/notifications") {
    serverState.calls += 1;
    if (serverState.mode === "error") return { ok: false, status: 500, json: async () => ({ error: "We could not load your alerts" }) } as Response;
    if (serverState.mode === "malformed") return { ok: true, status: 200, json: async () => ({ notifications: "not-a-list" }) } as Response;
    return { ok: true, status: 200, json: async () => ({ notifications: serverState.items }) } as Response;
  }
  throw new Error("unexpected fetch " + url);
}));

import GoalAlerts from "@/pages/goal/alerts/GoalAlerts";
import { AlertsTabBadge } from "@/components/goal/AlertsTabBadge";

function page(client: QueryClient, withBadge: boolean) {
  return <QueryClientProvider client={client}>{withBadge ? <><GoalAlerts /><AlertsTabBadge /></> : <GoalAlerts />}</QueryClientProvider>;
}

describe("the alerts badge on a failed notifications load", () => {
  beforeEach(() => {
    authState.isLoaded = true;
    authState.isSignedIn = true;
    serverState.mode = "error";
    serverState.items = [];
    serverState.calls = 0;
    window.localStorage.clear();
  });
  afterEach(() => { cleanup(); });

  it("keeps the page's error and Try again after the badge mounts on the same query", async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { rerender } = render(page(client, false));
    expect(await screen.findByText(/We could not load your alerts/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();

    // The shell's badge mounts after the page (DeferredMount 800 ms in the real shell).
    rerender(page(client, true));
    await waitFor(() => expect(serverState.calls).toBeGreaterThanOrEqual(1));
    await new Promise(resolve => setTimeout(resolve, 20));

    expect(screen.getByText(/We could not load your alerts/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
    expect(screen.queryByText("You are all caught up.")).toBeNull();
    expect(screen.queryByText("No notifications yet.")).toBeNull();
  });

  it("keeps the page's error on a malformed payload", async () => {
    serverState.mode = "malformed";
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { rerender } = render(page(client, false));
    expect(await screen.findByText(/We could not load your alerts/)).toBeTruthy();
    rerender(page(client, true));
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(screen.getByText(/We could not load your alerts/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
    expect(screen.queryByText("You are all caught up.")).toBeNull();
    expect(screen.queryByText("No notifications yet.")).toBeNull();
  });

  it("still renders the list and the badge on a successful load", async () => {
    serverState.mode = "ok";
    serverState.items = [{ id: 2, category: "message", title: "Asha replied", body: "Happy to refer you", readAt: null, createdAt: "2026-06-01T00:00:00.000Z" }];
    window.localStorage.setItem("skipwait.alerts.lastSeen.u1", "2026-01-01T00:00:00.000Z");
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(page(client, true));
    expect((await screen.findAllByText("Asha replied")).length).toBeGreaterThan(0);
    expect(screen.getByLabelText("1 new")).toBeTruthy();
  });
});
