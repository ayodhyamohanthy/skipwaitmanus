/**
 * A `/.well-known/` path answers with its own file or a 404, never the app shell.
 *
 * `client/public/_headers` forces `Content-Type: application/json` on every
 * `/.well-known/*` path, so when a well-known file does not exist the single-page
 * app fallback hands back `index.html` labelled as JSON: 86 KB of HTML under a
 * JSON content type. A verifier reads that as a malformed document rather than a
 * miss, and every Digital Asset Links, domain-verification and app-link check
 * fails silently. The type is therefore not a usable signal here; the body is.
 *
 * Files that exist are returned untouched, so `security.txt` stays text/plain and
 * the `oauth-*` documents stay JSON. Only the shell becomes a 404.
 */

interface WellKnownEnv {
  ASSETS?: { fetch: (request: Request) => Promise<Response> };
}

const NOT_FOUND_BODY = JSON.stringify({ error: "not_found" });

export const onRequest: PagesFunction<WellKnownEnv> = async context => {
  const assets = context.env.ASSETS;
  if (!assets) return context.next();

  const response = await assets.fetch(context.request);
  if (response.status !== 200) return response;

  const body = await response.clone().text();
  if (!/^\s*<!doctype html/i.test(body)) return response;

  return new Response(NOT_FOUND_BODY, {
    status: 404,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "x-robots-tag": "noindex",
    },
  });
};
