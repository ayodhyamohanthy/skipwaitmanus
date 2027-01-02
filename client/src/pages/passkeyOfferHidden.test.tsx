// @vitest-environment jsdom
/**
 * PASSKEY-offer-out-of-flow (28 Dec 2026): the one-time passkey offer is a toast now, and sonner keeps one
 * module-level store for the whole file - a dismissed toast stays in it long enough to outlive a journey. So the
 * "nothing is offered here" claims live in their own file, where no earlier journey has created a toast, and each
 * journey is a delta against the surface it already had rather than an assumption about being first.
 */
import React from "react";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Toaster } from "sonner";

let webauthnSupported = true;
vi.mock("@simplewebauthn/browser", () => ({
  startAuthentication: vi.fn(),
  startRegistration: vi.fn(),
  browserSupportsWebAuthn: () => webauthnSupported,
  browserSupportsWebAuthnAutofill: async () => false,
}));

import { PasskeyAddOffer } from "@/components/goal/GoalPasskeySignIn";

const CREDENTIAL = { id: "cred-1", deviceName: "iPhone", createdAt: "2026-12-01T00:00:00.000Z", lastUsedAt: null };
let saved: typeof CREDENTIAL[] = [];
const offerCount = () => document.querySelectorAll('[data-action="true"]').length;

beforeEach(() => {
  webauthnSupported = true;
  saved = [];
  try { localStorage.clear(); } catch { /* jsdom */ }
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    const body = url.startsWith("/api/auth/passkey/availability")
      ? { enabled: true }
      : url.startsWith("/api/auth/passkey/list") ? { credentials: saved } : {};
    return { ok: true, status: 200, json: async () => body } as Response;
  }));
  vi.stubGlobal("PublicKeyCredential", { isUserVerifyingPlatformAuthenticatorAvailable: async () => true });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("the passkey offer stays hidden when it does not apply", () => {
  it("offers nothing to a referrer, a device that already said no, or a seeker who already has a passkey", async () => {
    const toaster = render(<Toaster />);
    await new Promise(resolve => setTimeout(resolve, 50));
    const base = offerCount();
    const referrer = render(<PasskeyAddOffer seeker={false} />);
    await new Promise(resolve => setTimeout(resolve, 50));
    expect(offerCount()).toBe(base);
    referrer.unmount();
    localStorage.setItem("skipwait_passkey_offer_seen", "true");
    const answered = render(<PasskeyAddOffer seeker />);
    await new Promise(resolve => setTimeout(resolve, 50));
    expect(offerCount()).toBe(base);
    answered.unmount();
    localStorage.clear();
    saved = [CREDENTIAL];
    render(<PasskeyAddOffer seeker />);
    await new Promise(resolve => setTimeout(resolve, 80));
    expect(offerCount()).toBe(base);
    expect(screen.queryByRole("button", { name: "Save passkey" })).toBeNull();
    toaster.unmount();
  });

  it("does offer one to a seeker with no passkey and no answer on this device", async () => {
    const toaster = render(<Toaster />);
    await new Promise(resolve => setTimeout(resolve, 50));
    render(<PasskeyAddOffer seeker />);
    // The positive control: the same surface and the same query answer do produce the offer, so the journey above is
    // measuring the component's decision and not a broken harness.
    expect(await screen.findByRole("button", { name: "Save passkey" })).toBeTruthy();
    toaster.unmount();
  });
});
