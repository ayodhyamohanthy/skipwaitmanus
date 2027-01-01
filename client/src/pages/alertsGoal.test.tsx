// @vitest-environment jsdom
// Released /alerts: goal line, next step = newest unread, needs-you vs earlier
// hierarchy, mark-all-read and routing, without a surface override.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import React from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const authState = { isLoaded: true, isSignedIn: true };
// Per-test referrer verdict: the empty state and the signed-out gate differ for a verified referrer, an
// unverified reader (or unknown verdict) keeps the seeker block.
const accessState = { status: "verified" as "verified" | "unverified" | "checking" | "error" };
// ALERTS-ui: the digest switch is read live so this file covers off and on; the shipped value is on (ALERTS_DIGEST_ENABLED = true, shared/seekerJobAlerts.ts:7).
const alertsFlag = vi.hoisted(() => ({ on: false }));
vi.mock("@shared/seekerJobAlerts", async importOriginal => ({
  ...(await importOriginal<typeof import("@shared/seekerJobAlerts")>()),
  get ALERTS_DIGEST_ENABLED() { return alertsFlag.on; },
}));
vi.mock("@/_core/auth", () => ({ useAuth: () => ({ ...authState, userId: "u1", getToken: async () => "tok" }), SignInButton: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock("@/hooks/usePersistFn", () => ({ usePersistFn: (fn: unknown) => fn }));
vi.mock("@/hooks/useReferrerAccess", () => ({
  useReferrerAccess: () => accessState.status === "verified"
    ? { status: "verified", access: { verified: true } }
    : accessState.status === "unverified"
      ? { status: "unverified", access: { verified: false } }
      : accessState.status === "error"
        ? { status: "error", error: new Error("verification check failed"), retrying: false, retry: vi.fn() }
        : { status: "checking" },
}));
// The passkey control's own ceremony/availability behaviour is pinned in ReferrerPasskeySignIn.test.tsx;
// here the stub proves the gate wires it with the /alerts return path and outline emphasis.
vi.mock("@/pages/goal/sign-in/ReferrerPasskeySignIn", () => ({
  ReferrerPasskeySignInLink: ({ returnTo, primary }: { returnTo: string; primary?: boolean }) =>
    <button type="button" data-return-to={returnTo} data-primary={String(primary)}>Use a passkey</button>,
}));
vi.mock("@/components/alerts/SavedAlerts", () => ({ SavedAlerts: () => <div data-testid="saved-alerts" /> }));
const goMock = vi.fn();
vi.mock("wouter", async (importOriginal) => {
  const actual = await importOriginal<typeof import("wouter")>();
  return { ...actual, useLocation: () => ["/alerts", goMock] };
});

const items = [
  { id: 2, category: "message", title: "Asha replied", body: "Happy to refer you", readAt: null, createdAt: new Date().toISOString() },
  { id: 1, category: "status", title: "Referral request accepted", body: "Quillmint accepted your referral request", readAt: "2026-10-20T00:00:00Z", createdAt: "2026-10-20T00:00:00Z" },
];
const serverState = { items: items as unknown[], ok: true, notificationsFail: false, failOnce: [] as number[], block: null as null | (() => Promise<void>), readCalls: [] as { url: string; method?: string; credentials?: string; body?: unknown }[] };
vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = typeof input === "string" ? input : input.toString();
  if (url.endsWith("/read") && init?.method === "POST") {
    serverState.readCalls.push({ url, method: init.method, credentials: init.credentials as string | undefined });
    if (serverState.block) await serverState.block();
    const id = Number(/notifications\/(\d+)\/read/.exec(url)?.[1]);
    const failAt = serverState.failOnce.indexOf(id);
    if (failAt >= 0) { serverState.failOnce.splice(failAt, 1); return { ok: false, status: 500, json: async () => ({}) } as Response; }
    return { ok: serverState.ok, status: serverState.ok ? 200 : 500, json: async () => ({}) } as Response;
  }
  if (url === "/api/notifications") return serverState.notificationsFail
    ? { ok: false, status: 500, json: async () => ({ error: "We could not load your alerts" }) } as Response
    : { ok: true, status: 200, json: async () => ({ notifications: serverState.items }) } as Response;
  if (url === "/api/seeker-job-alerts" && alertsFlag.on) return { ok: true, status: 200, json: async () => ({ alerts: [{ id: 4, query: "Backend Engineer", location: "Bengaluru", workMode: "remote", companySlug: null, paused: false, lastMatchedJobId: 0, lastSentAt: null, createdAt: "2026-12-01T00:00:00.000Z" }] }) } as Response;
  throw new Error("unexpected fetch " + url);
}));

import Alerts from "@/pages/Alerts";

// Preload the real module without replacing the route's lazy component.
beforeAll(async () => { await import("./goal/alerts/GoalAlerts"); });

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}><Alerts /></QueryClientProvider>);
}

describe("goal alerts", () => {
  beforeEach(() => { alertsFlag.on = false; authState.isLoaded = true; authState.isSignedIn = true; accessState.status = "verified"; serverState.items = [...items]; serverState.ok = true; serverState.notificationsFail = false; serverState.failOnce = []; serverState.block = null; serverState.readCalls = []; goMock.mockReset(); });
  afterEach(() => { cleanup(); });

  it("opens on the goal with the newest unread as the next step", async () => {
    renderPage();
    expect(await screen.findByTestId("goal-alerts")).toBeTruthy();
    expect(screen.getByRole("heading", { level: 1, name: "See what needs you." })).toBeTruthy();
    expect((await screen.findAllByText("Asha replied")).length).toBeGreaterThan(0);
    expect(screen.getByRole("button", { name: "Open it" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: /Needs you/ })).toBeTruthy();
    expect(screen.getByRole("heading", { name: /Earlier/ })).toBeTruthy();
  });

  it("gives Choose what notifies you a 44px phone target", async () => {
    renderPage();
    expect(await screen.findByTestId("goal-alerts")).toBeTruthy();
    const link = screen.getByRole("link", { name: "Choose what notifies you" });
    expect(link.getAttribute("href")).toBe("/settings");
    expect(link.className).toContain("max-gdesk:min-h-11");
  });

  it("gives the error state's Try again a 44px phone hit area", async () => {
    serverState.notificationsFail = true;
    renderPage();
    const retry = await screen.findByRole("button", { name: "Try again" });
    expect(retry.className).toContain("g-hit");
    serverState.notificationsFail = false;
    fireEvent.click(retry);
    expect((await screen.findAllByText("Asha replied")).length).toBeGreaterThan(0);
  });

  it("gives the withdrawn notice's Back to alerts a 44px phone hit area", async () => {
    serverState.items = [{ id: 5, category: "status", title: "Referral request withdrawn", body: "The seeker withdrew this referral request", readAt: null, createdAt: new Date().toISOString(), requestWithdrawn: true }];
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "Referral request withdrawn, unread" }));
    expect(await screen.findByRole("heading", { name: "This request was withdrawn" })).toBeTruthy();
    const back = screen.getByRole("button", { name: "Back to alerts" });
    expect(back.className).toContain("g-hit");
    fireEvent.click(back);
    await waitFor(() => expect(screen.queryByRole("heading", { name: "This request was withdrawn" })).toBeNull());
  });

  it("gives the next-step block's Mark all read a 44px phone hit area", async () => {
    renderPage();
    const markAll = await screen.findByRole("button", { name: "Mark all read" });
    expect(markAll.className).toContain("g-hit");
  });

  it("opens a notification, marks it read, and routes by category", async () => {
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "Open it" }));
    await waitFor(() => expect(goMock).toHaveBeenCalledWith("/inbox"));
    fireEvent.click(await screen.findByRole("button", { name: /Referral request accepted/ }));
    await waitFor(() => expect(goMock).toHaveBeenCalledWith("/requests"));
  });

  it("mark all read clears the needs-you section", async () => {
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "Mark all read" }));
    await waitFor(() => expect(screen.queryByRole("heading", { name: /Needs you/ })).toBeNull());
  });

  it("posts one read request per unread alert, then retries only the failure", async () => {
    serverState.items = [
      { id: 2, category: "message", title: "Asha replied", body: "Happy to refer you", readAt: null, createdAt: new Date().toISOString() },
      { id: 3, category: "status", title: "Referral allowance updated", body: "1 referral was added after a support review.", readAt: null, createdAt: new Date().toISOString() },
    ];
    serverState.failOnce = [3];
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "Mark all read" }));
    await screen.findByText("Some alerts could not be marked read. Try again.");
    expect(serverState.readCalls.map(call => call.url).sort()).toEqual(["/api/notifications/2/read", "/api/notifications/3/read"]);
    for (const call of serverState.readCalls) { expect(call.method).toBe("POST"); expect(call.credentials).toBe("include"); }
    expect((await screen.findAllByText("Referral allowance updated")).length).toBeGreaterThan(0);
    fireEvent.click(await screen.findByRole("button", { name: "Mark all read" }));
    await waitFor(() => expect(screen.queryByText("Some alerts could not be marked read. Try again.")).toBeNull());
    await waitFor(() => expect(screen.queryByRole("heading", { name: /Needs you/ })).toBeNull());
    expect(serverState.readCalls.map(call => call.url)).toEqual(["/api/notifications/2/read", "/api/notifications/3/read", "/api/notifications/3/read"]);
  });

  it("blocks a second mark-all while the first is still in flight", async () => {
    let release: () => void = () => undefined;
    serverState.block = () => new Promise<void>(resolve => { release = resolve; });
    renderPage();
    const commit = await screen.findByRole("button", { name: "Mark all read" });
    fireEvent.click(commit);
    await waitFor(() => expect(serverState.readCalls.length).toBe(1));
    fireEvent.click(commit);
    fireEvent.click(commit);
    release();
    await waitFor(() => expect(screen.queryByRole("heading", { name: /Needs you/ })).toBeNull());
    expect(serverState.readCalls.map(call => call.url)).toEqual(["/api/notifications/2/read"]);
  });

  it("shows the caught-up next step when nothing is unread", async () => {
    accessState.status = "unverified";
    serverState.items = items.map(item => ({ ...item, readAt: "2026-10-20T00:00:00Z" }));
    renderPage();
    expect(await screen.findByRole("heading", { name: /all caught up/ })).toBeTruthy();
    expect(screen.getByRole("link", { name: /Explore companies/ }).getAttribute("href")).toBe("/explore");
    expect(screen.queryByRole("link", { name: "Review new requests" })).toBeNull();
  });

  it("gives a verified referrer with nothing unread the queue next step and no Explore companies", async () => {
    accessState.status = "verified";
    serverState.items = items.map(item => ({ ...item, readAt: "2026-10-20T00:00:00Z" }));
    renderPage();
    expect(await screen.findByRole("heading", { name: /all caught up/ })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Review new requests" }).getAttribute("href")).toBe("/queue");
    expect(screen.queryByRole("link", { name: /Explore companies/ })).toBeNull();
    expect(screen.queryByText(/a referrer replying to one of your requests/)).toBeNull();
  });

  it("keeps a verified referrer's unread next step unchanged", async () => {
    accessState.status = "verified";
    renderPage();
    expect(await screen.findByRole("heading", { name: /Needs you/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Open it" })).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Review new requests" })).toBeNull();
  });

  it.each(["checking", "error"] as const)("keeps the seeker caught-up block while the verdict is %s", async status => {
    accessState.status = status;
    serverState.items = items.map(item => ({ ...item, readAt: "2026-10-20T00:00:00Z" }));
    renderPage();
    expect(await screen.findByRole("heading", { name: /all caught up/ })).toBeTruthy();
    expect(screen.getByRole("link", { name: /Explore companies/ })).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Review new requests" })).toBeNull();
  });

  it("gates alerts behind sign-in", async () => {
    authState.isSignedIn = false;
    renderPage();
    expect(await screen.findByRole("button", { name: "Sign in" })).toBeTruthy();
  });

  it("offers the referrer work-email door and passkey beside Sign in on the signed-out gate", async () => {
    authState.isSignedIn = false;
    renderPage();
    expect(await screen.findByRole("button", { name: "Sign in" })).toBeTruthy();
    const workEmail = screen.getByRole("link", { name: /sign in with your work email/i });
    expect(workEmail.getAttribute("href")).toBe("/refer?returnTo=%2Falerts");
    const passkey = await screen.findByRole("button", { name: "Use a passkey" });
    expect(passkey.getAttribute("data-return-to")).toBe("/alerts");
    expect(passkey.getAttribute("data-primary")).toBe("false");
  });

  it("renders only the released goal page without a surface override", async () => {
    renderPage();
    expect(await screen.findByTestId("goal-alerts")).toBeTruthy();
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("See what needs you.");
    expect(screen.queryByText("STAY IN THE LOOP")).toBeNull();
  });

  it("keeps the Saved view to watched companies while the digest switch is off", async () => {
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "Saved alerts" }));
    expect(await screen.findByTestId("saved-alerts")).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Watched companies" })).toBeNull();
    expect(screen.queryByRole("region", { name: /Saved job searches/ })).toBeNull();
  });

  it("with the switch on, lists saved job searches above the watched companies", async () => {
    alertsFlag.on = true;
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "Saved alerts" }));
    const searches = await screen.findByRole("region", { name: /Saved job searches/ });
    expect(searches.textContent).toContain("Backend Engineer");
    expect(screen.getByRole("heading", { name: "Watched companies" })).toBeTruthy();
    expect(screen.getByTestId("saved-alerts")).toBeTruthy();
    expect(searches.compareDocumentPosition(screen.getByTestId("saved-alerts")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});
