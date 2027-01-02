#!/usr/bin/env node
/**
 * GATE-route-guard (31 Dec 2026): the gate runs journeys against the container, and the container is not what
 * production serves documents from.
 *
 * Production routing, read from wrangler.jsonc rather than restated here: the Worker (and so the container behind it)
 * answers `skipwait.me/api/*`, `skipwait.me/companies/*`, `skipwait.me/explore/*` and the sitemaps; src/worker.ts:134
 * states the same allowlist in code (`allowedPath = companySeoPath || url.pathname.startsWith("/api/") || sitemapPath`).
 * Every other document is answered by Pages, including /jobs/*, whose functions/jobs/[id].ts is a Pages Function. And
 * the two document routes the Worker does answer do not serve the container's HTML either - src/companySeoEdge.ts
 * rewrites the *Pages* shell with data read from the container binding.
 *
 * So a journey that navigates to a Pages route is testing a document the container never serves in production. The first
 * full run under the old shard plan proved what that costs: 22 failures across two shards, all client journeys
 * (One Tap, the install bar, the mobile shell, the plans page), none of them a product defect and none of them fixable
 * by changing the image.
 *
 * This proxy sits in front of the container. It forwards everything, except a *document* request (the browser asking
 * for HTML) whose path is outside the allowlist: that one is answered here with a page that names the path and the
 * allowlist it was checked against, so the journey fails with a message a person can act on rather than with a flaky
 * timeout. Requests for assets are forwarded - a page that is in scope still needs its CSS and JS.
 *
 * The allowlist is derived from wrangler.jsonc at start-up. It is deliberately not a hand-written list: the reason this
 * mechanism was chosen over classifying 130 spec files is that a list of files drifts from the routing and this cannot.
 *
 *   node scripts/gateRouteGuard.mjs --target http://127.0.0.1:3100 --port 3101 [--allow /extra/prefix]
 */
import { createServer, request as httpRequest } from "node:http";
import { appendFileSync, readFileSync } from "node:fs";

/** Path prefixes the Worker answers on the zone, derived from wrangler.jsonc's routes for skipwait.me. */
export function allowlistFromWrangler(text, zone = "skipwait.me") {
  const prefixes = new Set();
  const patterns = [...text.matchAll(/"pattern"\s*:\s*"([^"]+)"/g)].map(match => match[1]);
  for (const pattern of patterns) {
    const [host, path] = pattern.split("/", 2).length === 2 ? [pattern.slice(0, pattern.indexOf("/")), pattern.slice(pattern.indexOf("/"))] : [pattern, ""];
    if (host !== zone || !path) continue;
    // `skipwait.me/api/*` -> `/api/`; an exact path like `skipwait.me/sitemap.xml` stays exact.
    prefixes.add(path.endsWith("/*") ? path.slice(0, -1) : path);
  }
  return [...prefixes].sort();
}

/** True when this path is one the Worker answers, so the container is the right place for it in production too. */
export function inScope(pathname, allow) {
  return allow.some(prefix => {
    if (!prefix.endsWith("/")) return pathname === prefix;
    // `skipwait.me/explore/*` names the subtree; the bare path is the same route and must not be treated as a
    // different one, or the guard would call /explore out of scope while /explore/ is in it.
    return pathname.startsWith(prefix) || pathname === prefix.slice(0, -1);
  });
}

const OUT_OF_SCOPE_PAGE = (pathname, allow) => `<!doctype html><html><head><meta charset="utf-8"><title>Gate route guard</title></head>
<body style="font:16px/1.5 system-ui;padding:24px">
<h1>The gate cannot represent this route</h1>
<p>This journey navigated to <code>${pathname}</code>, which production serves from Cloudflare Pages, not from the
container image this gate tests. The gate's verdicts are about the container, so a journey on this route measures a
document no user receives from it.</p>
<p>The Worker's allowlist, derived from <code>wrangler.jsonc</code>, is:</p>
<ul>${allow.map(prefix => `<li><code>${prefix}</code></li>`).join("")}</ul>
<p>Recorded as a scope gap for this gate, not as a product defect. See the pull request that introduced this guard.</p>
</body></html>`;

export function guardServer({ target, allow, log = () => {}, record = false }) {
  const targetUrl = new URL(target);
  return createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://guard.invalid");
    // GATE-document-test-is-not-a-navigation (owner, 1 Jan 2027): this test asks whether the client would accept HTML,
    // which is not the same as asking whether this is a navigation. A manifest fetch carries an Accept header that
    // includes text/html, so /manifest.webmanifest was refused as a document in the record-mode run and appeared in the
    // inventory next to /ask. Harmless there - the journey continued - but the list is read by people, and one entry in
    // it that is not a route invites the reader to doubt the rest. Narrowing the test (Sec-Fetch-Dest, or a path
    // allowlist for assets) is its own change; this is the note so the next reader does not have to rediscover it.
    const isDocument = (req.headers.accept ?? "").includes("text/html");
    if (isDocument && !inScope(url.pathname, allow)) {
      log({ path: url.pathname, allow });
      // GATE-scope-record (owner, 1 Jan 2027): record mode serves the document from the container anyway, so a journey
      // that would stop at its first refusal runs to the end and the inventory of what the suite needs is complete
      // rather than only as far as each journey got. It is off unless asked for, because a guard that serves
      // out-of-scope documents by default quietly stops being a guard.
      if (!record) {
        const body = OUT_OF_SCOPE_PAGE(url.pathname, allow);
        res.writeHead(418, { "content-type": "text/html; charset=utf-8", "content-length": Buffer.byteLength(body) });
        res.end(body);
        return;
      }
    }
    const upstream = httpRequest(
      {
        hostname: targetUrl.hostname,
        port: targetUrl.port || 80,
        path: req.url,
        method: req.method,
        // GATE-transparent-host (1 Jan 2027): the guard forwards the browser's Host, not the container's. Production's
        // Worker forwards the real host, so a route that builds absolute URLs from it - /sitemap*.xml does exactly that
        // - was handed the container's own 127.0.0.1:3100 here and answered with URLs for an address no user has. Run
        // 53083851124 failed company-seo's sitemap assertion on that difference alone.
        headers: { ...req.headers },
      },
      response => {
        res.writeHead(response.statusCode ?? 502, response.headers);
        response.pipe(res);
      },
    );
    upstream.on("error", error => {
      res.writeHead(502, { "content-type": "text/plain" });
      res.end(`gate route guard: upstream ${target} failed: ${error.message}`);
    });
    req.pipe(upstream);
  });
}

function arg(name, fallback) {
  const index = process.argv.indexOf(`--${name}`);
  return index === -1 ? fallback : process.argv[index + 1];
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const target = arg("target", "http://127.0.0.1:3100");
  const port = Number(arg("port", "3101"));
  const extra = process.argv.flatMap((value, index) => (process.argv[index - 1] === "--allow" ? [value] : []));
  const allow = [...allowlistFromWrangler(readFileSync("wrangler.jsonc", "utf8")), ...extra];
  if (!allow.length) {
    console.error("gate route guard: wrangler.jsonc yielded no routes for skipwait.me, refusing to guard with an empty allowlist");
    process.exit(1);
  }
  // GATE-scope-as-a-class (owner, 1 Jan 2027): a refused document used to be a ::warning a human had to notice in a
  // log. It is a fact about the run, so it is written as one: one JSON line per refusal, with the instant, to the file
  // the classifier reads, so a journey that failed on a route this gate cannot represent is counted and named apart
  // from a journey that failed on the site.
  const scopeLog = arg("scope-log", "");
  const log = ({ path }) => {
    const line = { at: Date.now(), path };
    console.warn(`gate-scope ${JSON.stringify(line)}`);
    if (scopeLog) appendFileSync(scopeLog, `${JSON.stringify(line)}\n`);
  };
  const record = process.argv.includes("--record");
  guardServer({
    target,
    allow,
    log,
    record,
  }).listen(port, "127.0.0.1", () => {
    console.log(`gate route guard on http://127.0.0.1:${port} -> ${target}; allowlist: ${allow.join(" ")}`);
  });
}
