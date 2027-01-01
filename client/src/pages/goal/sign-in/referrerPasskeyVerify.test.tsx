// @vitest-environment jsdom
// REFER-passkey-verify: the referrer passkey verify route answers { signedIn: true, role, email }
// (server/_core/passkeyReferrer.ts:335). Before this fix the client's strict one-field schema refused that
// body and signInWithReferrerPasskey resolved "That sign-in could not be verified. Try again." even though the
// server had verified the assertion and set the session cookie. These tests stub the exact route body and
// join it to the ceremony, which the old schema fails.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const startAuthentication = vi.fn();
vi.mock("@simplewebauthn/browser", () => ({
  startAuthentication: (...args: unknown[]) => startAuthentication(...args),
  startRegistration: vi.fn(),
  browserSupportsWebAuthn: () => true,
  browserSupportsWebAuthnAutofill: async () => false,
}));

vi.mock("./passkeyOfferPolicy", async importOriginal => {
  const actual = await importOriginal<typeof import("./passkeyOfferPolicy")>();
  return { ...actual, recordSuccessfulSignIn: vi.fn(actual.recordSuccessfulSignIn) };
});

import { recordSuccessfulSignIn } from "./passkeyOfferPolicy";
import { signInWithReferrerPasskey } from "./referrerPasskeyCeremony";

const REF_EMAIL = "ref@acme.com";

function stubVerifyRoutes(verify: { ok: boolean; status: number; data: Record<string, unknown> }) {
  const fetchMock = vi.fn(async (url: string) => {
    if (url === "/api/auth/passkey/referrer/login/options") {
      return { ok: true, status: 200, json: async () => ({ challenge: "c", ceremonyId: 7 }) } as Response;
    }
    if (url === "/api/auth/passkey/referrer/login/verify") {
      return { ok: verify.ok, status: verify.status, json: async () => verify.data } as Response;
    }
    throw new Error(`unexpected fetch ${url}`);
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

beforeEach(() => {
  startAuthentication.mockReset();
  startAuthentication.mockResolvedValue({ id: "assertion" });
  vi.mocked(recordSuccessfulSignIn).mockClear();
  localStorage.clear();
});
afterEach(() => { vi.unstubAllGlobals(); });

describe("REFER-passkey-verify: referrer passkey verify response", () => {
  it.each(["user", "admin"] as const)("accepts the route's { signedIn: true, role: %s, email } body and signs in", async role => {
    stubVerifyRoutes({ ok: true, status: 200, data: { signedIn: true, role, email: REF_EMAIL } });
    const onSignedIn = vi.fn();

    expect(await signInWithReferrerPasskey(onSignedIn)).toEqual({ signedIn: true });
    expect(recordSuccessfulSignIn).toHaveBeenCalledWith({ plane: "referrer", method: "passkey" });
    expect(onSignedIn).toHaveBeenCalledOnce();
  });

  it("tolerates a future additive field on the verify response instead of refusing a valid sign-in", async () => {
    stubVerifyRoutes({ ok: true, status: 200, data: { signedIn: true, role: "user", email: REF_EMAIL, expiresAt: "2027-01-02T00:00:00Z" } });
    const onSignedIn = vi.fn();

    expect(await signInWithReferrerPasskey(onSignedIn)).toEqual({ signedIn: true });
    expect(onSignedIn).toHaveBeenCalledOnce();
  });

  it("keeps showing the server's message for a genuine refusal and signs nobody in", async () => {
    stubVerifyRoutes({ ok: false, status: 403, data: { error: "The sign-in could not be confirmed. Try again." } });
    const onSignedIn = vi.fn();

    expect(await signInWithReferrerPasskey(onSignedIn)).toEqual({ signedIn: false, error: "The sign-in could not be confirmed. Try again." });
    expect(recordSuccessfulSignIn).not.toHaveBeenCalled();
    expect(onSignedIn).not.toHaveBeenCalled();
  });

  it("keeps the work-email code renewal handling for work_email_code_required", async () => {
    stubVerifyRoutes({ ok: false, status: 403, data: { code: "work_email_code_required", error: "Enter your work-email code to continue" } });

    expect(await signInWithReferrerPasskey(vi.fn())).toEqual({ signedIn: false, error: "Enter your work-email code to continue" });
    expect(recordSuccessfulSignIn).not.toHaveBeenCalled();
  });
});
