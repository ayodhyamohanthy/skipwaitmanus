// @vitest-environment jsdom
// D-494 / REFER-password: a referrer who signs in with their saved work-email password is
// remembered on this browser like one who signs in with the code — the next visit opens on
// the password-first form with the work email prefilled, and "Email me a code instead" stays
// one tap away.
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { hasSignedInBefore } from "./passwordOfferPolicy";
import { GoalReferrerCodeForm } from "./GoalReferrerCodeForm";
import { GoalOtpSignIn } from "../referrer/GoalOtpSignIn";

vi.mock("wouter", () => ({
  Link: ({ href, children, ...props }: { href: string; children: React.ReactNode }) => <a href={href} {...props}>{children}</a>,
}));
vi.mock("@simplewebauthn/browser", () => ({
  browserSupportsWebAuthn: () => false,
  browserSupportsWebAuthnAutofill: async () => false,
  startAuthentication: vi.fn(),
  startRegistration: vi.fn(),
}));

const realLocation = window.location;
let onSignedIn: ReturnType<typeof vi.fn>;
beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  onSignedIn = vi.fn();
  vi.stubGlobal("fetch", vi.fn(async (input: string | URL | Request) => {
    const url = String(input);
    if (url.endsWith("/api/auth/password/referrer/sign-in")) return new Response(JSON.stringify({ ok: true, step: "signed_in", redirectTo: "/referrer-home" }), { status: 200, headers: { "content-type": "application/json" } });
    if (url.endsWith("/api/auth/passkey/referrer/availability")) return new Response(JSON.stringify({ enabled: false }), { status: 200, headers: { "content-type": "application/json" } });
    return new Response(JSON.stringify({ error: "unexpected" }), { status: 404, headers: { "content-type": "application/json" } });
  }));
  Object.defineProperty(window, "location", { configurable: true, value: { ...realLocation, origin: "http://localhost", pathname: "/sign-in", search: "?intent=referrer&returnTo=%2Freferrer", hash: "" } });
});
afterEach(() => {
  cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals();
  Object.defineProperty(window, "location", { configurable: true, value: realLocation });
});

async function signInWithPassword(email: string) {
  fireEvent.click(screen.getByRole("button", { name: "Sign in with password instead" }));
  fireEvent.change(screen.getByLabelText("Work email"), { target: { value: email } });
  fireEvent.change(screen.getByLabelText("Password"), { target: { value: "hunter2pass" } });
  fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
  await waitFor(() => expect(onSignedIn).toHaveBeenCalledTimes(1));
}

describe("REFER-password: the referrer password sign-in is remembered", () => {
  it("stores the work email and the first-sign-in marker, and the next render opens password-first with the email prefilled", async () => {
    const first = render(<GoalReferrerCodeForm compact passwordEveryoneEnabled referrerPasskeysEnabled={false} onSignedIn={onSignedIn} />);
    expect(screen.queryByText("Sign in with your work email and password")).toBeNull();

    await signInWithPassword("Ref@Acme.com");

    expect(localStorage.getItem("skipwait:signin-email:referrer")).toBe("ref@acme.com");
    expect(hasSignedInBefore("ref@acme.com", "referrer")).toBe(true);

    first.unmount();
    render(<GoalReferrerCodeForm compact passwordEveryoneEnabled referrerPasskeysEnabled={false} onSignedIn={onSignedIn} />);
    expect(screen.getByText("Sign in with your work email and password")).toBeTruthy();
    expect((screen.getByLabelText("Work email") as HTMLInputElement).value).toBe("ref@acme.com");
    expect(screen.getByRole("button", { name: "Email me a code instead" })).toBeTruthy();
  });

  it("writes the same remembered email and marker from the referrer dialog twin", async () => {
    render(<GoalOtpSignIn passwordEveryoneEnabled referrerPasskeysEnabled={false} onSignedIn={onSignedIn} />);
    await signInWithPassword("Ref@Acme.com");
    expect(localStorage.getItem("skipwait:signin-email:referrer")).toBe("ref@acme.com");
    expect(hasSignedInBefore("ref@acme.com", "referrer")).toBe(true);
  });
});
