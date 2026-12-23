// RSEARCH-seeker-ui (D-460/D-475): strict client boundary for the seeker's opt-in
// visibility settings and interest inbox. Every payload is parsed with the shared
// contracts; a malformed answer is an error, never a fabricated state.
import { z } from "zod";
import { companySearchResponseSchema, companySlugSchema } from "@shared/companies";
import { bandedAskQuoteSchema } from "@shared/acceptedAskCost";
import {
  REFERRER_SEARCH_PRESENCE_PATH, referrerSearchAggregateSchema, referrerSearchInterestSchema, referrerSearchProfileSchema,
  type ReferrerSearchDecisionInput, type ReferrerSearchInterest, type ReferrerSearchProfile,
  type ReferrerSearchVisibilityInput,
} from "@shared/referrerSearch";
import { readApiJson } from "@/lib/apiResponse";

export type TokenSource = () => Promise<string | null | undefined>;

export const FIND_ME_LOAD_ERROR = "We could not load your find-me settings. Try again.";
export const FIND_ME_SAVE_ERROR = "We could not save your find-me settings. Nothing was changed on the server; try again.";
export const INTERESTS_LOAD_ERROR = "We could not load your interests. Try again.";
export const INTEREST_ACTION_ERROR = "We could not update this interest. Try again.";
export const QUOTE_LOAD_ERROR = "We could not load the cost. Try again.";
export const RESUMES_LOAD_ERROR = "We could not load your resumes. Try again.";
export const COMPANY_SEARCH_ERROR = "We could not search companies. Try again.";
export const AGGREGATE_LOAD_ERROR = "We could not load the candidate count.";
export const NETWORK_ERROR = "We couldn’t reach skipwait.me. Check your connection and try again.";
export const OFFLINE_ACTION = "You're offline. Reconnect to change this.";

export const REFERRER_SEARCH_VISIBILITY_PATH = "/api/referrer-search/visibility";
export const REFERRER_SEARCH_AGGREGATE_PATH = "/api/referrer-search/aggregate";
export const REFERRER_SEARCH_INTERESTS_PATH = "/api/referrer-search/interests/mine";
export const REFERRER_SEARCH_INTEREST_QUOTE_PATH = (interestRef: string) => `/api/referrer-search/interests/${encodeURIComponent(interestRef)}/quote`;
export const REFERRER_SEARCH_INTEREST_DECISION_PATH = (interestRef: string) => `/api/referrer-search/interests/${encodeURIComponent(interestRef)}/decision`;
export const OWN_RESUMES_PATH = "/api/seeker/agents/resumes";

export const referrerSearchVisibilityViewSchema = z.strictObject({
  consent: z.boolean(),
  policyVersion: z.string().nullable(),
  profile: referrerSearchProfileSchema.nullable(),
  /** PULL-standing-ask: the companies the person chose. Absent on a payload cached before the allowlist. */
  chosenCompanySlugs: z.array(companySlugSchema).default([]),
  excludedCompanySlugs: z.array(companySlugSchema),
  effectiveAt: z.string().nullable(),
});
export type ReferrerSearchVisibilityView = z.infer<typeof referrerSearchVisibilityViewSchema>;

export const referrerSearchVisibilityResponseSchema = z.strictObject({
  visibility: referrerSearchVisibilityViewSchema,
  policyVersion: z.string(),
});
export type ReferrerSearchVisibilityResponse = z.infer<typeof referrerSearchVisibilityResponseSchema>;

export const referrerSearchVisibilitySavedSchema = z.strictObject({
  consent: z.boolean(),
  effectiveAt: z.string(),
});
export type ReferrerSearchVisibilitySaved = z.infer<typeof referrerSearchVisibilitySavedSchema>;

export const referrerSearchInterestsResponseSchema = z.strictObject({
  interests: z.array(referrerSearchInterestSchema),
});
export type ReferrerSearchInterestsResponse = z.infer<typeof referrerSearchInterestsResponseSchema>;

export const referrerSearchQuoteResponseSchema = z.strictObject({
  quote: bandedAskQuoteSchema,
});
export type ReferrerSearchQuote = z.infer<typeof referrerSearchQuoteResponseSchema>["quote"];

export const referrerSearchDecisionResponseSchema = z.union([
  z.strictObject({ requestId: z.number().int().positive() }),
  z.strictObject({ declined: z.literal(true) }),
]);
export type ReferrerSearchDecisionResponse = z.infer<typeof referrerSearchDecisionResponseSchema>;

export const ownResumeListSchema = z.strictObject({
  resumes: z.array(z.strictObject({
    id: z.number().int().positive(),
    fileName: z.string().min(1),
    createdAt: z.string().optional(),
  })),
});
export type OwnResume = z.infer<typeof ownResumeListSchema>["resumes"][number];

export const referrerSearchCompanySearchSchema = companySearchResponseSchema.pick({ companies: true });
export type ReferrerSearchCompany = z.infer<typeof referrerSearchCompanySearchSchema>["companies"][number];

/** PULL-standing-ask: one honest fact per chosen company - does a verified employee exist there today. */
export const referrerSearchPresenceSchema = z.object({
  companies: z.array(z.object({ slug: z.string(), present: z.boolean() }).strict()).max(25),
}).strict();
export type ReferrerSearchPresence = z.infer<typeof referrerSearchPresenceSchema>["companies"];

export async function fetchReferrerSearchPresence(slugs: readonly string[], signal?: AbortSignal): Promise<ReferrerSearchPresence> {
  if (slugs.length === 0) return [];
  const response = await fetch(`${REFERRER_SEARCH_PRESENCE_PATH}?slugs=${encodeURIComponent(slugs.join(","))}`, { credentials: "include", signal });
  const payload: unknown = await response.json().catch(() => null);
  if (!response.ok) throw new ReferrerSearchApiError(null, COMPANY_SEARCH_ERROR);
  return parse(referrerSearchPresenceSchema, payload, COMPANY_SEARCH_ERROR).companies;
}

export class ReferrerSearchApiError extends Error {
  constructor(readonly code: string | null, message: string) {
    super(message);
    this.name = "ReferrerSearchApiError";
  }
}

export function newIdempotencyKey(): string {
  const cryptoRef = typeof globalThis === "undefined" ? undefined : globalThis.crypto;
  if (cryptoRef && typeof cryptoRef.randomUUID === "function") return cryptoRef.randomUUID();
  if (cryptoRef && typeof cryptoRef.getRandomValues === "function") {
    const bytes = cryptoRef.getRandomValues(new Uint8Array(16));
    bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40;
    bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
    const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("");
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  }
  throw new Error("A secure random generator is unavailable");
}

async function authHeaders(fetchToken: TokenSource, json: boolean): Promise<Record<string, string>> {
  const token = await fetchToken();
  return { ...(json ? { "Content-Type": "application/json" } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) };
}

async function send(path: string, init: RequestInit, fetchToken: TokenSource, fallback: string): Promise<Record<string, unknown>> {
  let response: Response;
  try {
    response = await fetch(path, {
      ...init,
      credentials: "include",
      headers: { ...(init.body ? { "Content-Type": "application/json" } : {}), ...(await authHeaders(fetchToken, false)), ...(init.headers ?? {}) },
      signal: init.signal ?? AbortSignal.timeout(30_000),
    });
  } catch {
    throw new ReferrerSearchApiError(null, NETWORK_ERROR);
  }
  let payload: Record<string, unknown>;
  try {
    payload = await readApiJson<Record<string, unknown>>(response, fallback);
  } catch {
    throw new ReferrerSearchApiError(null, fallback);
  }
  if (!response.ok) {
    throw new ReferrerSearchApiError(
      typeof payload.code === "string" ? payload.code : null,
      typeof payload.error === "string" && payload.error ? payload.error : fallback,
    );
  }
  return payload;
}

function parse<T>(schema: { safeParse(value: unknown): { success: true; data: T } | { success: false } }, payload: unknown, fallback: string): T {
  const parsed = schema.safeParse(payload);
  if (!parsed.success) throw new ReferrerSearchApiError(null, fallback);
  return parsed.data;
}

export async function fetchReferrerSearchVisibility(getToken: TokenSource): Promise<ReferrerSearchVisibilityResponse> {
  const payload = await send(REFERRER_SEARCH_VISIBILITY_PATH, { method: "GET" }, getToken, FIND_ME_LOAD_ERROR);
  return parse(referrerSearchVisibilityResponseSchema, payload, FIND_ME_LOAD_ERROR);
}

export async function saveReferrerSearchVisibility(input: ReferrerSearchVisibilityInput, getToken: TokenSource): Promise<ReferrerSearchVisibilitySaved> {
  const payload = await send(REFERRER_SEARCH_VISIBILITY_PATH, { method: "PUT", body: JSON.stringify(input) }, getToken, FIND_ME_SAVE_ERROR);
  return parse(referrerSearchVisibilitySavedSchema, payload, FIND_ME_SAVE_ERROR);
}

export type ReferrerSearchAggregate = z.infer<typeof referrerSearchAggregateSchema>;

export async function fetchReferrerSearchAggregate(getToken: TokenSource): Promise<ReferrerSearchAggregate> {
  const payload = await send(REFERRER_SEARCH_AGGREGATE_PATH, { method: "GET" }, getToken, AGGREGATE_LOAD_ERROR);
  return parse(referrerSearchAggregateSchema, payload.aggregate, AGGREGATE_LOAD_ERROR);
}

export async function fetchReferrerSearchInterests(getToken: TokenSource): Promise<readonly ReferrerSearchInterest[]> {
  const payload = await send(REFERRER_SEARCH_INTERESTS_PATH, { method: "GET" }, getToken, INTERESTS_LOAD_ERROR);
  return parse(referrerSearchInterestsResponseSchema, payload, INTERESTS_LOAD_ERROR).interests;
}

export async function fetchReferrerSearchQuote(interestRef: string, getToken: TokenSource): Promise<ReferrerSearchQuote> {
  const payload = await send(REFERRER_SEARCH_INTEREST_QUOTE_PATH(interestRef), { method: "GET" }, getToken, QUOTE_LOAD_ERROR);
  return parse(referrerSearchQuoteResponseSchema, payload, QUOTE_LOAD_ERROR).quote;
}

export async function decideReferrerSearchInterest(interestRef: string, input: ReferrerSearchDecisionInput, getToken: TokenSource): Promise<ReferrerSearchDecisionResponse> {
  const payload = await send(REFERRER_SEARCH_INTEREST_DECISION_PATH(interestRef), { method: "POST", body: JSON.stringify(input) }, getToken, INTEREST_ACTION_ERROR);
  return parse(referrerSearchDecisionResponseSchema, payload, INTEREST_ACTION_ERROR);
}

export async function fetchOwnResumes(getToken: TokenSource): Promise<readonly OwnResume[]> {
  const payload = await send(OWN_RESUMES_PATH, { method: "GET" }, getToken, RESUMES_LOAD_ERROR);
  return parse(ownResumeListSchema, payload, RESUMES_LOAD_ERROR).resumes;
}

export async function searchReferrerSearchCompanies(query: string, signal?: AbortSignal): Promise<readonly ReferrerSearchCompany[]> {
  const q = query.trim();
  if (!q) return [];
  let response: Response;
  try {
    response = await fetch(`/api/companies/search?q=${encodeURIComponent(q)}`, { credentials: "same-origin", signal });
  } catch {
    throw new ReferrerSearchApiError(null, COMPANY_SEARCH_ERROR);
  }
  const payload = await readApiJson<Record<string, unknown>>(response, COMPANY_SEARCH_ERROR).catch(() => { throw new ReferrerSearchApiError(null, COMPANY_SEARCH_ERROR); });
  if (!response.ok) throw new ReferrerSearchApiError(null, typeof payload.error === "string" && payload.error ? payload.error : COMPANY_SEARCH_ERROR);
  return parse(referrerSearchCompanySearchSchema, payload, COMPANY_SEARCH_ERROR).companies;
}
