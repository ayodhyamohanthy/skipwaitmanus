// @vitest-environment jsdom
// D-494/D-529: seeker password-first on a returning visit, the password sheet after the D-495 passkey step, and
// the password sheet direct only where the passkey step cannot run.
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GoalSeekerForm } from "./GoalSeekerForm";
import { GoalSeekerEmailCode } from "./GoalSeekerEmailCode";
import { GoalPostSignInCompletion } from "./GoalPostSignInCompletion";
import { buildPostSignInCompletionUrl } from "./postSignInCompletion";
import { markFirstSignInDone } from "./passwordOfferPolicy";
import { rememberSignInEmail } from "@/lib/rememberedSignInEmail";

vi.mock("wouter", () => ({
  Link: ({ href, children, ...props }: { href: string; children: React.ReactNode }) => <a href={href} {...props}>{children}</a>,
}));
const caps = vi.hoisted(() => ({ webauthn: false, enabled: false, supported: true }));
vi.mock("@simplewebauthn/browser", () => ({
  browserSupportsWebAuthn: () => caps.webauthn,
  browserSupportsWebAuthnAutofill: async () => false,
  startAuthentication: vi.fn(),
  startRegistration: vi.fn(),
}));
vi.mock("@/components/goal/GoalPasskeySignIn", () => ({
  usePasskeyAvailability: () => ({ enabled: caps.enabled, pending: false }),
  usePlatformPasskeySupport: () => caps.supported,
  PasskeyAutofill: () => null,
  PasskeySignInButton: () => null,
  PasskeyEnrollmentOffer: () => null,
}));
vi.mock("@/components/goal/PasskeyStep", () => ({
  PasskeyStep: ({ onComplete }: { onComplete: (outcome: "saved" | "declined") => void }) => (
    <section><h1>Save a passkey</h1><button type="button" onClick={() => onComplete("saved")}>Save</button><button type="button" onClick={() => onComplete("declined")}>Not now</button></section>
  ),
}));

const realLocation = window.location;
let assign: ReturnType<typeof vi.fn>;
beforeEach(() => {
  caps.webauthn = false; caps.enabled = false; caps.supported = true;
  localStorage.clear(); sessionStorage.clear();
  assign = vi.fn();
  Object.defineProperty(window, "location", { configurable: true, value: { ...realLocation, assign, origin: "http://localhost", pathname: "/sign-in", search: "", hash: "" } });
});
afterEach(() => {
  cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals();
  Object.defineProperty(window, "location", { configurable: true, value: realLocation });
});

describe("returning seeker password-first (D-494)", () => {
  it("leads with email + password and keeps the code one tap away", () => {
    markFirstSignInDone("asha@gmail.com", "seeker");
    rememberSignInEmail("seeker", "asha@gmail.com");
    render(<GoalSeekerForm returnTo="/explore" emailLinkEnabled passwordEveryoneEnabled />);
    expect(screen.getByLabelText("Email address")).toBeTruthy();
    expect(screen.getByLabelText("Password")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Sign in" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Email me a code instead" }));
    expect(screen.getByRole("button", { name: "Email me a sign-in link" })).toBeTruthy();
    expect(screen.queryByLabelText("Password")).toBeNull();
  });

  it("keeps compact mobile sign-in password-first too", () => {
    markFirstSignInDone("asha@gmail.com", "seeker");
    rememberSignInEmail("seeker", "asha@gmail.com");
    render(<GoalSeekerForm returnTo="/explore" emailLinkEnabled passwordEveryoneEnabled compact />);
    expect(screen.getByLabelText("Password")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Email me a code instead" })).toBeTruthy();
  });
});

async function signInWithCode() {
  const calls: string[] = [];
  vi.stubGlobal("fetch", vi.fn(async (input: string) => {
    const url = String(input);
    calls.push(url);
    return new Response(JSON.stringify(url.endsWith("/email-code/send") ? { sent: true } : { signedIn: true }), { status: 200, headers: { "content-type": "application/json" } });
  }));
  render(<GoalSeekerEmailCode returnTo="/explore" emailFieldId="seeker-email" passkeysEnabled={false} onUsePassword={() => {}} passwordEveryoneEnabled />);
  fireEvent.change(screen.getByLabelText("Email address"), { target: { value: "asha@gmail.com" } });
  fireEvent.click(screen.getByRole("button", { name: "Email me a sign-in link" }));
  fireEvent.change(await screen.findByLabelText("Six-digit code"), { target: { value: "123456" } });
  fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
  return calls;
}

describe("password sheet follows the passkey step (D-495) when the switch is on", () => {
  it("offers the password sheet directly only when this browser has no WebAuthn", async () => {
    caps.webauthn = false;
    await signInWithCode();
    expect(await screen.findByText("Save a password so next time is one tap")).toBeTruthy();
    expect(assign).not.toHaveBeenCalled();
  });

  it("sends a WebAuthn browser to the completion step and never opens the sheet before the passkey choice", async () => {
    caps.webauthn = true;
    await signInWithCode();
    await waitFor(() => expect(assign).toHaveBeenCalledTimes(1));
    const target = new URL(String(assign.mock.calls[0]?.[0]), "http://localhost");
    expect(target.pathname).toBe("/sign-in");
    expect(target.searchParams.get("completion")).toBe("passkey");
    expect(screen.queryByText("Save a password so next time is one tap")).toBeNull();
  });
});

describe("GoalPostSignInCompletion hands off to the password sheet", () => {
  const origin = "https://skipwait.me";
  const nonce = "64426419-81cc-4f01-b112-bbe9dd5d3c17";
  function completionSearch() {
    return new URL(buildPostSignInCompletionUrl({ plane: "seeker", method: "code", returnTo: "/explore" }, { origin, createNonce: () => nonce }), origin).search;
  }
  it("offers the sheet after Not now on the passkey step, then finishes", async () => {
    caps.enabled = true; caps.supported = true;
    rememberSignInEmail("seeker", "asha@gmail.com");
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ credentials: [] }), { status: 200 })));
    const onContinue = vi.fn();
    const navigate = vi.fn();
    render(<GoalPostSignInCompletion search={completionSearch()} origin={origin} navigate={navigate} onContinue={onContinue} passwordEveryoneEnabled />);
    fireEvent.click(await screen.findByRole("button", { name: "Not now" }));
    expect(await screen.findByText("Save a password so next time is one tap")).toBeTruthy();
    expect(onContinue).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Not now" }));
    await waitFor(() => expect(onContinue).toHaveBeenCalledTimes(1));
  });

  it("never offers the sheet after a passkey was saved", async () => {
    caps.enabled = true; caps.supported = true;
    rememberSignInEmail("seeker", "asha@gmail.com");
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ credentials: [] }), { status: 200 })));
    const onContinue = vi.fn();
    render(<GoalPostSignInCompletion search={completionSearch()} origin={origin} navigate={vi.fn()} onContinue={onContinue} passwordEveryoneEnabled />);
    fireEvent.click(await screen.findByRole("button", { name: "Save" }));
    await waitFor(() => expect(onContinue).toHaveBeenCalledTimes(1));
    expect(screen.queryByText("Save a password so next time is one tap")).toBeNull();
  });
});
