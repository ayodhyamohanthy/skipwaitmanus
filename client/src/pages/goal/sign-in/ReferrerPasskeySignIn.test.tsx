// @vitest-environment jsdom
// DEVICE-SIGNIN-referrer-passkeys (D-408 (2)): the referrer sign-in form offers
// "Use a passkey" only with the switch on and the server availability enabled,
// calls only the referrer passkey routes, and after a work-email code sign-in
// offers the optional save-a-passkey step without undoing sign-in.
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const startAuthentication = vi.fn();
const startRegistration = vi.fn();
let webauthnSupported = true;
vi.mock("@simplewebauthn/browser", () => ({
  startAuthentication: (...args: unknown[]) => startAuthentication(...args),
  startRegistration: (...args: unknown[]) => startRegistration(...args),
  browserSupportsWebAuthn: () => webauthnSupported,
  browserSupportsWebAuthnAutofill: async () => false,
}));

const postJSON = vi.fn();
beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const result = await postJSON(url, init?.body ? JSON.parse(String(init.body)) : {});
    return { ok: result.ok, status: result.status ?? (result.ok ? 200 : 400), json: async () => result.data } as Response;
  }));
  vi.stubGlobal("PublicKeyCredential", { isUserVerifyingPlatformAuthenticatorAvailable: async () => true });
});

import { addReferrerPasskeyOnThisDevice, ReferrerPasskeyButton, signInWithReferrerPasskey } from "./ReferrerPasskeySignIn";
import { GoalReferrerCodeForm } from "./GoalReferrerCodeForm";

beforeEach(() => {
  webauthnSupported = true;
  startAuthentication.mockReset(); startRegistration.mockReset(); postJSON.mockReset();
  localStorage.clear(); sessionStorage.clear();
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const AVAIL_ON = { ok: true, status: 200, data: { enabled: true } };
const AVAIL_OFF = { ok: true, status: 200, data: { enabled: false } };

describe("D-408 referrer passkey sign-in", () => {
  it("uses only the referrer passkey routes, never the seeker ones", async () => {
    postJSON.mockResolvedValueOnce({ ok: true, status: 200, data: { challenge: "c", ceremonyId: 7 } });
    startAuthentication.mockResolvedValueOnce({ id: "assertion" });
    postJSON.mockResolvedValueOnce({ ok: true, status: 200, data: { signedIn: true } });
    const onSignedIn = vi.fn();
    expect(await signInWithReferrerPasskey(onSignedIn)).toEqual({ signedIn: true });
    expect(onSignedIn).toHaveBeenCalledOnce();
    const urls = postJSON.mock.calls.map(call => call[0]);
    expect(urls).toEqual(["/api/auth/passkey/referrer/login/options", "/api/auth/passkey/referrer/login/verify"]);
    expect(urls.every(url => url.startsWith("/api/auth/passkey/referrer/"))).toBe(true);
  });

  it("shows the work-email code renewal message when the 30-day proof expired", async () => {
    postJSON.mockResolvedValueOnce({ ok: true, status: 200, data: { challenge: "c", ceremonyId: 7 } });
    startAuthentication.mockResolvedValueOnce({ id: "assertion" });
    postJSON.mockResolvedValueOnce({ ok: false, status: 403, data: { code: "work_email_code_required", error: "Enter your work-email code to continue" } });
    const result = await signInWithReferrerPasskey();
    expect(result.signedIn).toBe(false);
    expect(result.error).toBe("Enter your work-email code to continue");
  });

  it("a dismissed device sheet is quiet (no scare copy)", async () => {
    postJSON.mockResolvedValueOnce({ ok: true, status: 200, data: { challenge: "c", ceremonyId: 7 } });
    startAuthentication.mockRejectedValueOnce(new DOMException("cancelled", "NotAllowedError"));
    const result = await signInWithReferrerPasskey();
    expect(result).toEqual({ signedIn: false, error: undefined });
  });

  it("renders the button only when enabled and the browser supports WebAuthn", () => {
    const { rerender } = render(<ReferrerPasskeyButton enabled={false} />);
    expect(screen.queryByRole("button", { name: /Use a passkey/ })).toBeNull();
    rerender(<ReferrerPasskeyButton enabled />);
    expect(screen.getByRole("button", { name: /Use a passkey/ })).toBeTruthy();
    webauthnSupported = false;
    rerender(<ReferrerPasskeyButton enabled />);
    expect(screen.queryByRole("button", { name: /Use a passkey/ })).toBeNull();
  });

  it("enrolls through the referrer routes and records the attestation only after a strict confirmation", async () => {
    postJSON.mockResolvedValueOnce({ ok: true, status: 200, data: { challenge: "reg" } });
    startRegistration.mockResolvedValueOnce({ id: "credential-R" });
    postJSON.mockResolvedValueOnce({ ok: true, status: 200, data: { registered: true } });
    expect(await addReferrerPasskeyOnThisDevice()).toEqual({ ok: true });
    expect(postJSON.mock.calls.map(call => call[0])).toEqual([
      "/api/auth/passkey/referrer/register/options",
      "/api/auth/passkey/referrer/register/verify",
    ]);
    const rejected = await (async () => {
      postJSON.mockResolvedValueOnce({ ok: true, status: 200, data: { challenge: "reg" } });
      startRegistration.mockResolvedValueOnce({ id: "credential-R2" });
      postJSON.mockResolvedValueOnce({ ok: true, status: 200, data: { registered: false } });
      return addReferrerPasskeyOnThisDevice();
    })();
    expect(rejected.ok).toBe(false);
  });

  it("refuses enrollment from a session that did not prove the work email by code", async () => {
    postJSON.mockResolvedValueOnce({ ok: false, status: 403, data: { code: "work_email_code_required", error: "Enter your work-email code to continue" } });
    const result = await addReferrerPasskeyOnThisDevice();
    expect(result).toMatchObject({ ok: false, reason: "unavailable", error: "Enter your work-email code to continue" });
    expect(startRegistration).not.toHaveBeenCalled();
  });
});

describe("D-408 GoalReferrerCodeForm wiring", () => {
  function stubRoutes(routes: Record<string, unknown>) {
    postJSON.mockImplementation(async (url: string) => routes[url] ?? { ok: true, status: 200, data: {} });
  }

  it("with the switch on and availability enabled, offers Use a passkey beside the work-email code", async () => {
    stubRoutes({
      "/api/auth/passkey/referrer/availability": AVAIL_ON,
      "/api/auth/otp/send": { ok: true, status: 200, data: { sent: true } },
    });
    render(<GoalReferrerCodeForm referrerPasskeysEnabled />);
    expect(await screen.findByRole("button", { name: /Use a passkey/ })).toBeTruthy();
    expect(screen.getByLabelText("Company email")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Continue with (Google|Microsoft|GitHub)/ })).toBeNull();
  });

  it("with the switch off never checks referrer passkey availability or renders the button", () => {
    stubRoutes({});
    const { rerender } = render(<GoalReferrerCodeForm referrerPasskeysEnabled={false} />);
    expect(screen.queryByRole("button", { name: /Use a passkey/ })).toBeNull();
    rerender(<GoalReferrerCodeForm referrerPasskeysEnabled={false} passwordEveryoneEnabled={false} />);
    expect(screen.queryByRole("button", { name: /Use a passkey/ })).toBeNull();
    expect(postJSON).not.toHaveBeenCalledWith("/api/auth/passkey/referrer/availability", expect.anything());
  });

  it("after a work-email code sign-in with the switch on, offers the save-passkey step and Continue still lands", async () => {
    stubRoutes({
      "/api/auth/passkey/referrer/availability": AVAIL_ON,
      "/api/auth/otp/send": { ok: true, status: 200, data: { sent: true } },
      "/api/auth/otp/verify": { ok: true, status: 200, data: { signedIn: true } },
    });
    const onSignedIn = vi.fn();
    render(<GoalReferrerCodeForm referrerPasskeysEnabled passwordEveryoneEnabled={false} onSignedIn={onSignedIn} />);
    fireEvent.change(screen.getByLabelText("Company email"), { target: { value: "ref@acme.com" } });
    fireEvent.click(screen.getByRole("button", { name: "Send sign-in code" }));
    fireEvent.change(await screen.findByLabelText("Six-digit code"), { target: { value: "654321" } });
    fireEvent.click(screen.getByRole("button", { name: /Verify/ }));
    expect(await screen.findByRole("heading", { name: "Sign in with your face or fingerprint next time" })).toBeTruthy();
    expect(onSignedIn).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Not now" }));
    await waitFor(() => expect(onSignedIn).toHaveBeenCalledTimes(1));
  });
});
