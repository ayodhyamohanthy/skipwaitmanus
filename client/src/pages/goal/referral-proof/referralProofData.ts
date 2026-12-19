// REFERRAL-proof-link UI data layer (D-556, D-558, D-569): strict REST calls parsed through
// the shared closed contracts. No extra fields, no raw token storage, no client-side timer.
import {
  REFERRAL_PROOF_LIST_PATH, REFERRAL_PROOF_PUBLIC_PREFIX, referralProofConsentResponseSchema,
  referralProofCreateResponseSchema, referralProofErrorSchema, referralProofListResponseSchema,
  referralProofPublicSchema, referralProofRevokeResponseSchema, referralProofTokenSchema,
  type ReferralProofConsentResponse, type ReferralProofCreateResponse, type ReferralProofListResponse,
  type ReferralProofPublic, type ReferralProofRevokeResponse,
} from "@shared/referralProof";

export const REFERRAL_PROOF_SIGN_IN_ERROR = "Sign in to see the referral proofs you can share.";
export const REFERRAL_PROOF_LOAD_ERROR = "We could not load your referral proofs. Try again.";
export const REFERRAL_PROOF_ACTION_ERROR = "That did not work. Check your connection and try again.";
export const REFERRAL_PROOF_UNAVAILABLE = "This proof link is not available.";
export const REFERRAL_PROOF_UNAVAILABLE_BODY = "It may have been revoked, expired or never existed.";

function messageFor(error: unknown): string {
  if (!(error instanceof ReferralProofRequestError)) return REFERRAL_PROOF_ACTION_ERROR;
  switch (error.code) {
    case "rate_limited": return "Too many attempts. Wait a minute and try again.";
    case "link_active": return "A proof link is already open for this referral.";
    case "link_inactive": return "This proof link is no longer active.";
    case "not_available": return "This referral is no longer available for a proof link.";
    case "sign_in_required": return REFERRAL_PROOF_SIGN_IN_ERROR;
    case "invalid_input": return REFERRAL_PROOF_ACTION_ERROR;
    default: return REFERRAL_PROOF_ACTION_ERROR;
  }
}

export class ReferralProofRequestError extends Error {
  override name = "ReferralProofRequestError";
  constructor(readonly code: string) {
    super(code);
  }
}

async function readError(response: Response): Promise<ReferralProofRequestError> {
  const body: unknown = await response.json().catch(() => null);
  const parsed = referralProofErrorSchema.safeParse(body);
  return new ReferralProofRequestError(parsed.success ? parsed.data.error : "temporarily_unavailable");
}

export function referralProofErrorMessage(error: unknown): string {
  return messageFor(error);
}

/** GET /api/referral-proof — the signed-in person's accepted/referred requests and their link states. */
export async function fetchReferralProofs(): Promise<ReferralProofListResponse> {
  const response = await fetch(REFERRAL_PROOF_LIST_PATH, { credentials: "include", headers: { Accept: "application/json" } });
  if (response.status === 401) throw new ReferralProofRequestError("sign_in_required");
  if (!response.ok) throw await readError(response);
  const body: unknown = await response.json().catch(() => null);
  const parsed = referralProofListResponseSchema.safeParse(body);
  if (!parsed.success) throw new ReferralProofRequestError("temporarily_unavailable");
  return parsed.data;
}

export async function createReferralProof(requestId: number, operationId: string): Promise<ReferralProofCreateResponse> {
  const response = await fetch(REFERRAL_PROOF_LIST_PATH, {
    method: "POST", credentials: "include", headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({ requestId, operationId }),
  });
  if (!response.ok) throw await readError(response);
  const body: unknown = await response.json().catch(() => null);
  const parsed = referralProofCreateResponseSchema.safeParse(body);
  if (!parsed.success) throw new ReferralProofRequestError("temporarily_unavailable");
  return parsed.data;
}

export async function consentReferralProof(linkId: number): Promise<ReferralProofConsentResponse> {
  const response = await fetch(`${REFERRAL_PROOF_LIST_PATH}/${linkId}/consent`, {
    method: "POST", credentials: "include", headers: { "Content-Type": "application/json", Accept: "application/json" }, body: "{}",
  });
  if (!response.ok) throw await readError(response);
  const body: unknown = await response.json().catch(() => null);
  const parsed = referralProofConsentResponseSchema.safeParse(body);
  if (!parsed.success) throw new ReferralProofRequestError("temporarily_unavailable");
  return parsed.data;
}

export async function revokeReferralProof(linkId: number): Promise<ReferralProofRevokeResponse> {
  const response = await fetch(`${REFERRAL_PROOF_LIST_PATH}/${linkId}/revoke`, {
    method: "POST", credentials: "include", headers: { "Content-Type": "application/json", Accept: "application/json" }, body: "{}",
  });
  if (!response.ok) throw await readError(response);
  const body: unknown = await response.json().catch(() => null);
  const parsed = referralProofRevokeResponseSchema.safeParse(body);
  if (!parsed.success) throw new ReferralProofRequestError("temporarily_unavailable");
  return parsed.data;
}

/** GET /api/referral-proofs/:token — null for an unknown, revoked, expired or unverifiable link. */
export async function fetchPublicReferralProof(token: string): Promise<ReferralProofPublic | null> {
  const parsedToken = referralProofTokenSchema.safeParse(token);
  if (!parsedToken.success) return null;
  const response = await fetch(`${REFERRAL_PROOF_PUBLIC_PREFIX}/${encodeURIComponent(parsedToken.data)}`, {
    credentials: "omit", headers: { Accept: "application/json" }, referrerPolicy: "no-referrer",
  });
  if (response.status === 404) return null;
  if (!response.ok) throw await readError(response);
  const body: unknown = await response.json().catch(() => null);
  const parsed = referralProofPublicSchema.safeParse(body);
  if (!parsed.success) throw new ReferralProofRequestError("temporarily_unavailable");
  return parsed.data;
}

export function referralProofDateLabel(value: string): string {
  const date = new Date(value);
  return Number.isFinite(date.getTime())
    ? date.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" })
    : value;
}

export function newProofOperationId(): string {
  const cryptoApi = typeof globalThis.crypto !== "undefined" ? globalThis.crypto : undefined;
  if (cryptoApi && typeof cryptoApi.randomUUID === "function") return cryptoApi.randomUUID();
  throw new ReferralProofRequestError("temporarily_unavailable");
}
