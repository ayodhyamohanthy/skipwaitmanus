// @vitest-environment jsdom
import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GoalSignupAttributionPanel, SIGNUP_ATTRIBUTION_TITLE } from "./GoalSignupAttributionPanel";

const { auth } = vi.hoisted(() => ({
  auth: { isSignedIn: true, userId: "admin-a" as string | null, getToken: vi.fn<() => Promise<string | null>>() },
}));
vi.mock("@/_core/auth", () => ({ useAuth: () => auth }));

const SPLIT = {
  from: "2026-11-26",
  to: "2026-12-26",
  total: 5,
  experiments: [{ label: "referral-guide", signups: 3 }, { label: "none", signups: 2 }],
  channels: [{ label: "linkedin", signups: 2 }, { label: "none", signups: 2 }, { label: "x", signups: 1 }],
};
interface TestResponse { ok: boolean; status: number; json(): Promise<object> }
const response = (body: object = { split: SPLIT }, status = 200): TestResponse => ({ ok: status < 400, status, json: async () => body });

function setup() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } } });
  const view = render(<QueryClientProvider client={client}><GoalSignupAttributionPanel /></QueryClientProvider>);
  return { client, ...view };
}

beforeEach(() => {
  auth.isSignedIn = true;
  auth.userId = "admin-a";
  auth.getToken.mockReset().mockResolvedValue("token-a");
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe("signup attribution panel (D-1245)", () => {
  it("renders the split with the none row visible and totals reconciling", async () => {
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => response());
    vi.stubGlobal("fetch", fetchMock);
    setup();
    expect(screen.getByRole("status").textContent).toMatch(/loading/i);
    const experiments = await screen.findByRole("region", { name: "Signups by experiment" });
    expect(within(experiments).getByText("referral-guide")).toBeTruthy();
    expect(within(experiments).getByText("none")).toBeTruthy();
    expect(within(experiments).getByText("3")).toBeTruthy();
    expect(within(experiments).getByText("2")).toBeTruthy();
    const channels = screen.getByRole("region", { name: "Signups by channel" });
    expect(within(channels).getByText("linkedin")).toBeTruthy();
    expect(within(channels).getByText("x")).toBeTruthy();
    expect(within(channels).getByText("none")).toBeTruthy();
    expect(screen.getByText("5")).toBeTruthy();
    expect(screen.getByText(/Experiments sum to 5 and channels sum to 5/)).toBeTruthy();
    expect(screen.getByText("Sandbox, operator, admin and suspended accounts are excluded.")).toBeTruthy();
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toMatch(/^\/api\/admin\/signup-attribution\?from=\d{4}-\d{2}-\d{2}&to=\d{4}-\d{2}-\d{2}$/);
    expect(init).toMatchObject({ credentials: "include", headers: { Authorization: "Bearer token-a" } });
  });

  it("shows an honest empty state when the range has no signups", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => response({ split: { from: "2026-11-26", to: "2026-12-26", total: 0, experiments: [{ label: "none", signups: 0 }], channels: [{ label: "none", signups: 0 }] } })));
    setup();
    expect(await screen.findByText(/No signups in this range yet/)).toBeTruthy();
    expect(screen.queryByRole("region", { name: "Signups by experiment" })).toBeNull();
  });

  it("shows an error state, never a zero split, and retries", async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(response({ error: "We could not load signup attribution" }, 500)).mockResolvedValue(response());
    vi.stubGlobal("fetch", fetchMock);
    setup();
    expect(await screen.findByText(/Signup attribution is unavailable/)).toBeTruthy();
    expect(screen.queryByRole("region", { name: "Signups by experiment" })).toBeNull();
    expect(screen.queryByText("0")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Reload signup attribution" }));
    expect(await screen.findByRole("region", { name: "Signups by experiment" })).toBeTruthy();
  });

  it("makes no read and renders nothing while signed out", async () => {
    auth.isSignedIn = false;
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    setup();
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(screen.queryByRole("region", { name: SIGNUP_ATTRIBUTION_TITLE })).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
