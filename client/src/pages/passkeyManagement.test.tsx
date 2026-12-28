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
import { Toaster, toast } from "sonner";
import { PASSKEY_DEVICE_POLICY_KEY, isPasskeyOfferEligible, readPasskeyDevicePolicy, writePasskeyDevicePolicy, type PasskeyDevicePolicy } from "./goal/sign-in/passkeyOfferPolicy";

// PASSKEY-offer-out-of-flow: the offer is a toast now, so its journeys mount the Toaster the app mounts once.
function renderOffer(seeker = true) { return render(<><Toaster /><PasskeyAddOffer seeker={seeker} /></>); }

const CREDENTIAL = { id: "cred-1", deviceName: "iPhone", createdAt: "2026-12-01T00:00:00.000Z", lastUsedAt: null };
let saved: typeof CREDENTIAL[] = [];

beforeEach(() => {
  toast.dismiss();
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
afterEach(() => { cleanup(); vi.unstubAllGlobals(); toast.dismiss(); });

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

describe("confirmed passkey removal device policy", () => {
  const NOW = Date.UTC(2026, 11, 12);
  const DAY = 86_400_000;
  let original: PasskeyDevicePolicy;

  beforeEach(() => {
    sessionStorage.clear();
    original = {
      version: 1, declines: { count: 1, firstDeclinedAt: NOW - 45 * DAY },
      lastRemovedAt: NOW - 60 * DAY, credentialIds: [CREDENTIAL.id, "other-local-credential"],
      lastSignIn: { plane: "seeker", method: "passkey", at: NOW - DAY },
    };
    expect(writePasskeyDevicePolicy(original)).toBe(true);
    saved = [CREDENTIAL];
  });
  afterEach(() => { vi.restoreAllMocks(); });

  it.each([1, 2] as const)("removes only the confirmed device ID and keeps %i prior declines through the 30-day cooldown", async count => {
    const policy: PasskeyDevicePolicy = { ...original, declines: { count, firstDeclinedAt: NOW - 45 * DAY } };
    expect(writePasskeyDevicePolicy(policy)).toBe(true);
    const before = localStorage.getItem(PASSKEY_DEVICE_POLICY_KEY);
    routes["/api/auth/passkey/revoke"] = () => { saved = []; return { status: 200, body: { revoked: true } }; };
    render(<PasskeyManagement />);
    fireEvent.click(await screen.findByRole("button", { name: "Remove iPhone" }));
    vi.spyOn(Date, "now").mockReturnValue(NOW);
    expect(localStorage.getItem(PASSKEY_DEVICE_POLICY_KEY)).toBe(before);
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(localStorage.getItem(PASSKEY_DEVICE_POLICY_KEY)).toBe(before);
    fireEvent.click(screen.getByRole("button", { name: "Remove iPhone" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm removal" }));
    expect(await screen.findByText("Passkey removed. It can no longer sign in to SkipWait.")).toBeTruthy();
    expect(await screen.findByText("You have no saved passkeys.")).toBeTruthy();
    expect(readPasskeyDevicePolicy()).toEqual({ ...policy, credentialIds: ["other-local-credential"], lastRemovedAt: NOW });
    for (const elapsed of [0, 30 * DAY - 1]) {
      expect(isPasskeyOfferEligible({ method: "code", currentAccountCredentialIds: [], now: NOW + elapsed })).toBe(false);
    }
    expect(isPasskeyOfferEligible({ method: "code", currentAccountCredentialIds: [], now: NOW + 30 * DAY })).toBe(count === 1);
  });

  it.each(["non-ok", "unconfirmed", "malformed JSON", "network failure"] as const)("leaves policy untouched after %s and reload, then records a confirmed retry", async failure => {
    const before = localStorage.getItem(PASSKEY_DEVICE_POLICY_KEY);
    routes["/api/auth/passkey/revoke"] = () => {
      if (failure === "network failure") throw new TypeError("Failed to fetch");
      if (failure === "malformed JSON") return { status: 200, get body() { throw new SyntaxError("Invalid JSON"); } };
      return { status: failure === "non-ok" ? 500 : 200, body: { revoked: failure === "non-ok" } };
    };
    render(<PasskeyManagement />);
    fireEvent.click(await screen.findByRole("button", { name: "Remove iPhone" }));
    vi.spyOn(Date, "now").mockReturnValue(NOW);
    fireEvent.click(screen.getByRole("button", { name: "Confirm removal" }));
    expect((await screen.findByRole("alert")).textContent).toContain("We could not confirm removal.");
    expect(screen.getByText("iPhone")).toBeTruthy();
    expect(localStorage.getItem(PASSKEY_DEVICE_POLICY_KEY)).toBe(before);
    fireEvent.click(screen.getByRole("button", { name: "Reload passkeys" }));
    await waitFor(() => expect(calls.filter(url => url === "/api/auth/passkey/list")).toHaveLength(2));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(localStorage.getItem(PASSKEY_DEVICE_POLICY_KEY)).toBe(before);
    routes["/api/auth/passkey/revoke"] = () => { saved = []; return { status: 200, body: { revoked: true } }; };
    fireEvent.click(screen.getByRole("button", { name: "Remove iPhone" }));
    expect(localStorage.getItem(PASSKEY_DEVICE_POLICY_KEY)).toBe(before);
    fireEvent.click(screen.getByRole("button", { name: "Confirm removal" }));
    expect(await screen.findByText("Passkey removed. It can no longer sign in to SkipWait.")).toBeTruthy();
    expect(await screen.findByText("You have no saved passkeys.")).toBeTruthy();
    expect(readPasskeyDevicePolicy()).toEqual({ ...original, credentialIds: ["other-local-credential"], lastRemovedAt: NOW });
    expect(calls.filter(url => url === "/api/auth/passkey/revoke")).toHaveLength(2);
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
  it("stays hidden for a referrer, a device that already said no, or a seeker who already has a passkey", async () => {
    // First in this describe on purpose: sonner keeps one module-level store, and a toast dismissed by an earlier
    // journey can still be in it when this one mounts its Toaster. The claim is read off the offer's own control -
    // nothing offers to save a passkey here.
    const offerButton = () => screen.queryByRole("button", { name: "Save passkey" });
    const { unmount } = renderOffer(false);
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(offerButton()).toBeNull();
    unmount();
    localStorage.setItem("skipwait_passkey_offer_seen", "true");
    const second = renderOffer();
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(offerButton()).toBeNull();
    second.unmount();
    localStorage.clear(); saved = [CREDENTIAL];
    renderOffer();
    await new Promise(resolve => setTimeout(resolve, 50));
    expect(offerButton()).toBeNull();
  });
  it("offers a seeker with no passkey to save one, and 'Not now' ends it on this device", async () => {
    renderOffer();
    expect(await screen.findByText("Sign in faster next time")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Not now" }));
    await waitFor(() => expect(screen.queryByText("Sign in faster next time")).toBeNull());
    expect(localStorage.getItem("skipwait_passkey_offer_seen")).toBe("true");
  });

  it("saving from the offer confirms in plain words", async () => {
    startRegistration.mockResolvedValueOnce({ id: "cred-1", response: {} });
    renderOffer();
    fireEvent.click(await screen.findByRole("button", { name: "Save passkey" }));
    expect(await screen.findByText("Passkey saved. Next time, sign in with your face, fingerprint or screen lock.")).toBeTruthy();
  });

});
