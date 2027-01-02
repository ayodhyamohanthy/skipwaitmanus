// @vitest-environment jsdom
// REFER-capacity-net (D-1345): a dropped connection in the referrer Setup & capacity read or save says plain words,
// never the browser's raw "Failed to fetch" / "Load failed", and an offline device is told it is offline.
import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

const { go } = vi.hoisted(() => ({ go: vi.fn() }));
vi.mock("wouter", () => ({
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
  useLocation: () => ["/referrer", go],
}));
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { GoalCapacityPanel } from "@/pages/goal/referrer/GoalReferrer";
import { fetchCapacitySettings, saveCapacitySettings } from "./capacitySettingsData";

const OFFLINE_MESSAGE = "You are currently offline. Check your connection and try again.";
const UNREACHABLE_MESSAGE = "Unable to reach the server. Please check your connection and try again.";
const INPUT = { referralCapacity: 3, preferAreas: ["Design"], paused: false };

type Reply = { ok: boolean; status?: number; json: () => Promise<unknown> };
const ok = (body: unknown): Reply => ({ ok: true, status: 200, json: async () => body });
const preferences = (overrides: Record<string, unknown> = {}) => ({ preferences: { referralCapacity: 3, preferAreas: ["Design"], preferLevels: [], referrerVisibility: "anon", notifyNewAsk: true, notifyDigest: false, paused: false, ...overrides } });

function renderPanel() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}><GoalCapacityPanel isSignedIn getToken={async () => "test-token"} onSignIn={vi.fn()} /></QueryClientProvider>);
}

afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("REFER-capacity-net: dropped connections in Setup & capacity speak plain words", () => {
  it.each([
    ["Chrome", "Failed to fetch"],
    ["Safari", "Load failed"],
  ])("fetchCapacitySettings translates %s and the panel shows the plain sentence, not the raw string", async (_browser, browserMessage) => {
    vi.stubGlobal("fetch", vi.fn(() => Promise.reject(new TypeError(browserMessage))));
    await expect(fetchCapacitySettings(async () => "test-token")).rejects.toThrow(UNREACHABLE_MESSAGE);
    renderPanel();
    const alert = await screen.findByText(new RegExp(UNREACHABLE_MESSAGE.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
    expect(alert.textContent).toContain(UNREACHABLE_MESSAGE);
    expect(screen.queryByText(new RegExp(browserMessage, "i"))).toBeNull();
  });

  it("saveCapacitySettings translates a dropped connection and the form's alert shows the plain sentence", async () => {
    const fetchMock = vi.fn(async (input: string, init?: RequestInit): Promise<Reply> => {
      const url = String(input);
      if (url === "/api/company-referrals/access") return ok({ verifiedCompanyAccess: true, workEmailDomain: "acme.com" });
      if (url === "/api/referrer-preferences" && init?.method === "PUT") throw new TypeError("Failed to fetch");
      if (url === "/api/referrer-preferences") return ok(preferences());
      return ok({});
    });
    vi.stubGlobal("fetch", fetchMock);
    await expect(saveCapacitySettings(async () => "test-token", INPUT)).rejects.toThrow(UNREACHABLE_MESSAGE);

    renderPanel();
    fireEvent.click(await screen.findByRole("button", { name: /Save settings/ }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toBe(UNREACHABLE_MESSAGE);
    expect(alert.textContent).not.toMatch(/failed to fetch/i);
    expect(screen.getByRole("status").textContent).not.toContain("SETTINGS SAVED");
  });

  it("an offline device is told it is offline, in both the read and the save", async () => {
    vi.spyOn(window.navigator, "onLine", "get").mockReturnValue(false);
    vi.stubGlobal("fetch", vi.fn(() => Promise.reject(new TypeError("Failed to fetch"))));
    await expect(fetchCapacitySettings(async () => "test-token")).rejects.toThrow(OFFLINE_MESSAGE);
    await expect(saveCapacitySettings(async () => "test-token", INPUT)).rejects.toThrow(OFFLINE_MESSAGE);
    renderPanel();
    const alert = await screen.findByText(new RegExp(OFFLINE_MESSAGE.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
    expect(alert.textContent).toContain(OFFLINE_MESSAGE);
  });

  it("a server refusal keeps the server's own message", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false, status: 400, json: async () => ({ error: "Capacity is 1 to 15 asks" }) })));
    await expect(saveCapacitySettings(async () => "test-token", INPUT)).rejects.toThrow("Capacity is 1 to 15 asks");
    await expect(fetchCapacitySettings(async () => "test-token")).rejects.toThrow("Capacity is 1 to 15 asks");
  });
});
