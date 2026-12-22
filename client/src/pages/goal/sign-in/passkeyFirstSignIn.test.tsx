// @vitest-environment jsdom
import React from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readPasskeyDevicePolicy, recordSuccessfulSignIn, writePasskeyDevicePolicy } from "./passkeyOfferPolicy";
import { GoalSeekerForm } from "./GoalSeekerForm";

const passkeys = vi.hoisted(() => ({ enabled: true, supported: true }));
vi.mock("wouter", () => ({
  Link: ({ href, children, ...props }: { href: string; children: React.ReactNode }) => <a href={href} {...props}>{children}</a>,
}));
vi.mock("@simplewebauthn/browser", () => ({
  browserSupportsWebAuthn: () => passkeys.supported,
}));
vi.mock("@/components/goal/GoalPasskeySignIn", () => ({
  usePasskeyAvailability: () => ({ enabled: passkeys.enabled, pending: false }),
  PasskeyAutofill: () => null,
  PasskeyEnrollmentOffer: () => null,
  PasskeySignInButton: ({ primary = false }: { primary?: boolean }) => primary
    ? <button type="button" data-testid="passkey-primary" data-g-primary="true">Sign in with Face ID / fingerprint</button>
    : <button type="button">Use a saved passkey</button>,
}));

function confirmSeekerPasskey() {
  writePasskeyDevicePolicy({
    version: 1,
    declines: { count: 0, firstDeclinedAt: null },
    lastRemovedAt: null,
    credentialIds: [],
    lastSignIn: null,
  });
  recordSuccessfulSignIn({ plane: "seeker", method: "passkey" });
  expect(readPasskeyDevicePolicy()?.lastSignIn).toMatchObject({ plane: "seeker", method: "passkey" });
}

function renderForm(compact = false, emailLinkEnabled = true) {
  return render(<GoalSeekerForm compact={compact} emailLinkEnabled={emailLinkEnabled} returnTo="/explore" />);
}

beforeEach(() => {
  localStorage.clear();
  passkeys.enabled = true;
  passkeys.supported = true;
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("returning seeker passkey-first presentation", () => {
  it("leads the actual desktop email form with one solid passkey action", () => {
    confirmSeekerPasskey();
    const { container } = renderForm();

    expect(screen.getByRole("button", { name: "Sign in with Face ID / fingerprint" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Email me a sign-in link" }).getAttribute("data-g-primary")).toBeNull();
    expect(container.querySelectorAll("[data-g-primary]")).toHaveLength(1);
  });

  it("leads the actual desktop password form with one solid passkey action and outline fallback", () => {
    confirmSeekerPasskey();
    const { container } = renderForm(false, false);
    const primary = screen.getByRole("button", { name: "Sign in with Face ID / fingerprint" });
    const email = screen.getByLabelText("Email address");
    const password = screen.getByLabelText("Password");

    expect(primary.compareDocumentPosition(email) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(primary.compareDocumentPosition(password) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    fireEvent.change(email, { target: { value: "candidate@example.com" } });
    fireEvent.change(password, { target: { value: "correct horse battery staple" } });

    const passwordFallback = screen.getByRole("button", { name: "Sign in" });
    expect(passwordFallback.getAttribute("data-g-primary")).toBeNull();
    expect(passwordFallback.classList).toContain("border-g-ink");
    expect(container.querySelectorAll("[data-g-primary]")).toHaveLength(1);
  });

  it("keeps compact password sign-in passkey-first without duplicating actions in its sheet", () => {
    confirmSeekerPasskey();
    const { container } = renderForm(true, false);
    const primary = screen.getByRole("button", { name: "Sign in with Face ID / fingerprint" });
    const email = screen.getByLabelText("Email address");
    const password = screen.getByLabelText("Password");

    expect(primary.compareDocumentPosition(email) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(primary.compareDocumentPosition(password) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    fireEvent.change(email, { target: { value: "candidate@example.com" } });
    fireEvent.change(password, { target: { value: "correct horse battery staple" } });

    const passwordFallback = screen.getByRole("button", { name: "Sign in" });
    expect(passwordFallback.getAttribute("data-g-primary")).toBeNull();
    expect(passwordFallback.classList).toContain("border-g-ink");
    expect(container.querySelectorAll("[data-g-primary]")).toHaveLength(1);

    fireEvent.click(screen.getByRole("button", { name: "More ways to sign in" }));
    expect(screen.queryByRole("button", { name: "Sign in with Face ID / fingerprint" })).toBeNull();
    expect(screen.getAllByRole("button", { name: /passkey|Face ID/ })).toHaveLength(1);
    expect(document.querySelectorAll("[data-g-primary]")).toHaveLength(0);
  });

  it("does not lead without a confirmed seeker hint", () => {
    renderForm();
    expect(screen.queryByRole("button", { name: "Sign in with Face ID / fingerprint" })).toBeNull();
  });

  it("does not use a referrer hint for seeker presentation", () => {
    writePasskeyDevicePolicy({
      version: 1,
      declines: { count: 0, firstDeclinedAt: null },
      lastRemovedAt: null,
      credentialIds: [],
      lastSignIn: null,
    });
    recordSuccessfulSignIn({ plane: "referrer", method: "passkey" });
    expect(readPasskeyDevicePolicy()?.lastSignIn?.plane).toBe("referrer");
    renderForm();
    expect(screen.queryByRole("button", { name: "Sign in with Face ID / fingerprint" })).toBeNull();
  });

  it.each([
    { name: "server switch off", enabled: false, supported: true },
    { name: "unsupported browser", enabled: true, supported: false },
  ])("does not lead when $name", ({ enabled, supported }) => {
    confirmSeekerPasskey();
    passkeys.enabled = enabled;
    passkeys.supported = supported;
    renderForm();
    expect(screen.queryByRole("button", { name: "Sign in with Face ID / fingerprint" })).toBeNull();
  });

  it("removes biometric and Google actions during compact code entry", async () => {
    confirmSeekerPasskey();
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ sent: true }), { status: 200 })));
    const { container } = renderForm(true);

    expect(screen.getByRole("button", { name: "Sign in with Face ID / fingerprint" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Email me a sign-in link" }).getAttribute("data-g-primary")).toBeNull();
    expect(container.querySelectorAll("[data-g-primary]")).toHaveLength(1);
    fireEvent.change(screen.getByLabelText("Email address"), { target: { value: "candidate@example.com" } });
    fireEvent.click(screen.getByRole("button", { name: "Email me a sign-in link" }));
    await screen.findByLabelText("Six-digit code");

    expect(screen.queryByRole("button", { name: "Sign in with Face ID / fingerprint" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Continue with Google" })).toBeNull();
  });
});
