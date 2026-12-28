// @vitest-environment jsdom
/**
 * PERF-notifications-one-read (owner, 28 Dec 2026): the bell and the alerts badge are two readers of one list. This is
 * the property the change buys - both surfaces render from the same read, so one page load asks /api/notifications
 * once and the two can never show two ages of the same list. A "one fetch instead of two" assertion alone would pass
 * on a broken harness where neither surface reads anything.
 */
import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const authState = vi.hoisted(() => ({ getToken: async () => "tok", noProvider: false }));
vi.mock("@/_core/auth", () => ({
  // A shell can render above the session (chrome outside AuthProvider). The shared query is defensive about it, and the
  // second journey below is what keeps that defensiveness from silently meaning "a bell that never loads".
  useAuth: () => {
    if (authState.noProvider) throw new Error("useAuth must be used within an AuthProvider");
    return { isLoaded: true, isSignedIn: true, userId: "12", getToken: authState.getToken };
  },
}));
vi.mock("wouter", () => ({
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
  useLocation: () => ["/explore/stripe", () => undefined],
}));
vi.mock("@/lib/useAfterFirstPaint", () => ({ useAfterFirstPaint: () => true }));

import { NotificationBell } from "@/components/NotificationBell";
import { AlertsTabBadge } from "@/components/goal/AlertsTabBadge";
import { writeAlertsLastSeen } from "./lastSeen";

const rows = [
  { id: 1, category: "system" as const, title: "One", body: "a", createdAt: "2026-12-28T04:00:00.000Z", readAt: null },
  { id: 2, category: "system" as const, title: "Two", body: "b", createdAt: "2026-12-28T04:01:00.000Z", readAt: null },
  { id: 3, category: "system" as const, title: "Three", body: "c", createdAt: "2026-12-28T04:02:00.000Z", readAt: "2026-12-28T04:03:00.000Z" },
];
let calls = 0;

beforeEach(() => {
  calls = 0;
  authState.noProvider = false;
  try { localStorage.clear(); } catch { /* jsdom */ }
  // Everything above the marker is "new", so the badge's count is the same three rows the bell counts unread from.
  writeAlertsLastSeen("12", "2026-12-28T03:00:00.000Z");
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    if (String(url) !== "/api/notifications") return { ok: true, status: 200, json: async () => ({}) } as Response;
    calls += 1;
    return { ok: true, status: 200, json: async () => ({ notifications: rows }) } as Response;
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("the bell and the alerts badge read one list", () => {
  it("asks /api/notifications once and renders both surfaces from that answer", async () => {
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })}>
        <NotificationBell />
        <AlertsTabBadge />
      </QueryClientProvider>,
    );
    // Two unread rows of three: the bell counts unread, the badge counts new since the marker - both from one read.
    expect(await screen.findByRole("button", { name: "Notifications, 2 unread" })).toBeTruthy();
    expect(await screen.findByLabelText("3 new")).toBeTruthy();
    await waitFor(() => expect(calls).toBe(1));
    expect(calls).toBe(1);
  });

  it("stays silent rather than throwing when a shell renders above the session", async () => {
    authState.noProvider = true;
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })}>
        <NotificationBell />
      </QueryClientProvider>,
    );
    // The disabled state is observable: no bell, and no request made on behalf of a session that is not there.
    expect(screen.queryByRole("button", { name: /Notifications/ })).toBeNull();
    await new Promise(resolve => setTimeout(resolve, 30));
    expect(calls).toBe(0);
  });
});
