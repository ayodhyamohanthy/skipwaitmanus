// FEEDBACK-api (D-472, §6.1): derive the feedback actor from the already-authenticated
// server identity plus the feedback session's per-request digest. Never from body fields.
import type { Request } from "express";
import { agentFeedbackActorDigest, feedbackActorDigest, type FeedbackSessionOptions } from "./feedbackSession";
import type { FeedbackActor } from "./feedbackStoreTypes";

export interface ResolvedIdentityLike {
  readonly account: { readonly id: number; readonly canonicalPersonId?: number | null; readonly role?: "user" | "admin" };
  readonly primaryEmail?: { readonly emailAddress?: string | null; readonly verification?: { readonly status?: string } } | null;
  readonly emailAddresses?: ReadonlyArray<{ readonly emailAddress?: string | null; readonly verification?: { readonly status?: string } }>;
}

function verifiedEmailOf(identity: ResolvedIdentityLike): string | null {
  const primary = identity.primaryEmail;
  if (primary?.verification?.status === "verified" && primary.emailAddress?.trim()) return primary.emailAddress.trim();
  const email = primary?.emailAddress?.trim() || identity.emailAddresses?.find(entry => entry.emailAddress?.trim())?.emailAddress?.trim();
  // Only a verified address may be persisted as a verified account contact; otherwise none is kept.
  const entry = identity.emailAddresses?.find(candidate => candidate.emailAddress?.trim() === email);
  return entry?.verification?.status === "verified" && email ? email : null;
}

/** The route supplies verified session identity; the digest binds the request to the acknowledged browser nonce. */
export function feedbackActorFor(
  req: Request,
  clientRequestId: string,
  identity: ResolvedIdentityLike | undefined,
  options: FeedbackSessionOptions = {},
): FeedbackActor {
  const actorDigest = feedbackActorDigest(req, clientRequestId, options);
  if (!identity) return { actorDigest, account: null };
  return {
    actorDigest,
    account: {
      userId: identity.account.id,
      canonicalPersonId: identity.account.canonicalPersonId ?? null,
      verifiedEmail: verifiedEmailOf(identity),
    },
  };
}

/** The grant owner's own account row, read by the agent route from the server; never from the body. */
export type AgentFeedbackAccount = {
  readonly userId: number;
  readonly canonicalPersonId: number | null;
  readonly verifiedEmail: string | null;
};

/**
 * D-443 (2), D-981 (AGENT-ACT-feedback): the agent route supplies the grant id, the request id
 * and the grant owner's own account row; the digest binds the request to the grant and the
 * account is carried as supplied. Never reads identity from the body.
 */
export function agentFeedbackActor(
  grantId: number,
  clientRequestId: string,
  account: AgentFeedbackAccount | null,
  options: FeedbackSessionOptions = {},
): FeedbackActor {
  return { actorDigest: agentFeedbackActorDigest(grantId, clientRequestId, options), account };
}

/** Admin feedback surfaces require the administrator role on the resolved session identity. */
export function isFeedbackAdmin(identity: ResolvedIdentityLike | undefined): boolean {
  return identity?.account?.role === "admin";
}
