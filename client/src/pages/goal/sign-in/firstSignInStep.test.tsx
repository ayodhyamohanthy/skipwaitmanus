// @vitest-environment jsdom
// D-495 (AUTH-passkey-first): in a browser that can hold a passkey, every first sign-in (code, link, password,
// social) ends at the optional biometric step before the destination; a browser without WebAuthn goes straight on.
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { emailSignInLink } from "@shared/emailSignIn";
import GoalSignInPage from "./GoalSignInPage";
import { readPendingPostSignIn } from "./passkeyOfferPolicy";
import { buildPostSignInCompletionUrl } from "./postSignInCompletion";

vi.mock("wouter", () => ({
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
  useLocation: () => ["/sign-in"],
  useSearch: () => "",
}));
const capabilities = vi.hoisted(() => ({ webauthn: true }));
vi.mock("@simplewebauthn/browser", () => ({
  browserSupportsWebAuthn: () => capabilities.webauthn,
  browserSupportsWebAuthnAutofill: async () => false,
  startAuthentication: vi.fn(),
  startRegistration: vi.fn(),
}));
vi.mock("@/components/goal/GoalPasskeySignIn", () => ({
  usePasskeyAvailability: () => ({ enabled: true, pending: false }),
  usePlatformPasskeySupport: () => true,
  PasskeyAutofill: () => null,
  PasskeySignInButton: () => null,
  PasskeyEnrollmentOffer: () => null,
}));
vi.mock("@/components/goal/PasskeyStep", () => ({
  PasskeyStep: ({ onComplete }: { onComplete: (outcome: "declined") => void }) => (
    <section>
      <h1>Sign in with your face or fingerprint next time</h1>
      <button type="button" onClick={() => onComplete("declined")}>Not now</button>
    </section>
  ),
}));

const NONCE = "9b1a0f0e-4d78-4a5a-9a50-2a9d0a2e7c11";
type Reply = { status?: number; body: unknown };
function stubFetch(reply: (url: string) => Reply) {
  const calls: Array<{ url: string; body: unknown }> = [];
  vi.stubGlobal("fetch", vi.fn(async (input: string, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined });
    const next = reply(url);
    const status = next.status ?? 200;
    return { ok: status < 400, status, json: async () => next.body };
  }));
  return calls;
}

const realLocation = window.location;
let assign: ReturnType<typeof vi.fn>;
function open(search = "", hash = "") {
  window.history.replaceState({}, "", `/sign-in${search}${hash}`);
  assign = vi.fn();
  Object.defineProperty(window, "location", { configurable: true, value: { ...realLocation, assign, pathname: "/sign-in", search, hash, origin: "http://localhost" } });
}
function completionOf(target: unknown): { attempt: string; method: string; returnTo: string } {
  const url = new URL(String(target), "http://localhost");
  expect(url.pathname).toBe("/sign-in");
  expect(url.searchParams.getAll("completion")).toEqual(["passkey"]);
  const attempt = url.searchParams.get("attempt") ?? "";
  expect(attempt).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
  const pending = readPendingPostSignIn(undefined, Date.now(), attempt);
  expect(pending).not.toBeNull();
  return { attempt, method: pending?.method ?? "", returnTo: url.searchParams.get("returnTo") ?? "" };
}

beforeEach(() => {
  capabilities.webauthn = true;
  sessionStorage.clear();
  localStorage.clear();
  vi.stubGlobal("PublicKeyCredential", { isUserVerifyingPlatformAuthenticatorAvailable: async () => true });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  Object.defineProperty(window, "location", { configurable: true, value: realLocation });
});

describe("first sign-in ends at the optional biometric step", () => {
  it("an emailed code lands on the completion step and keeps the requested destination", async () => {
    open("?returnTo=%2Fask%3Fcompany%3Dexample");
    stubFetch(url => url.endsWith("/email-code/send") ? { body: { sent: true } } : { body: { signedIn: true } });
    render(<GoalSignInPage emailLinkEnabled />);
    fireEvent.change(screen.getByLabelText("Email address"), { target: { value: "asha@gmail.com" } });
    fireEvent.click(screen.getByRole("button", { name: "Email me a sign-in link" }));
    fireEvent.change(await screen.findByLabelText("Six-digit code"), { target: { value: "123456" } });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    await waitFor(() => expect(assign).toHaveBeenCalledTimes(1));
    const completion = completionOf(assign.mock.calls[0]?.[0]);
    expect(completion).toMatchObject({ method: "code", returnTo: "/ask?company=example" });
    expect(readPendingPostSignIn()?.plane).toBe("seeker");
  });

  it("an emailed sign-in link lands on the completion step", async () => {
    const hash = new URL(emailSignInLink("http://localhost", { email: "asha@gmail.com", code: "482913", plane: "s" })).hash;
    open("", hash);
    stubFetch(() => ({ body: { signedIn: true } }));
    render(<GoalSignInPage emailLinkEnabled />);
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    await waitFor(() => expect(assign).toHaveBeenCalledTimes(1));
    expect(completionOf(assign.mock.calls[0]?.[0])).toMatchObject({ method: "link", returnTo: "/explore" });
  });

  it("a password sign-in lands on the completion step with the server's destination", async () => {
    open("?returnTo=%2Fexplore");
    stubFetch(() => ({ body: { ok: true, step: "signed_in", redirectTo: "/explore" } }));
    render(<GoalSignInPage emailLinkEnabled={false} />);
    fireEvent.change(screen.getByLabelText("Email address"), { target: { value: "asha@gmail.com" } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "correct horse 1" } });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    await waitFor(() => expect(assign).toHaveBeenCalledTimes(1));
    expect(completionOf(assign.mock.calls[0]?.[0])).toMatchObject({ method: "password", returnTo: "/explore" });
  });

  it("a social sign-in carries the completion step through the provider round trip", () => {
    open();
    render(<GoalSignInPage emailLinkEnabled />);
    fireEvent.click(screen.getByRole("button", { name: "Continue with Google" }));
    expect(assign).toHaveBeenCalledTimes(1);
    const start = new URL(String(assign.mock.calls[0]?.[0]), "http://localhost");
    expect(start.pathname).toBe("/api/auth/workos/sign-in");
    expect(start.searchParams.get("provider")).toBe("google");
    const completion = completionOf(start.searchParams.get("returnTo"));
    expect(completion).toMatchObject({ method: "social", returnTo: "/explore" });
  });

  it("never wraps a referrer link sign-in in the seeker step", async () => {
    const hash = new URL(emailSignInLink("http://localhost", { email: "ref@acme.com", code: "654321", plane: "r" })).hash;
    open("", hash);
    stubFetch(() => ({ body: { signedIn: true } }));
    render(<GoalSignInPage emailLinkEnabled />);
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith("/referrer-setup"));
  });

  it("a browser without WebAuthn goes straight to the destination as before", async () => {
    capabilities.webauthn = false;
    open();
    stubFetch(url => url.endsWith("/email-code/verify") ? { body: { signedIn: true } } : url === "/api/auth/password/sign-in" ? { body: { ok: true, step: "signed_in", redirectTo: "/explore" } } : { body: { signedIn: true } });
    render(<GoalSignInPage emailLinkEnabled={false} />);
    fireEvent.change(screen.getByLabelText("Email address"), { target: { value: "asha@gmail.com" } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "correct horse 1" } });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith("/explore"));
    expect(readPendingPostSignIn()).toBeNull();
    cleanup();
    open();
    render(<GoalSignInPage emailLinkEnabled />);
    fireEvent.click(screen.getByRole("button", { name: "Continue with Google" }));
    expect(assign).toHaveBeenLastCalledWith("/api/auth/workos/sign-in?returnTo=%2Fexplore&provider=google");
  });
});

describe("the completion step replaces the sign-in form on /sign-in", () => {
  it("shows the biometric step for a fresh pending attempt, then continues to the destination", async () => {
    const destination = buildPostSignInCompletionUrl({ plane: "seeker", method: "code", returnTo: "/ask?company=example" }, { origin: "http://localhost", createNonce: () => NONCE });
    const search = new URL(destination, "http://localhost").search;
    open(search);
    stubFetch(url => url === "/api/auth/passkey/list" ? { body: { credentials: [] } } : { body: { enabled: true } });
    render(<GoalSignInPage emailLinkEnabled />);
    expect(await screen.findByRole("heading", { name: "Sign in with your face or fingerprint next time" })).toBeTruthy();
    expect(screen.queryByLabelText("Email address")).toBeNull();
    expect(screen.queryByRole("button", { name: /Find a referral/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Not now" }));
    expect(assign).toHaveBeenCalledWith("/ask?company=example");
  });

  it("a missing or replayed attempt goes to the safe destination and never shows the sign-in form", () => {
    open(`?completion=passkey&attempt=${NONCE}&returnTo=${encodeURIComponent("/ask?company=example")}`);
    render(<GoalSignInPage emailLinkEnabled />);
    expect(assign).toHaveBeenCalledWith("/ask?company=example");
    expect(screen.queryByLabelText("Email address")).toBeNull();
  });
});
