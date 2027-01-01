// @vitest-environment jsdom
/**
 * Honest-status contract for the browser-owned passkey action (design-lens
 * boundary, Oct 26): a click must never dead-end. Dismissal returns the
 * button to idle with no scare copy; a real failure says so; an unsupported
 * browser hides the action entirely.
 */
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const startAuthentication = vi.fn();
const startRegistration = vi.fn();
const trackSignupComplete = vi.hoisted(() => vi.fn());
let webauthnSupported = true;
let autofillSupported = false;
vi.mock("@/lib/journeyEvents", async importOriginal => {
  const actual = await importOriginal<typeof import("@/lib/journeyEvents")>();
  return { ...actual, trackSignupComplete };
});
vi.mock("@simplewebauthn/browser", () => ({
  startAuthentication: (...args: unknown[]) => startAuthentication(...args),
  startRegistration: (...args: unknown[]) => startRegistration(...args),
  browserSupportsWebAuthn: () => webauthnSupported,
  browserSupportsWebAuthnAutofill: async () => autofillSupported,
}));

const postJSON = vi.fn();
beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const result = await postJSON(url, init?.body ? JSON.parse(String(init.body)) : {});
    return { ok: result.ok, json: async () => result.data } as Response;
  }));
});

import { addPasskeyOnThisDevice, PasskeyAutofill, PasskeyEnrollmentOffer, PasskeySignInButton, type AddPasskeyResult } from "./GoalPasskeySignIn";
import { readPasskeyDevicePolicy, readPendingPostSignIn } from "@/pages/goal/sign-in/passkeyOfferPolicy";

beforeEach(() => {
  webauthnSupported = true; autofillSupported = false;
  startAuthentication.mockReset(); startRegistration.mockReset(); postJSON.mockReset();
  localStorage.clear(); sessionStorage.clear(); trackSignupComplete.mockClear();
  vi.stubGlobal("PublicKeyCredential", { isUserVerifyingPlatformAuthenticatorAvailable: async () => true });
});

describe("enrollment classification and server-confirmed hints", () => {
  it.each(["NotAllowedError", "AbortError"])("classifies direct and wrapped %s cancellations quietly", async name => {
    for (const wrapped of [false, true]) {
      postJSON.mockResolvedValueOnce({ ok: true, data: { challenge: "register" } });
      const cancellation = new DOMException("cancelled", name);
      startRegistration.mockRejectedValueOnce(wrapped ? new Error("WebAuthn failed", { cause: cancellation }) : cancellation);
      expect(await addPasskeyOnThisDevice()).toMatchObject({ ok: false, reason: "cancelled" });
      expect(readPasskeyDevicePolicy()?.credentialIds).toEqual([]);
    }
    expect(postJSON).not.toHaveBeenCalledWith("/api/auth/passkey/register/verify", expect.anything());
  });
  it.each(["NotSupportedError", "SecurityError"])("classifies %s as unavailable, keeping honest copy for explicit setup", async name => {
    postJSON.mockResolvedValueOnce({ ok: true, data: { challenge: "register" } });
    startRegistration.mockRejectedValueOnce(new Error("WebAuthn failed", { cause: new DOMException("unavailable", name) }));
    expect(await addPasskeyOnThisDevice()).toMatchObject({ ok: false, reason: "unavailable", error: expect.stringMatching(/device|passkey/i) });
  });
  it("keeps real authenticator faults visible as failures", async () => {
    postJSON.mockResolvedValueOnce({ ok: true, data: { challenge: "register" } });
    startRegistration.mockRejectedValueOnce(new Error("authenticator fault"));
    expect(await addPasskeyOnThisDevice()).toMatchObject({ ok: false, reason: "failed" });
  });
  it("records the attestation ID only after a strict server registration confirmation", async () => {
    postJSON.mockResolvedValueOnce({ ok: true, data: { challenge: "register" } });
    startRegistration.mockResolvedValueOnce({ id: "credential-A" });
    postJSON.mockImplementationOnce(async () => {
      expect(readPasskeyDevicePolicy()?.credentialIds).toEqual([]);
      return { ok: true, data: { registered: true } };
    });
    expect(await addPasskeyOnThisDevice()).toEqual({ ok: true });
    expect(readPasskeyDevicePolicy()?.credentialIds).toEqual(["credential-A"]);
    expect(readPasskeyDevicePolicy()?.lastSignIn).toBeNull();
  });
  it.each([{ registered: false }, { registered: "true" }, { registered: true, token: "unexpected" }])("does not remember a rejected or malformed confirmation %j", async data => {
    postJSON.mockResolvedValueOnce({ ok: true, data: { challenge: "register" } });
    startRegistration.mockResolvedValueOnce({ id: "credential-A" });
    postJSON.mockResolvedValueOnce({ ok: true, data });
    expect(await addPasskeyOnThisDevice()).toMatchObject({ ok: false, reason: "failed" });
    expect(readPasskeyDevicePolicy()?.credentialIds).toEqual([]);
  });
  it.each([false, true])("successful %s autofill records only the sign-in hint after verify, without enrollment", async autofill => {
    autofillSupported = autofill;
    postJSON.mockResolvedValueOnce({ ok: true, data: { challenge: "x", ceremonyId: 101 } });
    startAuthentication.mockResolvedValueOnce({ id: "credential-A" });
    postJSON.mockImplementationOnce(async () => {
      expect(readPasskeyDevicePolicy()?.lastSignIn).toBeNull();
      return { ok: true, data: { signedIn: true, role: "user" } };
    });
    render(autofill ? <PasskeyAutofill enabled returnTo="/explore" /> : <PasskeySignInButton enabled returnTo="/explore" />);
    if (!autofill) fireEvent.click(screen.getByRole("button", { name: "Use a saved passkey" }));
    await waitFor(() => expect(readPasskeyDevicePolicy()?.lastSignIn).toMatchObject({ plane: "seeker", method: "passkey" }));
    expect(trackSignupComplete).toHaveBeenCalledExactlyOnceWith("passkey");
    expect(readPasskeyDevicePolicy()?.credentialIds).toEqual([]);
    expect(readPendingPostSignIn()).toBeNull();
    expect(startRegistration).not.toHaveBeenCalled();
  });
  it("does not record a method when passkey verification fails", async () => {
    postJSON.mockResolvedValueOnce({ ok: true, data: { challenge: "x", ceremonyId: 101 } });
    startAuthentication.mockResolvedValueOnce({ id: "credential-A" });
    postJSON.mockResolvedValueOnce({ ok: false, data: { error: "Could not verify" } });
    render(<PasskeySignInButton enabled returnTo="/explore" />);
    fireEvent.click(screen.getByRole("button", { name: "Use a saved passkey" }));
    await screen.findByRole("alert");
    expect(readPasskeyDevicePolicy()?.lastSignIn).toBeNull();
  });
  it.each(["NotAllowedError", "AbortError"])("keeps wrapped background %s cancellations silent", async name => {
    autofillSupported = true;
    postJSON.mockResolvedValueOnce({ ok: true, data: { challenge: "x", ceremonyId: 101 } });
    startAuthentication.mockRejectedValueOnce(new Error("WebAuthn failed", { cause: new DOMException("cancelled", name) }));
    const { container } = render(<PasskeyAutofill enabled returnTo="/explore" />);
    await waitFor(() => expect(startAuthentication).toHaveBeenCalledOnce());
    expect(screen.queryByRole("alert")).toBeNull();
    expect(container.textContent).toBe("");
  });
  it("does not suppress a real background authenticator fault", async () => {
    autofillSupported = true;
    postJSON.mockResolvedValueOnce({ ok: true, data: { challenge: "x", ceremonyId: 101 } });
    startAuthentication.mockRejectedValueOnce(new Error("authenticator fault"));
    render(<PasskeyAutofill enabled returnTo="/explore" />);
    expect((await screen.findByRole("alert")).textContent).toMatch(/device|server/i);
  });
});
describe("registration HTTP deadlines", () => {
  function deferred<T>() {
    let resolve: ((value: T) => void) | undefined;
    return { promise: new Promise<T>(done => { resolve = done; }), resolve: (value: T) => resolve?.(value) };
  }
  it.each([
    ["options", "response"], ["verify", "response"], ["options", "body"], ["verify", "body"],
  ])("bounds a stalled %s %s even when abort is ignored and ignores late success", async (leg, stalled) => {
    vi.useFakeTimers();
    const data = leg === "options" ? { challenge: "register" } : { registered: true };
    const response = new Response(JSON.stringify(data));
    const lateResponse = deferred<Response>();
    const lateBody = deferred<typeof data>();
    const request = vi.fn<typeof fetch>();
    if (leg === "verify") request.mockResolvedValueOnce(new Response(JSON.stringify({ challenge: "register" })));
    if (stalled === "body") {
      vi.spyOn(response, "json").mockImplementation(() => lateBody.promise);
      request.mockResolvedValueOnce(response);
    } else request.mockReturnValueOnce(lateResponse.promise);
    vi.stubGlobal("fetch", request);
    startRegistration.mockResolvedValueOnce({ id: "credential-late" });
    let result: AddPasskeyResult | undefined;
    const operation = addPasskeyOnThisDevice().then(value => { result = value; });
    await vi.advanceTimersByTimeAsync(14_999);
    expect(result).toBeUndefined();
    const signal = request.mock.calls.at(-1)?.[1]?.signal;
    expect(signal?.aborted).not.toBe(true);
    await vi.advanceTimersByTimeAsync(1);
    expect(result).toMatchObject({ ok: false, reason: "failed", error: expect.stringMatching(/taking too long|timed out/i) });
    expect(signal?.aborted).toBe(true);
    await operation;
    lateResponse.resolve(response); lateBody.resolve(data);
    await vi.advanceTimersByTimeAsync(0);
    expect(request).toHaveBeenCalledTimes(leg === "options" ? 1 : 2);
    expect(startRegistration).toHaveBeenCalledTimes(leg === "options" ? 0 : 1);
    expect(readPasskeyDevicePolicy()?.credentialIds).toEqual([]);
    expect(readPasskeyDevicePolicy()?.lastSignIn).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  });
  it("clears each HTTP deadline before waiting for a native ceremony of any duration", async () => {
    vi.useFakeTimers();
    postJSON.mockResolvedValueOnce({ ok: true, data: { challenge: "register" } });
    postJSON.mockResolvedValueOnce({ ok: true, data: { registered: true } });
    const ceremony = deferred<{ id: string }>();
    startRegistration.mockImplementationOnce(() => {
      expect(vi.getTimerCount()).toBe(0);
      return ceremony.promise;
    });
    let result: AddPasskeyResult | undefined;
    const operation = addPasskeyOnThisDevice().then(value => { result = value; });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(result).toBeUndefined();
    expect(startRegistration).toHaveBeenCalledOnce();
    expect(postJSON).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
    ceremony.resolve({ id: "credential-A" });
    await operation;
    await vi.advanceTimersByTimeAsync(0);
    expect(result).toEqual({ ok: true });
    expect(readPasskeyDevicePolicy()?.credentialIds).toEqual(["credential-A"]);
    expect(vi.getTimerCount()).toBe(0);
  });
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe("PasskeySignInButton honest states", () => {
  it.each([false, true])("uses primary=%s presentation with the same confirmed no-email login", async primary => {
    postJSON.mockResolvedValueOnce({ ok: true, data: { challenge: "x", ceremonyId: 101 } });
    startAuthentication.mockResolvedValueOnce({ id: "credential-A" });
    postJSON.mockResolvedValueOnce({ ok: true, data: { signedIn: true, role: "user" } });
    render(<PasskeySignInButton enabled primary={primary || undefined} returnTo="/explore" />);
    const button = screen.getByRole("button", { name: primary ? "Sign in with Face ID / fingerprint" : "Use a saved passkey" });
    expect(screen.getAllByRole("button")).toHaveLength(1);
    expect(button.getAttribute("data-g-primary")).toBe(primary ? "true" : null);
    expect(button.classList.contains(primary ? "bg-g-primary" : "border-g-ink")).toBe(true);
    expect(postJSON).not.toHaveBeenCalled();
    expect(startAuthentication).not.toHaveBeenCalled();
    fireEvent.click(button);
    await waitFor(() => expect(readPasskeyDevicePolicy()?.lastSignIn).toMatchObject({ plane: "seeker", method: "passkey" }));
    expect(trackSignupComplete).toHaveBeenCalledExactlyOnceWith("passkey");
    expect(postJSON).toHaveBeenNthCalledWith(1, "/api/auth/passkey/login/options", {});
    expect(startAuthentication).toHaveBeenCalledExactlyOnceWith({ optionsJSON: { challenge: "x", ceremonyId: 101 } });
    expect(postJSON).toHaveBeenNthCalledWith(2, "/api/auth/passkey/login/verify", { id: "credential-A", ceremonyId: 101 });
    expect(postJSON).toHaveBeenCalledTimes(2);
    expect(startRegistration).not.toHaveBeenCalled();
    expect(readPasskeyDevicePolicy()?.credentialIds).toEqual([]);
  });
  it("is hidden unless server availability enabled the action", () => {
    render(<PasskeySignInButton returnTo="/explore" />);
    expect(screen.queryByRole("button")).toBeNull();
    expect(postJSON).not.toHaveBeenCalled();
  });
  it("is hidden when the browser has no WebAuthn platform support", () => {
    webauthnSupported = false;
    render(<PasskeySignInButton enabled returnTo="/explore" />);
    expect(screen.queryByRole("button", { name: /Use a saved passkey/ })).toBeNull();
  });
  it("a dismissed browser prompt returns the button to idle with no error copy", async () => {
    postJSON.mockResolvedValueOnce({ ok: true, data: { challenge: "x" } });
    startAuthentication.mockRejectedValueOnce(new DOMException("cancelled", "NotAllowedError"));
    render(<PasskeySignInButton enabled returnTo="/explore" />);
    fireEvent.click(screen.getByRole("button", { name: /Use a saved passkey/ }));
    await waitFor(() => expect(screen.getByRole("button", { name: /Use a saved passkey/ })).toBeTruthy());
    expect(screen.queryByRole("alert")).toBeNull();
    expect(trackSignupComplete).not.toHaveBeenCalled();
  });
  it("a failed ceremony shows an honest error, not silence", async () => {
    postJSON.mockResolvedValueOnce({ ok: true, data: { challenge: "x" } });
    startAuthentication.mockResolvedValueOnce({ id: "assertion" });
    postJSON.mockResolvedValueOnce({ ok: false, data: { error: "That sign-in could not be verified. Try again." } });
    render(<PasskeySignInButton enabled returnTo="/explore" />);
    fireEvent.click(screen.getByRole("button", { name: /Use a saved passkey/ }));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("could not be verified"));
    expect(trackSignupComplete).not.toHaveBeenCalled();
  });
  it.each(["options", "verify"])("recovers from a rejected %s request and permits retry", async leg => {
    if (leg === "verify") {
      postJSON.mockResolvedValueOnce({ ok: true, data: { challenge: "x", ceremonyId: 101 } });
      startAuthentication.mockResolvedValueOnce({ id: "assertion" });
    }
    postJSON.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    render(<PasskeySignInButton enabled returnTo="/explore" />);
    fireEvent.click(screen.getByRole("button", { name: /Use a saved passkey/ }));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toMatch(/connection|connect/i));
    expect(screen.getByRole("button", { name: /Use a saved passkey/ }).getAttribute("aria-busy")).toBeNull();
    postJSON.mockResolvedValueOnce({ ok: false, data: { error: "Try again later" } });
    fireEvent.click(screen.getByRole("button", { name: /Use a saved passkey/ }));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("Try again later"));
  });
  it.each(["NotSupportedError", "SecurityError"])("shows %s after an explicit passkey action and permits retry", async name => {
    postJSON.mockResolvedValueOnce({ ok: true, data: { challenge: "x" } });
    startAuthentication.mockRejectedValueOnce(new DOMException("Passkeys unavailable", name));
    render(<PasskeySignInButton enabled returnTo="/explore" />);
    fireEvent.click(screen.getByRole("button", { name: /Use a saved passkey/ }));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toMatch(/device could not start/i));
    expect(screen.getByRole("button", { name: /Use a saved passkey/ }).getAttribute("aria-busy")).toBeNull();
    postJSON.mockResolvedValueOnce({ ok: false, data: { error: "Try again later" } });
    fireEvent.click(screen.getByRole("button", { name: /Use a saved passkey/ }));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("Try again later"));
  });
  it("does not mislabel authenticator faults as cancellation", async () => {
    postJSON.mockResolvedValueOnce({ ok: true, data: { challenge: "x" } });
    startAuthentication.mockRejectedValueOnce(new Error("authenticator unavailable"));
    render(<PasskeySignInButton enabled returnTo="/explore" />);
    fireEvent.click(screen.getByRole("button", { name: /Use a saved passkey/ }));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toMatch(/device/i));
  });
});

describe("enrollment and autofill recovery", () => {
  it.each(["options", "verify"])("enrollment recovers after a rejected %s request", async leg => {
    if (leg === "verify") {
      postJSON.mockResolvedValueOnce({ ok: true, data: { challenge: "register" } });
      startRegistration.mockResolvedValueOnce({ id: "credential" });
    }
    postJSON.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    render(<PasskeyEnrollmentOffer enabled email="seeker@example.com" returnTo="/explore" />);
    fireEvent.click(await screen.findByRole("button", { name: "Save passkey" }));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toMatch(/connection/i));
    expect(screen.getByRole("button", { name: "Save passkey" }).getAttribute("aria-busy")).toBeNull();
    expect(localStorage.getItem("skipwait_passkey_enrolled_seeker@example.com")).toBeNull();
    expect(localStorage.getItem("skipwait_passkey_dismissed_seeker@example.com")).toBeNull();
  });
  it("disabled autofill starts no ceremony", async () => {
    autofillSupported = true;
    render(<PasskeyAutofill returnTo="/explore" />);
    expect(postJSON).not.toHaveBeenCalled();
    expect(startAuthentication).not.toHaveBeenCalled();
  });
  it.each(["NotSupportedError", "SecurityError", "NotAllowedError", "AbortError"])("keeps background autofill %s silent without verifying a credential", async name => {
    autofillSupported = true;
    postJSON.mockResolvedValueOnce({ ok: true, data: { challenge: "x", ceremonyId: 101 } });
    startAuthentication.mockRejectedValueOnce(new DOMException("No discoverable passkey provider", name));
    const { container } = render(<PasskeyAutofill enabled returnTo="/explore" />);
    await waitFor(() => expect(startAuthentication).toHaveBeenCalledWith({
      optionsJSON: { challenge: "x", ceremonyId: 101 }, useBrowserAutofill: true,
    }));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(container.textContent).toBe("");
    expect(postJSON).toHaveBeenCalledTimes(1);
    expect(postJSON).not.toHaveBeenCalledWith("/api/auth/passkey/login/verify", expect.anything());
  });
  it("keeps a browser capability error wrapped by SimpleWebAuthn silent", async () => {
    autofillSupported = true;
    postJSON.mockResolvedValueOnce({ ok: true, data: { challenge: "x" } });
    const error = new Error("Invalid relying party", { cause: new DOMException("Unsupported context", "SecurityError") });
    error.name = "WebAuthnError";
    startAuthentication.mockRejectedValueOnce(error);
    render(<PasskeyAutofill enabled returnTo="/explore" />);
    await waitFor(() => expect(startAuthentication).toHaveBeenCalled());
    expect(screen.queryByRole("alert")).toBeNull();
    expect(postJSON).toHaveBeenCalledTimes(1);
  });
  it("autofill shows a failed network request instead of silently swallowing it", async () => {
    autofillSupported = true;
    postJSON.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    render(<PasskeyAutofill enabled returnTo="/explore" />);
    expect((await screen.findByRole("alert")).textContent).toMatch(/connect/i);
  });
});
