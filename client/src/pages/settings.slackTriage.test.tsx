// @vitest-environment jsdom
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReferrerAccessState } from "@/hooks/useReferrerAccess";
import Settings from "./Settings";
import "./goal/settings/GoalSettings";

const accessState = vi.hoisted(() => ({ current: null as unknown as ReferrerAccessState }));

const VERIFIED_ACCESS = { status: "verified", access: { verified: true, verifiedCompanyAccess: true, workEmailDomain: "acme.com", companyName: "Acme", companyInitials: "A", codeRequired: false } } as unknown as ReferrerAccessState;
const CODE_REQUIRED_ACCESS = { status: "code_required", access: { verified: true, verifiedCompanyAccess: true, workEmailDomain: "acme.com", companyName: "Acme", companyInitials: "A", codeRequired: true } } as unknown as ReferrerAccessState;

vi.mock("@/_core/auth", () => ({
  useAuth: () => ({ isSignedIn: true, isLoaded: true, userId: "12", getToken: vi.fn().mockResolvedValue("token") }),
  useUser: () => ({ user: { imageUrl: "https://cdn.example/avatar.png", fullName: "Avery", emailAddresses: [{ emailAddress: "ref@acme.com", verification: { status: "verified" } }] }, isSignedIn: true, isLoaded: true }),
  SignInButton: ({ children }: { children: React.ReactNode }) => children,
  SignedIn: ({ children }: { children: React.ReactNode }) => children,
  SignedOut: () => null,
}));
vi.mock("@/hooks/useReferrerAccess", () => ({
  referrerAccessKey: (userId: string | null) => ["referrer-access", userId],
  useReferrerAccess: () => accessState.current,
}));

const fetchMock = (overrides: Record<string, unknown> = {}) => vi.fn(async (url: unknown) => {
  const path = String(url);
  if (path.includes("/api/referrer/slack-webhook")) return { ok: true, json: async () => ({ connected: false, active: false, ...(overrides.slackStatus ?? {}) }) };
  return { ok: true, json: async () => ({}) };
});

const referrerAlertFetch = (fetch: ReturnType<typeof vi.fn>) =>
  fetch.mock.calls.some(([url]) => /\/api\/referrer-(preferences|slack-webhook)/.test(String(url)));

const expectNoReferrerControls = () => {
  expect(screen.queryByRole("switch", { name: "Email when a new referral request arrives" })).toBeNull();
  expect(screen.queryByLabelText("Slack incoming-webhook URL")).toBeNull();
  expect(screen.queryByText("Slack review alerts")).toBeNull();
};

const renderNotifications = () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}><Settings /></QueryClientProvider>);
};

describe("Settings Slack review alerts row (Notifications)", () => {
  beforeEach(() => {
    window.history.replaceState({}, "", "/settings?section=notifications");
    accessState.current = VERIFIED_ACCESS;
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    accessState.current = VERIFIED_ACCESS;
    window.history.replaceState({}, "", "/");
  });

  it("shows the opt-in Slack connect form for verified referrers and connects a valid webhook", { timeout: 15000 }, async () => {
    const fetch = fetchMock();
    vi.stubGlobal("fetch", fetch);
    const user = userEvent.setup();
    renderNotifications();
    expect(await screen.findByRole("heading", { name: "How we reach you" })).toBeTruthy();
    await waitFor(() => expect(screen.getByText("Slack review alerts")).toBeTruthy());
    expect(screen.getByText(/never candidate names, resumes, or documents/i)).toBeTruthy();
    const input = await screen.findByLabelText("Slack incoming-webhook URL");
    await user.type(input, "https://hooks.slack.com/services/T000/B000/XXXX");
    await user.click(screen.getByRole("button", { name: /Connect Slack/i }));
    await waitFor(() => expect(screen.getByText("Your private Slack triage channel is connected.")).toBeTruthy(), { timeout: 8000 });
    const putCall = (fetch as unknown as { mock: { calls: Array<[unknown, unknown]> } }).mock.calls.find(([, init]) => (init as RequestInit)?.method === "PUT");
    expect(putCall).toBeTruthy();
    expect(JSON.parse((putCall?.[1] as RequestInit | undefined)?.body as string)).toEqual({ webhookUrl: "https://hooks.slack.com/services/T000/B000/XXXX" });
  });

  it("hides the Slack row when no verified work email exists", async () => {
    accessState.current = { status: "unverified", access: { verified: false, verifiedCompanyAccess: false, workEmailDomain: null, companyName: null, companyInitials: null } } as unknown as ReferrerAccessState;
    const fetch = fetchMock();
    vi.stubGlobal("fetch", fetch);
    renderNotifications();
    expect(await screen.findByRole("heading", { name: "How we reach you" })).toBeTruthy();
    expect(screen.getByText("Always on")).toBeTruthy();
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(screen.queryByRole("heading", { name: "Referrer alerts" })).toBeNull();
    expectNoReferrerControls();
    expect(referrerAlertFetch(fetch)).toBe(false);
  });

  it("shows connected state with a disconnect action", async () => {
    vi.stubGlobal("fetch", fetchMock({ slackStatus: { connected: true, active: true } }));
    const user = userEvent.setup();
    renderNotifications();
    await waitFor(() => expect(screen.getByText("Slack review alerts connected")).toBeTruthy());
    await user.click(screen.getByRole("button", { name: /Disconnect Slack/i }));
    await waitFor(() => expect(screen.getByText("Your Slack triage channel is disconnected.")).toBeTruthy(), { timeout: 8000 });
    const deleteCall = vi.mocked(fetch).mock.calls.find(([, init]) => (init as RequestInit)?.method === "DELETE");
    expect(deleteCall).toBeTruthy();
  });
});

describe("Settings referrer alerts access gate (D-950)", () => {
  beforeEach(() => {
    window.history.replaceState({}, "", "/settings?section=notifications");
    accessState.current = VERIFIED_ACCESS;
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    accessState.current = VERIFIED_ACCESS;
    window.history.replaceState({}, "", "/");
  });

  it("shows the in-session work-email step-up for a code_required session and runs no referrer alert fetch", async () => {
    accessState.current = CODE_REQUIRED_ACCESS;
    const fetch = fetchMock();
    vi.stubGlobal("fetch", fetch);
    renderNotifications();
    expect(await screen.findByText("Confirm you still work at Acme with a code to your work email.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Send code" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Referrer alerts" })).toBeTruthy();
    expectNoReferrerControls();
    expect(referrerAlertFetch(fetch)).toBe(false);
  });

  it("shows a checking status and no referrer controls while the access verdict is pending", async () => {
    accessState.current = { status: "checking" } as ReferrerAccessState;
    const fetch = fetchMock();
    vi.stubGlobal("fetch", fetch);
    renderNotifications();
    expect(await screen.findByText("Checking your work email…")).toBeTruthy();
    expectNoReferrerControls();
    expect(referrerAlertFetch(fetch)).toBe(false);
  });

  it("shows a retryable access error and no referrer controls when the verdict check fails", async () => {
    const retry = vi.fn();
    accessState.current = { status: "error", error: new Error("unavailable"), retrying: false, retry } as ReferrerAccessState;
    const fetch = fetchMock();
    vi.stubGlobal("fetch", fetch);
    renderNotifications();
    expect(await screen.findByText("We could not check your work email.")).toBeTruthy();
    expectNoReferrerControls();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(retry).toHaveBeenCalledTimes(1);
    expect(referrerAlertFetch(fetch)).toBe(false);
  });
});
