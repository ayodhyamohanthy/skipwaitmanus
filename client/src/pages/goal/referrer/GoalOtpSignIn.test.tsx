// @vitest-environment jsdom
// D-913: password sign-in on the /referrer dialog reloads the page like the code, passkey and
// password-save paths, so /referrer consumes its one-shot landing marker and follows its landing
// (/inbox or returnTo) instead of assigning /referrer-home and leaving the marker set.
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { markFirstSignInDone } from "../sign-in/passwordOfferPolicy";
import { rememberSignInEmail } from "@/lib/rememberedSignInEmail";
import { GoalOtpSignIn } from "./GoalOtpSignIn";

vi.mock("wouter", () => ({
  Link: ({ href, children, ...props }: { href: string; children: React.ReactNode }) => <a href={href} {...props}>{children}</a>,
}));
const caps = vi.hoisted(() => ({ webauthn: false, enabled: false, supported: true, startAuthentication: vi.fn(), startRegistration: vi.fn() }));
vi.mock("@simplewebauthn/browser", () => ({
  browserSupportsWebAuthn: () => caps.webauthn,
  browserSupportsWebAuthnAutofill: async () => false,
  startAuthentication: (...args: unknown[]) => caps.startAuthentication(...args),
  startRegistration: (...args: unknown[]) => caps.startRegistration(...args),
}));
vi.mock("@/components/goal/GoalPasskeySignIn", () => ({
  usePasskeyAvailability: () => ({ enabled: caps.enabled, pending: false }),
  usePlatformPasskeySupport: () => caps.supported,
  PasskeyAutofill: () => null,
  PasskeySignInButton: () => null,
  PasskeyEnrollmentOffer: () => null,
}));

const realLocation = window.location;
let assign: ReturnType<typeof vi.fn>;
let reload: ReturnType<typeof vi.fn>;
beforeEach(() => {
  caps.webauthn = false; caps.enabled = false; caps.supported = true;
  caps.startAuthentication.mockReset(); caps.startRegistration.mockReset();
  localStorage.clear(); sessionStorage.clear();
  assign = vi.fn(); reload = vi.fn();
  Object.defineProperty(window, "location", { configurable: true, value: { ...realLocation, assign, reload, origin: "http://localhost", pathname: "/referrer", search: "", hash: "" } });
});
afterEach(() => {
  cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals();
  Object.defineProperty(window, "location", { configurable: true, value: realLocation });
});

function seedReturningReferrer() {
  markFirstSignInDone("ref@acme.com", "referrer");
  rememberSignInEmail("referrer", "ref@acme.com");
}

function stubFetch(routes: Record<string, unknown>) {
  vi.stubGlobal("fetch", vi.fn(async (input: string) => {
    const url = String(input);
    const body = routes[url] ?? { error: "unexpected" };
    return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
  }));
}

describe("REFER-password-signin-landing: password sign-in from the /referrer dialog", () => {
  it("reloads the page when onSignedIn is absent and never assigns /referrer-home", async () => {
    seedReturningReferrer();
    stubFetch({
      "/api/auth/password/referrer/sign-in": { ok: true, step: "signed_in", redirectTo: "/referrer-home" },
      "/api/auth/passkey/referrer/availability": { enabled: false },
    });
    render(<GoalOtpSignIn passwordEveryoneEnabled />);
    expect(screen.getByText("Sign in with your work email and password")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "hunter2" } });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
    expect(assign).not.toHaveBeenCalled();
  });

  it("calls onSignedIn and does not reload when the /sign-in page provides it", async () => {
    seedReturningReferrer();
    stubFetch({
      "/api/auth/password/referrer/sign-in": { ok: true, step: "signed_in", redirectTo: "/referrer-home" },
      "/api/auth/passkey/referrer/availability": { enabled: false },
    });
    const onSignedIn = vi.fn();
    render(<GoalOtpSignIn passwordEveryoneEnabled onSignedIn={onSignedIn} />);
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "hunter2" } });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    await waitFor(() => expect(onSignedIn).toHaveBeenCalledTimes(1));
    expect(reload).not.toHaveBeenCalled();
    expect(assign).not.toHaveBeenCalled();
  });

  it("keeps the code path reloading when onSignedIn is absent", async () => {
    stubFetch({ "/api/auth/otp/send": { sent: true }, "/api/auth/otp/verify": { signedIn: true } });
    render(<GoalOtpSignIn passwordEveryoneEnabled={false} referrerPasskeysEnabled={false} />);
    fireEvent.change(screen.getByLabelText("Work email"), { target: { value: "ref@acme.com" } });
    fireEvent.click(screen.getByRole("button", { name: "Send my code" }));
    fireEvent.change(await screen.findByLabelText("Six-digit code"), { target: { value: "123456" } });
    fireEvent.click(screen.getByRole("button", { name: "Verify & sign in" }));
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
    expect(assign).not.toHaveBeenCalled();
  });

  it("keeps the passkey path reloading when onSignedIn is absent", async () => {
    caps.webauthn = true; caps.enabled = true;
    caps.startAuthentication.mockResolvedValueOnce({ id: "assertion" });
    stubFetch({
      "/api/auth/passkey/referrer/availability": { enabled: true },
      "/api/auth/passkey/referrer/login/options": { challenge: "c", ceremonyId: 7 },
      "/api/auth/passkey/referrer/login/verify": { signedIn: true },
    });
    render(<GoalOtpSignIn passwordEveryoneEnabled={false} referrerPasskeysEnabled />);
    fireEvent.click(await screen.findByRole("button", { name: "Use a passkey" }));
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
    expect(assign).not.toHaveBeenCalled();
  });
});

describe("REFER-signin-dialog-phone-action: the email stage's action footer", () => {
  it("keeps the work-email field, then ReferrerFears, then the sticky action footer with both actions", () => {
    render(<GoalOtpSignIn referrerPasskeysEnabled={false} />);
    const email = screen.getByLabelText("Work email");
    const fears = screen.getByTestId("referrer-fears");
    const footer = screen.getByTestId("referrer-signin-action-footer");
    expect(email.compareDocumentPosition(fears) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(fears.compareDocumentPosition(footer) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(footer.contains(email)).toBe(false);
    expect(footer.contains(fears)).toBe(false);
    expect(within(footer).getByRole("button", { name: "Send my code" })).toBeTruthy();
    expect(within(footer).getByRole("button", { name: "Sign in with password instead" })).toBeTruthy();
    const classes = footer.className.split(/\s+/);
    for (const name of ["sticky", "bottom-0", "-mx-6", "-mb-6", "border-t", "border-g-hairline", "bg-g-surface", "px-6", "pb-6", "gdesk:static", "gdesk:mx-0", "gdesk:mb-0", "gdesk:border-t-0", "gdesk:bg-transparent", "gdesk:p-0"]) {
      expect(classes).toContain(name);
    }
  });

  it("renders the send error alert inside the footer", async () => {
    stubFetch({ "/api/auth/otp/send": { error: "We could not send the code. Try again shortly." } });
    render(<GoalOtpSignIn referrerPasskeysEnabled={false} />);
    fireEvent.change(screen.getByLabelText("Work email"), { target: { value: "ref@acme.com" } });
    fireEvent.click(screen.getByRole("button", { name: "Send my code" }));
    const alert = await screen.findByRole("alert");
    const footer = screen.getByTestId("referrer-signin-action-footer");
    expect(footer.contains(alert)).toBe(true);
    expect(alert.textContent).toContain("We could not send the code. Try again shortly.");
  });
});
