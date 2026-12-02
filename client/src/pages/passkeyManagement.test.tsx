// @vitest-environment jsdom
/**
 * D-437 (3): passkeys ship complete. A signed-in seeker can add a passkey from the management page and is offered
 * one once, whatever way they signed in; unsupported browsers, referrers and signed-out visitors get an honest answer.
 */
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const startRegistration = vi.fn();
let webauthnSupported = true;
vi.mock("@simplewebauthn/browser", () => ({
  startAuthentication: vi.fn(),
  startRegistration: (...args: unknown[]) => startRegistration(...args),
  browserSupportsWebAuthn: () => webauthnSupported,
  browserSupportsWebAuthnAutofill: async () => false,
}));

type Route = { status: number; body: unknown };
let routes: Record<string, Route | (() => Route)> = {};
const calls: string[] = [];
function serve(url: string): Route {
  const key = Object.keys(routes).find(path => url.startsWith(path));
  const route = key ? routes[key] : { status: 404, body: {} };
  return typeof route === "function" ? route() : route;
}

import { PasskeyManagement } from "./GoalSignIn";
import { PasskeyAddOffer, addPasskeyOnThisDevice } from "@/components/goal/GoalPasskeySignIn";

const CREDENTIAL = { id: "cred-1", deviceName: "iPhone", createdAt: "2026-12-01T00:00:00.000Z", lastUsedAt: null };
let saved: typeof CREDENTIAL[] = [];

beforeEach(() => {
  webauthnSupported = true; saved = []; calls.length = 0; startRegistration.mockReset();
  try { localStorage.clear(); } catch { /* jsdom */ }
  routes = {
    "/api/auth/passkey/availability": { status: 200, body: { enabled: true } },
    "/api/auth/passkey/list": () => ({ status: 200, body: { credentials: saved } }),
    "/api/auth/passkey/register/options": { status: 200, body: { challenge: "c", rp: { name: "skipwait.me" } } },
    "/api/auth/passkey/register/verify": () => { saved = [CREDENTIAL]; return { status: 200, body: { registered: true } }; },
  };
  vi.stubGlobal("fetch", vi.fn(async (url: string) => { calls.push(url); const r = serve(url); return { ok: r.status < 400, status: r.status, json: async () => r.body } as Response; }));
  vi.stubGlobal("PublicKeyCredential", { isUserVerifyingPlatformAuthenticatorAvailable: async () => true });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("passkey management page: add and remove", () => {
  it("lets a signed-in seeker add a passkey on this device, then lists it", async () => {
    startRegistration.mockResolvedValueOnce({ id: "cred-1", response: {} });
    render(<PasskeyManagement />);
    fireEvent.click(await screen.findByRole("button", { name: "Add a passkey on this device" }));
    expect(await screen.findByText("Passkey saved. Next time, sign in with your face, fingerprint or screen lock.")).toBeTruthy();
    expect(await screen.findByText("iPhone")).toBeTruthy();
    expect(calls).toContain("/api/auth/passkey/register/verify");
    expect(localStorage.getItem("skipwait_passkey_offer_seen")).toBe("true");
  });

  it("explains instead of offering the button when the browser cannot use the device lock", async () => {
    vi.stubGlobal("PublicKeyCredential", { isUserVerifyingPlatformAuthenticatorAvailable: async () => false });
    render(<PasskeyManagement />);
    expect(await screen.findByText(/This browser cannot save a passkey with the device's own lock/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Add a passkey on this device" })).toBeNull();
  });

  it("asks a signed-out visitor to sign in, not a dead end", async () => {
    routes["/api/auth/passkey/list"] = { status: 401, body: {} };
    render(<PasskeyManagement />);
    expect(await screen.findByText("Sign in to see and add passkeys for this account.")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Sign in to manage passkeys" })).toBeTruthy();
  });

  it("a dismissed device prompt says so and keeps the button", async () => {
    startRegistration.mockRejectedValueOnce(new DOMException("cancelled", "NotAllowedError"));
    render(<PasskeyManagement />);
    fireEvent.click(await screen.findByRole("button", { name: "Add a passkey on this device" }));
    expect(await screen.findByText("Passkey setup was dismissed. You can try again any time.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Add a passkey on this device" })).toBeTruthy();
  });
});

describe("addPasskeyOnThisDevice honest outcomes", () => {
  it("names a device that already has a passkey", async () => {
    startRegistration.mockRejectedValueOnce(new DOMException("exists", "InvalidStateError"));
    expect(await addPasskeyOnThisDevice()).toEqual({ ok: false, error: "This device already has a passkey for your account." });
  });
  it("tells a referrer why passkeys here are for job seekers", async () => {
    routes["/api/auth/passkey/register/options"] = { status: 403, body: {} };
    expect(await addPasskeyOnThisDevice()).toEqual({ ok: false, error: "Referrers sign in with their work-email code, so passkeys here are for job seekers." });
  });
});

describe("one-time offer after any sign-in method", () => {
  it("offers a seeker with no passkey to save one, and 'Not now' ends it on this device", async () => {
    render(<PasskeyAddOffer seeker />);
    expect(await screen.findByText("Sign in faster next time")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Not now" }));
    await waitFor(() => expect(screen.queryByText("Sign in faster next time")).toBeNull());
    expect(localStorage.getItem("skipwait_passkey_offer_seen")).toBe("true");
  });

  it("saving from the offer confirms in plain words", async () => {
    startRegistration.mockResolvedValueOnce({ id: "cred-1", response: {} });
    render(<PasskeyAddOffer seeker />);
    fireEvent.click(await screen.findByRole("button", { name: "Save passkey" }));
    expect(await screen.findByText("Passkey saved. Next time, sign in with your face, fingerprint or screen lock.")).toBeTruthy();
  });

  it("stays hidden for a referrer, a device that already said no, or a seeker who already has a passkey", async () => {
    const { unmount } = render(<PasskeyAddOffer seeker={false} />);
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(screen.queryByText("Sign in faster next time")).toBeNull();
    unmount();
    localStorage.setItem("skipwait_passkey_offer_seen", "true");
    const second = render(<PasskeyAddOffer seeker />);
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(screen.queryByText("Sign in faster next time")).toBeNull();
    second.unmount();
    localStorage.clear(); saved = [CREDENTIAL];
    render(<PasskeyAddOffer seeker />);
    await new Promise(resolve => setTimeout(resolve, 50));
    expect(screen.queryByText("Sign in faster next time")).toBeNull();
  });
});
