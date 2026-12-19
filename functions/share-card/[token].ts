// A share-card URL whose token cannot be a real token (same shape check the API
// uses: 16-64 letters, digits or dashes) must answer 404, not the SPA's 200.
// Well-formed tokens still render the app, which asks the API and shows the
// unavailable state itself. No API call is made here, so no view is recorded twice.
const OPAQUE_SHARE_TOKEN = /^[a-zA-Z0-9-]{16,64}$/;

export function isWellFormedShareToken(value: string): boolean {
  return OPAQUE_SHARE_TOKEN.test(value);
}

type ShareCardEnv = { ASSETS?: { fetch(input: Request | URL | string, init?: RequestInit): Promise<Response> } };

export const onRequest: PagesFunction<ShareCardEnv> = async context => {
  const token = String(context.params.token ?? "");
  if (isWellFormedShareToken(token)) {
    // PERF-tokenised-entry: a well-formed token still renders the app, now from its own preloaded bare
    // shell (token-share-card.html) instead of the landing fallback. The shell holds no token or link data.
    const shell = context.env?.ASSETS && context.request
      ? await context.env.ASSETS.fetch(new URL("/token-share-card", context.request.url)).catch(() => null)
      : null;
    if (shell?.ok) return shell;
    return context.next();
  }
  const response = await context.next();
  const headers = new Headers(response.headers);
  headers.set("X-Robots-Tag", "noindex");
  return new Response(response.body, { status: 404, headers });
};
