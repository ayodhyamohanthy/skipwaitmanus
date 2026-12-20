// GROUP-candidate-ui (D-413 §6.10, D-475): the candidate's private Group Plan API calls.
// Every read is same-origin with the session cookie; the claim token stays in memory/sessionStorage and
// never enters a sign-in return path, analytics event or rendered link.
import { readApiJson } from "@/lib/apiResponse";
import type { AcceptedAskCost } from "@shared/acceptedAskCost";
import type { Delegation, GroupPlanCandidateProposal } from "@shared/groupPlan";

export const CLAIM_TOKEN_STORAGE_KEY = "skipwait-group-claim-token";
export const CLAIM_RETURN_PATH = "/groups/claim";
export const PERMISSIONS_PATH = "/groups/permissions";
export const GROUP_CONSENT_VERSION = "group-consent-v1";

export type ClaimResolve = { allocationId: number; returnPath: string; signInRequired: boolean };
export type ClaimConfirm = { ok: true; allocationId: number; alreadyClaimed: boolean };
export type CandidateProposalQuote = {
  acceptedCost: AcceptedAskCost;
  coverageStatus: "covered" | "waiting_for_company_coverage";
  quoteFingerprint: string;
};
export type CandidateProposalView = {
  role: "candidate";
  proposal: GroupPlanCandidateProposal;
  expired: boolean;
  sendable: boolean;
  quote: CandidateProposalQuote | null;
};
export type DelegationView = { delegation: Delegation; status: "active" | "revoked" | "expired" };
export type OwnResume = { id: number; fileName: string };

export class CandidateApiError extends Error {
  constructor(message: string, readonly status: number, readonly code?: string) {
    super(message);
    this.name = "CandidateApiError";
  }
}

async function request<T>(path: string, init: RequestInit | undefined, fallback: string): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, { credentials: "include", ...init });
  } catch {
    throw new CandidateApiError("We could not reach SkipWait. Check your connection and try again.", 0);
  }
  const payload = await readApiJson<Record<string, unknown>>(response, fallback);
  if (!response.ok) {
    const error = typeof payload.error === "string" && payload.error.trim() ? payload.error : fallback;
    const code = typeof payload.code === "string" ? payload.code : undefined;
    throw new CandidateApiError(error, response.status, code);
  }
  return payload as T;
}

const jsonPost = (body: unknown): RequestInit => ({
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
});

export function rememberClaimToken(token: string): void {
  try { sessionStorage.setItem(CLAIM_TOKEN_STORAGE_KEY, token); } catch { /* private mode: the route param still carries it */ }
}

export function readClaimToken(): string {
  try { return sessionStorage.getItem(CLAIM_TOKEN_STORAGE_KEY) ?? ""; } catch { return ""; }
}

export function forgetClaimToken(): void {
  try { sessionStorage.removeItem(CLAIM_TOKEN_STORAGE_KEY); } catch { /* nothing to clear */ }
}

/** The sign-in return path is always token-free; the token stays in this browser's sessionStorage. */
export function claimSignInHref(): string {
  return `/sign-in?returnTo=${encodeURIComponent(CLAIM_RETURN_PATH)}`;
}

export async function resolveClaim(token: string, signal?: AbortSignal): Promise<ClaimResolve> {
  return request<ClaimResolve>(`/api/group/claim/${encodeURIComponent(token)}`, { signal }, "This invitation could not be found");
}

export async function confirmClaim(token: string): Promise<ClaimConfirm> {
  return request<ClaimConfirm>(`/api/group/claim/${encodeURIComponent(token)}`, jsonPost({}), "We could not claim this seat");
}

export async function fetchCandidateProposals(signal?: AbortSignal): Promise<GroupPlanCandidateProposal[]> {
  const payload = await request<{ proposals?: GroupPlanCandidateProposal[] }>("/api/group-plans/proposals", { signal }, "We could not load your proposals");
  return Array.isArray(payload.proposals) ? payload.proposals : [];
}

export async function fetchCandidateProposal(approvalId: string, signal?: AbortSignal): Promise<CandidateProposalView> {
  const payload = await request<CandidateProposalView>(`/api/group-plans/proposals/${encodeURIComponent(approvalId)}`, { signal }, "We could not load this proposal");
  if (payload.role !== "candidate") throw new CandidateApiError("This proposal could not be found.", 404);
  return payload;
}

export async function decideCandidateProposal(approvalId: string, body: Record<string, unknown>): Promise<{ ok: true; state: string; requestId?: number }> {
  return request<{ ok: true; state: string; requestId?: number }>(`/api/group-plans/proposals/${encodeURIComponent(approvalId)}/decision`, jsonPost(body), "We could not record your decision");
}

export async function consentToDelegation(input: { allocationId: string; expiresAt: string }): Promise<{ ok: true; delegation: Delegation; status: string }> {
  return request<{ ok: true; delegation: Delegation; status: string }>("/api/group-plans/delegations", jsonPost({
    allocationId: input.allocationId, scope: "draft_and_propose", consentVersion: GROUP_CONSENT_VERSION, expiresAt: input.expiresAt,
  }), "We could not grant that permission");
}

export async function fetchDelegation(delegationId: string, signal?: AbortSignal): Promise<DelegationView> {
  return request<DelegationView>(`/api/group-plans/delegations/${encodeURIComponent(delegationId)}`, { signal }, "We could not load that permission");
}

export async function revokeDelegation(delegationId: string): Promise<{ ok: true; delegation: Delegation; status: string }> {
  return request<{ ok: true; delegation: Delegation; status: string }>(`/api/group-plans/delegations/${encodeURIComponent(delegationId)}/revoke`, jsonPost({}), "We could not revoke that permission");
}

export async function fetchOwnResumes(signal?: AbortSignal): Promise<OwnResume[]> {
  const payload = await request<{ resumes?: OwnResume[] }>("/api/seeker/agents/resumes", { signal }, "We could not load your documents");
  return Array.isArray(payload.resumes) ? payload.resumes.filter(item => typeof item?.id === "number" && typeof item?.fileName === "string") : [];
}

export function formatCost(cost: AcceptedAskCost): string {
  if (cost.units === 0) return "Free — uses no referral request";
  const source = cost.source[0];
  if (!source) return "1 referral request";
  if (source.bucket === "purchased") return "1 purchased referral request";
  if (source.bucket === "free") return "1 referral request from this month’s free allowance";
  if (source.bucket === "included") return "1 referral request included in your plan";
  return "1 referral request from your supply reward";
}

export function formatExpiry(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "soon";
  return date.toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}
