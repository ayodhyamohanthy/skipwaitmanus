// @vitest-environment jsdom
import React, { StrictMode, useLayoutEffect, useRef } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GoalPostSignInCompletion, type PostSignInContinuation } from "./GoalPostSignInCompletion";
import { buildPostSignInCompletionUrl } from "./postSignInCompletion";
import { beginPendingPostSignIn, consumePendingPostSignIn, hasSignInPromptThisVisit, markSignInPromptShown, readPendingPostSignIn, recordPasskeyDecline, recordSavedPasskey, type PendingSignInInput } from "./passkeyOfferPolicy";
import type { PasskeyStepProps } from "@/components/goal/PasskeyStep";

let supported = true;
const registration = vi.fn();
vi.mock("@simplewebauthn/browser", () => ({ browserSupportsWebAuthn: () => supported, browserSupportsWebAuthnAutofill: async () => false, startRegistration: vi.fn(), startAuthentication: vi.fn() }));
const trackSignupComplete = vi.hoisted(() => vi.fn());
vi.mock("@/lib/journeyEvents", async importOriginal => {
  const actual = await importOriginal<typeof import("@/lib/journeyEvents")>();
  return { ...actual, trackSignupComplete };
});
vi.mock("@/components/goal/PasskeyStep", () => ({ PasskeyStep: (props: PasskeyStepProps) => {
  const shown = useRef(false);
  // The real PasskeyStep marks the prompt synchronously before it renders its heading, so this
  // mock must claim the visit's prompt slot in a layout effect (not a passive one that can
  // flush after the heading is already findable). Otherwise a click can race the mark under load.
  useLayoutEffect(() => { if (!shown.current) { shown.current = true; markSignInPromptShown("passkey", undefined, Date.now(), props.visitNonce); } }, [props.visitNonce]);
  return <section><h1>Save a passkey</h1><button onClick={() => { registration(); props.onComplete("saved"); }}>Save</button><button onClick={() => props.onComplete("declined")}>Not now</button><button onClick={() => props.onComplete("failed")}>Continue after failure</button></section>;
} }));
const NONCE = "64426419-81cc-4f01-b112-bbe9dd5d3c17";
const OTHER = "f5672d5a-1ec4-451c-872d-0fc242788063";
const ORIGIN = "https://skipwait.me";
const TARGET = "/ask?company=example&jobUrl=https%3A%2F%2Fjobs.example.com%2F1#draft";
let request: ReturnType<typeof vi.fn<typeof fetch>>;
const navigate = vi.fn();
const onContinue = vi.fn<(context: PostSignInContinuation) => void>();
const listBody = (id?: string) => ({ credentials: id ? [{ id, deviceName: null, createdAt: "2026-12-11T10:00:00.000Z", lastUsedAt: null }] : [] });
const response = (body: object, status = 200) => new Response(JSON.stringify(body), { status });
function completion(method: PendingSignInInput["method"] = "code", plane: PendingSignInInput["plane"] = "seeker") {
  if (plane === "referrer") {
    beginPendingPostSignIn({ plane, method }, undefined, Date.now(), () => NONCE);
    return `?completion=passkey&attempt=${NONCE}&returnTo=${encodeURIComponent("/referrer-home?tab=requests")}`;
  }
  return new URL(buildPostSignInCompletionUrl({ plane, method, returnTo: TARGET }, { origin: ORIGIN, createNonce: () => NONCE }), ORIGIN).search;
}
function view(search = completion(), callback = true) {
  return <GoalPostSignInCompletion search={search} origin={ORIGIN} navigate={navigate} onContinue={callback ? onContinue : undefined} />;
}
const listCalls = () => request.mock.calls.filter(([url]) => url === "/api/auth/passkey/list");
beforeEach(() => {
  supported = true; sessionStorage.clear(); localStorage.clear(); navigate.mockReset(); onContinue.mockReset(); registration.mockReset(); trackSignupComplete.mockClear();
  vi.stubGlobal("PublicKeyCredential", { isUserVerifyingPlatformAuthenticatorAvailable: async () => true });
  request = vi.fn<typeof fetch>().mockImplementation(async url => response(url === "/api/auth/passkey/availability" ? { enabled: true } : listBody()));
  vi.stubGlobal("fetch", request);
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe("cookie-proven optional completion", () => {
  it.each(["code", "link", "password", "social"] as const)("shows setup only after the %s attempt and a fresh bare cookie-list read", async method => {
    const search = completion(method); render(view(search));
    await screen.findByRole("heading", { name: "Save a passkey" });
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(listCalls()).toHaveLength(1);
    expect(listCalls()[0]?.[1]).toEqual({ method: "GET", credentials: "same-origin", cache: "no-store", signal: expect.any(AbortSignal) });
    expect(readPendingPostSignIn(undefined, Date.now(), NONCE)).toBeNull();
    expect(onContinue).not.toHaveBeenCalled(); expect(registration).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(onContinue).toHaveBeenCalledExactlyOnceWith({ plane: "seeker", method, visitNonce: NONCE, returnTo: TARGET, passwordOfferAllowed: false });
  });
  it("fires social signup_complete once per consumed social attempt", async () => {
    render(<StrictMode>{view(completion("social"))}</StrictMode>);
    await screen.findByRole("heading", { name: "Save a passkey" });
    fireEvent.click(screen.getByRole("button", { name: "Not now" }));
    expect(trackSignupComplete).toHaveBeenCalledExactlyOnceWith("social");
  });
  it.each(["code", "link", "password"] as const)("does not fire signup_complete again for a %s completion", async method => {
    render(view(completion(method)));
    await screen.findByRole("heading", { name: "Save a passkey" });
    fireEvent.click(screen.getByRole("button", { name: "Not now" }));
    expect(trackSignupComplete).not.toHaveBeenCalled();
  });
  it("never fires signup_complete for a referrer social completion", async () => {
    render(view(completion("social", "referrer")));
    await waitFor(() => expect(onContinue).toHaveBeenCalledWith(expect.objectContaining({ plane: "referrer" })));
    expect(trackSignupComplete).not.toHaveBeenCalled();
  });
  it.each(["Not now", "Continue after failure"])("does not offer a password after the prompt was shown and %s", async button => {
    render(view()); fireEvent.click(await screen.findByRole("button", { name: button }));
    expect(onContinue).toHaveBeenCalledWith(expect.objectContaining({ passwordOfferAllowed: false, returnTo: TARGET }));
    expect(registration).not.toHaveBeenCalled();
  });
  it("suppresses only an ID saved on this device, while allowing a different-device key", async () => {
    recordSavedPasskey("credential-here");
    request.mockImplementation(async url => response(url === "/api/auth/passkey/availability" ? { enabled: true } : listBody("credential-here")));
    const first = render(view()); await waitFor(() => expect(onContinue).toHaveBeenCalledWith(expect.objectContaining({ passwordOfferAllowed: true })));
    expect(screen.queryByRole("heading")).toBeNull(); first.unmount(); onContinue.mockClear();
    request.mockImplementation(async url => response(url === "/api/auth/passkey/availability" ? { enabled: true } : listBody("credential-other-device")));
    render(view()); await screen.findByRole("heading", { name: "Save a passkey" });
    expect(onContinue).not.toHaveBeenCalled();
  });
  it("rechecks cookies on a later instance even after an earlier account list succeeded", async () => {
    const first = render(view()); await screen.findByRole("heading"); first.unmount();
    request.mockImplementation(async url => url === "/api/auth/passkey/availability" ? response({ enabled: true }) : response({ error: "Signed out" }, 401));
    render(view()); await screen.findByRole("alert");
    expect(screen.queryByRole("heading", { name: "Save a passkey" })).toBeNull(); expect(listCalls()).toHaveLength(2);
  });
  it("bypasses a referrer pending marker with no seeker request or enrollment", async () => {
    render(view(completion("link", "referrer")));
    await waitFor(() => expect(onContinue).toHaveBeenCalledWith(expect.objectContaining({ plane: "referrer", returnTo: "/referrer-home?tab=requests" })));
    expect(request).not.toHaveBeenCalled(); expect(registration).not.toHaveBeenCalled();
  });
  it.each(["missing", "wrong", "replayed", "expired"])("preserves the target with a %s nonce and never performs setup", async reason => {
    let search = completion();
    if (reason === "missing") search = `?completion=passkey&returnTo=${encodeURIComponent(TARGET)}`;
    if (reason === "wrong") search = search.replace(NONCE, OTHER);
    if (reason === "replayed") consumePendingPostSignIn(undefined, Date.now(), NONCE);
    if (reason === "expired") { vi.useFakeTimers(); vi.setSystemTime(Date.now() + 600_000); }
    render(view(search));
    expect(navigate).toHaveBeenCalledExactlyOnceWith(TARGET);
    expect(request).not.toHaveBeenCalled(); expect(registration).not.toHaveBeenCalled();
    if (reason === "wrong") expect(readPendingPostSignIn(undefined, Date.now(), NONCE)).not.toBeNull();
  });
  it.each([401, 403, 500, "network", "malformed", "bad-id", "bad-date", "extra-field"] as const)("never enrolls on a %s list response and offers Retry or Continue", async failure => {
    request.mockImplementation(async url => {
      if (url === "/api/auth/passkey/availability") return response({ enabled: true });
      if (failure === "network") throw new TypeError("Failed to fetch");
      if (typeof failure === "number") return response({ error: "Unavailable" }, failure);
      if (failure === "malformed") return response({ credentials: [{}] });
      const credential = { id: "credential-other", deviceName: null, createdAt: "2026-12-11T10:00:00Z", lastUsedAt: null };
      return response({ credentials: [{ ...credential, ...(failure === "bad-id" ? { id: "email@example.com" } : failure === "bad-date" ? { createdAt: "yesterday" } : { token: "unexpected" }) }] });
    });
    render(view()); await screen.findByRole("alert");
    expect(screen.queryByRole("heading", { name: "Save a passkey" })).toBeNull(); expect(registration).not.toHaveBeenCalled();
    expect(hasSignInPromptThisVisit()).toBe(false);
    expect(screen.getByRole("button", { name: "Retry" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    expect(onContinue).toHaveBeenCalledWith(expect.objectContaining({ returnTo: TARGET, passwordOfferAllowed: true }));
    expect(listCalls()).toHaveLength(1);
  });
  it("can retry a failed list without consuming another attempt or claiming the prompt early", async () => {
    request.mockImplementation(async url => url === "/api/auth/passkey/availability" ? response({ enabled: true }) : response({ error: "Unavailable" }, 503));
    render(view()); await screen.findByRole("alert");
    expect(hasSignInPromptThisVisit()).toBe(false);
    request.mockImplementation(async () => response(listBody()));
    fireEvent.click(screen.getByRole("button", { name: "Retry" })); await screen.findByRole("heading", { name: "Save a passkey" });
    expect(listCalls()).toHaveLength(2); expect(onContinue).not.toHaveBeenCalled();
  });
  it.each(["response", "body"])("bounds a hung list %s to two seconds, aborts and ignores late success", async leg => {
    vi.useFakeTimers();
    let finishResponse: ((value: Response) => void) | undefined;
    let finishBody: ((value: ReturnType<typeof listBody>) => void) | undefined;
    const late = new Promise<Response>(resolve => { finishResponse = resolve; });
    const body = new Promise<ReturnType<typeof listBody>>(resolve => { finishBody = resolve; });
    const stalled = response(listBody()); vi.spyOn(stalled, "json").mockImplementation(() => body);
    request.mockImplementation(async url => url === "/api/auth/passkey/availability" ? response({ enabled: true }) : leg === "response" ? late : stalled);
    render(view());
    for (let turn = 0; turn < 10 && listCalls().length === 0; turn += 1) {
      await act(async () => { await vi.advanceTimersByTimeAsync(1); });
    }
    expect(listCalls()).toHaveLength(1);
    await act(async () => { await vi.advanceTimersByTimeAsync(2_010); });
    expect(screen.getByRole("alert")).toBeTruthy(); expect(listCalls()[0]?.[1]?.signal?.aborted).toBe(true);
    await act(async () => { finishResponse?.(response(listBody())); finishBody?.(listBody()); await vi.advanceTimersByTimeAsync(0); });
    expect(screen.queryByRole("heading", { name: "Save a passkey" })).toBeNull(); expect(registration).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Continue" })); expect(onContinue).toHaveBeenCalledOnce();
  });
  it.each(["browser", "platform", "disabled", "suppressed"])("silently continues when %s prevents setup, without spending the prompt slot", async reason => {
    if (reason === "browser") supported = false;
    if (reason === "platform") vi.stubGlobal("PublicKeyCredential", { isUserVerifyingPlatformAuthenticatorAvailable: async () => false });
    if (reason === "disabled") request.mockResolvedValue(response({ enabled: false }));
    if (reason === "suppressed") recordPasskeyDecline();
    render(view()); await waitFor(() => expect(onContinue).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ returnTo: TARGET, passwordOfferAllowed: true })));
    expect(listCalls()).toHaveLength(0); expect(registration).not.toHaveBeenCalled(); expect(hasSignInPromptThisVisit()).toBe(false);
  });
  it("StrictMode consumes exactly once and keeps the eligible setup visible", async () => {
    const search = completion(); const write = vi.spyOn(Storage.prototype, "setItem");
    render(<StrictMode>{view(search)}</StrictMode>); await screen.findByRole("heading", { name: "Save a passkey" });
    const consumptions = write.mock.calls.filter(([, value]) => JSON.parse(value).pending === null && JSON.parse(value).prompt === null);
    expect(consumptions).toHaveLength(1); expect(listCalls()).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Not now" })); expect(onContinue).toHaveBeenCalledOnce();
  });
  it("navigates to the validated destination by default", async () => {
    render(view(completion(), false)); fireEvent.click(await screen.findByRole("button", { name: "Not now" }));
    expect(navigate).toHaveBeenCalledExactlyOnceWith(TARGET);
  });
});
