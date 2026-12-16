// Client boundary for the private company answer-time reads (D-438, SEEKER-wait-ui).
// Optional context only: nothing here joins the send, changes a cost or keeps a
// number once a read fails. Replies are validated against the shared strict
// contract, so a count, an identity or an impossible duration is refused as a
// closed error code rather than rendered. While COMPANY_RESPONSE_TIME_ENABLED is
// false the hooks never start a read (the routes answer 404 then).
import { useQuery } from "@tanstack/react-query";
import { companySlugSchema } from "@shared/companies";
import {
  COMPANY_RESPONSE_TIME_ENABLED,
  companyResponseTimeAdminResponseSchema,
  companyResponseTimeResponseSchema,
  type CompanyResponseTimeAdminResponse,
  type CompanyResponseTimeResponse,
} from "@shared/companyResponseTime";
import { useAuth } from "@/_core/auth";
import { usePersistFn } from "@/hooks/usePersistFn";

type TokenSource = () => Promise<string | null | undefined>;

export type AnswerTimeTarget =
  | { kind: "company"; companySlug: string }
  | { kind: "request"; requestId: number };

export type CompanyResponseTimeErrorCode = "network" | "unavailable" | "invalid_response" | "invalid_target" | "aborted";

/** A closed code and the HTTP status only: never server text, SQL, ids or a company's sparse data. */
export class CompanyResponseTimeError extends Error {
  constructor(readonly code: CompanyResponseTimeErrorCode, readonly status = 0) {
    super("Answer-time information is unavailable.");
    this.name = "CompanyResponseTimeError";
  }
}

/** Packet §6: own-request cards never have more than four answer-time reads in flight. */
export const ANSWER_TIME_MAX_REQUEST_READS = 4;
const STALE_MS = 5 * 60_000;

let activeRequestReads = 0;
const waitingRequestReads: Array<() => void> = [];

function releaseRequestSlot() {
  const next = waitingRequestReads.shift();
  // Hand the slot straight to the next waiter, so the count never dips and lets a seventh read jump the queue.
  if (next) next();
  else activeRequestReads -= 1;
}

function takeRequestSlot(signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return Promise.reject(new CompanyResponseTimeError("aborted"));
  if (activeRequestReads < ANSWER_TIME_MAX_REQUEST_READS) {
    activeRequestReads += 1;
    return Promise.resolve();
  }
  return new Promise<void>((resolve, reject) => {
    const start = () => { signal?.removeEventListener("abort", cancel); resolve(); };
    const cancel = () => {
      const index = waitingRequestReads.indexOf(start);
      if (index >= 0) waitingRequestReads.splice(index, 1);
      reject(new CompanyResponseTimeError("aborted"));
    };
    waitingRequestReads.push(start);
    signal?.addEventListener("abort", cancel, { once: true });
  });
}

function targetQuery(target: AnswerTimeTarget): string | null {
  if (target.kind === "company") {
    const slug = companySlugSchema.safeParse(target.companySlug);
    return slug.success ? `companySlug=${encodeURIComponent(slug.data)}` : null;
  }
  return Number.isSafeInteger(target.requestId) && target.requestId > 0 ? `requestId=${target.requestId}` : null;
}

async function readJson(url: string, getToken: TokenSource, signal?: AbortSignal): Promise<unknown> {
  let response: Response;
  try {
    const token = await getToken();
    response = await fetch(url, {
      credentials: "include",
      signal,
      headers: { Accept: "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    });
  } catch {
    throw new CompanyResponseTimeError(signal?.aborted ? "aborted" : "network");
  }
  // Signed out, not an administrator, a request that is not theirs, the switch off or an outage: one closed code.
  if (!response.ok) throw new CompanyResponseTimeError("unavailable", response.status);
  try {
    return await response.json() as unknown;
  } catch {
    throw new CompanyResponseTimeError("invalid_response", response.status);
  }
}

/** One company's coarse state, by directory slug or by the seeker's own request. */
export async function fetchCompanyResponseTime(target: AnswerTimeTarget, getToken: TokenSource, signal?: AbortSignal): Promise<CompanyResponseTimeResponse> {
  const query = targetQuery(target);
  if (!query) throw new CompanyResponseTimeError("invalid_target");
  const limited = target.kind === "request";
  if (limited) await takeRequestSlot(signal);
  try {
    const parsed = companyResponseTimeResponseSchema.safeParse(await readJson(`/api/company-response-time?${query}`, getToken, signal));
    if (!parsed.success) throw new CompanyResponseTimeError("invalid_response");
    return parsed.data;
  } finally {
    if (limited) releaseRequestSlot();
  }
}

/** The administrator's two global cohorts. Counts only; the server decides who may read them. */
export async function fetchAdminCompanyResponseTime(getToken: TokenSource, signal?: AbortSignal): Promise<CompanyResponseTimeAdminResponse> {
  const parsed = companyResponseTimeAdminResponseSchema.safeParse(await readJson("/api/admin/company-response-time", getToken, signal));
  if (!parsed.success) throw new CompanyResponseTimeError("invalid_response");
  return parsed.data;
}

/** Account scope first: one account's answer never renders for the next one on the same device. */
export function companyResponseTimeKey(scope: string | number, target: AnswerTimeTarget) {
  return target.kind === "company"
    ? ["company-response-time", scope, "company", target.companySlug] as const
    : ["company-response-time", scope, "request", target.requestId] as const;
}

/**
 * The optional read behind the composer and an own-request card. No query while
 * the switch is off, signed out, without a target or (cards) before the card is
 * on screen. Nothing is retried silently, kept after unmount or shown as a
 * placeholder for a different company or account.
 */
export function useCompanyResponseTime(target: AnswerTimeTarget | null, { visible = true }: { visible?: boolean } = {}) {
  const { isLoaded, isSignedIn, userId, getToken } = useAuth();
  const fetchToken = usePersistFn(getToken);
  const active = COMPANY_RESPONSE_TIME_ENABLED && Boolean(isLoaded && isSignedIn) && target !== null && targetQuery(target) !== null;
  const scope = userId ?? "session";
  const query = useQuery({
    queryKey: target ? companyResponseTimeKey(scope, target) : ["company-response-time", scope, "none"] as const,
    queryFn: ({ signal }) => fetchCompanyResponseTime(target as AnswerTimeTarget, fetchToken, signal),
    enabled: active && visible,
    retry: false,
    staleTime: STALE_MS,
    gcTime: 0,
    refetchOnWindowFocus: false,
  });
  return { active, query };
}

/** The flow-health section's read; Re-check on that page refetches it with the page's own report. */
export function useAdminCompanyResponseTime() {
  const { isSignedIn, getToken } = useAuth();
  const fetchToken = usePersistFn(getToken);
  return useQuery({
    queryKey: ["admin-company-response-time"] as const,
    queryFn: ({ signal }) => fetchAdminCompanyResponseTime(fetchToken, signal),
    enabled: COMPANY_RESPONSE_TIME_ENABLED && Boolean(isSignedIn),
    retry: false,
    gcTime: 0,
    refetchOnWindowFocus: false,
  });
}
