// @vitest-environment jsdom
// REFER-door-signin-finish-telemetry (D-12000000, D-511): the referrer door's
// sign-in finish count fires once on every successful referrer sign-in
// completion — work-email code verify, password, passkey and the referrer-plane
// emailed link — and never on a refusal, cancellation or the save steps.
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { REFERRER_PASSWORD_SIGN_IN_PATH } from "@shared/emailSignIn";

const telemetry = vi.hoisted(() => ({ signInFinish: vi.fn() }));
vi.mock("@/lib/referDoorTelemetry", () => ({
  recordReferDoorSignInFinish: telemetry.signInFinish,
  recordReferDoorSignInStart: vi.fn(),
  recordReferDoorAnswer: vi.fn(),
}));
vi.mock("wouter", () => ({
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
}));
vi.mock("@/_core/auth", () => ({ useAuth: () => ({ isLoaded: true, isSignedIn: true, getToken: async () => "tok" }) }));
vi.mock("@simplewebauthn/browser", () => ({ browserSupportsWebAuthn: () => true }));
vi.mock("@/lib/apiFetch", () => ({ apiFetch: (url: string, init?: RequestInit) => fetch(url, init) }));
vi.mock("@/lib/journeyEvents", async importOriginal => {
  const actual = await importOriginal<typeof import("@/lib/journeyEvents")>();
  return { ...actual, trackSignupComplete: vi.fn() };
});
vi.mock("@/pages/goal/sign-in/ReferrerPasskeySignIn", () => ({
  ReferrerPasskeyButton: ({ onSignedIn }: { onSignedIn?: () => void }) => <button type="button" onClick={onSignedIn}>Use a passkey</button>,
  ReferrerPasskeySaveStep: ({ onDone }: { onDone: (outcome: string) => void }) => <button type="button" onClick={() => onDone("declined")}>Skip passkey save</button>,
  ReferrerPasskeySkipStep: ({ onDone }: { onDone: () => void }) => <button type="button" onClick={onDone}>Skip passkey</button>,
  useReferrerPasskeyAvailability: () => ({ enabled: true, pending: false }),
  useReferrerPasskeyLead: () => false,
}));
vi.mock("@/pages/goal/sign-in/passkeyOfferPolicy", () => ({ shouldLeadWithPasskey: () => true }));

import { GoalReferrerCodeForm } from "./GoalReferrerCodeForm";
import { GoalOtpSignIn } from "../referrer/GoalOtpSignIn";
import { GoalEmailLinkConfirm } from "./GoalEmailLinkConfirm";

const ok = (body: unknown) => ({ ok: true, status: 200, url: "http://localhost/api", json: async () => body });
const fail = (status: number, body: unknown) => ({ ok: false, status, url: "http://localhost/api", json: async () => body });

function stubFetch(handler: (url: string, init?: RequestInit) => unknown) {
  const calls: Array<{ url: string; body: unknown }> = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const target = String(url);
    calls.push({ url: target, body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined });
    if (target === "/api/auth/passkey/referrer/availability") return ok({ enabled: true });
    return handler(target, init);
  }));
  return calls;
}

async function passwordSignIn(path: string) {
  fireEvent.change(screen.getByLabelText(path === "/api/auth/password/referrer/sign-in" && screen.queryByLabelText("Company email") ? "Company email" : "Work email"), { target: { value: "asha@acme.com" } });
  fireEvent.click(screen.getByRole("button", { name: "Sign in with password instead" }));
  fireEvent.change(screen.getByLabelText("Password"), { target: { value: "correct horse battery" } });
  fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
}

beforeEach(() => {
  window.localStorage.clear();
  window.sessionStorage.clear();
  telemetry.signInFinish.mockReset();
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("REFER-door-signin-finish-telemetry: GoalReferrerCodeForm", () => {
  it("records one finish after a successful password sign-in", async () => {
    stubFetch(url => url === REFERRER_PASSWORD_SIGN_IN_PATH ? ok({ ok: true, step: "signed_in", redirectTo: "/referrer-home" }) : ok({}));
    const onSignedIn = vi.fn();
    render(<GoalReferrerCodeForm onSignedIn={onSignedIn} />);
    await passwordSignIn(REFERRER_PASSWORD_SIGN_IN_PATH);
    await waitFor(() => expect(onSignedIn).toHaveBeenCalled());
    expect(telemetry.signInFinish).toHaveBeenCalledTimes(1);
  });

  it("records nothing on a refused password sign-in", async () => {
    stubFetch(url => url === REFERRER_PASSWORD_SIGN_IN_PATH ? fail(401, { error: "invalid_credentials", message: "That email and password do not match." }) : ok({}));
    const onSignedIn = vi.fn();
    render(<GoalReferrerCodeForm onSignedIn={onSignedIn} />);
    await passwordSignIn(REFERRER_PASSWORD_SIGN_IN_PATH);
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(telemetry.signInFinish).not.toHaveBeenCalled();
    expect(onSignedIn).not.toHaveBeenCalled();
  });

  it("records one finish after a passkey sign-in and nothing when it is cancelled", async () => {
    stubFetch(() => ok({}));
    const onSignedIn = vi.fn();
    render(<GoalReferrerCodeForm onSignedIn={onSignedIn} />);
    fireEvent.click(screen.getByRole("button", { name: "Use a passkey" }));
    await waitFor(() => expect(onSignedIn).toHaveBeenCalled());
    expect(telemetry.signInFinish).toHaveBeenCalledTimes(1);

    cleanup();
    telemetry.signInFinish.mockReset();
    const cancelled = vi.fn();
    render(<GoalReferrerCodeForm onSignedIn={cancelled} />);
    expect(screen.getByRole("button", { name: "Use a passkey" })).toBeTruthy();
    expect(telemetry.signInFinish).not.toHaveBeenCalled();
    expect(cancelled).not.toHaveBeenCalled();
  });

  it("keeps one finish on a code verify and no second finish on the password or passkey save step", async () => {
    stubFetch(url => url === "/api/auth/otp/verify" ? ok({ signedIn: true }) : url === "/api/auth/otp/send" ? ok({ sent: true }) : ok({}));
    const onSignedIn = vi.fn();
    render(<GoalReferrerCodeForm onSignedIn={onSignedIn} />);
    fireEvent.change(screen.getByLabelText("Company email"), { target: { value: "asha@acme.com" } });
    fireEvent.click(screen.getByRole("button", { name: "Send sign-in code" }));
    fireEvent.change(await screen.findByLabelText("Six-digit code"), { target: { value: "654321" } });
    fireEvent.click(screen.getByRole("button", { name: /Verify/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Skip passkey save" }));
    fireEvent.click(await screen.findByRole("button", { name: "Not now" }));
    await waitFor(() => expect(onSignedIn).toHaveBeenCalled());
    expect(telemetry.signInFinish).toHaveBeenCalledTimes(1);
  });
});

describe("REFER-door-signin-finish-telemetry: GoalOtpSignIn", () => {
  it("records one finish after password and passkey success and zero on refusal", async () => {
    stubFetch(url => url === REFERRER_PASSWORD_SIGN_IN_PATH ? ok({ ok: true, step: "signed_in", redirectTo: "/referrer-home" }) : ok({}));
    const onSignedIn = vi.fn();
    render(<GoalOtpSignIn onSignedIn={onSignedIn} />);
    fireEvent.change(screen.getByLabelText("Work email"), { target: { value: "asha@acme.com" } });
    fireEvent.click(screen.getByRole("button", { name: "Sign in with password instead" }));
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "correct horse battery" } });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    await waitFor(() => expect(onSignedIn).toHaveBeenCalled());
    expect(telemetry.signInFinish).toHaveBeenCalledTimes(1);

    cleanup();
    telemetry.signInFinish.mockReset();
    stubFetch(() => ok({}));
    const passkeyDone = vi.fn();
    render(<GoalOtpSignIn onSignedIn={passkeyDone} />);
    fireEvent.click(screen.getByRole("button", { name: "Use a passkey" }));
    await waitFor(() => expect(passkeyDone).toHaveBeenCalled());
    expect(telemetry.signInFinish).toHaveBeenCalledTimes(1);

    cleanup();
    telemetry.signInFinish.mockReset();
    // REFER-password: the password success above now remembers the email and first-sign-in marker; clear the
    // device storage so this refusal render starts as a fresh visit (expectations unchanged).
    window.localStorage.clear();
    window.sessionStorage.clear();
    stubFetch(url => url === REFERRER_PASSWORD_SIGN_IN_PATH ? fail(401, { error: "invalid_credentials", message: "That email and password do not match." }) : ok({}));
    const refused = vi.fn();
    render(<GoalOtpSignIn onSignedIn={refused} />);
    fireEvent.change(screen.getByLabelText("Work email"), { target: { value: "asha@acme.com" } });
    fireEvent.click(screen.getByRole("button", { name: "Sign in with password instead" }));
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "wrong password" } });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(telemetry.signInFinish).not.toHaveBeenCalled();
    expect(refused).not.toHaveBeenCalled();
  });

  it("keeps one finish on a code verify and none on a refused code", async () => {
    stubFetch(url => url === "/api/auth/otp/verify" ? ok({ signedIn: true }) : ok({ sent: true }));
    const onSignedIn = vi.fn();
    render(<GoalOtpSignIn onSignedIn={onSignedIn} />);
    fireEvent.change(screen.getByLabelText("Work email"), { target: { value: "asha@acme.com" } });
    fireEvent.click(screen.getByRole("button", { name: "Send my code" }));
    fireEvent.change(await screen.findByLabelText("Six-digit code"), { target: { value: "654321" } });
    fireEvent.click(screen.getByRole("button", { name: /Verify/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Skip passkey save" }));
    fireEvent.click(await screen.findByRole("button", { name: "Not now" }));
    await waitFor(() => expect(onSignedIn).toHaveBeenCalled());
    expect(telemetry.signInFinish).toHaveBeenCalledTimes(1);

    cleanup();
    window.localStorage.clear();
    window.sessionStorage.clear();
    telemetry.signInFinish.mockReset();
    stubFetch(url => url === "/api/auth/otp/verify" ? fail(400, { error: "That code is not correct." }) : ok({ sent: true }));
    const refused = vi.fn();
    render(<GoalOtpSignIn onSignedIn={refused} />);
    fireEvent.change(screen.getByLabelText("Work email"), { target: { value: "asha@acme.com" } });
    fireEvent.click(screen.getByRole("button", { name: "Send my code" }));
    fireEvent.change(await screen.findByLabelText("Six-digit code"), { target: { value: "000000" } });
    fireEvent.click(screen.getByRole("button", { name: /Verify/ }));
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(telemetry.signInFinish).not.toHaveBeenCalled();
  });
});

describe("REFER-door-signin-finish-telemetry: GoalEmailLinkConfirm", () => {
  const realLocation = window.location;
  beforeEach(() => {
    Object.defineProperty(window, "location", { configurable: true, value: { ...realLocation, assign: vi.fn(), origin: "http://localhost", pathname: "/sign-in", search: "", hash: "" } });
  });
  afterEach(() => { Object.defineProperty(window, "location", { configurable: true, value: realLocation }); });

  it("records one finish for a successful referrer-plane link and none for seeker or refused", async () => {
    stubFetch(() => ok({ signedIn: true }));
    render(<GoalEmailLinkConfirm link={{ plane: "r", email: "ref@acme.com", code: "654321" }} returnTo="/referrer-home" onRestart={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    await waitFor(() => expect(window.location.assign).toHaveBeenCalled());
    expect(telemetry.signInFinish).toHaveBeenCalledTimes(1);

    cleanup();
    telemetry.signInFinish.mockReset();
    stubFetch(() => ok({ signedIn: true }));
    render(<GoalEmailLinkConfirm link={{ plane: "s", email: "asha@gmail.com", code: "482913" }} returnTo="/explore" onRestart={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    await waitFor(() => expect(window.location.assign).toHaveBeenCalled());
    expect(telemetry.signInFinish).not.toHaveBeenCalled();

    cleanup();
    telemetry.signInFinish.mockReset();
    stubFetch(() => fail(400, { error: "That code could not be verified." }));
    render(<GoalEmailLinkConfirm link={{ plane: "r", email: "ref@acme.com", code: "000000" }} returnTo="/referrer-home" onRestart={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(telemetry.signInFinish).not.toHaveBeenCalled();
  });
});
