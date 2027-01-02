// D-057-referrer-continuity.ui: the client edge for the private continuity route group
// (`/api/account/referrer-continuity`, shared/referrerContinuity.ts). Every response is parsed with the
// shared strict schemas, refusals map to plain words without exposing another account, and linking
// fragments are read/cleared once and kept only in memory. No response here grants a session.
import { z } from "zod";
import {
  REFERRER_CONTINUITY_PATHS, continuityIntentIdSchema, continuityOperationIdSchema,
  continuityOperationResponseSchema, continuityRefusalResponseSchema, continuityRefusalSchema,
  continuityStateSchema, personalLoginStartResponseSchema, referrerContinuityOperationPath,
  type ContinuityOperationResponse, type ContinuityRefusal, type ContinuityState,
  type EmploymentChangeConfirm, type EmploymentChangeStart, type EmploymentGap,
  type PersonalLoginStart, type PersonalLoginStartResponse, type PersonalPasswordConfirm,
} from "@shared/referrerContinuity";
import { resetTokenSchema } from "@shared/passwordAuth";
import { isCancelledRequest } from "@/lib/cancelledRequest";

export type ContinuityTokenSource = () => Promise<string | null | undefined>;
export type ContinuityFailureCode = ContinuityRefusal | "signed_out" | "network" | "invalid_response";

/** One closed failure type; the message is always safe to show and names no other email or account. */
export class ContinuityApiError extends Error {
  constructor(readonly code: ContinuityFailureCode, readonly retryAfterSeconds: number | null = null) {
    super(continuityFailureCopy(code, retryAfterSeconds));
    this.name = "ContinuityApiError";
  }
}

function retryWords(seconds: number | null): string {
  if (seconds === null) return "Wait a minute and try again.";
  const minutes = Math.max(1, Math.ceil(seconds / 60));
  return `Try again in ${minutes} ${minutes === 1 ? "minute" : "minutes"}.`;
}

export function continuityFailureCopy(code: ContinuityFailureCode, retryAfterSeconds: number | null = null): string {
  switch (code) {
    case "not_available": return "Changing your personal login isn't available right now.";
    case "signed_out": return "Sign in to continue, then try again.";
    case "reauth_required": return "For your security, sign in again, then try this once more.";
    case "session_mismatch": return "This only works in the browser where you started it. Start again from Settings.";
    case "proof_invalid": return "That link or code didn't match. Check it or start a new one.";
    case "proof_expired": return "This has expired. Start again to get a new one.";
    case "alias_conflict": return "We couldn't add that email to this account. Use a different personal email, or sign in to the account it belongs to.";
    case "identity_review_required": return "This account needs a quick review before we can change it. Contact support@skipwait.me.";
    case "stale_employment": return "Your work details changed since this page loaded. Check them and try again.";
    case "personal_login_required": return "Add a personal login first so your record stays with you.";
    case "active_referrals_require_policy": return "This change isn't available while active referrals need review. Nothing was changed.";
    case "rate_limited": return `Too many tries. ${retryWords(retryAfterSeconds)}`;
    case "provider_unavailable": return "SkipWait couldn't reach the service. Nothing was changed. Try again in a moment.";
    case "network": return "We couldn't reach SkipWait. Check your connection and try again.";
    case "invalid_response": return "Something didn't look right. Nothing was changed. Try again.";
  }
}

type RequestOptions = { method?: "GET" | "POST"; body?: unknown; signal?: AbortSignal };

async function send<S extends z.ZodType>(path: string, schema: S, getToken: ContinuityTokenSource, options: RequestOptions = {}): Promise<z.infer<S>> {
  const token = await getToken();
  const headers: Record<string, string> = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (options.body !== undefined) headers["Content-Type"] = "application/json";
  let response: Response;
  // The request's own start, so the teardown classifier can tell a request the unload killed from one that was made
  // after it - the second is a real failure and must still be reported.
  const requestStartedAt = Date.now();
  try {
    response = await fetch(path, {
      method: options.method ?? "GET", credentials: "include", cache: "no-store", headers,
      ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
      ...(options.signal ? { signal: options.signal } : {}),
    });
  } catch (error) {
    if (options.signal?.aborted) throw error;
    // TEARDOWN-not-network (2 Jan 2027): a fetch the browser cancels while a page is going away is not a network
    // failure. React Query's controller is not aborted when a tab closes or reloads, so the browser kills the request
    // and it arrives here as a TypeError - which this line used to turn into ContinuityApiError("network") before the
    // query client could classify it. That conversion is why SKIPWAIT-WEBAPP-68 exists: 372 events, none with a
    // navigation breadcrumb, four to six unrelated bootstrap reads failing inside 50 ms. Defer to the same classifier
    // the client uses: an abort, or a rejection inside the teardown window for a request that had already started, is
    // rethrown unchanged and never reported.
    if (isCancelledRequest(error, requestStartedAt)) throw error;
    throw new ContinuityApiError("network");
  }
  const payload: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const refusal = continuityRefusalResponseSchema.safeParse(payload);
    if (refusal.success) throw new ContinuityApiError(refusal.data.code, refusal.data.retryAfterSeconds);
    if (response.status === 401) throw new ContinuityApiError("signed_out");
    const header = Number(response.headers?.get?.("retry-after"));
    if (response.status === 429) throw new ContinuityApiError("rate_limited", Number.isFinite(header) && header > 0 ? header : null);
    throw new ContinuityApiError("invalid_response");
  }
  const parsed = schema.safeParse(payload);
  if (!parsed.success) throw new ContinuityApiError("invalid_response");
  return parsed.data;
}

export function fetchContinuityState(getToken: ContinuityTokenSource, signal?: AbortSignal): Promise<ContinuityState> {
  return send(REFERRER_CONTINUITY_PATHS.state, continuityStateSchema, getToken, { signal });
}

export function startPersonalPasswordLink(getToken: ContinuityTokenSource, input: PersonalLoginStart): Promise<PersonalLoginStartResponse> {
  return send(REFERRER_CONTINUITY_PATHS.personalPasswordStart, personalLoginStartResponseSchema, getToken, { method: "POST", body: input });
}

export function startPersonalGoogleLink(getToken: ContinuityTokenSource, input: PersonalLoginStart): Promise<PersonalLoginStartResponse> {
  return send(REFERRER_CONTINUITY_PATHS.personalGoogleStart, personalLoginStartResponseSchema, getToken, { method: "POST", body: input });
}

export function confirmPersonalPasswordLink(getToken: ContinuityTokenSource, input: PersonalPasswordConfirm): Promise<ContinuityOperationResponse> {
  return send(REFERRER_CONTINUITY_PATHS.personalPasswordConfirm, continuityOperationResponseSchema, getToken, { method: "POST", body: input });
}

export function attachPersonalLogin(getToken: ContinuityTokenSource, intentId: string): Promise<ContinuityOperationResponse> {
  return send(REFERRER_CONTINUITY_PATHS.personalConfirm, continuityOperationResponseSchema, getToken, { method: "POST", body: { intentId } });
}

export function startEmploymentChange(getToken: ContinuityTokenSource, input: EmploymentChangeStart): Promise<ContinuityOperationResponse> {
  return send(REFERRER_CONTINUITY_PATHS.employmentStart, continuityOperationResponseSchema, getToken, { method: "POST", body: input });
}

export function confirmEmploymentChange(getToken: ContinuityTokenSource, input: EmploymentChangeConfirm): Promise<ContinuityOperationResponse> {
  return send(REFERRER_CONTINUITY_PATHS.employmentConfirm, continuityOperationResponseSchema, getToken, { method: "POST", body: input });
}

export function enterEmploymentGap(getToken: ContinuityTokenSource, input: EmploymentGap): Promise<ContinuityOperationResponse> {
  return send(REFERRER_CONTINUITY_PATHS.gap, continuityOperationResponseSchema, getToken, { method: "POST", body: input });
}

export function cancelContinuityIntent(getToken: ContinuityTokenSource, intentId: string): Promise<ContinuityOperationResponse> {
  return send(REFERRER_CONTINUITY_PATHS.cancel, continuityOperationResponseSchema, getToken, { method: "POST", body: { intentId } });
}

export function recoverContinuityOperation(getToken: ContinuityTokenSource, operationId: string): Promise<ContinuityOperationResponse> {
  return send(referrerContinuityOperationPath(continuityOperationIdSchema.parse(operationId)), continuityOperationResponseSchema, getToken);
}

/** A fresh canonical UUID for one backend operation (server idempotency key). */
export function newContinuityOperationId(): string {
  return crypto.randomUUID().toLowerCase();
}

// ---- Linking fragments (read once, cleared before render/network/telemetry, kept in memory) ----

const operationStateSchema = z.enum(["pending", "proven", "committed", "cancelled", "expired"]);
export type ContinuityLinkFragment =
  | { kind: "google"; result: ContinuityOperationResponse["state"] | null; refused: ContinuityRefusal | null }
  | { kind: "password"; intentId: string; resetToken: string }
  | { kind: "invalid" };

/** Pure parser: any non-continuity hash is left alone; only `purpose=continuity-link` is ours. */
export function parseContinuityFragment(hash: string): ContinuityLinkFragment | null {
  const raw = hash.startsWith("#") ? hash.slice(1) : hash;
  if (!raw) return null;
  const params = new URLSearchParams(raw);
  if (params.get("purpose") !== "continuity-link") return null;
  if (params.has("intent") || params.has("token")) {
    const intent = continuityIntentIdSchema.safeParse(params.get("intent") ?? "");
    const token = resetTokenSchema.safeParse(params.get("token") ?? "");
    return intent.success && token.success ? { kind: "password", intentId: intent.data, resetToken: token.data } : { kind: "invalid" };
  }
  const refused = continuityRefusalSchema.safeParse(params.get("refused") ?? "");
  if (refused.success) return { kind: "google", result: null, refused: refused.data };
  const result = operationStateSchema.safeParse(params.get("result") ?? "");
  if (result.success) return { kind: "google", result: result.data, refused: null };
  return { kind: "invalid" };
}

/** Reads the fragment once and strips the whole hash (never history, storage, logs or links). */
export function takeContinuityFragment(): ContinuityLinkFragment | null {
  if (typeof window === "undefined") return null;
  const parsed = parseContinuityFragment(window.location.hash);
  if (!parsed) return null;
  try {
    window.history.replaceState(window.history.state, "", `${window.location.pathname}${window.location.search}`);
  } catch {
    // Even if replaceState is unavailable, the parsed value is never stored anywhere.
  }
  return parsed;
}

let settingsFragment: ContinuityLinkFragment | null | undefined;
/** The Settings page's single read of a linking return, kept in module memory only. */
export function captureSettingsContinuityFragment(): ContinuityLinkFragment | null {
  if (settingsFragment === undefined) settingsFragment = takeContinuityFragment();
  return settingsFragment;
}
export function resetSettingsContinuityFragmentForTests(): void {
  settingsFragment = undefined;
}

// ---- Pending Google link (sessionStorage, keyed by signed-in user; no fragment, token or email) ----

const PENDING_PREFIX = "skipwait:continuity-google:";
const pendingSchema = z.strictObject({
  operationId: continuityOperationIdSchema, intentId: continuityIntentIdSchema,
  expiresAt: z.string().max(64).refine(value => Number.isFinite(Date.parse(value)), "Use an exact timestamp"),
});
export type PendingContinuityGoogle = z.infer<typeof pendingSchema>;

function storage(): Storage | undefined {
  try { return typeof sessionStorage === "undefined" ? undefined : sessionStorage; } catch { return undefined; }
}

export function savePendingContinuityGoogle(userId: string, record: PendingContinuityGoogle): void {
  const store = storage();
  if (!store || !userId) return;
  try { store.setItem(`${PENDING_PREFIX}${userId}`, JSON.stringify(record)); } catch { /* recovery falls back to a new start */ }
}

export function readPendingContinuityGoogle(userId: string, now = Date.now()): PendingContinuityGoogle | null {
  const store = storage();
  if (!store || !userId) return null;
  try {
    const raw = store.getItem(`${PENDING_PREFIX}${userId}`);
    if (!raw) return null;
    const parsed = pendingSchema.safeParse(JSON.parse(raw));
    if (!parsed.success || Date.parse(parsed.data.expiresAt) <= now) return null;
    return parsed.data;
  } catch { return null; }
}

export function clearPendingContinuityGoogle(userId: string): void {
  const store = storage();
  if (!store || !userId) return;
  try { store.removeItem(`${PENDING_PREFIX}${userId}`); } catch { /* best effort */ }
}
