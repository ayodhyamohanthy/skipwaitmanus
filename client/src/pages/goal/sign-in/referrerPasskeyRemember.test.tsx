// @vitest-environment jsdom
// REFER-passkey-remember (D-4002): the referrer passkey verify route answers { signedIn, role, email }; the ceremony
// must remember the work email and mark the first sign-in done like the code, password and emailed-link paths, and
// the sign-in handlers must hand off the verified email (not a remembered or typed guess) to /referrer's enrollment
// effect. Red first: on main these storage assertions fail because the email the route returns is discarded.
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { rememberedSignInEmail, rememberSignInEmail } from "@/lib/rememberedSignInEmail";
import { hasSignedInBefore } from "./passwordOfferPolicy";

const startAuthentication = vi.fn();
let webauthnSupported = true;
function setWebauthnSupported(value: boolean) {
  webauthnSupported = value;
  vi.stubGlobal("PublicKeyCredential", value ? Object.assign(function PublicKeyCredential() {}, { isUserVerifyingPlatformAuthenticatorAvailable: async () => true }) : undefined);
}
vi.mock("@simplewebauthn/browser", () => ({
  startAuthentication: (...args: unknown[]) => startAuthentication(...args),
  startRegistration: (...args: unknown[]) => vi.fn(),
  browserSupportsWebAuthn: () => webauthnSupported,
  browserSupportsWebAuthnAutofill: async () => false,
}));

const authState = vi.hoisted(() => ({ isLoaded: true, isSignedIn: false, userId: "11", getToken: vi.fn().mockResolvedValue("test-token"), openSignIn: vi.fn() }));
vi.mock("@/_core/auth", () => ({
  useAuth: () => authState,
  useUser: () => ({ user: { id: "11", emailAddresses: [{ emailAddress: "ref@acme.com" }] } }),
  SignInButton: ({ children }: { children?: React.ReactNode }) => <>{children}</>,
}));
vi.mock("wouter", () => ({
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
  useLocation: () => ["/sign-in", vi.fn()],
  useRoute: () => [true, {}],
  useSearch: () => "",
  Redirect: () => null,
}));
vi.mock("@/hooks/useReferrerAccess", () => ({
  useReferrerAccess: () => ({ status: "checking" }),
  referrerAccessKey: (userId: string | null) => ["referrer-access", userId] as const,
}));
vi.mock("@/components/AccountMenu", () => ({ AccountMenu: () => <div>Account</div> }));
vi.mock("sonner", () => ({ toast: vi.fn() }));

const postJSON = vi.fn();
beforeEach(() => {
  setWebauthnSupported(true);
  startAuthentication.mockReset(); postJSON.mockReset();
  localStorage.clear(); sessionStorage.clear();
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const result = await postJSON(url, init?.body ? JSON.parse(String(init.body)) : {});
    return { ok: result.ok, status: result.status ?? (result.ok ? 200 : 400), json: async () => result.data } as Response;
  }));
});

import { GoalReferrerCodeForm } from "./GoalReferrerCodeForm";
import { ReferrerPasskeySignInLink } from "./ReferrerPasskeySignIn";
import { GoalOtpSignIn } from "../referrer/GoalOtpSignIn";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); window.history.replaceState({}, "", "/"); });

const AVAIL_ON = { ok: true, status: 200, data: { enabled: true } };
const OPTIONS = { ok: true, status: 200, data: { challenge: "c", ceremonyId: 7 } };
const VERIFY = { ok: true, status: 200, data: { signedIn: true, role: "user", email: "ref@acme.com" } };
const SIGN_IN_WITH_INVITE = "/sign-in?intent=referrer&returnTo=%2Freferrer%3Fcompany%3Dacme.com%26invite%3Dabc123";

function stubRoutes(routes: Record<string, unknown>) {
  postJSON.mockImplementation(async (url: string) => routes[url] ?? { ok: true, status: 200, data: {} });
}

describe("REFER-passkey-remember: a passkey sign-in uses the verified email, not a guess", () => {
  it("remembers the work email and hands off the verify route's email on a fresh browser, and the next visit opens password-first", async () => {
    window.history.replaceState({}, "", SIGN_IN_WITH_INVITE);
    stubRoutes({
      "/api/auth/passkey/referrer/availability": AVAIL_ON,
      "/api/auth/passkey/referrer/login/options": OPTIONS,
      "/api/auth/passkey/referrer/login/verify": VERIFY,
    });
    startAuthentication.mockResolvedValueOnce({ id: "assertion" });
    const onSignedIn = vi.fn();
    render(<GoalReferrerCodeForm referrerPasskeysEnabled passwordEveryoneEnabled onSignedIn={onSignedIn} />);

    fireEvent.click(await screen.findByRole("button", { name: "Use a passkey" }));
    await waitFor(() => expect(onSignedIn).toHaveBeenCalledTimes(1));

    expect(localStorage.getItem("skipwait:signin-email:referrer")).toBe("ref@acme.com");
    expect(hasSignedInBefore("ref@acme.com", "referrer")).toBe(true);
    expect(sessionStorage.getItem("skipwait:employee-sign-in-email")).toBe("ref@acme.com");
    expect(sessionStorage.getItem("skipwait:company-coverage-invite")).toBe("abc123");

    cleanup();
    render(<GoalReferrerCodeForm referrerPasskeysEnabled passwordEveryoneEnabled />);
    expect(screen.getByText("Sign in with your work email and password")).toBeTruthy();
    expect((screen.getByLabelText("Work email") as HTMLInputElement).value).toBe("ref@acme.com");
  });

  it("never lets a stale remembered email replace the address the passkey verified", async () => {
    window.history.replaceState({}, "", SIGN_IN_WITH_INVITE);
    rememberSignInEmail("referrer", "other@acme.com");
    stubRoutes({
      "/api/auth/passkey/referrer/availability": AVAIL_ON,
      "/api/auth/passkey/referrer/login/options": OPTIONS,
      "/api/auth/passkey/referrer/login/verify": VERIFY,
    });
    startAuthentication.mockResolvedValueOnce({ id: "assertion" });
    const onSignedIn = vi.fn();
    render(<GoalReferrerCodeForm referrerPasskeysEnabled onSignedIn={onSignedIn} />);

    fireEvent.click(await screen.findByRole("button", { name: "Use a passkey" }));
    await waitFor(() => expect(onSignedIn).toHaveBeenCalledTimes(1));

    expect(rememberedSignInEmail("referrer")).toBe("ref@acme.com");
    expect(sessionStorage.getItem("skipwait:employee-sign-in-email")).toBe("ref@acme.com");
    expect(hasSignedInBefore("ref@acme.com", "referrer")).toBe(true);
  });

  it("a signed-out gate's passkey sign-in remembers the work email too", async () => {
    stubRoutes({
      "/api/auth/passkey/referrer/availability": AVAIL_ON,
      "/api/auth/passkey/referrer/login/options": OPTIONS,
      "/api/auth/passkey/referrer/login/verify": VERIFY,
    });
    startAuthentication.mockResolvedValueOnce({ id: "assertion" });
    const realLocation = window.location;
    const assign = vi.fn();
    Object.defineProperty(window, "location", { configurable: true, value: { ...realLocation, assign, origin: "http://localhost" } });
    try {
      render(<ReferrerPasskeySignInLink returnTo="/queue" />);
      fireEvent.click(await screen.findByRole("button", { name: "Use a passkey" }));
      await waitFor(() => expect(assign).toHaveBeenCalledWith("/queue"));
      expect(localStorage.getItem("skipwait:signin-email:referrer")).toBe("ref@acme.com");
      expect(hasSignedInBefore("ref@acme.com", "referrer")).toBe(true);
    } finally {
      Object.defineProperty(window, "location", { configurable: true, value: realLocation });
    }
  });

  it("the /referrer dialog twin hands off the verify route's email as well", async () => {
    stubRoutes({
      "/api/auth/passkey/referrer/availability": AVAIL_ON,
      "/api/auth/passkey/referrer/login/options": OPTIONS,
      "/api/auth/passkey/referrer/login/verify": VERIFY,
    });
    startAuthentication.mockResolvedValueOnce({ id: "assertion" });
    const onSignedIn = vi.fn();
    render(<GoalOtpSignIn passwordEveryoneEnabled={false} referrerPasskeysEnabled onSignedIn={onSignedIn} />);

    fireEvent.click(await screen.findByRole("button", { name: "Use a passkey" }));
    await waitFor(() => expect(onSignedIn).toHaveBeenCalledTimes(1));
    expect(sessionStorage.getItem("skipwait:employee-sign-in-email")).toBe("ref@acme.com");
    expect(localStorage.getItem("skipwait:signin-email:referrer")).toBe("ref@acme.com");
  });
});
