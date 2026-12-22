// SEO-company-edge (packet §4.4 / D-430): the canonical Worker renders company
// doors at request time. It reads the strict public document directly from the
// existing container binding, then rewrites the current Pages HTML shell with
// native HTMLRewriter. Feature-off passes directory traffic through unchanged.
import {
  COMPANY_SEO_ENABLED, COMPANY_SEO_MAX_BYTES, companySeoActionContextSchema,
  companySeoLookupSchema, createCompanySeoDocumentSchema,
  type CompanySeoDocument, type CompanySeoLookup,
} from "../shared/companySeo";
import { companyDetailResponseSchema, companySlugSchema } from "../shared/companies";
import {
  renderCompanySeoHeadHtml, renderCompanySeoHtml, type CompanySeoHtml,
} from "../shared/companySeoHtml";

export const COMPANY_SEO_EDGE_FETCH_DEADLINE_MS = 8_000;
/** A container document built while handling this request can carry a timestamp slightly ahead of the Worker's
 *  clock (request handling time and small host clock skew). Tolerate that bounded skew; anything further fails closed. */
export const COMPANY_SEO_EDGE_CLOCK_SKEW_MS = 5_000;
const CANONICAL_ORIGIN = "https://skipwait.me";
const CACHE_SECONDS = 60;
const RETRY_AFTER_SECONDS = 60;
const TEMPLATE_MAX_BYTES = 512 * 1024;
const HTML_TYPE = "text/html";
const JSON_TYPE = "application/json";
const REMOVED_SELECTORS = [
  "title", 'link[rel="canonical"]', 'meta[name="description"]', 'meta[name="robots"]',
  'meta[property="og:title"]', 'meta[property="og:description"]', 'meta[property="og:url"]',
  'meta[name="twitter:title"]', 'meta[name="twitter:description"]',
  "script#skipwait-company-seo-data", "script[data-skipwait-jsonld]",
] as const;
const REMOVED_HEADERS = [
  "content-encoding", "content-length", "etag", "last-modified", "x-robots-tag",
  "set-cookie", "age", "transfer-encoding",
] as const;

export interface CompanySeoHtmlRewriterElement {
  remove(): void;
  setInnerContent(content: string, options?: { html?: boolean }): void;
  append(content: string, options?: { html?: boolean }): void;
}
export interface CompanySeoHtmlRewriter {
  on(selector: string, handlers: { element?: (element: CompanySeoHtmlRewriterElement) => void }): CompanySeoHtmlRewriter;
  transform(response: Response): Response;
}
export type CompanySeoHtmlRewriterFactory = () => CompanySeoHtmlRewriter;

export interface CompanySeoEdgeDeps {
  readonly containerFetch: (request: Request) => Promise<Response>;
  readonly originFetch: (request: Request) => Promise<Response>;
  /** Production reads the shared constant; tests inject the enabled path. */
  readonly enabled?: boolean;
  readonly now?: () => number;
  readonly deadlineMs?: number;
  readonly htmlRewriter?: CompanySeoHtmlRewriterFactory;
}

export type CompanySeoRouteMatch =
  | { kind: "none" }
  | { kind: "malformed" }
  | { kind: "lookup"; lookup: CompanySeoLookup };

type ContainerReadResult =
  | { kind: "redirect"; location: string }
  | { kind: "document"; document: CompanySeoDocument; evaluatedAtMs: number }
  | { kind: "invalid" };

interface TemplateShell {
  readonly text: string;
  readonly headers: Headers;
}

export function isCompanySeoEdgePath(pathname: string): boolean {
  return pathname === "/explore" || pathname.startsWith("/explore/")
    || pathname === "/companies" || pathname.startsWith("/companies/");
}

function decodePathSegment(segment: string): string | null {
  try { return decodeURIComponent(segment); } catch { return null; }
}

export function parseCompanySeoRoute(pathname: string): CompanySeoRouteMatch {
  const directory = /^\/explore\/([^/]+)$/.exec(pathname);
  if (directory) {
    const slug = decodePathSegment(directory[1]);
    if (slug === null) return { kind: "malformed" };
    const parsed = companySeoLookupSchema.safeParse({ version: 1, kind: "directory", slug });
    return parsed.success ? { kind: "lookup", lookup: parsed.data } : { kind: "malformed" };
  }
  const worldwide = /^\/companies\/([^/]+)$/.exec(pathname);
  if (worldwide) {
    const domain = decodePathSegment(worldwide[1]);
    if (domain === null) return { kind: "malformed" };
    const parsed = companySeoLookupSchema.safeParse({ version: 1, kind: "worldwide", domain });
    return parsed.success ? { kind: "lookup", lookup: parsed.data } : { kind: "malformed" };
  }
  return { kind: "none" };
}

export async function handleCompanySeoEdge(request: Request, deps: CompanySeoEdgeDeps): Promise<Response> {
  const url = new URL(request.url);
  if (!isCompanySeoEdgePath(url.pathname) || url.protocol !== "https:" || url.hostname !== "skipwait.me") {
    return new Response("Not Found", { status: 404, headers: { "cache-control": "no-store" } });
  }
  if (!(deps.enabled ?? COMPANY_SEO_ENABLED)) return deps.originFetch(request);
  const route = parseCompanySeoRoute(url.pathname);
  if (route.kind === "none") return deps.originFetch(request);
  if (request.method !== "GET" && request.method !== "HEAD") return deps.originFetch(request);
  const now = deps.now ?? Date.now;
  const deadlineMs = deps.deadlineMs ?? COMPANY_SEO_EDGE_FETCH_DEADLINE_MS;
  if (route.kind === "malformed") {
    const nowMs = now();
    return respondWithDocument(request, notFoundDocument(nowMs), nowMs, deps, deadlineMs);
  }
  let result: ContainerReadResult;
  try {
    const response = await fetchWithDeadline(deps.containerFetch, containerDocumentRequest(route.lookup), deadlineMs);
    result = await readContainerResponse(response, route.lookup, now);
  } catch {
    return staleOrFallback(request, route.lookup, 503);
  }
  if (result.kind === "redirect") {
    const location = safeDirectoryRedirectPath(result.location, url);
    return location === null ? staleOrFallback(request, route.lookup, 503)
      : new Response(null, { status: 308, headers: { location, "cache-control": "no-store" } });
  }
  if (result.kind === "invalid") return staleOrFallback(request, route.lookup, 503);
  // D-536: an unlisted verified domain's live opening has a real company page at /explore/:slug. A listed
  // directory company always wins (the SEO directory resolves it before this), so only a directory
  // not_found asks whether that opening-only page exists; it renders through Pages with its own client data.
  if (route.lookup.kind === "directory" && result.document.state === "not_found") {
    const openingPage = await checkUnlistedOpeningPage(route.lookup.slug, deps, deadlineMs);
    if (openingPage === "page") return deps.originFetch(request);
    if (openingPage === "unavailable") return staleOrFallback(request, route.lookup, 503);
  }
  if (result.document.state === "unavailable") {
    const stale = await readStaleCopy(staleKeyOf(route.lookup));
    if (stale) return stale;
  }
  return respondWithDocument(request, result.document, result.evaluatedAtMs, deps, deadlineMs);
}

function notFoundDocument(nowMs: number): CompanySeoDocument {
  return createCompanySeoDocumentSchema(() => nowMs).parse({
    version: 1, state: "not_found",
    generatedAt: new Date(nowMs).toISOString(),
    validUntil: new Date(nowMs + 60_000).toISOString(),
    digest: "0".repeat(64), indexable: false,
  });
}

function containerDocumentRequest(lookup: CompanySeoLookup): Request {
  const key = lookup.kind === "directory" ? lookup.slug : lookup.domain;
  return new Request(`${CANONICAL_ORIGIN}/api/company-seo/${lookup.kind}/${encodeURIComponent(key)}`, {
    method: "GET", headers: { accept: JSON_TYPE }, redirect: "manual", cache: "no-store",
  });
}

type UnlistedOpeningPageCheck = "page" | "absent" | "unavailable";

function companyPageRequest(slug: string): Request {
  return new Request(`${CANONICAL_ORIGIN}/api/companies/${encodeURIComponent(slug)}`, {
    method: "GET", headers: { accept: JSON_TYPE }, redirect: "manual", cache: "no-store",
  });
}

/** D-536: /api/companies/:slug is the single gate for a real company page (listed, renamed or opening-only). */
async function checkUnlistedOpeningPage(
  slug: string,
  deps: CompanySeoEdgeDeps,
  deadlineMs: number,
): Promise<UnlistedOpeningPageCheck> {
  let response: Response;
  try {
    response = await fetchWithDeadline(deps.containerFetch, companyPageRequest(slug), deadlineMs);
  } catch {
    return "unavailable";
  }
  if (response.status === 404 || response.status === 400) {
    await discardBody(response);
    return "absent";
  }
  if (response.status !== 200 || mediaType(response.headers.get("content-type")) !== JSON_TYPE) {
    await discardBody(response);
    return "unavailable";
  }
  const declared = response.headers.get("content-length");
  if (declared !== null && Number(declared) > COMPANY_SEO_MAX_BYTES) {
    await discardBody(response);
    return "unavailable";
  }
  const text = await readBoundedText(response, COMPANY_SEO_MAX_BYTES);
  if (text === null) return "unavailable";
  let value: unknown;
  try { value = JSON.parse(text); } catch { return "unavailable"; }
  const parsed = companyDetailResponseSchema.safeParse(value);
  return parsed.success && parsed.data.company.slug === slug ? "page" : "unavailable";
}

/** The clock the container's answer is judged by. A document the container generated while handling this
 * request can sit slightly ahead of the Worker's clock; accept only that bounded skew, never a far-future one. */
function containerEvaluationTime(value: unknown, receivedAtMs: number): number {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return receivedAtMs;
  const generated = (value as { generatedAt?: unknown }).generatedAt;
  if (typeof generated !== "string") return receivedAtMs;
  const generatedMs = Date.parse(generated);
  if (!Number.isFinite(generatedMs) || generatedMs <= receivedAtMs) return receivedAtMs;
  return generatedMs - receivedAtMs <= COMPANY_SEO_EDGE_CLOCK_SKEW_MS ? generatedMs : receivedAtMs;
}

function mediaType(value: string | null): string {
  return (value ?? "").split(";")[0]?.trim().toLowerCase() ?? "";
}

async function fetchWithDeadline(
  fetchFn: (request: Request) => Promise<Response>,
  request: Request,
  deadlineMs: number,
): Promise<Response> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => { controller.abort(); reject(new Error("Company SEO edge deadline")); }, Math.max(1, deadlineMs));
  });
  try {
    return await Promise.race([fetchFn(new Request(request, { signal: controller.signal })), timeout]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

async function discardBody(response: Response): Promise<void> {
  try { await response.body?.cancel(); } catch { /* body already consumed or unavailable */ }
}

async function readBoundedText(response: Response, maxBytes: number): Promise<string | null> {
  if (!response.body) return null;
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let total = 0;
  let text = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) return text + decoder.decode();
      total += value.byteLength;
      if (total > maxBytes) { await reader.cancel(); return null; }
      text += decoder.decode(value, { stream: true });
    }
  } catch {
    return null;
  } finally {
    try { reader.releaseLock(); } catch { /* already released */ }
  }
}

async function readContainerResponse(
  response: Response,
  lookup: CompanySeoLookup,
  clock: () => number,
): Promise<ContainerReadResult> {
  if (response.status === 308) {
    const location = response.headers.get("location");
    await discardBody(response);
    return location === null ? { kind: "invalid" } : { kind: "redirect", location };
  }
  if (response.status !== 200 && response.status !== 404 && response.status !== 503) {
    await discardBody(response);
    return { kind: "invalid" };
  }
  if (mediaType(response.headers.get("content-type")) !== JSON_TYPE) {
    await discardBody(response);
    return { kind: "invalid" };
  }
  const declared = response.headers.get("content-length");
  if (declared !== null && Number(declared) > COMPANY_SEO_MAX_BYTES) {
    await discardBody(response);
    return { kind: "invalid" };
  }
  const text = await readBoundedText(response, COMPANY_SEO_MAX_BYTES);
  if (text === null) return { kind: "invalid" };
  let value: unknown;
  try { value = JSON.parse(text); } catch { return { kind: "invalid" }; }
  // Read the clock after the body arrives: the container built its document while handling this
  // request, so a time captured before the subrequest would reject every fresh 404/503 answer.
  const evaluatedAtMs = containerEvaluationTime(value, clock());
  const parsed = createCompanySeoDocumentSchema(() => evaluatedAtMs).safeParse(value);
  if (!parsed.success) return { kind: "invalid" };
  const document = parsed.data;
  const statusMatches = response.status === 200 ? document.state === "ready" || document.state === "empty"
    : response.status === 404 ? document.state === "not_found" : document.state === "unavailable";
  if (!statusMatches) return { kind: "invalid" };
  if (document.state !== "not_found") {
    const bound = lookup.kind === "directory"
      ? document.identity.kind === "directory" && document.identity.slug === lookup.slug
      : document.identity.kind === "worldwide" && document.identity.domain === lookup.domain;
    if (!bound) return { kind: "invalid" };
  }
  return { kind: "document", document, evaluatedAtMs };
}

function safeActionContext(params: URLSearchParams): { open?: "1"; post?: string } {
  const context: { open?: "1"; post?: string } = {};
  const open = params.getAll("open");
  if (open.length === 1 && open[0] === "1") context.open = "1";
  const post = params.getAll("post");
  if (post.length === 1) {
    const parsed = companySeoActionContextSchema.safeParse({ post: post[0] });
    if (parsed.success && parsed.data.post !== undefined) context.post = parsed.data.post;
  }
  return context;
}

function safeDirectoryRedirectPath(location: string, originalUrl: URL): string | null {
  let target: URL;
  try { target = new URL(location, CANONICAL_ORIGIN); } catch { return null; }
  if (target.origin !== CANONICAL_ORIGIN || target.username || target.password || target.hash || target.search !== "") return null;
  const match = /^\/explore\/([^/]+)$/.exec(target.pathname);
  if (!match) return null;
  const slug = decodePathSegment(match[1]);
  if (slug === null || !companySlugSchema.safeParse(slug).success) return null;
  const context = safeActionContext(originalUrl.searchParams);
  const query = new URLSearchParams();
  if (context.open) query.set("open", context.open);
  if (context.post) query.set("post", context.post);
  return `/explore/${slug}${query.size > 0 ? `?${query}` : ""}`;
}

function templateHeaders(request: Request): Headers {
  const headers = new Headers();
  headers.set("accept", HTML_TYPE);
  // PERF-explore-company-lcp (D-925): the edge rewrites #root and the head itself, so Pages only has to
  // return the pristine shell; without this marker the Pages Function also awaits the company APIs.
  headers.set("x-skipwait-company-shell", "1");
  const language = request.headers.get("accept-language");
  if (language) headers.set("accept-language", language);
  return headers;
}

function hasRootElement(text: string): boolean {
  return /<div\b[^>]*\bid\s*=\s*["']root["']/i.test(text);
}

async function fetchTemplate(request: Request, deps: CompanySeoEdgeDeps, deadlineMs: number): Promise<TemplateShell | null> {
  const templateRequest = new Request(request.url, {
    method: "GET", headers: templateHeaders(request), redirect: "manual", cache: "no-store",
  });
  try {
    const response = await fetchWithDeadline(deps.originFetch, templateRequest, deadlineMs);
    if (!response.ok || mediaType(response.headers.get("content-type")) !== HTML_TYPE) {
      await discardBody(response);
      return null;
    }
    const text = await readBoundedText(response, TEMPLATE_MAX_BYTES);
    if (text === null) return null;
    if (!/<head(?:\s|>)/i.test(text) || !hasRootElement(text)) return null;
    return { text, headers: new Headers(response.headers) };
  } catch {
    return null;
  }
}

interface RewriterGlobal {
  readonly HTMLRewriter?: new () => CompanySeoHtmlRewriter;
}

function defaultHtmlRewriter(): CompanySeoHtmlRewriter {
  const ctor = (globalThis as unknown as RewriterGlobal).HTMLRewriter;
  if (typeof ctor !== "function") throw new Error("HTMLRewriter is unavailable");
  return new ctor();
}

async function rewriteTemplate(template: TemplateShell, rendered: CompanySeoHtml, deps: CompanySeoEdgeDeps): Promise<string> {
  const rewriter = (deps.htmlRewriter ?? defaultHtmlRewriter)();
  for (const selector of REMOVED_SELECTORS) {
    rewriter.on(selector, { element: element => { element.remove(); } });
  }
  rewriter.on("div#root", { element: element => { element.setInnerContent(rendered.rootHtml, { html: true }); } });
  rewriter.on("head", { element: element => { element.append(renderCompanySeoHeadHtml(rendered), { html: true }); } });
  const copy = new Response(template.text, { status: 200, headers: { "content-type": "text/html; charset=utf-8" } });
  return await rewriter.transform(copy).text();
}

function successCacheControl(document: CompanySeoDocument, nowMs: number): string {
  if (document.state === "not_found" || document.state === "unavailable") return "no-store";
  const remaining = Date.parse(document.validUntil) - nowMs;
  const seconds = Math.max(0, Math.min(CACHE_SECONDS, Math.floor(remaining / 1000)));
  return `public, max-age=${seconds}, s-maxage=${seconds}`;
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, character => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[character] ?? character));
}

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
}

function matchesEtag(header: string | null, etag: string): boolean {
  if (!header) return false;
  return header.split(",").some(raw => {
    const value = raw.trim();
    return value === "*" || value === etag || value.replace(/^W\//, "") === etag;
  });
}

async function pageResponse(request: Request, body: string, status: number, headers: Headers): Promise<Response> {
  if (mediaType(headers.get("content-type")) !== HTML_TYPE) headers.set("content-type", "text/html; charset=utf-8");
  headers.delete("content-encoding");
  headers.delete("transfer-encoding");
  headers.delete("set-cookie");
  headers.delete("content-length");
  headers.set("content-length", String(new TextEncoder().encode(body).byteLength));
  const etag = `"${await sha256Hex(body)}"`;
  headers.set("etag", etag);
  if (status === 200 && matchesEtag(request.headers.get("if-none-match"), etag)) {
    const notModified = new Headers(headers);
    notModified.delete("content-length");
    notModified.delete("content-type");
    return new Response(null, { status: 304, headers: notModified });
  }
  if (request.method === "HEAD") return new Response(null, { status, headers });
  return new Response(body, { status, headers });
}

function baseHeaders(): Headers {
  return new Headers({
    "content-type": "text/html; charset=utf-8",
    "content-security-policy": "default-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
    "x-content-type-options": "nosniff",
    "x-frame-options": "DENY",
    "referrer-policy": "strict-origin-when-cross-origin",
  });
}

function standaloneHtml(rendered: CompanySeoHtml): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">`
    + renderCompanySeoHeadHtml(rendered) + `</head><body>${rendered.rootHtml}</body></html>`;
}

// DEPLOY-window-stale-page (owner, 22 Dec 2026): a container swap makes the company read answer 5xx for a minute
// or two. The last rendered copy for a company is kept in the shared cache under the same internal key
// functions/explore/[slug].ts uses, and served marked stale (no-store) when the read fails just now. A 404 never
// serves a stale copy: a company that has genuinely gone says so. With no cached copy the behaviour is unchanged.
const STALE_PREFIX = "https://skipwait.invalid/company-page-stale/";
const STALE_TTL_SECONDS = 86_400;
const staleKeyFor = (key: string) => new Request(`${STALE_PREFIX}${encodeURIComponent(key)}`, { method: "GET" });
const staleKeyOf = (lookup: CompanySeoLookup) => lookup.kind === "directory" ? lookup.slug : `domain:${lookup.domain}`;
const staleKeyOfDocument = (document: CompanySeoDocument) => document.state === "not_found" ? null
  : document.identity.kind === "directory" ? document.identity.slug : `domain:${document.identity.domain}`;

type StaleCache = { put(request: Request, response: Response): Promise<void>; match(request: Request): Promise<Response | undefined> };
function staleCache(): StaleCache | null {
  const store = (globalThis as { caches?: { default?: StaleCache } }).caches;
  return store?.default ?? null;
}

/** Keeps the rendered page as the last-known-good copy. Best effort: a cache that refuses never breaks the page. */
async function keepStaleCopy(key: string, html: string): Promise<void> {
  try {
    const cache = staleCache();
    if (!cache) return;
    await cache.put(staleKeyFor(key), new Response(html, {
      headers: { "content-type": "text/html; charset=utf-8", "cache-control": `public, max-age=${STALE_TTL_SECONDS}` },
    }));
  } catch { /* a page that rendered is not made worse by a cache that refused */ }
}

/** The last rendered copy for a company, marked stale, or null when there is none. */
async function readStaleCopy(key: string): Promise<Response | null> {
  try {
    const cache = staleCache();
    if (!cache) return null;
    const hit = await cache.match(staleKeyFor(key));
    if (!hit) return null;
    return new Response(await hit.text(), {
      status: 200,
      headers: {
        "content-type": "text/html; charset=utf-8",
        "cache-control": "no-store",
        "x-skipwait-stale": "1",
      },
    });
  } catch { return null; }
}

async function staleOrFallback(request: Request, lookup: CompanySeoLookup, status: 503 | 404): Promise<Response> {
  if (status === 503) {
    const stale = await readStaleCopy(staleKeyOf(lookup));
    if (stale) return stale;
  }
  return fallbackResponse(request, status);
}

async function fallbackResponse(request: Request, status: 503 | 404): Promise<Response> {
  const path = new URL(request.url).pathname;
  const notFound = status === 404;
  const title = notFound ? "Company not found" : "Company information unavailable";
  const heading = notFound ? "This company page wasn’t found." : "We couldn’t load this company’s current jobs.";
  const message = notFound
    ? "Search for a company to browse jobs and request a private referral."
    : "Try again or search for another company. Your name and resume stay private.";
  const body = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">`
    + `<meta name="robots" content="noindex,follow"><title>${escapeHtml(title)}</title></head><body><main>`
    + `<h1>${escapeHtml(heading)}</h1><p>${escapeHtml(message)}</p>`
    + `<p><a href="${escapeHtml(path)}">Try again</a> · <a href="/explore">Search for a company</a></p></main></body></html>`;
  const headers = baseHeaders();
  headers.set("cache-control", "no-store");
  headers.set("x-robots-tag", "noindex, follow");
  if (!notFound) headers.set("retry-after", String(RETRY_AFTER_SECONDS));
  return pageResponse(request, body, status, headers);
}

async function respondWithDocument(
  request: Request,
  document: CompanySeoDocument,
  nowMs: number,
  deps: CompanySeoEdgeDeps,
  deadlineMs: number,
): Promise<Response> {
  const rendered = renderCompanySeoHtml(document, nowMs);
  const status = document.state === "ready" || document.state === "empty" ? 200
    : document.state === "not_found" ? 404 : 503;
  const staleKey = staleKeyOfDocument(document);
  const template = await fetchTemplate(request, deps, deadlineMs);
  if (template === null) {
    if (document.state === "not_found" || document.state === "unavailable") {
      const headers = baseHeaders();
      headers.set("cache-control", "no-store");
      headers.set("x-robots-tag", "noindex, follow");
      if (document.state === "unavailable") headers.set("retry-after", String(RETRY_AFTER_SECONDS));
      return pageResponse(request, standaloneHtml(rendered), status, headers);
    }
    const stale = staleKey === null ? null : await readStaleCopy(staleKey);
    if (stale) return stale;
    return fallbackResponse(request, 503);
  }
  let html: string;
  try {
    html = await rewriteTemplate(template, rendered, deps);
  } catch {
    if (document.state === "not_found" || document.state === "unavailable") {
      const headers = baseHeaders();
      headers.set("cache-control", "no-store");
      headers.set("x-robots-tag", "noindex, follow");
      if (document.state === "unavailable") headers.set("retry-after", String(RETRY_AFTER_SECONDS));
      return pageResponse(request, standaloneHtml(rendered), status, headers);
    }
    const stale = staleKey === null ? null : await readStaleCopy(staleKey);
    if (stale) return stale;
    return fallbackResponse(request, 503);
  }
  const headers = new Headers(template.headers);
  for (const name of REMOVED_HEADERS) headers.delete(name);
  if (mediaType(headers.get("content-type")) !== HTML_TYPE) headers.set("content-type", "text/html; charset=utf-8");
  headers.set("cache-control", status === 200 ? successCacheControl(document, nowMs) : "no-store");
  if (document.state === "unavailable") headers.set("retry-after", String(RETRY_AFTER_SECONDS));
  if (status === 200 && staleKey !== null) await keepStaleCopy(staleKey, html);
  return pageResponse(request, html, status, headers);
}
