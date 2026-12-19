// Greenhouse Harvest v3 submit adapter (ATS-EMPLOYER-greenhouse; packet docs/plans/ATS-employer-submit.md
// §2.1, §3, §6). Prepared ahead of ATS-EMPLOYER-contracts: the closed error codes and receipt fields mirror
// the shared contract branch so the submit service can map them once @shared/atsEmployerSubmit lands. Fixture
// tests only: no live provider call, credential, route, switch or external-referrer-by-name creation lives here.
import { z } from "zod";

export const GREENHOUSE_TOKEN_URL = "https://auth.greenhouse.io/token";
export const GREENHOUSE_HARVEST_BASE_URL = "https://harvest.greenhouse.io";

/** Minimum scopes the packet requires; harvest:referrers:create is optional and never used to create a name-only referrer. */
export const GREENHOUSE_REQUIRED_SCOPES = [
  "harvest:candidates:create", "harvest:applications:create", "harvest:referrers:list",
  "harvest:users:list", "harvest:user_emails:list", "harvest:jobs:list", "harvest:sources:list",
] as const;
export const GREENHOUSE_OPTIONAL_SCOPES = ["harvest:referrers:create"] as const;

export type GreenhouseErrorCode =
  | "auth_expired" | "duplicate_application" | "form_field_missing" | "job_closed" | "job_not_found"
  | "permission_denied" | "provider_unavailable" | "rate_limited" | "referrer_not_matched"
  | "scope_missing" | "validation_failed";

export type GreenhouseFailure = {
  ok: false;
  code: GreenhouseErrorCode;
  status?: number;
  retryAfterSeconds?: number;
  missingScope?: string;
  field?: string;
  /** True when the provider may have created the record (5xx, timeout, network, unexpected body). */
  ambiguous?: boolean;
};

export type GreenhouseResult<T> = { ok: true; value: T } | GreenhouseFailure;

export type GreenhouseFetch = (input: string, init?: RequestInit) => Promise<Response>;
export type GreenhouseDeps = { fetchImpl?: GreenhouseFetch; now?: () => Date };

const REQUEST_TIMEOUT_MS = 30_000;
const MAX_SOURCE_PAGES = 20;

const success = <T>(value: T): GreenhouseResult<T> => ({ ok: true, value });
const failure = (code: GreenhouseErrorCode, extra: Omit<GreenhouseFailure, "ok" | "code"> = {}): GreenhouseFailure => ({ ok: false, code, ...extra });

const tokenSchema = z.object({ token_type: z.literal("Bearer"), access_token: z.string().min(1), expires_in: z.number().int().positive() });
const userEmailSchema = z.object({ id: z.number().int().optional(), user_id: z.number().int(), email: z.string(), verified: z.boolean() });
const userSchema = z.object({ id: z.number().int(), deactivated: z.boolean().optional() });
const referrerSchema = z.object({ id: z.number().int(), user_id: z.number().int().nullable().optional(), name: z.string().optional() });
const jobSchema = z.object({ id: z.number().int(), name: z.string().optional(), status: z.enum(["open", "draft", "closed"]) });
const sourceSchema = z.object({ id: z.number().int(), name: z.string(), hidden: z.boolean().optional() });
const applicationSchema = z.object({
  id: z.number().int(), candidate_id: z.number().int().nullable().optional(),
  job_id: z.number().int().nullable().optional(), referrer_id: z.number().int().nullable().optional(), source_id: z.number().int().nullable().optional(),
});
const candidateWithApplicationSchema = z.object({ candidate: z.object({ id: z.number().int() }), application: applicationSchema });

type ProviderReply = { status: number; headers: Headers; body: unknown; text: string };

function asFetch(deps?: GreenhouseDeps): GreenhouseFetch {
  return deps?.fetchImpl ?? ((input, init) => fetch(input, init));
}

function parseRetryAfter(header: string | null, now: Date): number | undefined {
  if (!header) return undefined;
  const seconds = Number(header);
  if (Number.isFinite(seconds) && seconds > 0) return Math.ceil(seconds);
  const at = Date.parse(header);
  return Number.isFinite(at) ? Math.max(0, Math.ceil((at - now.getTime()) / 1000)) : undefined;
}

async function readJson(response: Response): Promise<unknown> {
  const text = await response.text().catch(() => "");
  if (!text) return null;
  try { return JSON.parse(text) as unknown; } catch { return null; }
}

/** Closed mapping shared by every Harvest call: 401, 403, 429 and 5xx/network never leak provider text. */
function mapHttpFailure(reply: { status: number; headers: Headers; text: string }, now: Date): GreenhouseFailure | null {
  if (reply.status === 401) return failure("auth_expired", { status: 401 });
  if (reply.status === 403) {
    const missingScope = reply.text.match(/harvest:[a-z_]+(?::[a-z_]+)*/)?.[0];
    return missingScope ? failure("scope_missing", { status: 403, missingScope }) : failure("permission_denied", { status: 403 });
  }
  if (reply.status === 429) {
    const retryAfterSeconds = parseRetryAfter(reply.headers.get("retry-after"), now);
    return failure("rate_limited", { status: 429, ...(retryAfterSeconds === undefined ? {} : { retryAfterSeconds }) });
  }
  if (reply.status >= 500) return failure("provider_unavailable", { status: reply.status, ambiguous: true });
  return null;
}

function extractFieldName(body: unknown): string | undefined {
  const scan = (value: unknown, depth: number): string | undefined => {
    if (depth > 4 || value === null || typeof value !== "object") return undefined;
    if (Array.isArray(value)) {
      for (const item of value) { const found = scan(item, depth + 1); if (found) return found; }
      return undefined;
    }
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      if ((key === "field" || key === "path" || key === "attribute") && typeof item === "string" && /^[A-Za-z_][A-Za-z0-9_.-]{0,79}$/.test(item)) return item;
      const nested = scan(item, depth + 1);
      if (nested) return nested;
    }
    return undefined;
  };
  return scan(body, 0);
}

function parseList<T>(items: unknown[], schema: z.ZodType<T>): GreenhouseResult<T[]> {
  const parsed: T[] = [];
  for (const item of items) {
    const result = schema.safeParse(item);
    if (!result.success) return failure("provider_unavailable", { ambiguous: true });
    parsed.push(result.data);
  }
  return success(parsed);
}

function nextLink(header: string | null): string | null {
  if (!header) return null;
  const match = header.match(/<([^>]+)>\s*;\s*rel="next"/);
  return match && match[1].startsWith(`${GREENHOUSE_HARVEST_BASE_URL}/`) ? match[1] : null;
}

/** Authenticated Harvest v3 request; reads the body once so error mapping never leaks provider strings. */
async function providerRequest(accessToken: string, url: string, init: RequestInit, deps?: GreenhouseDeps): Promise<GreenhouseResult<ProviderReply>> {
  if (!url.startsWith(`${GREENHOUSE_HARVEST_BASE_URL}/`) || !accessToken) return failure("validation_failed", { field: "url" });
  let response: Response;
  try {
    response = await asFetch(deps)(url, {
      ...init,
      headers: {
        accept: "application/json",
        authorization: `Bearer ${accessToken}`,
        ...(init.body === undefined ? {} : { "content-type": "application/json" }),
        ...(init.headers as Record<string, string> | undefined),
      },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch {
    return failure("provider_unavailable", { ambiguous: true });
  }
  const text = await response.text().catch(() => "");
  let body: unknown = null;
  if (text) { try { body = JSON.parse(text) as unknown; } catch { body = null; } }
  return success({ status: response.status, headers: response.headers, body, text });
}

async function providerList(accessToken: string, url: string, deps?: GreenhouseDeps, notFoundCode?: GreenhouseErrorCode): Promise<GreenhouseResult<{ items: unknown[]; next: string | null }>> {
  const reply = await providerRequest(accessToken, url, { method: "GET" }, deps);
  if (!reply.ok) return reply;
  const mapped = mapHttpFailure(reply.value, (deps?.now ?? (() => new Date()))());
  if (mapped) return mapped;
  if (reply.value.status === 404 && notFoundCode) return failure(notFoundCode, { status: 404 });
  if (reply.value.status < 200 || reply.value.status >= 300 || !Array.isArray(reply.value.body)) {
    return failure("provider_unavailable", { status: reply.value.status, ambiguous: true });
  }
  return success({ items: reply.value.body, next: nextLink(reply.value.headers.get("link")) });
}

/** Scopes still needed for a connection; harvest:referrers:create is required only when outside referrers are allowed. */
export function greenhouseMissingScopes(granted: readonly string[], options: { allowOutsideReferrers?: boolean } = {}): string[] {
  const have = new Set(granted);
  const required: string[] = [...GREENHOUSE_REQUIRED_SCOPES, ...(options.allowOutsideReferrers ? GREENHOUSE_OPTIONAL_SCOPES : [])];
  return required.filter(scope => !have.has(scope));
}

export type GreenhouseCredentials = { clientId: string; clientSecret: string; sub?: string };
export type GreenhouseToken = { accessToken: string; expiresAt: string };

/** OAuth 2.0 client credentials at https://auth.greenhouse.io/token (Basic client_id:client_secret). */
export async function fetchGreenhouseToken(credentials: GreenhouseCredentials, deps?: GreenhouseDeps): Promise<GreenhouseResult<GreenhouseToken>> {
  if (!credentials.clientId || !credentials.clientSecret) return failure("validation_failed", { field: "credentials" });
  const now = (deps?.now ?? (() => new Date()))();
  let response: Response;
  try {
    response = await asFetch(deps)(GREENHOUSE_TOKEN_URL, {
      method: "POST",
      headers: {
        authorization: `Basic ${Buffer.from(`${credentials.clientId}:${credentials.clientSecret}`).toString("base64")}`,
        "content-type": "application/x-www-form-urlencoded",
        accept: "application/json",
      },
      body: `grant_type=client_credentials${credentials.sub ? `&sub=${encodeURIComponent(credentials.sub)}` : ""}`,
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch {
    return failure("provider_unavailable", { ambiguous: true });
  }
  const body = await readJson(response);
  if (response.status === 401) return failure("auth_expired", { status: 401 });
  if (response.status === 403) return failure("permission_denied", { status: 403 });
  if (response.status === 429) {
    const retryAfterSeconds = parseRetryAfter(response.headers.get("retry-after"), now);
    return failure("rate_limited", { status: 429, ...(retryAfterSeconds === undefined ? {} : { retryAfterSeconds }) });
  }
  if (response.status >= 500) return failure("provider_unavailable", { status: response.status, ambiguous: true });
  if (!response.ok) return failure("validation_failed", { status: response.status, field: "token" });
  const parsed = tokenSchema.safeParse(body);
  if (!parsed.success) return failure("provider_unavailable", { status: response.status, ambiguous: true });
  return success({
    accessToken: parsed.data.access_token,
    expiresAt: new Date(now.getTime() + parsed.data.expires_in * 1000).toISOString(),
  });
}

/** Maps one person's verified work email to exactly one active Greenhouse user and one referrer row. Never guesses. */
export async function findGreenhouseReferrerForEmail(accessToken: string, email: string, deps?: GreenhouseDeps): Promise<GreenhouseResult<{ referrerId: number; userId: number }>> {
  const trimmed = typeof email === "string" ? email.trim() : "";
  const at = trimmed.lastIndexOf("@");
  if (at <= 0 || at === trimmed.length - 1 || /\s/.test(trimmed)) return failure("validation_failed", { field: "email" });
  const exact = trimmed.toLowerCase();

  const emails = await providerList(accessToken, `${GREENHOUSE_HARVEST_BASE_URL}/v3/user_emails?email=${encodeURIComponent(trimmed)}&verified=true&per_page=500`, deps);
  if (!emails.ok) return emails;
  const emailRows = parseList(emails.value.items, userEmailSchema);
  if (!emailRows.ok) return emailRows;
  const userIds = new Set(emailRows.value.filter(row => row.verified && row.email.toLowerCase() === exact).map(row => row.user_id));
  if (userIds.size !== 1) return failure("referrer_not_matched");
  const userId = Array.from(userIds)[0];

  const users = await providerList(accessToken, `${GREENHOUSE_HARVEST_BASE_URL}/v3/users?ids=${userId}&per_page=10`, deps);
  if (!users.ok) return users;
  const userRows = parseList(users.value.items, userSchema);
  if (!userRows.ok) return userRows;
  const user = userRows.value.find(row => row.id === userId);
  if (!user || user.deactivated === true) return failure("referrer_not_matched");

  const referrers = await providerList(accessToken, `${GREENHOUSE_HARVEST_BASE_URL}/v3/referrers?user_ids=${userId}&per_page=500`, deps);
  if (!referrers.ok) return referrers;
  const referrerRows = parseList(referrers.value.items, referrerSchema);
  if (!referrerRows.ok) return referrerRows;
  const matched = referrerRows.value.filter(row => row.user_id === userId);
  if (matched.length !== 1) return failure("referrer_not_matched");
  return success({ referrerId: matched[0].id, userId });
}

/** Returns only an open job in the connected workspace; draft, closed and unknown jobs never reach a write. */
export async function findGreenhouseJob(accessToken: string, jobId: number, deps?: GreenhouseDeps): Promise<GreenhouseResult<{ jobId: number; name: string }>> {
  if (!Number.isSafeInteger(jobId) || jobId <= 0) return failure("validation_failed", { field: "jobId" });
  const list = await providerList(accessToken, `${GREENHOUSE_HARVEST_BASE_URL}/v3/jobs?ids=${jobId}&per_page=10`, deps, "job_not_found");
  if (!list.ok) return list;
  const jobs = parseList(list.value.items, jobSchema);
  if (!jobs.ok) return jobs;
  const job = jobs.value.find(row => row.id === jobId);
  if (!job) return failure("job_not_found");
  if (job.status !== "open") return failure("job_closed");
  return success({ jobId: job.id, name: job.name ?? "" });
}

/** Finds the visible SkipWait source id in the workspace; returns null when the employer has not created one. */
export async function findGreenhouseSourceId(accessToken: string, deps?: GreenhouseDeps & { sourceName?: string }): Promise<GreenhouseResult<number | null>> {
  const wanted = (deps?.sourceName ?? "SkipWait").trim().toLowerCase();
  let url: string | null = `${GREENHOUSE_HARVEST_BASE_URL}/v3/sources?per_page=500`;
  for (let page = 0; url && page < MAX_SOURCE_PAGES; page++) {
    const list = await providerList(accessToken, url, deps);
    if (!list.ok) return list;
    const sources = parseList(list.value.items, sourceSchema);
    if (!sources.ok) return sources;
    const hit = sources.value.find(source => source.name.trim().toLowerCase() === wanted && source.hidden !== true);
    if (hit) return success(hit.id);
    url = list.value.next;
  }
  return success(null);
}

export type GreenhouseReferralFields = { firstName: string; lastName: string; email: string; phone?: string | null };
export type GreenhouseReferralRequest = {
  candidate: GreenhouseReferralFields;
  jobId: number;
  referrerId: number;
  sourceId: number | null;
  /** A stored candidate id from an earlier ambiguous attempt: reuses POST /v3/applications, never creates a second candidate. */
  candidateId?: number | null;
};
export type GreenhouseReferralReceipt = {
  candidateId: number;
  applicationId: number;
  referrerId: number;
  sourceId: number | null;
  reusedCandidate: boolean;
};

function validateReferralInput(input: GreenhouseReferralRequest): { ok: true } | GreenhouseFailure {
  const candidate = input.candidate;
  if (!candidate || typeof candidate.firstName !== "string" || !candidate.firstName.trim()) return failure("validation_failed", { field: "firstName" });
  if (typeof candidate.lastName !== "string" || !candidate.lastName.trim()) return failure("validation_failed", { field: "lastName" });
  const email = typeof candidate.email === "string" ? candidate.email.trim() : "";
  const at = email.lastIndexOf("@");
  if (at <= 0 || at === email.length - 1 || /\s/.test(email)) return failure("validation_failed", { field: "email" });
  if (!Number.isSafeInteger(input.jobId) || input.jobId <= 0) return failure("validation_failed", { field: "jobId" });
  if (!Number.isSafeInteger(input.referrerId) || input.referrerId <= 0) return failure("validation_failed", { field: "referrerId" });
  if (input.sourceId !== null && input.sourceId !== undefined && (!Number.isSafeInteger(input.sourceId) || input.sourceId <= 0)) return failure("validation_failed", { field: "sourceId" });
  if (input.candidateId !== null && input.candidateId !== undefined && (!Number.isSafeInteger(input.candidateId) || input.candidateId <= 0)) return failure("validation_failed", { field: "candidateId" });
  return { ok: true };
}

/**
 * Creates the candidate+application (POST /v3/candidates) or, with a stored candidate id, only the application
 * (POST /v3/applications). Success is claimed only when the provider echoes the created application with our
 * referrer_id; any other 2xx body is reported ambiguous for reconciliation rather than as sent.
 */
export async function submitGreenhouseReferral(accessToken: string, input: GreenhouseReferralRequest, deps?: GreenhouseDeps): Promise<GreenhouseResult<GreenhouseReferralReceipt>> {
  const validation = validateReferralInput(input);
  if (!validation.ok) return validation;
  const { candidate, jobId, referrerId, sourceId } = input;
  const now = (deps?.now ?? (() => new Date()))();
  const application = { job_id: jobId, referrer_id: referrerId, ...(sourceId === null || sourceId === undefined ? {} : { source_id: sourceId }) };
  const storedCandidateId = typeof input.candidateId === "number" ? input.candidateId : null;
  const reuseCandidateId = storedCandidateId !== null;
  const phone = typeof candidate.phone === "string" && candidate.phone.trim() ? candidate.phone.trim() : null;
  const body = reuseCandidateId
    ? { candidate_id: storedCandidateId, ...application }
    : {
        first_name: candidate.firstName.trim(), last_name: candidate.lastName.trim(),
        email_addresses: [{ value: candidate.email.trim(), type: "personal" }],
        ...(phone ? { phone_numbers: [{ value: phone, type: "other" }] } : {}),
        application,
      };
  const reply = await providerRequest(accessToken, `${GREENHOUSE_HARVEST_BASE_URL}/v3/${reuseCandidateId ? "applications" : "candidates"}`, { method: "POST", body: JSON.stringify(body) }, deps);
  if (!reply.ok) return reply;
  const mapped = mapHttpFailure(reply.value, now);
  if (mapped) return mapped;
  const { status, body: responseBody } = reply.value;
  if (status === 404) return failure("job_not_found", { status });
  if (status === 409) return failure("duplicate_application", { status });
  if (status === 400 || status === 422) {
    const field = extractFieldName(responseBody);
    return field ? failure("form_field_missing", { status, field }) : failure("validation_failed", { status });
  }
  if (status !== 200 && status !== 201) return failure("provider_unavailable", { status, ambiguous: true });

  if (storedCandidateId !== null) {
    const parsed = applicationSchema.safeParse(responseBody);
    if (!parsed.success) return failure("provider_unavailable", { status, ambiguous: true });
    const app = parsed.data;
    if (app.referrer_id !== referrerId || app.job_id !== jobId || (app.candidate_id != null && app.candidate_id !== storedCandidateId)) {
      return failure("provider_unavailable", { status, ambiguous: true });
    }
    return success({ candidateId: storedCandidateId, applicationId: app.id, referrerId, sourceId, reusedCandidate: true });
  }
  const parsed = candidateWithApplicationSchema.safeParse(responseBody);
  if (!parsed.success) return failure("provider_unavailable", { status, ambiguous: true });
  const app = parsed.data.application;
  if (app.referrer_id !== referrerId || app.job_id !== jobId || app.candidate_id !== parsed.data.candidate.id) {
    return failure("provider_unavailable", { status, ambiguous: true });
  }
  return success({ candidateId: parsed.data.candidate.id, applicationId: app.id, referrerId, sourceId, reusedCandidate: false });
}

export type GreenhouseReconciledApplication = { applicationId: number; candidateId: number; jobId: number; referrerId: number | null; sourceId: number | null };

/**
 * Read-back for an ambiguous attempt using the stored candidate id: GET /v3/applications filtered by
 * candidate_ids and job_ids. Returns the application only when it carries the expected referrer (when given).
 */
export async function reconcileGreenhouseReferral(accessToken: string, input: { candidateId: number; jobId: number; referrerId?: number }, deps?: GreenhouseDeps): Promise<GreenhouseResult<GreenhouseReconciledApplication | null>> {
  if (!Number.isSafeInteger(input.candidateId) || input.candidateId <= 0) return failure("validation_failed", { field: "candidateId" });
  if (!Number.isSafeInteger(input.jobId) || input.jobId <= 0) return failure("validation_failed", { field: "jobId" });
  const list = await providerList(accessToken, `${GREENHOUSE_HARVEST_BASE_URL}/v3/applications?candidate_ids=${input.candidateId}&job_ids=${input.jobId}&per_page=500`, deps);
  if (!list.ok) return list;
  const apps = parseList(list.value.items, applicationSchema);
  if (!apps.ok) return apps;
  const match = apps.value.find(app => app.candidate_id === input.candidateId && app.job_id === input.jobId && (input.referrerId === undefined || app.referrer_id === input.referrerId));
  if (!match) return success(null);
  return success({ applicationId: match.id, candidateId: input.candidateId, jobId: input.jobId, referrerId: match.referrer_id ?? null, sourceId: match.source_id ?? null });
}
