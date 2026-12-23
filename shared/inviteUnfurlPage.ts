import {
  INVITE_UNFURL_ENABLED, INVITE_UNFURL_PATH, inviteUnfurlRequestSchema,
  inviteUnfurlResponseSchema, renderInviteUnfurlHtml, type InviteUnfurlKind,
} from "./inviteUnfurl";

type Fetcher = { fetch: (input: Request | URL | string, init?: RequestInit) => Promise<Response> };
export type InviteUnfurlPageEnv = { API?: Fetcher; ASSETS?: Fetcher };
export interface InviteUnfurlPageContext {
  request: Request;
  params: Record<string, string | string[]>;
  env: InviteUnfurlPageEnv;
  next: () => Promise<Response>;
}

/** PERF-tokenised-entry: /fast and /refer serve their own preloaded token shells; /r stays on the app shell. */
const KIND_SHELL_PATH: Record<InviteUnfurlKind, string> = { fast: "/token-fast", refer: "/token-refer", invite: "/app-shell", share: "/token-share-card" };

const privateHeaders = {
  "cache-control": "private, no-store",
  "x-robots-tag": "noindex, nofollow, noarchive",
  "referrer-policy": "no-referrer",
};

async function fallback(context: InviteUnfurlPageContext): Promise<Response> {
  const response = await context.next();
  const headers = new Headers(response.headers);
  for (const [name, value] of Object.entries(privateHeaders)) headers.set(name, value);
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

/** A compromised or unexpected upstream cannot make the edge buffer an unbounded JSON response. */
async function readMetadata(response: Response) {
  if (!response.ok || !response.body) return null;
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let text = "";
  let bytes = 0;
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      bytes += chunk.value.byteLength;
      if (bytes > 4096) { await reader.cancel(); return null; }
      text += decoder.decode(chunk.value, { stream: true });
    }
    text += decoder.decode();
    const result = inviteUnfurlResponseSchema.safeParse(JSON.parse(text));
    return result.success ? result.data : null;
  } finally {
    reader.releaseLock();
  }
}

/** Shared by all three Pages routes; no browser cookie, identity, or arbitrary query is forwarded. */
export function createInviteUnfurlPage(kind: InviteUnfurlKind, options: { enabled?: boolean } = {}) {
  return async (context: InviteUnfurlPageContext): Promise<Response> => {
    if (!(options.enabled ?? INVITE_UNFURL_ENABLED) || context.request.method !== "GET") return context.next();
    const params = context.params;
    const input = kind === "refer"
      ? { kind, companySlug: params.companySlug, vanityAlias: params.vanityAlias }
      : kind === "fast" ? { kind, linkCode: params.linkCode } : { kind, token: params.token };
    const descriptor = inviteUnfurlRequestSchema.safeParse(input);
    const { API, ASSETS } = context.env;
    if (!descriptor.success || !API || !ASSETS) return fallback(context);
    const link = descriptor.data;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const hydrate = async (): Promise<Response | null> => {
        const url = new URL(INVITE_UNFURL_PATH, "https://skipwait.me");
        for (const [name, value] of Object.entries(link)) url.searchParams.set(name, value);
        const headers = new Headers({ accept: "application/json", "user-agent": "skipwait-invite-unfurl/1.0" });
        const clientIp = context.request.headers.get("cf-connecting-ip");
        if (clientIp) headers.set("x-forwarded-for", clientIp);
        const signal = controller.signal;
        const [metadataResponse, shellResponse] = await Promise.all([
          // Match the working /explore Pages client: a service-binding fetch takes headers and the abort
          // signal only (the extra redirect/cache/credentials modes made the live edge fall back always).
          API.fetch(url.href, { headers, signal }),
          ASSETS.fetch(new URL(KIND_SHELL_PATH[kind], context.request.url), { signal }),
        ]);
        const metadata = await readMetadata(metadataResponse);
        if (!metadata || !shellResponse.ok) return null;
        const html = renderInviteUnfurlHtml(await shellResponse.text(), link, metadata);
        return html ? new Response(html, { headers: { ...privateHeaders, "content-type": "text/html; charset=utf-8" } }) : null;
      };
      const deadline = new Promise<null>(resolve => {
        timer = setTimeout(() => {
          controller.abort();
          console.warn("[invite-unfurl] dependency_timeout");
          resolve(null);
        }, 2500);
      });
      const response = await Promise.race([hydrate(), deadline]);
      return response ?? fallback(context);
    } catch {
      // Never log a URL, token, company, thrown error or request headers.
      console.warn("[invite-unfurl] dependency_unavailable");
      return fallback(context);
    } finally {
      if (timer !== undefined) clearTimeout(timer);
    }
  };
}
