// @vitest-environment jsdom
// REFER-signin-existing-session (D-1421, amended): a /sign-in visit opened with an already
// verified referrer session skips the work-email form and lands where a completed sign-in goes;
// a signed-in session that still needs a work-email code (unverified/code_required/checking/error)
// keeps the form so the share, invite and email-review step-up panels cannot loop; the seeker
// side, signed-out rendering, the passkey completion step, the emailed-link confirm and a
// session that flips signed in during the visit stay as they are.
import React from "react";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import GoalSignInPage from "./GoalSignInPage";
import { buildPostSignInCompletionUrl } from "./postSignInCompletion";

const { authState, accessState, redirects } = vi.hoisted(() => ({
  authState: { isLoaded: true, isSignedIn: false },
  accessState: { status: "verified" as "signed-out" | "checking" | "error" | "unverified" | "code_required" | "verified" },
  redirects: [] as string[],
}));
vi.mock("@/_core/auth", () => ({ useAuth: () => authState }));
vi.mock("@/hooks/useReferrerAccess", () => ({ useReferrerAccess: () => ({ status: accessState.status }) }));
vi.mock("wouter", () => ({
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
  Redirect: ({ to }: { to: string }) => { redirects.push(to); return null; },
}));
vi.mock("@simplewebauthn/browser", () => ({
  browserSupportsWebAuthn: () => true,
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
  PasskeyStep: () => <section><h1>Sign in with your face or fingerprint next time</h1></section>,
}));

const originalLocation = window.location;
let assign: Mock;
function open(search = "", width = 1280, hash = "") {
  window.history.replaceState({}, "", `/sign-in${search}${hash}`);
  assign = vi.fn();
  Object.defineProperty(window, "location", { configurable: true, value: { ...originalLocation, pathname: "/sign-in", search, hash, origin: "http://localhost", assign } });
  vi.stubGlobal("matchMedia", vi.fn(() => ({ matches: width < 641, addEventListener: vi.fn(), removeEventListener: vi.fn() })));
  Object.defineProperty(window, "innerWidth", { configurable: true, value: width });
}
function stubFetch() {
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    if (url === "/api/auth/passkey/list") return new Response(JSON.stringify({ credentials: [] }), { status: 200 });
    return new Response(JSON.stringify({ enabled: false }), { status: 200 });
  }));
}

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  authState.isLoaded = true;
  authState.isSignedIn = false;
  accessState.status = "verified";
  redirects.length = 0;
  stubFetch();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  Object.defineProperty(window, "location", { configurable: true, value: originalLocation });
});

describe("REFER-signin-existing-session (D-1421)", () => {
  it("lands a signed-in verified referrer on the waiting request from the referral-request email", async () => {
    authState.isSignedIn = true;
    accessState.status = "verified";
    open(`?intent=referrer&returnTo=${encodeURIComponent("/referrer?request=9")}`);
    render(<GoalSignInPage />);
    await waitFor(() => expect(redirects).toEqual(["/referrer?request=9"]));
    expect(screen.queryByTestId("referrer-work-email-otp")).toBeNull();
  });

  it("lands a signed-in verified referrer with no returnTo on the setup default", async () => {
    authState.isSignedIn = true;
    accessState.status = "verified";
    open("?intent=referrer");
    render(<GoalSignInPage />);
    await waitFor(() => expect(redirects).toEqual(["/referrer-setup"]));
  });

  it.each(["unverified", "code_required", "checking", "error"] as const)(
    "keeps the work-email form for a signed-in %s referrer (the step-up loop pin)",
    async status => {
      authState.isSignedIn = true;
      accessState.status = status;
      open(`?intent=referrer&returnTo=${encodeURIComponent("/request-share/abc")}`);
      render(<GoalSignInPage />);
      expect(screen.getByTestId("referrer-work-email-otp")).toBeTruthy();
      await new Promise(resolve => setTimeout(resolve, 0));
      expect(redirects).toEqual([]);
    },
  );

  it("lands a session that loads after the first render on the return target once verified", async () => {
    authState.isLoaded = false;
    authState.isSignedIn = false;
    accessState.status = "checking";
    open(`?intent=referrer&returnTo=${encodeURIComponent("/referrer?request=9")}`);
    const { rerender } = render(<GoalSignInPage />);
    expect(redirects).toEqual([]);
    authState.isLoaded = true;
    authState.isSignedIn = true;
    rerender(<GoalSignInPage />);
    accessState.status = "verified";
    rerender(<GoalSignInPage />);
    await waitFor(() => expect(redirects).toEqual(["/referrer?request=9"]));
  });

  it("shows the form and never navigates for a signed-out visit", () => {
    open(`?intent=referrer&returnTo=${encodeURIComponent("/referrer?request=9")}`);
    render(<GoalSignInPage />);
    expect(screen.getByTestId("referrer-work-email-otp")).toBeTruthy();
    expect(redirects).toEqual([]);
  });

  it("keeps the seeker side unchanged: a signed-in seeker keeps the form and never navigates", async () => {
    authState.isSignedIn = true;
    accessState.status = "verified";
    const target = "/ask?jobUrl=https%3A%2F%2Facme.com%2Fjobs%2F1";
    open(`?intent=seeker&returnTo=${encodeURIComponent(target)}`);
    render(<GoalSignInPage />);
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(redirects).toEqual([]);
  });

  it("keeps the passkey completion step for a signed-in session without jumping to the return target", async () => {
    authState.isSignedIn = true;
    accessState.status = "verified";
    const completion = buildPostSignInCompletionUrl({ plane: "seeker", method: "code", returnTo: "/ask?company=example" }, { origin: "http://localhost" });
    open(new URL(completion, "http://localhost").search);
    render(<GoalSignInPage />);
    expect(await screen.findByRole("heading", { name: "Sign in with your face or fingerprint next time" })).toBeTruthy();
    expect(redirects).toEqual([]);
    expect(assign).not.toHaveBeenCalled();
  });

  it("does not navigate when a signed-out mount flips to signed in during the visit", async () => {
    accessState.status = "verified";
    open(`?intent=referrer&returnTo=${encodeURIComponent("/referrer?request=9")}`);
    const { rerender } = render(<GoalSignInPage />);
    authState.isSignedIn = true;
    rerender(<GoalSignInPage />);
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(redirects).toEqual([]);
  });
});
