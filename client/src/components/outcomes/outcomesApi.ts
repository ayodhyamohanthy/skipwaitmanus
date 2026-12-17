// OUTCOME-ui (D-426): the strict client boundary for private outcome reports and
// public company outcome counts. Every response is parsed with the shared
// contract schemas; failures keep closed codes and never invent data.
import {
  companyOutcomesSchema, referralOutcomeErrorSchema, referralOutcomeStateSchema,
  referralOutcomeWriteResultSchema, type CompanyOutcomes, type ReferralOutcomeError,
  type ReferralOutcomeState, type ReferralOutcomeWrite, type ReferralOutcomeWriteResult,
} from "@shared/referralOutcomes";

type TokenSource = () => Promise<string | null | undefined>;
export type OutcomeFailureCode = ReferralOutcomeError["error"] | "offline" | "invalid_response";
export type OutcomeFailure = { ok: false; code: OutcomeFailureCode; retryAfterSeconds?: number; revision?: number };
export type OutcomeReadResult = { ok: true; state: ReferralOutcomeState } | OutcomeFailure;
export type OutcomeWriteApiResult = { ok: true; result: ReferralOutcomeWriteResult } | OutcomeFailure;

export function outcomePath(requestId: number): string {
  return `/api/company-referrals/${requestId}/outcomes`;
}
export function companyOutcomePath(slug: string): string {
  return `/api/companies/${encodeURIComponent(slug)}/outcomes`;
}

async function request(url: string, init: RequestInit, getToken?: TokenSource): Promise<{ response: Response | null; payload: Record<string, unknown> | null }> {
  let token: string | null | undefined;
  try { token = getToken ? await getToken() : undefined; } catch { token = undefined; }
  let response: Response;
  try {
    response = await fetch(url, {
      credentials: "include",
      ...init,
      headers: { ...(init.headers ?? {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    });
  } catch {
    return { response: null, payload: null };
  }
  let payload: Record<string, unknown> | null = null;
  try {
    const value: unknown = await response.json();
    if (value && typeof value === "object" && !Array.isArray(value)) payload = value as Record<string, unknown>;
  } catch {
    payload = null;
  }
  return { response, payload };
}

function retryAfterOf(response: Response): number | undefined {
  const header = Number(response.headers?.get?.("retry-after"));
  return Number.isFinite(header) && header > 0 ? header : undefined;
}

function failureOf(response: Response | null, payload: Record<string, unknown> | null): OutcomeFailure {
  if (!response) return { ok: false, code: "offline" };
  const retryAfterSeconds = retryAfterOf(response);
  const parsed = payload ? referralOutcomeErrorSchema.safeParse(payload) : null;
  if (parsed?.success) {
    const error = parsed.data;
    if (error.error === "revision_conflict") {
      return { ok: false, code: "revision_conflict", revision: error.revision, ...(retryAfterSeconds ? { retryAfterSeconds } : {}) };
    }
    return { ok: false, code: error.error, ...(retryAfterSeconds ? { retryAfterSeconds } : {}) };
  }
  if (response.status === 401) return { ok: false, code: "sign_in_required" };
  if (response.status === 403) return { ok: false, code: "work_email_code_required" };
  if (response.status === 404) return { ok: false, code: "not_available" };
  if (response.status === 429) return { ok: false, code: "rate_limited", ...(retryAfterSeconds ? { retryAfterSeconds } : {}) };
  return { ok: false, code: "temporarily_unavailable", ...(retryAfterSeconds ? { retryAfterSeconds } : {}) };
}

export async function readRequestOutcomes(requestId: number, getToken: TokenSource): Promise<OutcomeReadResult> {
  const { response, payload } = await request(outcomePath(requestId), { method: "GET" }, getToken);
  if (!response || !response.ok) return failureOf(response, payload);
  const parsed = payload ? referralOutcomeStateSchema.safeParse(payload) : null;
  return parsed?.success ? { ok: true, state: parsed.data } : { ok: false, code: "invalid_response" };
}

export async function writeRequestOutcome(requestId: number, input: ReferralOutcomeWrite, getToken: TokenSource): Promise<OutcomeWriteApiResult> {
  const { response, payload } = await request(outcomePath(requestId), {
    method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input),
  }, getToken);
  if (!response || !response.ok) return failureOf(response, payload);
  const parsed = payload ? referralOutcomeWriteResultSchema.safeParse(payload) : null;
  return parsed?.success ? { ok: true, result: parsed.data } : { ok: false, code: "invalid_response" };
}

/** Public aggregate counts: absent on every refusal, threshold or failure; the page stays usable. */
export async function readCompanyOutcomes(slug: string): Promise<CompanyOutcomes | null> {
  if (!slug) return null;
  try {
    const response = await fetch(companyOutcomePath(slug), { credentials: "same-origin", cache: "no-store" });
    if (!response.ok) return null;
    const parsed = companyOutcomesSchema.safeParse(await response.json());
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}
