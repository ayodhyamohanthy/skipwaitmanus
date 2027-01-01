// @vitest-environment jsdom
import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WebPushSettings } from "@/components/push/WebPushControls";

const authState = vi.hoisted(() => ({ isLoaded: true, isSignedIn: true, getToken: vi.fn().mockResolvedValue("tok") }));
vi.mock("@/_core/auth", () => ({ useAuth: () => ({ ...authState }), useUser: () => ({ isSignedIn: true, isLoaded: true, user: null }) }));

const PUBLIC_KEY = "BLaSYGqoYgZzYdKgmUoYVx3TzxjuH50mmAmzVzfMrd4dtZQggNbkRcCwYJaxIq1Sxh8GsUxj54v87CLEcILPSiQ";
const KEY_ID = "cd1dde5064cf0cd058226b3fd2fcfc4f39dbf58b64297d397f8bde65ffc0fffd";
const json = (body: unknown, status = 200) => ({ ok: status < 400, status, json: async () => body });

beforeEach(() => {
  Object.defineProperty(window, "PushManager", { configurable: true, value: function PushManager() {} });
  Object.defineProperty(navigator, "serviceWorker", { configurable: true, value: { ready: Promise.resolve({ pushManager: { getSubscription: async () => null } }), getRegistration: async () => undefined, register: async () => undefined } });
  vi.stubGlobal("Notification", { permission: "default", requestPermission: vi.fn().mockResolvedValue("granted") });
  vi.stubGlobal("fetch", vi.fn(async (input: unknown) => {
    const url = String(input);
    if (url === "/api/push/state") return json({ version: 1, state: "available", publicKey: PUBLIC_KEY, vapidKeyId: KEY_ID });
    return json({}, 404);
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); Reflect.deleteProperty(window, "PushManager"); Reflect.deleteProperty(navigator, "serviceWorker"); });

describe("the device row carries one label", () => {
  it("renders the section heading once and starts the row with what the control does", async () => {
    render(<QueryClientProvider client={new QueryClient()}><WebPushSettings getToken={async () => "tok"} online /></QueryClientProvider>);
    await waitFor(() => expect(screen.getByRole("button", { name: /turn on notifications/i })).toBeTruthy());
    expect(screen.getAllByText("Updates on this device")).toHaveLength(1);
    expect(screen.getByText(/Get a notification when a referrer answers/)).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Updates on this device" })).toBeTruthy();
  });
});
