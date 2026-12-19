import type { z } from "zod";
import {
  requestShareCreateInputSchema, requestShareCreateResponseSchema, requestShareErrorSchema,
  requestShareOwnerMetadataSchema, requestSharePreviewSchema, requestSharePublicSchema,
  requestShareResolveResponseSchema, requestShareRevokeResponseSchema, requestShareTokenSchema,
  type RequestShareCreateInput, type RequestShareCreateResponse, type RequestShareOwnerMetadata,
  type RequestSharePreview, type RequestSharePublic, type RequestShareResolveResponse,
} from "@shared/requestSharing";

/** Closed refusal codes from `server/requestShareRoutes.ts`, plus client-side transport codes. */
export class RequestShareApiError extends Error {
  constructor(readonly status: number, readonly code: string, readonly nextSlotAt?: string) {
    super(code);
    this.name = "RequestShareApiError";
  }
}

type TokenSource = () => Promise<string | null | undefined>;

async function request<T>(path: string, schema: z.ZodType<T>, getToken: TokenSource | undefined, init: { method?: "GET" | "POST"; body?: unknown } = {}): Promise<T> {
  let token: string | null | undefined;
  try { token = getToken ? await getToken() : undefined; } catch { token = undefined; }
  const headers: Record<string, string> = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (init.method === "POST") headers["Content-Type"] = "application/json";
  let response: Response;
  try {
    response = await fetch(path, {
      method: init.method ?? "GET",
      credentials: "include",
      headers,
      ...(init.method === "POST" ? { body: JSON.stringify(init.body ?? {}) } : {}),
    });
  } catch {
    throw new RequestShareApiError(0, "offline");
  }
  let payload: unknown = null;
  try { payload = await response.json(); } catch { payload = null; }
  if (!response.ok) {
    const parsed = requestShareErrorSchema.safeParse(payload);
    if (parsed.success && "error" in parsed.data) {
      throw new RequestShareApiError(response.status, parsed.data.error, "nextSlotAt" in parsed.data ? parsed.data.nextSlotAt : undefined);
    }
    const fallback = response.status === 401 ? "sign_in_required"
      : response.status === 403 ? "work_email_code_required"
        : response.status === 404 ? "not_available"
          : response.status === 429 ? "rate_limited" : "temporarily_unavailable";
    throw new RequestShareApiError(response.status, fallback);
  }
  const parsed = schema.safeParse(payload);
  if (!parsed.success) throw new RequestShareApiError(500, "temporarily_unavailable");
  return parsed.data;
}

function tokenValue(token: string): string {
  const parsed = requestShareTokenSchema.safeParse(token);
  if (!parsed.success) throw new RequestShareApiError(404, "not_available");
  return encodeURIComponent(parsed.data);
}

export function fetchRequestSharePreview(requestId: number, getToken: TokenSource): Promise<RequestSharePreview> {
  return request(`/api/company-referrals/${requestId}/share-link/preview`, requestSharePreviewSchema, getToken);
}

export function fetchRequestShareMetadata(requestId: number, getToken: TokenSource): Promise<RequestShareOwnerMetadata> {
  return request(`/api/company-referrals/${requestId}/share-link`, requestShareOwnerMetadataSchema, getToken);
}

export function createRequestShareLink(requestId: number, input: RequestShareCreateInput, getToken: TokenSource): Promise<RequestShareCreateResponse> {
  const body = requestShareCreateInputSchema.parse(input);
  return request(`/api/company-referrals/${requestId}/share-link`, requestShareCreateResponseSchema, getToken, { method: "POST", body });
}

export function revokeRequestShareLink(requestId: number, getToken: TokenSource): Promise<{ revoked: boolean }> {
  return request(`/api/company-referrals/${requestId}/share-link/revoke`, requestShareRevokeResponseSchema, getToken, { method: "POST", body: {} });
}

export function fetchRequestShareLanding(token: string, getToken?: TokenSource): Promise<RequestSharePublic> {
  let encoded: string;
  try { encoded = tokenValue(token); } catch (error) { return Promise.reject(error); }
  return request(`/api/request-shares/${encoded}`, requestSharePublicSchema, getToken);
}

export function resolveRequestShare(token: string, getToken: TokenSource): Promise<RequestShareResolveResponse> {
  let encoded: string;
  try { encoded = tokenValue(token); } catch (error) { return Promise.reject(error); }
  return request(`/api/request-shares/${encoded}/resolve`, requestShareResolveResponseSchema, getToken, { method: "POST", body: {} });
}
