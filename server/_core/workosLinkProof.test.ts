// Synthetic WorkOS doubles only: no network, mail or provider call.
import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { continuityChallengeSchema, continuityDigestSchema } from "@shared/referrerContinuity";
import {
  CONTINUITY_LINK_STATE_PREFIX, continuityLinkState, continuityLinkStateDigest, exchangeGoogleLinkCode,
  googleLinkAuthorizationUrl, isContinuityLinkState, LinkProofError, linkResetTokenDigest, newContinuityLinkChallenge,
  parseContinuityLinkState, personalLinkEmail, personalLinkResetUrl, requestPasswordLinkReset, setPasswordForLink,
  type LinkGoogleAuthentication, type LinkGoogleClient, type LinkPasswordClient,
} from "./workosLinkProof";

const email = "person@gmail.com";
const user = { id: "user_01PERSONAL", email, emailVerified: true };
const googleAuth = (overrides: Partial<LinkGoogleAuthentication> = {}): LinkGoogleAuthentication => ({
  user, authenticationMethod: "GoogleOAuth", accessToken: "access-secret", refreshToken: "refresh-secret", ...overrides,
});
function googleClient(result: LinkGoogleAuthentication | Error): LinkGoogleClient {
  return {
    getAuthorizationUrl: vi.fn(options => `https://api.workos.test/authorize?state=${encodeURIComponent(options.state)}`),
    authenticateWithCode: vi.fn(async () => { if (result instanceof Error) throw result; return result; }),
  };
}
function passwordClient(overrides: Partial<LinkPasswordClient> = {}): LinkPasswordClient {
  return {
    listUsers: vi.fn(async () => ({ data: [user] })),
    createUser: vi.fn(async () => user),
    createPasswordReset: vi.fn(async () => ({ userId: user.id, email, passwordResetToken: "reset.token-123" })),
    resetPassword: vi.fn(async () => ({ user })),
    ...overrides,
  };
}
const named = (name: string, extra: Record<string, string | number> = {}) => Object.assign(new Error("provider said no"), { name, ...extra });

describe("link state and digests", () => {
  it("generates a canonical challenge whose digest, not the challenge, is the stored state", () => {
    const { challenge, stateDigest } = newContinuityLinkChallenge();
    expect(continuityChallengeSchema.safeParse(challenge).success).toBe(true);
    expect(stateDigest).toBe(createHash("sha256").update(challenge).digest("hex"));
    expect(continuityDigestSchema.safeParse(stateDigest).success).toBe(true);
    expect(newContinuityLinkChallenge().challenge).not.toBe(challenge);
    expect(continuityLinkStateDigest(challenge)).toBe(stateDigest);
  });

  it("discriminates linking state from ordinary sign-in and admin state", () => {
    const { challenge } = newContinuityLinkChallenge();
    const state = continuityLinkState(challenge);
    expect(state.startsWith(CONTINUITY_LINK_STATE_PREFIX)).toBe(true);
    expect(isContinuityLinkState(state)).toBe(true);
    expect(parseContinuityLinkState(state)).toBe(challenge);
    for (const other of ["skipwait-admin", "skipwait-admin-bootstrap", "6f9a1c4e-1a2b-4c3d-8e9f-0a1b2c3d4e5f", "", `${CONTINUITY_LINK_STATE_PREFIX}short`, `${CONTINUITY_LINK_STATE_PREFIX}${challenge}=`]) {
      expect(parseContinuityLinkState(other)).toBeNull();
    }
    expect(isContinuityLinkState("skipwait-admin")).toBe(false);
  });

  it("digests a reset token without keeping it", () => {
    expect(linkResetTokenDigest("reset.token-123")).toBe(createHash("sha256").update("reset.token-123").digest("hex"));
  });
});

describe("Google proof exchange", () => {
  it("uses the existing callback URI with a linking state and the target as a hint", () => {
    const client = googleClient(googleAuth());
    const { challenge } = newContinuityLinkChallenge();
    googleLinkAuthorizationUrl(client, { redirectUri: "https://skipwait.me/api/auth/workos/callback", challenge, email });
    expect(client.getAuthorizationUrl).toHaveBeenCalledWith({ provider: "GoogleOAuth", redirectUri: "https://skipwait.me/api/auth/workos/callback", state: continuityLinkState(challenge), loginHint: email });
  });

  it("returns only verified Google facts and never tokens", async () => {
    const facts = await exchangeGoogleLinkCode(googleClient(googleAuth({ user: { ...user, email: " Person@Gmail.com " } })), { clientId: "client_123", code: "code_1" });
    expect(facts).toEqual({ workosUserId: user.id, email, emailVerified: true, impersonated: false });
    expect(JSON.stringify(facts)).not.toMatch(/secret/);
  });

  it.each([
    ["a missing method", googleAuth({ authenticationMethod: undefined })],
    ["another provider", googleAuth({ authenticationMethod: "MicrosoftOAuth" })],
    ["impersonation", googleAuth({ authenticationMethod: "Impersonation" })],
    ["an impersonator", googleAuth({ impersonator: { email: "support@workos.test", reason: null } })],
    ["an unverified email", googleAuth({ user: { ...user, emailVerified: false } })],
    ["a malformed subject", googleAuth({ user: { ...user, id: "user 1" } })],
    ["an invalid email", googleAuth({ user: { ...user, email: "not-an-email" } })],
  ])("refuses %s as proof_invalid", async (_label, auth) => {
    await expect(exchangeGoogleLinkCode(googleClient(auth), { clientId: "client_123", code: "code_1" })).rejects.toMatchObject({ code: "proof_invalid" });
  });

  it.each([
    ["AuthenticationException", "proof_invalid"], ["OauthException", "proof_invalid"], ["BadRequestException", "proof_invalid"],
    ["RateLimitExceededException", "rate_limited"], ["GenericServerException", "provider_unavailable"], ["TimeoutError", "provider_unavailable"],
  ])("maps %s to %s without echoing the provider message", async (name, code) => {
    const failure = exchangeGoogleLinkCode(googleClient(named(name, { retryAfter: 7 })), { clientId: "client_123", code: "code_1" });
    await expect(failure).rejects.toBeInstanceOf(LinkProofError);
    await expect(failure).rejects.toMatchObject({ code, message: "Continuity link proof refused" });
  });

  it("refuses an empty code before any provider call", async () => {
    const client = googleClient(googleAuth());
    await expect(exchangeGoogleLinkCode(client, { clientId: "client_123", code: "" })).rejects.toMatchObject({ code: "proof_invalid" });
    expect(client.authenticateWithCode).not.toHaveBeenCalled();
  });
});

describe("password proof", () => {
  it("creates the WorkOS user only when none exists, then returns the exact reset subject and token", async () => {
    const existing = passwordClient();
    expect(await requestPasswordLinkReset(existing, email)).toEqual({ workosUserId: user.id, resetToken: "reset.token-123" });
    expect(existing.createUser).not.toHaveBeenCalled();
    const fresh = passwordClient({ listUsers: vi.fn(async () => ({ data: [] })) });
    await requestPasswordLinkReset(fresh, email);
    expect(fresh.createUser).toHaveBeenCalledWith({ email });
    const raced = passwordClient({ listUsers: vi.fn(async () => ({ data: [] })), createUser: vi.fn(async () => { throw named("ConflictException", { status: 409, code: "email_not_available" }); }) });
    expect(await requestPasswordLinkReset(raced, email)).toMatchObject({ workosUserId: user.id });
  });

  it.each([
    ["another address", { userId: user.id, email: "other@gmail.com", passwordResetToken: "reset.token-123" }],
    ["a malformed subject", { userId: "user 1", email, passwordResetToken: "reset.token-123" }],
    ["an unusable token", { userId: user.id, email, passwordResetToken: "x" }],
  ])("refuses a reset for %s", async (_label, reset) => {
    await expect(requestPasswordLinkReset(passwordClient({ createPasswordReset: vi.fn(async () => reset) }), email)).rejects.toMatchObject({ code: "provider_unavailable" });
  });

  it("maps reset-request rate limits and failures", async () => {
    await expect(requestPasswordLinkReset(passwordClient({ createPasswordReset: vi.fn(async () => { throw named("RateLimitExceededException", { status: 429, retryAfter: 9 }); }) }), email))
      .rejects.toMatchObject({ code: "rate_limited", retryAfterSeconds: 9 });
    await expect(requestPasswordLinkReset(passwordClient({ listUsers: vi.fn(async () => { throw named("GenericServerException", { status: 500 }); }) }), email))
      .rejects.toMatchObject({ code: "provider_unavailable" });
  });

  it("sets the password once and returns the provider's verified subject and email", async () => {
    const client = passwordClient();
    expect(await setPasswordForLink(client, { resetToken: "reset.token-123", password: "A long new passphrase 42" })).toEqual({ workosUserId: user.id, email, emailVerified: true });
    expect(client.resetPassword).toHaveBeenCalledTimes(1);
  });

  it.each([
    [named("BadRequestException", { status: 400, code: "password_reset_token_expired" }), "proof_expired"],
    [named("UnprocessableEntityException", { status: 422, code: "password_strength_error" }), "proof_invalid"],
    [named("RateLimitExceededException", { status: 429 }), "rate_limited"],
    [named("GenericServerException", { status: 500 }), "provider_unavailable"],
  ])("maps a reset failure to a closed refusal", async (error, code) => {
    await expect(setPasswordForLink(passwordClient({ resetPassword: vi.fn(async () => { throw error; }) }), { resetToken: "reset.token-123", password: "A long new passphrase 42" }))
      .rejects.toMatchObject({ code });
  });
});

describe("linking email", () => {
  it("returns to the existing reset page with a discriminated fragment, never a query", () => {
    const link = personalLinkResetUrl("https://skipwait.me", { intentId: "12345678-1234-4123-8123-123456789abc", resetToken: "a+b/c=xyz" });
    const url = new URL(link);
    expect(url.pathname).toBe("/reset-password");
    expect(url.search).toBe("");
    const fragment = new URLSearchParams(url.hash.slice(1));
    expect(fragment.get("purpose")).toBe("continuity-link");
    expect(fragment.get("intent")).toBe("12345678-1234-4123-8123-123456789abc");
    expect(fragment.get("token")).toBe("a+b/c=xyz");
  });

  it("states the action plainly and quotes the link once", () => {
    const message = personalLinkEmail("https://skipwait.me/reset-password#purpose=continuity-link");
    expect(message.subject).toBe("Add this email as a sign-in to your skipwait.me account");
    expect(message.text.match(/https:\/\/skipwait\.me/g)).toHaveLength(1);
    expect(message.text).toContain("same browser");
  });
});
