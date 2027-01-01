// The shared referrer REST boundary: auth header, the D-057 step-up signal, a plain-words refusal and a
// Zod parse at the edge. PERF-phone-budget-2500-next: split from referrerData.ts so the shell, inbox,
// queue and requests graphs (which only need the access verdict and the fetch helpers) do not pull the
// referrer-home schemas and derivations into every route graph. referrerData.ts re-exports these.
import { z } from "zod";
import { REFERRER_ACCESS_PATH, isVerifiedReferrer, referrerAccessResponseSchema, type ReferrerAccessResponse } from "@shared/referrerAccess";
import { REQUEST_INBOX_LINK_ENABLED, inboxDirectFlagSchema } from "@shared/requestInboxLink";
import { readApiJson } from "@/lib/apiResponse";
import { earlyOrRequest } from "@/lib/requestsPrefetch";
import { isWorkEmailCodeRequired, notifyWorkEmailCodeRequired } from "@/lib/referrerStepUpApi";

export type TokenSource = () => Promise<string | null | undefined>;

/** Verified work-email access (shared/referrerAccess.ts); companyName/companyInitials come from the server company directory. */
/** `codeRequired`: verified, but this session needs the in-session work-email step-up before referrer actions (D-057). */
/** `openReferralsAvailable`: the server says this referrer's company is admitted to Open to referrals (BUG-3154). */
/** `referrerSearchAvailable`: the server says this referrer can use candidate search (BUG-3347). */
/** `reverifyRequired`: the server says this verified referrer's work email is stale and needs re-verifying (D-31000). */
export type CompanyAccess = { verified: boolean; domain: string; companyName: string | null; companyInitials: string | null; codeRequired?: boolean; openReferralsAvailable?: boolean; referrerSearchAvailable?: boolean; reverifyRequired?: boolean };

function authHeaders(token: string | null | undefined): Record<string, string> {
  return token ? { Authorization: `Bearer ${token}` } : {};
}

/** A refused referrer call: the server's plain message plus its HTTP status and machine `code`, so a caller branches on the code, never on prose. */
export class ReferrerApiError extends Error {
  readonly status: number;
  readonly code: string | null;
  constructor(message: string, status: number, code: string | null) {
    super(message);
    this.name = "ReferrerApiError";
    this.status = status;
    this.code = code;
  }
}

function refusal(status: number, payload: Record<string, unknown>, fallback: string): ReferrerApiError {
  return new ReferrerApiError(typeof payload.error === "string" && payload.error ? payload.error : fallback, status, typeof payload.code === "string" && payload.code ? payload.code : null);
}

// REFER-access-net: a dropped connection must read as plain words, never the browser's raw "Failed to fetch" / "Load failed".
// Byte-identical to claimedReadFailureMessage (GoalReferrer.tsx, D-1345) so every surface uses the same sentences.
const OFFLINE_READ_MESSAGE = "You are currently offline. Check your connection and try again.";
const NETWORK_READ_MESSAGE = "Unable to reach the server. Please check your connection and try again.";

/** Translate a rejected read: an abort stays untouched, a dropped connection becomes the plain sentence, anything else passes through. */
function readFailureError(reason: unknown, fallback: string): Error {
  if (reason instanceof Error && reason.name === "AbortError") return reason;
  if (typeof navigator !== "undefined" && navigator.onLine === false) return new Error(OFFLINE_READ_MESSAGE);
  const network = reason instanceof Error && (reason.name === "TypeError" || /failed to fetch|networkerror|load failed/i.test(reason.message));
  if (network) return new Error(NETWORK_READ_MESSAGE);
  return reason instanceof Error ? reason : new Error(fallback);
}

/** The shared referrer read: auth header, the D-057 step-up signal, a plain-words refusal and a Zod parse at the edge. */
export async function getJson<T>(path: string, getToken: TokenSource, schema: z.ZodType<T>, fallback: string, early?: Promise<Response | null> | null, signal?: AbortSignal): Promise<T> {
  const token = await getToken();
  // A cookie-only session may take the early answer sw-prefetch.js started; a WorkOS token session asks itself.
  // A caller that owns the read (a query hook) passes its signal, so a screen the person has left stops waiting.
  let response: Response;
  try {
    response = await earlyOrRequest(token ? null : early ?? null, () => fetch(path, { credentials: "include", headers: authHeaders(token), signal }));
  } catch (reason) {
    throw readFailureError(reason, fallback);
  }
  const payload = await readApiJson<Record<string, unknown>>(response, fallback);
  // D-057: a referrer read refused for this session re-checks the verdict, so the page shows the step-up.
  if (isWorkEmailCodeRequired(response.status, payload)) notifyWorkEmailCodeRequired();
  if (!response.ok) throw refusal(response.status, payload, fallback);
  const parsed = schema.safeParse(payload);
  if (!parsed.success) throw new Error(fallback);
  return parsed.data;
}

/** The shared referrer write: the same step-up signal, refusal and edge parse as getJson. */
export async function sendJson<T>(path: string, method: "PUT" | "POST", body: unknown, getToken: TokenSource, schema: z.ZodType<T>, fallback: string): Promise<T> {
  const token = await getToken();
  const response = await fetch(path, { method, credentials: "include", headers: { "Content-Type": "application/json", ...authHeaders(token) }, body: JSON.stringify(body) });
  const payload = await readApiJson<Record<string, unknown>>(response, fallback);
  if (isWorkEmailCodeRequired(response.status, payload)) notifyWorkEmailCodeRequired();
  if (!response.ok) throw refusal(response.status, payload, fallback);
  const parsed = schema.safeParse(payload);
  if (!parsed.success) throw new Error(fallback);
  return parsed.data;
}

/** The server's verified-referrer verdict, judged by the one shared predicate. A failed or malformed check throws; it never reads as "not verified". */
export async function fetchCompanyAccess(getToken: TokenSource, options?: { openReferrals?: boolean; referrerSearch?: boolean; early?: Promise<Response | null> | null; signal?: AbortSignal }): Promise<CompanyAccess> {
  const params = new URLSearchParams();
  if (options?.openReferrals) params.set("openReferrals", "1");
  if (options?.referrerSearch) params.set("referrerSearch", "1");
  const query = params.toString();
  const path = query ? `${REFERRER_ACCESS_PATH}?${query}` : REFERRER_ACCESS_PATH;
  return toCompanyAccess(await getJson(path, getToken, referrerAccessResponseSchema, "We could not check your work-email verification.", options?.early, options?.signal));
}

/** The server's access answer as every referrer surface reads it (also the inbox's early verdict, BUG-2178). */
export function toCompanyAccess(access: ReferrerAccessResponse): CompanyAccess {
  return {
    verified: isVerifiedReferrer(access), domain: access.workEmailDomain ?? "", companyName: access.companyName, companyInitials: access.companyInitials,
    ...(access.codeRequired ? { codeRequired: true } : {}),
    ...(access.openReferralsAvailable === undefined ? {} : { openReferralsAvailable: access.openReferralsAvailable }),
    ...(access.referrerSearchAvailable === undefined ? {} : { referrerSearchAvailable: access.referrerSearchAvailable }),
    ...(access.reverifyRequired === undefined ? {} : { reverifyRequired: access.reverifyRequired }),
  };
}

export const HOME_PREFETCH_HINT_KEY = "sw-home-prefetch-ok";
export function setPrefetchHint(on: boolean) { try { if (on) localStorage.setItem(HOME_PREFETCH_HINT_KEY, "1"); else localStorage.removeItem(HOME_PREFETCH_HINT_KEY); } catch { /* storage unavailable */ } }

/**
 * D-089 §4.7: true only while REQUEST_INBOX_LINK_ENABLED is on and the server flagged the row as sent
 * to this referrer alone. A missing or malformed flag reads as not direct, never a guess (D-398 (2)).
 */
export function isAskedYouDirectly(row: { askedYouDirectly?: unknown }): boolean {
  return REQUEST_INBOX_LINK_ENABLED && inboxDirectFlagSchema.shape.askedYouDirectly.safeParse(row.askedYouDirectly).data === true;
}
