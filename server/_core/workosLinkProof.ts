import { createHash, randomBytes } from "node:crypto";
import type { WorkOS } from "@workos-inc/node";
import { z } from "zod";
import { resetTokenSchema } from "@shared/passwordAuth";
import { continuityChallengeSchema, continuityEmailSchema, continuityIntentIdSchema, type ContinuityRefusal } from "@shared/referrerContinuity";
import { classifyWorkosPasswordError } from "./workosPasswordErrors";

/**
 * D-057 personal-login linking: provider proof only (no database, session, cookie or login completion).
 *
 * Pinned @workos-inc/node 10.12.0: AuthenticationResponse carries optional `authenticationMethod` (deserialized
 * from `authentication_method`, including "GoogleOAuth"), optional `impersonator`, and `user.emailVerified`;
 * `createPasswordReset` returns the reset's own `userId` and `email`. The compile-time check at the end of this
 * file fails if the pinned SDK stops supplying any of them. A missing method is a refusal, never inferred.
 * OAuth access/refresh tokens are read past and never returned, stored or logged.
 */
export const CONTINUITY_LINK_STATE_PREFIX = "continuity-link.";
export const CONTINUITY_LINK_FRAGMENT_PURPOSE = "continuity-link";

export class LinkProofError extends Error {
  constructor(readonly code: ContinuityRefusal, readonly retryAfterSeconds: number | null = null) {
    super("Continuity link proof refused");
    this.name = "LinkProofError";
  }
}

export type LinkGoogleAuthorizationOptions = {
  readonly provider: "GoogleOAuth"; readonly redirectUri: string; readonly state: string; readonly loginHint: string;
};
export type LinkGoogleAuthentication = {
  readonly user: { readonly id: string; readonly email: string; readonly emailVerified: boolean };
  readonly authenticationMethod?: string;
  readonly impersonator?: { readonly email: string; readonly reason: string | null };
  readonly accessToken?: string;
  readonly refreshToken?: string;
};
export type LinkGoogleClient = {
  getAuthorizationUrl(options: LinkGoogleAuthorizationOptions): string;
  authenticateWithCode(options: { readonly clientId: string; readonly code: string }): Promise<LinkGoogleAuthentication>;
};
export type LinkPasswordUser = { readonly id: string; readonly email: string; readonly emailVerified: boolean };
export type LinkPasswordClient = {
  listUsers(input: { readonly email: string; readonly limit: number }): Promise<{ readonly data: readonly LinkPasswordUser[] }>;
  createUser(input: { readonly email: string }): Promise<LinkPasswordUser>;
  createPasswordReset(input: { readonly email: string }): Promise<{ readonly userId: string; readonly email: string; readonly passwordResetToken: string }>;
  resetPassword(input: { readonly token: string; readonly newPassword: string }): Promise<{ readonly user: LinkPasswordUser }>;
};

const workosUserIdSchema = z.string().min(1).max(255).regex(/^[A-Za-z0-9_-]+$/);
const googleFactsSchema = z.object({
  user: z.object({ id: workosUserIdSchema, email: continuityEmailSchema, emailVerified: z.literal(true) }),
  authenticationMethod: z.literal("GoogleOAuth"),
  impersonator: z.undefined().or(z.null()),
});
const passwordUserSchema = z.object({ id: workosUserIdSchema, email: continuityEmailSchema, emailVerified: z.boolean() });
const resetSchema = z.object({ userId: workosUserIdSchema, email: continuityEmailSchema, passwordResetToken: resetTokenSchema });

export type GoogleLinkFacts = { readonly workosUserId: string; readonly email: string; readonly emailVerified: true; readonly impersonated: false };
export type PasswordLinkFacts = { readonly workosUserId: string; readonly email: string; readonly emailVerified: boolean };

const digest = (value: string) => createHash("sha256").update(value).digest("hex");

/** A fresh 32-byte ceremony challenge; only its digest is persisted on the intent. */
export function newContinuityLinkChallenge(): { readonly challenge: string; readonly stateDigest: string } {
  const challenge = continuityChallengeSchema.parse(randomBytes(32).toString("base64url"));
  return { challenge, stateDigest: digest(challenge) };
}
export const continuityLinkStateDigest = (challenge: string) => digest(continuityChallengeSchema.parse(challenge));
export const continuityLinkState = (challenge: string) => `${CONTINUITY_LINK_STATE_PREFIX}${continuityChallengeSchema.parse(challenge)}`;
export function parseContinuityLinkState(state: string): string | null {
  if (!state.startsWith(CONTINUITY_LINK_STATE_PREFIX)) return null;
  const parsed = continuityChallengeSchema.safeParse(state.slice(CONTINUITY_LINK_STATE_PREFIX.length));
  return parsed.success ? parsed.data : null;
}
/** For the integration row's callback dispatch: ordinary and admin states never carry this prefix. */
export const isContinuityLinkState = (state: string) => parseContinuityLinkState(state) !== null;
export const linkResetTokenDigest = (token: string) => digest(resetTokenSchema.parse(token));

export function googleLinkAuthorizationUrl(client: LinkGoogleClient, input: { readonly redirectUri: string; readonly challenge: string; readonly email: string }): string {
  return client.getAuthorizationUrl({ provider: "GoogleOAuth", redirectUri: input.redirectUri, state: continuityLinkState(input.challenge), loginHint: continuityEmailSchema.parse(input.email) });
}

const errorShape = z.object({ name: z.string().optional().catch(undefined), status: z.number().optional().catch(undefined) });
const GOOGLE_REFUSALS = new Set(["AuthenticationException", "OauthException", "BadRequestException", "UnauthorizedException", "NotFoundException", "UnprocessableEntityException"]);
type ProviderError = Parameters<typeof classifyWorkosPasswordError>[0];
function googleFailure(error: ProviderError): LinkProofError {
  const shape = errorShape.safeParse(error);
  const name = shape.success ? shape.data.name : undefined, status = shape.success ? shape.data.status : undefined;
  if (name === "RateLimitExceededException" || status === 429) {
    const classified = classifyWorkosPasswordError(error, "sign_in");
    return new LinkProofError("rate_limited", classified.kind === "rate_limited" ? classified.retryAfterSeconds : 60);
  }
  // The SDK reports its own timeout as a 408 OauthException.
  if (status === 408 || (status !== undefined && status >= 500)) return new LinkProofError("provider_unavailable");
  return new LinkProofError(name !== undefined && GOOGLE_REFUSALS.has(name) ? "proof_invalid" : "provider_unavailable");
}

/** Exchanges only this code. Requires exact GoogleOAuth, a verified email and no impersonation. */
export async function exchangeGoogleLinkCode(client: LinkGoogleClient, input: { readonly clientId: string; readonly code: string }): Promise<GoogleLinkFacts> {
  if (input.code.length === 0 || input.code.length > 2048) throw new LinkProofError("proof_invalid");
  let authentication: LinkGoogleAuthentication;
  try {
    authentication = await client.authenticateWithCode({ clientId: input.clientId, code: input.code });
  } catch (error) {
    throw googleFailure(error);
  }
  const facts = googleFactsSchema.safeParse({ user: authentication.user, authenticationMethod: authentication.authenticationMethod, impersonator: authentication.impersonator });
  if (!facts.success) throw new LinkProofError("proof_invalid");
  return { workosUserId: facts.data.user.id, email: facts.data.user.email, emailVerified: true, impersonated: false };
}

function passwordFailure(error: ProviderError, operation: "sign_up" | "forgot" | "reset"): LinkProofError {
  const classified = classifyWorkosPasswordError(error, operation);
  if (classified.kind === "rate_limited") return new LinkProofError("rate_limited", classified.retryAfterSeconds);
  if (classified.kind === "expired") return new LinkProofError("proof_expired");
  if (classified.kind === "weak_password") return new LinkProofError("proof_invalid");
  return new LinkProofError("provider_unavailable");
}

/** Existing email-only semantics: create a password-less WorkOS user if none exists, then a reset for that address. */
export async function requestPasswordLinkReset(client: LinkPasswordClient, email: string): Promise<{ readonly workosUserId: string; readonly resetToken: string }> {
  const target = continuityEmailSchema.parse(email);
  try {
    const found = await client.listUsers({ email: target, limit: 1 });
    if (!found.data.some(candidate => continuityEmailSchema.safeParse(candidate.email).data === target)) {
      try {
        await client.createUser({ email: target });
      } catch (error) {
        if (classifyWorkosPasswordError(error, "sign_up").kind !== "email_taken") throw error;
      }
    }
    const reset = resetSchema.safeParse(await client.createPasswordReset({ email: target }));
    if (!reset.success || reset.data.email !== target) throw new LinkProofError("provider_unavailable");
    return { workosUserId: reset.data.userId, resetToken: reset.data.passwordResetToken };
  } catch (error) {
    if (error instanceof LinkProofError) throw error;
    throw passwordFailure(error, "forgot");
  }
}

/** The owner's explicit submission spends the reset token exactly once; the caller never retries it blindly. */
export async function setPasswordForLink(client: LinkPasswordClient, input: { readonly resetToken: string; readonly password: string }): Promise<PasswordLinkFacts> {
  let user: LinkPasswordUser;
  try {
    ({ user } = await client.resetPassword({ token: resetTokenSchema.parse(input.resetToken), newPassword: input.password }));
  } catch (error) {
    throw passwordFailure(error, "reset");
  }
  const parsed = passwordUserSchema.safeParse(user);
  if (!parsed.success) throw new LinkProofError("proof_invalid");
  return { workosUserId: parsed.data.id, email: parsed.data.email, emailVerified: parsed.data.emailVerified };
}

/** The existing /reset-password page, with the token in a discriminated fragment (never a query, never logged). */
export function personalLinkResetUrl(origin: string, input: { readonly intentId: string; readonly resetToken: string }): string {
  const url = new URL("/reset-password", origin);
  url.hash = new URLSearchParams({ purpose: CONTINUITY_LINK_FRAGMENT_PURPOSE, intent: continuityIntentIdSchema.parse(input.intentId), token: resetTokenSchema.parse(input.resetToken) }).toString();
  return url.toString();
}

export function personalLinkEmail(link: string): { readonly subject: string; readonly text: string } {
  return {
    subject: "Add this email as a sign-in to your skipwait.me account",
    text: [
      `Use this link to set a password and add this email as a sign-in to your skipwait.me account. It works once: ${link}`,
      "Open it in the same browser where you asked, while you are still signed in there.",
      "If you did not ask for this, ignore this email; nothing changes.",
    ].join("\n\n"),
  };
}

// Compile-time provider capability evidence: the pinned SDK's userManagement satisfies both structural clients.
type SdkSuppliesLinkProof = WorkOS["userManagement"] extends LinkGoogleClient & LinkPasswordClient ? true : false;
export const WORKOS_SDK_SUPPLIES_LINK_PROOF: SdkSuppliesLinkProof = true;
