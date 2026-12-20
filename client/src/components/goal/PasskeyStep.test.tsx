// @vitest-environment jsdom
import React, { StrictMode } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { REFERRER_PASSKEY_SIGNIN_ENABLED } from "@shared/referrerPasskeys";
import { beginPendingPostSignIn, consumePendingPostSignIn, hasSignInPromptThisVisit, markSignInPromptShown, readPasskeyDevicePolicy, type PresentationStorage } from "@/pages/goal/sign-in/passkeyOfferPolicy";
import type { AddPasskeyResult } from "./GoalPasskeySignIn";
import { PasskeyStep } from "./PasskeyStep";

let supported = true;
const startRegistration = vi.fn();
vi.mock("@simplewebauthn/browser", () => ({
  browserSupportsWebAuthn: () => supported,
  browserSupportsWebAuthnAutofill: async () => false,
  startRegistration: (options: object) => startRegistration(options),
  startAuthentication: vi.fn(),
}));
class MemoryStorage implements PresentationStorage {
  values = new Map<string, string>();
  getItem(key: string) { return this.values.get(key) ?? null; }
  setItem(key: string, value: string) { this.values.set(key, value); }
  removeItem(key: string) { this.values.delete(key); }
}
const enroll = vi.fn<() => Promise<AddPasskeyResult>>();
const complete = vi.fn();
let device: MemoryStorage;
let visit: MemoryStorage;
let request: ReturnType<typeof vi.fn<typeof fetch>>;
function step(options: { enabled?: boolean } = { enabled: true }) {
  return <PasskeyStep enabled={options.enabled} enroll={enroll} onComplete={complete} deviceStorage={device} visitStorage={visit} />;
}
beforeEach(() => {
  supported = true;
  device = new MemoryStorage(); visit = new MemoryStorage();
  beginPendingPostSignIn({ plane: "seeker", method: "code" }, visit);
  consumePendingPostSignIn(visit);
  enroll.mockReset(); complete.mockReset(); startRegistration.mockReset();
  request = vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify({ enabled: true })));
  vi.stubGlobal("fetch", request);
  vi.stubGlobal("PublicKeyCredential", { isUserVerifyingPlatformAuthenticatorAvailable: async () => true });
  vi.spyOn(navigator, "userAgent", "get").mockReturnValue("Windows NT 10.0");
  localStorage.clear(); sessionStorage.clear();
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe("optional passkey setup, after independently confirmed sign-in", () => {
  it("focuses the heading and offers honest, named keyboard controls", async () => {
    render(step());
    const heading = await screen.findByRole("heading", { name: "Sign in with your face or fingerprint next time" });
    await waitFor(() => expect(document.activeElement).toBe(heading));
    expect(screen.getByRole("button", { name: "Use fingerprint or screen lock" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Not now" })).toBeTruthy();
    expect(screen.getByText(/Your device chooses its own lock/)).toBeTruthy();
    expect(hasSignInPromptThisVisit(visit)).toBe(true);
    expect(request).not.toHaveBeenCalled();
  });
  it.each(["Macintosh; Intel Mac OS X", "iPhone; CPU iPhone OS 18_0"])("never guesses Face ID versus Touch ID from Apple user agent %s", async ua => {
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue(ua);
    render(step());
    expect(await screen.findByRole("button", { name: "Use Face ID / Touch ID" })).toBeTruthy();
  });
  it("checks the existing server availability when the caller has not prevalidated it", async () => {
    render(step({}));
    await screen.findByRole("button", { name: "Use fingerprint or screen lock" });
    expect(request).toHaveBeenCalledWith("/api/auth/passkey/availability", expect.objectContaining({ credentials: "same-origin" }));
    expect(request).toHaveBeenCalledTimes(1);
  });
  it.each(["browser", "platform"])("silently skips unsupported %s without marking a visit or starting an API call", async kind => {
    if (kind === "browser") supported = false;
    else vi.stubGlobal("PublicKeyCredential", { isUserVerifyingPlatformAuthenticatorAvailable: async () => false });
    render(step({}));
    await waitFor(() => expect(complete).toHaveBeenCalledExactlyOnceWith("unavailable"));
    expect(screen.queryByRole("button")).toBeNull();
    expect(enroll).not.toHaveBeenCalled();
    expect(request).not.toHaveBeenCalled();
    expect(hasSignInPromptThisVisit(visit)).toBe(false);
  });
  it("silently skips server-disabled setup, leaving the password prompt's turn available", async () => {
    request.mockResolvedValue(new Response(JSON.stringify({ enabled: false })));
    render(step({}));
    await waitFor(() => expect(complete).toHaveBeenCalledExactlyOnceWith("unavailable"));
    expect(hasSignInPromptThisVisit(visit)).toBe(false);
  });
  it("a failed availability check skips safely rather than trapping an already signed-in person", async () => {
    request.mockRejectedValue(new TypeError("Failed to fetch"));
    render(step({}));
    await waitFor(() => expect(complete).toHaveBeenCalledExactlyOnceWith("unavailable"));
    expect(hasSignInPromptThisVisit(visit)).toBe(false);
  });
  it("bounds a never-settling platform check to two seconds and ignores late success", async () => {
    vi.useFakeTimers();
    let resolveSupport: ((value: boolean) => void) | undefined;
    vi.stubGlobal("PublicKeyCredential", { isUserVerifyingPlatformAuthenticatorAvailable: () => new Promise<boolean>(resolve => { resolveSupport = resolve; }) });
    render(step());
    await act(async () => { await vi.advanceTimersByTimeAsync(2_001); });
    expect(complete).toHaveBeenCalledExactlyOnceWith("unavailable");
    await act(async () => { resolveSupport?.(true); });
    expect(complete).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("button")).toBeNull();
    expect(request).not.toHaveBeenCalled();
    expect(hasSignInPromptThisVisit(visit)).toBe(false);
  });
  it("bounds a never-settling availability read and aborts it without using the prompt slot", async () => {
    vi.useFakeTimers();
    request.mockImplementation(() => new Promise<Response>(() => {}));
    render(step({}));
    await act(async () => { await vi.advanceTimersByTimeAsync(1); });
    expect(request).toHaveBeenCalledTimes(1);
    await act(async () => { await vi.advanceTimersByTimeAsync(2_010); });
    expect(complete).toHaveBeenCalledExactlyOnceWith("unavailable");
    expect(request.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
    expect(screen.queryByRole("button")).toBeNull();
    expect(hasSignInPromptThisVisit(visit)).toBe(false);
  });
  it("the released referrer path shows its own step and never calls a seeker endpoint or ceremony", async () => {
    expect(REFERRER_PASSKEY_SIGNIN_ENABLED).toBe(true);
    render(<PasskeyStep plane="referrer" enabled enroll={enroll} onComplete={complete} deviceStorage={device} visitStorage={visit} />);
    expect(await screen.findByRole("button", { name: "Use fingerprint or screen lock" })).toBeTruthy();
    expect(request).not.toHaveBeenCalled();
    expect(enroll).not.toHaveBeenCalled();
    expect(startRegistration).not.toHaveBeenCalled();
    expect(hasSignInPromptThisVisit(visit)).toBe(true);
  });
  it("cancellation is quiet and leaves the same step with Not now", async () => {
    enroll.mockResolvedValue({ ok: false, reason: "cancelled", error: "Passkey setup was dismissed." });
    render(step());
    fireEvent.click(await screen.findByRole("button", { name: "Use fingerprint or screen lock" }));
    await waitFor(() => expect(enroll).toHaveBeenCalledOnce());
    await waitFor(() => expect(screen.getByRole("button", { name: "Use fingerprint or screen lock" }).getAttribute("aria-busy")).toBeNull());
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByText("Passkey setup was dismissed.")).toBeNull();
    expect(screen.getByRole("button", { name: "Not now" })).toBeTruthy();
    expect(complete).not.toHaveBeenCalled();
    expect(readPasskeyDevicePolicy(device)?.declines.count).toBe(0);
  });
  it("Not now persists the first decline, then completes once", async () => {
    render(step());
    fireEvent.click(await screen.findByRole("button", { name: "Not now" }));
    expect(readPasskeyDevicePolicy(device)?.declines.count).toBe(1);
    expect(complete).toHaveBeenCalledExactlyOnceWith("declined");
  });
  it("success confirms the device's actual choices and offers Continue", async () => {
    enroll.mockResolvedValue({ ok: true });
    render(step());
    fireEvent.click(await screen.findByRole("button", { name: "Use fingerprint or screen lock" }));
    expect(await screen.findByRole("status")).toHaveProperty("textContent", "Passkey saved. Next time, use this device's face, fingerprint or screen lock.");
    expect(screen.queryByText(/look at your phone/i)).toBeNull();
    expect(complete).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    expect(complete).toHaveBeenCalledExactlyOnceWith("saved");
  });
  it.each(["server", "network"])("a %s error preserves sign-in and provides a plain line plus Continue", async failure => {
    if (failure === "server") enroll.mockResolvedValue({ ok: false, reason: "failed", error: "That passkey could not be saved." });
    else enroll.mockRejectedValue(new TypeError("Failed to fetch"));
    render(step());
    fireEvent.click(await screen.findByRole("button", { name: "Use fingerprint or screen lock" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/passkey|connect/i);
    expect(screen.getByText(/You are still signed in/)).toBeTruthy();
    expect(complete).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    expect(complete).toHaveBeenCalledExactlyOnceWith("failed");
  });
  it("a device becoming unavailable after a click still offers Continue", async () => {
    enroll.mockResolvedValue({ ok: false, reason: "unavailable", error: "Passkeys are unavailable on this device." });
    render(step());
    fireEvent.click(await screen.findByRole("button", { name: "Use fingerprint or screen lock" }));
    fireEvent.click(await screen.findByRole("button", { name: "Continue" }));
    expect(complete).toHaveBeenCalledExactlyOnceWith("unavailable");
  });
  it("StrictMode claims the visit once without hiding the step or duplicating completion", async () => {
    const write = vi.spyOn(visit, "setItem");
    render(<StrictMode>{step()}</StrictMode>);
    fireEvent.click(await screen.findByRole("button", { name: "Not now" }));
    expect(write).toHaveBeenCalledTimes(1);
    expect(complete).toHaveBeenCalledExactlyOnceWith("declined");
  });
  it("does not show a second prompt on a visit or when storage is inaccessible", async () => {
    markSignInPromptShown("password", visit);
    const { unmount } = render(step());
    await waitFor(() => expect(complete).toHaveBeenCalledExactlyOnceWith("unavailable"));
    unmount(); complete.mockClear();
    render(<PasskeyStep enabled onComplete={complete} deviceStorage={null} visitStorage={null} />);
    await waitFor(() => expect(complete).toHaveBeenCalledExactlyOnceWith("unavailable"));
    expect(screen.queryByRole("button")).toBeNull();
  });
});
