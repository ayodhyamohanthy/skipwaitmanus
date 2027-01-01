import { useEffect, useLayoutEffect, useMemo, useReducer } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  COMPANY_SEO_ENABLED, COMPANY_SEO_MAX_BYTES, companySeoActionContextSchema,
  companySeoDocumentSchema, companySeoLookupSchema, companySeoMetadata,
  createCompanySeoDocumentSchema, type CompanySeoDocument, type CompanySeoLookup,
} from "@shared/companySeo";
import { companySlugSchema } from "@shared/companies";
import { applyOwnedSeo } from "./seo";
import { captureClientError } from "./sentry";
import { serverFailureMessage, retryAfterSeconds } from "@/lib/apiResponse";

export const COMPANY_SEO_BOOTSTRAP_ID = "skipwait-company-seo-data";
const PUBLIC_ERROR = "Company information could not be refreshed. Please try again.";
const MAX_RETRY_AFTER_SECONDS = 86_400;
/** A company-SEO request failure; on a bare 503 it carries the server's own sentence and bound wait. */
export class CompanySeoRequestError extends Error {
  readonly status: number;
  /** The server's Retry-After wait in seconds on a 503, bounded to 24 hours. */
  readonly retryAfterSeconds?: number;
  constructor(message: string, status: number, retryAfterSeconds?: number) {
    super(message);
    this.name = "CompanySeoRequestError";
    this.status = status;
    if (retryAfterSeconds !== undefined) this.retryAfterSeconds = retryAfterSeconds;
  }
}

/** RFC 9110 §10.2.3 Retry-After: delay-seconds or an HTTP date, bounded to 24 hours. */
function boundedRetryAfterSeconds(response: Response): number | undefined {
  const wait = retryAfterSeconds(response);
  if (wait === null || wait <= 0) return undefined;
  return Math.min(wait, MAX_RETRY_AFTER_SECONDS);
}
export interface CompanySeoFetchResult {
  document: CompanySeoDocument | undefined;
  redirectPath: string | null;
}
export interface CompanySeoQuery extends CompanySeoFetchResult {
  isPending: boolean;
  isError: boolean;
  error: Error | null;
  refetch: () => void;
}

function matches(document: CompanySeoDocument, lookup: CompanySeoLookup): boolean {
  if (document.state === "not_found") return true;
  return document.identity.kind === lookup.kind && (lookup.kind === "directory"
    ? document.identity.kind === "directory" && document.identity.slug === lookup.slug
    : document.identity.domain === lookup.domain);
}

/** The body as JSON when it is JSON, otherwise nothing; used only to read a server-written message. */
function parseJsonObject(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

function parseDocument(value: object | string, lookup: CompanySeoLookup, nowMs = Date.now()): CompanySeoDocument | undefined {
  try {
    const parsed = createCompanySeoDocumentSchema(() => nowMs)
      .safeParse(typeof value === "string" ? JSON.parse(value) : value);
    return parsed.success && matches(parsed.data, lookup) ? parsed.data : undefined;
  } catch {
    return undefined;
  }
}

/** Non-executable, bounded and bound to the exact requested company, never a cache of arbitrary page data. */
export function readCompanySeoBootstrap(lookup: CompanySeoLookup, nowMs = Date.now()): CompanySeoDocument | undefined {
  if (!COMPANY_SEO_ENABLED || typeof document === "undefined") return undefined;
  const input = companySeoLookupSchema.safeParse(lookup);
  if (!input.success) return undefined;
  const script = document.getElementById(COMPANY_SEO_BOOTSTRAP_ID);
  if (!(script instanceof HTMLScriptElement) || script.type !== "application/json") return undefined;
  const text = script.textContent ?? "";
  if (text.length > COMPANY_SEO_MAX_BYTES || new TextEncoder().encode(text).length > COMPANY_SEO_MAX_BYTES) return undefined;
  const parsed = parseDocument(text, input.data, nowMs);
  // A not-found document has no identity, so only its actual route binds it.
  if (parsed?.state === "not_found" && location.pathname !== lookupPath(input.data)) return undefined;
  return parsed;
}

function lookupPath(lookup: CompanySeoLookup): string {
  return lookup.kind === "directory" ? `/explore/${lookup.slug}` : `/companies/${lookup.domain}`;
}
function clearBootstrap() {
  if (typeof document !== "undefined") document.getElementById(COMPANY_SEO_BOOTSTRAP_ID)?.remove();
}

function directoryRedirect(raw: string): string {
  const url = new URL(raw, location.origin);
  const match = /^\/explore\/([^/]+)$/.exec(url.pathname);
  if (url.origin !== location.origin || url.username || url.password || url.hash || url.search || !match
    || !companySlugSchema.safeParse(match[1]).success) throw new Error(PUBLIC_ERROR);
  const params = new URLSearchParams(location.search);
  const context = companySeoActionContextSchema.safeParse({
    ...(params.has("open") ? { open: params.get("open") } : {}),
    ...(params.has("post") ? { post: params.get("post") } : {}),
  });
  if (!context.success || params.getAll("open").length > 1 || params.getAll("post").length > 1) throw new Error(PUBLIC_ERROR);
  const safe = new URLSearchParams();
  if (context.data.open) safe.set("open", context.data.open);
  if (context.data.post) safe.set("post", context.data.post);
  return url.pathname + (safe.size ? `?${safe}` : "");
}

async function responseText(response: Response): Promise<string> {
  if (response.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") throw new Error(PUBLIC_ERROR);
  const size = response.headers.get("content-length");
  if (size && Number(size) > COMPANY_SEO_MAX_BYTES) throw new Error(PUBLIC_ERROR);
  if (!response.body) throw new Error(PUBLIC_ERROR);
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let total = 0, text = "";
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) return text + decoder.decode();
      total += chunk.value.byteLength;
      if (total > COMPANY_SEO_MAX_BYTES) {
        await reader.cancel();
        throw new Error(PUBLIC_ERROR);
      }
      text += decoder.decode(chunk.value, { stream: true });
    }
  } finally {
    reader.releaseLock();
  }
}

export async function fetchCompanySeo(lookup: CompanySeoLookup, signal?: AbortSignal): Promise<CompanySeoFetchResult> {
  if (!COMPANY_SEO_ENABLED) return { document: undefined, redirectPath: null };
  const input = companySeoLookupSchema.safeParse(lookup);
  if (!input.success) throw new Error(PUBLIC_ERROR);
  const key = input.data.kind === "directory" ? input.data.slug : input.data.domain;
  const endpoint = `/api/company-seo/${input.data.kind}/${encodeURIComponent(key)}`;
  let status: 200 | 308 | 404 | 503 | "unexpected" | undefined;
  let retryAfter: number | undefined;
  try {
    const response = await fetch(endpoint, { credentials: "omit", cache: "no-store", signal, headers: { Accept: "application/json" } });
    status = response.status === 200 || response.status === 308 || response.status === 404 || response.status === 503
      ? response.status : "unexpected";
    if (response.status === 308) {
      const target = response.headers.get("location");
      if (!target) throw new Error(PUBLIC_ERROR);
      return { document: undefined, redirectPath: directoryRedirect(target) };
    }
    if (response.redirected) return { document: undefined, redirectPath: directoryRedirect(response.url) };
    if (response.status !== 200 && response.status !== 404 && response.status !== 503) throw new Error(PUBLIC_ERROR);
    retryAfter = response.status === 503 ? boundedRetryAfterSeconds(response) : undefined;
    const text = await responseText(response);
    const document = parseDocument(text, input.data);
    // A 503 with no document is the bare-error shape, and it carries the server's own sentence for a person -
    // "Company pages are unavailable right now. Try again in a minute." The catch below keeps this error so the
    // sentence and its Retry-After wait reach the caller instead of being replaced by PUBLIC_ERROR.
    if (!document && response.status === 503) {
      throw new CompanySeoRequestError(serverFailureMessage(parseJsonObject(text), PUBLIC_ERROR), response.status, retryAfter);
    }
    // COMPANY-seo-thin-page: the directory door answers a company we know but have not gathered with 200 and state
    // "unavailable", so the status no longer tells a thin page from a real one - the document's own state does. A 200
    // is a ready, empty or unavailable document; a 503 still has to be unavailable, and a 404 still has to be not_found.
    if (!document || (response.status === 404 ? document.state !== "not_found"
      : response.status === 503 ? document.state !== "unavailable"
        : document.state !== "ready" && document.state !== "empty" && document.state !== "unavailable")) throw new Error(PUBLIC_ERROR);
    if (document.state === "unavailable") captureClientError(new Error(PUBLIC_ERROR), { source: "company-seo", status: response.status });
    return { document, redirectPath: null };
  } catch (error) {
    if (signal?.aborted) throw error;
    captureClientError(new Error(PUBLIC_ERROR), { source: "company-seo", ...(status === undefined ? {} : { status }) });
    if (error instanceof CompanySeoRequestError) throw error;
    if (status === 503) throw new CompanySeoRequestError(PUBLIC_ERROR, status, retryAfter);
    throw new Error(PUBLIC_ERROR);
  }
}

/** Whether the error's server Retry-After wait is still running; re-renders once when it ends. */
export function useCompanySeoRetryWait(error: Error | null): boolean {
  const [, expire] = useReducer((value: number) => value + 1, 0);
  const deadline = useMemo(() => {
    const seconds = error instanceof CompanySeoRequestError ? error.retryAfterSeconds : undefined;
    return seconds ? Date.now() + seconds * 1000 : 0;
  }, [error]);
  useEffect(() => {
    if (!deadline) return;
    const remaining = deadline - Date.now();
    if (remaining <= 0) return;
    const timer = setTimeout(expire, remaining);
    return () => clearTimeout(timer);
  }, [deadline]);
  return deadline > Date.now();
}

/** Reparse on render and wake at the hard source deadline, even while offline or a refresh fails. */
export function useCompanySeo(lookup: CompanySeoLookup): CompanySeoQuery {
  const [, expire] = useReducer((value: number) => value + 1, 0);
  const key = lookup.kind === "directory" ? lookup.slug : lookup.domain;
  const bootstrap = useMemo(() => COMPANY_SEO_ENABLED ? readCompanySeoBootstrap(lookup) : undefined, [lookup.kind, key]);
  const query = useQuery({
    queryKey: ["company-seo", lookup.kind, key],
    queryFn: ({ signal }) => fetchCompanySeo(lookup, signal),
    enabled: COMPANY_SEO_ENABLED,
    initialData: bootstrap ? { document: bootstrap, redirectPath: null } : undefined,
    refetchOnMount: "always",
    staleTime: 0,
    retry: false,
    placeholderData: undefined,
  });
  const cached = COMPANY_SEO_ENABLED && query.data?.document;
  // Bootstrap only seeds the query. Every successful network result is authoritative,
  // even when its snapshot predates the edge document or expires sooner.
  const document = cached ? parseDocument(cached, lookup) : undefined;
  const deadline = document?.validUntil;
  useLayoutEffect(() => {
    if (!COMPANY_SEO_ENABLED) return;
    clearBootstrap();
    return clearBootstrap;
  }, [lookup.kind, key]);
  useEffect(() => {
    if (!COMPANY_SEO_ENABLED || !deadline) return;
    const timer = setTimeout(() => {
      expire();
      void query.refetch();
    }, Math.max(0, Date.parse(deadline) - Date.now()));
    return () => clearTimeout(timer);
  }, [deadline, query.refetch]);
  const expired = COMPANY_SEO_ENABLED && Boolean(cached) && !document && !query.data?.redirectPath;
  return {
    document,
    redirectPath: COMPANY_SEO_ENABLED ? query.data?.redirectPath ?? null : null,
    isPending: COMPANY_SEO_ENABLED && query.isPending && !document,
    isError: COMPANY_SEO_ENABLED && (query.isError || expired),
    error: COMPANY_SEO_ENABLED ? query.error ?? (expired ? new Error(PUBLIC_ERROR) : null) : null,
    refetch: () => { if (COMPANY_SEO_ENABLED) void query.refetch(); },
  };
}

/** Layout ownership prevents a generic loading effect replacing meaningful initial HTML metadata. */
export function useCompanySeoMetadata(document: CompanySeoDocument | undefined, canonicalPath: string): void {
  const [, expire] = useReducer((value: number) => value + 1, 0);
  const now = Date.now();
  const current = document ? companySeoDocumentSchema.safeParse(document) : undefined;
  const valid = current?.success ? current.data : undefined;
  const deadline = valid?.validUntil;
  useLayoutEffect(() => {
    if (!COMPANY_SEO_ENABLED) return;
    const metadata = valid ? companySeoMetadata(valid, now) : {
      title: "Company information", description: "Search for a company to browse jobs and request a private referral.",
      canonicalUrl: null, robots: "noindex,follow",
    };
    const release = applyOwnedSeo({ ...metadata, fullTitle: metadata.title, path: canonicalPath });
    const timer = deadline ? setTimeout(expire, Math.max(0, Date.parse(deadline) - Date.now())) : undefined;
    return () => {
      clearTimeout(timer);
      release();
      clearBootstrap();
    };
  }, [document, canonicalPath, deadline, Boolean(valid)]);
}
