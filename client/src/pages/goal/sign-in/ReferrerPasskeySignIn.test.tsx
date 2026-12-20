// @vitest-environment jsdom
// DEVICE-SIGNIN-referrer-passkeys (D-408 (2)): the referrer sign-in form offers
// "Use a passkey" only with the switch on and the server availability enabled,
// calls only the referrer passkey routes, and after a work-email code sign-in
// offers the optional save-a-passkey step without undoing sign-in.
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { rememberSignInEmail } from "@/lib/rememberedSignInEmail";
import { markFirstSignInDone } from "./passwordOfferPolicy";
import { recordSuccessfulSignIn, writePasskeyDevicePolicy } from "./passkeyOfferPolicy";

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

describe("D-792 referrer passkey-first presentation", () => {
  function stubRoutes(routes: Record<string, unknown>) {
    postJSON.mockImplementation(async (url: string) => routes[url] ?? { ok: true, status: 200, data: {} });
  }
  function seedReferrerDevice({ passkeyHint = false, passwordSignedIn = false }: { passkeyHint?: boolean; passwordSignedIn?: boolean } = {}) {
    writePasskeyDevicePolicy({ version: 1, declines: { count: 0, firstDeclinedAt: null }, lastRemovedAt: null, credentialIds: [], lastSignIn: null });
    if (passkeyHint) recordSuccessfulSignIn({ plane: "referrer", method: "passkey" });
    rememberSignInEmail("referrer", "ref@acme.com");
    if (passwordSignedIn) markFirstSignInDone("ref@acme.com", "referrer");
  }

  it("a returning referrer sees one primary Use a passkey above the work-email field on the password form", async () => {
    stubRoutes({ "/api/auth/passkey/referrer/availability": AVAIL_ON });
    seedReferrerDevice({ passkeyHint: true, passwordSignedIn: true });
    const { container } = render(<GoalReferrerCodeForm referrerPasskeysEnabled />);

    const passkey = await screen.findByRole("button", { name: "Use a passkey" });
    const email = screen.getByLabelText("Work email");
    expect(passkey.getAttribute("data-g-primary")).toBe("true");
    expect(passkey.compareDocumentPosition(email) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByRole("button", { name: "Sign in" }).getAttribute("data-g-primary")).toBeNull();
    expect(screen.getByRole("button", { name: "Email me a code instead" })).toBeTruthy();
    expect(container.querySelectorAll("[data-g-primary]")).toHaveLength(1);
  });

  it.each([false, true])("the returning referrer's code form puts the primary Use a passkey above the email field (compact=%s)", async compact => {
    stubRoutes({ "/api/auth/passkey/referrer/availability": AVAIL_ON });
    seedReferrerDevice({ passkeyHint: true, passwordSignedIn: true });
    const { container } = render(<GoalReferrerCodeForm compact={compact} referrerPasskeysEnabled />);
    await screen.findByRole("button", { name: "Use a passkey" });
    fireEvent.click(screen.getByRole("button", { name: "Email me a code instead" }));

    const email = await screen.findByLabelText(compact ? "Work email" : "Company email");
    const passkey = await screen.findByRole("button", { name: "Use a passkey" });
    expect(passkey.getAttribute("data-g-primary")).toBe("true");
    expect(passkey.compareDocumentPosition(email) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByRole("button", { name: compact ? "Send my code" : "Send sign-in code" }).getAttribute("data-g-primary")).toBeNull();
    expect(container.querySelectorAll("[data-g-primary]")).toHaveLength(1);
  });

  it("a device without the referrer passkey hint sees the outline button on the password form and keeps Sign in primary", async () => {
    stubRoutes({ "/api/auth/passkey/referrer/availability": AVAIL_ON });
    seedReferrerDevice({ passwordSignedIn: true });
    const { container } = render(<GoalReferrerCodeForm referrerPasskeysEnabled />);

    const passkey = await screen.findByRole("button", { name: "Use a passkey" });
    const email = screen.getByLabelText("Work email");
    expect(passkey.getAttribute("data-g-primary")).toBeNull();
    expect(passkey.compareDocumentPosition(email) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByRole("button", { name: "Sign in" }).getAttribute("data-g-primary")).toBe("true");
    expect(container.querySelectorAll("[data-g-primary]")).toHaveLength(1);
  });

  it("a device without the referrer passkey hint keeps the outline button below the email field on the code form", async () => {
    stubRoutes({ "/api/auth/passkey/referrer/availability": AVAIL_ON });
    seedReferrerDevice();
    const { container } = render(<GoalReferrerCodeForm referrerPasskeysEnabled />);

    const passkey = await screen.findByRole("button", { name: "Use a passkey" });
    const email = screen.getByLabelText("Company email");
    expect(passkey.getAttribute("data-g-primary")).toBeNull();
    expect(email.compareDocumentPosition(passkey) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByRole("button", { name: "Send sign-in code" }).getAttribute("data-g-primary")).toBe("true");
    expect(container.querySelectorAll("[data-g-primary]")).toHaveLength(1);
  });

  it("availability off hides the button on the password form and keeps Sign in primary", async () => {
    stubRoutes({ "/api/auth/passkey/referrer/availability": AVAIL_OFF });
    seedReferrerDevice({ passkeyHint: true, passwordSignedIn: true });
    render(<GoalReferrerCodeForm referrerPasskeysEnabled />);
    await waitFor(() => expect(postJSON).toHaveBeenCalledWith("/api/auth/passkey/referrer/availability", expect.anything()));
    expect(screen.queryByRole("button", { name: /Use a passkey/ })).toBeNull();
    expect(screen.getByRole("button", { name: "Sign in" }).getAttribute("data-g-primary")).toBe("true");
  });

  it("availability off hides the button on the code form and keeps Send primary", async () => {
    stubRoutes({ "/api/auth/passkey/referrer/availability": AVAIL_OFF });
    seedReferrerDevice({ passkeyHint: true });
    render(<GoalReferrerCodeForm referrerPasskeysEnabled />);
    await waitFor(() => expect(postJSON).toHaveBeenCalledWith("/api/auth/passkey/referrer/availability", expect.anything()));
    expect(screen.queryByRole("button", { name: /Use a passkey/ })).toBeNull();
    expect(screen.getByRole("button", { name: "Send sign-in code" }).getAttribute("data-g-primary")).toBe("true");
  });

  it("an unsupported browser hides the button and keeps the password sign-in primary", async () => {
    webauthnSupported = false;
    stubRoutes({ "/api/auth/passkey/referrer/availability": AVAIL_ON });
    seedReferrerDevice({ passkeyHint: true, passwordSignedIn: true });
    render(<GoalReferrerCodeForm referrerPasskeysEnabled />);
    await screen.findByLabelText("Work email");
    await waitFor(() => expect(postJSON).toHaveBeenCalledWith("/api/auth/passkey/referrer/availability", expect.anything()));
    expect(screen.queryByRole("button", { name: /Use a passkey/ })).toBeNull();
    expect(screen.getByRole("button", { name: "Sign in" }).getAttribute("data-g-primary")).toBe("true");
  });

  it("the password form's passkey button calls only the referrer routes and never a seeker route", async () => {
    stubRoutes({
      "/api/auth/passkey/referrer/availability": AVAIL_ON,
      "/api/auth/passkey/referrer/login/options": { ok: true, status: 200, data: { challenge: "c", ceremonyId: 7 } },
      "/api/auth/passkey/referrer/login/verify": { ok: true, status: 200, data: { signedIn: true } },
    });
    startAuthentication.mockResolvedValueOnce({ id: "assertion" });
    seedReferrerDevice({ passkeyHint: true, passwordSignedIn: true });
    const onSignedIn = vi.fn();
    render(<GoalReferrerCodeForm referrerPasskeysEnabled onSignedIn={onSignedIn} />);

    fireEvent.click(await screen.findByRole("button", { name: "Use a passkey" }));
    await waitFor(() => expect(onSignedIn).toHaveBeenCalledTimes(1));
    const urls = postJSON.mock.calls.map(call => String(call[0]));
    expect(urls).toEqual(expect.arrayContaining([
      "/api/auth/passkey/referrer/availability",
      "/api/auth/passkey/referrer/login/options",
      "/api/auth/passkey/referrer/login/verify",
    ]));
    expect(urls.filter(url => url.includes("/api/auth/passkey/")).every(url => url.startsWith("/api/auth/passkey/referrer/"))).toBe(true);
  });
});
