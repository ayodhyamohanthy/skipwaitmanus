// Local edge smoke (SEO-company-edge, packet §4.4/§7): drives the real edge
// handler with real Request/Response objects and real local HTTP endpoints for
// the container and Pages origins. Run: pnpm exec tsx server/companySeoEdge.smoke.ts
// This proves the handler's origin fetch lands on the configured origin once
// (no recursion within the handler) with current shell assets and security
// headers. The Cloudflare route->origin behaviour itself still needs a
// deployed/sandbox check; this smoke does not claim that.
import { createServer, type RequestListener, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { handleCompanySeoEdge, type CompanySeoHtmlRewriter, type CompanySeoHtmlRewriterElement } from "../src/companySeoEdge";

class SmokeHtmlRewriter implements CompanySeoHtmlRewriter {
  private handlers: Array<{ selector: string; element?: (element: CompanySeoHtmlRewriterElement) => void }> = [];

  on(selector: string, handlers: { element?: (element: CompanySeoHtmlRewriterElement) => void }): CompanySeoHtmlRewriter {
    this.handlers.push({ selector, element: handlers.element });
    return this;
  }

  transform(response: Response): Response {
    const stream = new ReadableStream<Uint8Array>({
      start: async controller => {
        let html = await response.text();
        for (const handler of this.handlers) {
          if (!handler.element) continue;
          handler.element(smokeElement(html, handler.selector, next => { html = next; }));
        }
        controller.enqueue(new TextEncoder().encode(html));
        controller.close();
      },
    });
    return new Response(stream, { status: response.status, headers: response.headers });
  }
}

function smokeElement(html: string, selector: string, update: (next: string) => void): CompanySeoHtmlRewriterElement {
  const replace = (pattern: RegExp, replacement: string) => update(html.replace(pattern, () => replacement));
  const removeMatcher = (): RegExp => {
    if (selector === "title") return /<title\b[^>]*>[\s\S]*?<\/title>/gi;
    if (selector === "script#skipwait-company-seo-data") return /<script\b[^>]*\bid\s*=\s*["']skipwait-company-seo-data["'][^>]*>[\s\S]*?<\/script>/gi;
    if (selector === "script[data-skipwait-jsonld]") return /<script\b[^>]*\bdata-skipwait-jsonld\b[^>]*>[\s\S]*?<\/script>/gi;
    const attr = /^(link|meta)\[([a-z-]+)="([^"]+)"\]$/.exec(selector);
    if (attr) {
      const [, tag, name, value] = attr;
      return new RegExp(`<${tag}\\b[^>]*\\b${name}\\s*=\\s*["']${value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}["'][^>]*>`, "gi");
    }
    throw new Error(`smoke rewriter has no matcher for ${selector}`);
  };
  return {
    remove() { update(html.replace(removeMatcher(), "")); },
    setInnerContent(content) {
      if (selector !== "div#root") throw new Error(`smoke rewriter only supports root inner content, got ${selector}`);
      update(html.replace(/(<div\b[^>]*\bid\s*=\s*["']root["'][^>]*>)[\s\S]*?(<\/div>)/i, (_match, open: string, close: string) => open + content + close));
    },
    append(content) {
      if (selector !== "head") throw new Error(`smoke rewriter only supports head append, got ${selector}`);
      replace(/<\/head>/i, content + "</head>");
    },
  };
}

const SHELL = `<!doctype html>
<html lang="en"><head>
  <meta charset="UTF-8" />
  <title>Search jobs and ask a verified employee for a referral — skipwait.me</title>
  <meta name="description" content="Generic shell" />
  <link rel="canonical" href="https://skipwait.me/" />
  <link rel="stylesheet" href="/assets/index-current.css" />
  <script type="module" src="/assets/index-current.js"></script>
</head><body><div id="root"></div></body></html>`;
const SHELL_CSP = "default-src 'self'; script-src 'self' 'unsafe-inline'";

function listen(handler: RequestListener): Promise<{ server: Server; url: string }> {
  return new Promise((resolve, reject) => {
    const server = createServer(handler);
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address() as AddressInfo;
      resolve({ server, url: `http://127.0.0.1:${address.port}` });
    });
  });
}

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

async function main(): Promise<void> {
  const now = Date.now();
  const checkedAt = new Date(now - 5 * 60_000).toISOString();
  const document = {
    version: 1, state: "ready",
    identity: { kind: "directory", slug: "cedarworks", domain: "cedarworks.com" },
    canonicalPath: "/explore/cedarworks", name: "Cedarworks", officialWebsite: "https://cedarworks.com/",
    jobs: [{
      id: "role-1", sourceKey: "board-1", title: "Software engineer", locations: ["London"],
      level: 4, jobFunction: null, publishedAt: null,
      applyUrl: "https://cedarworks.com/careers/role-1",
    }],
    sources: [{ key: "board-1", provider: "greenhouse", boardUrl: "https://cedarworks.com/careers", checkedAt }],
    checkedAt, total: 1, truncated: false,
    generatedAt: new Date(now).toISOString(), validUntil: new Date(now + 60 * 60_000).toISOString(),
    digest: "a".repeat(64), indexable: true, presence: "present",
  };
  const containerSeen: Array<{ path: string; cookie: string | undefined; authorization: string | undefined }> = [];
  const pagesSeen: Array<{ path: string; cookie: string | undefined; authorization: string | undefined; method: string }> = [];

  const container = await listen((req, res) => {
    containerSeen.push({ path: req.url ?? "", cookie: req.headers.cookie, authorization: req.headers.authorization });
    if (req.url === "/api/company-seo/directory/cedarworks") {
      res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
      res.end(JSON.stringify(document));
      return;
    }
    if (req.url === "/api/company-seo/directory/reviewer" || req.url === "/api/company-seo/directory/no-such-company-zzz"
      || req.url === "/api/company-seo/directory/cedarworks-com-0123456789abcdef") {
      res.writeHead(404, { "content-type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({
        version: 1, state: "not_found",
        generatedAt: new Date(now).toISOString(), validUntil: new Date(now + 60_000).toISOString(),
        digest: "0".repeat(64), indexable: false,
      }));
      return;
    }
    if (req.url === "/api/companies/reviewer" || req.url === "/api/companies/cedarworks-com-0123456789abcdef") {
      const slug = req.url.endsWith("/reviewer") ? "reviewer" : "cedarworks";
      res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({
        company: {
          slug, name: slug === "reviewer" ? "reviewer.skipwait.me" : "Cedarworks", initials: slug === "reviewer" ? "RS" : "CW",
          industry: "", location: "", functions: [], blurb: "",
          domains: slug === "reviewer" ? ["reviewer.skipwait.me"] : ["cedarworks.com"], referrerPresence: "none",
        },
      }));
      return;
    }
    if (req.url === "/api/companies/cedarworks-com-0123456789abcdef/alias") {
      res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ slug: "cedarworks" }));
      return;
    }
    res.writeHead(404, { "content-type": "application/json" });
    res.end("{}");
  });
  const pages = await listen((req, res) => {
    pagesSeen.push({ path: req.url ?? "", cookie: req.headers.cookie, authorization: req.headers.authorization, method: req.method ?? "" });
    res.writeHead(200, { "content-type": "text/html; charset=utf-8", "content-security-policy": SHELL_CSP, "strict-transport-security": "max-age=15552000; includeSubDomains" });
    res.end(SHELL);
  });

  const toLocal = (baseUrl: string) => async (request: Request): Promise<Response> => {
    const target = new URL(request.url);
    return await fetch(`${baseUrl}${target.pathname}${target.search}`, {
      method: request.method, headers: request.headers, signal: request.signal,
    });
  };
  try {
    const response = await handleCompanySeoEdge(
      new Request("https://skipwait.me/explore/cedarworks", { headers: { cookie: "session=secret", authorization: "Bearer secret" } }),
      {
        enabled: true, now: () => now, deadlineMs: 5_000,
        containerFetch: toLocal(container.url), originFetch: toLocal(pages.url),
        htmlRewriter: () => new SmokeHtmlRewriter(),
      },
    );
    const html = await response.text();
    assert(response.status === 200, `expected 200, got ${response.status}`);
    assert(response.headers.get("content-security-policy") === SHELL_CSP, "origin CSP header was not preserved");
    assert(response.headers.get("strict-transport-security")?.includes("max-age=15552000") === true, "origin HSTS header was not preserved");
    assert(response.headers.get("content-encoding") === null, "rewritten response must not keep a stale encoding");
    assert(response.headers.get("content-length") === String(new TextEncoder().encode(html).byteLength), "content-length must match the rewritten body");
    assert(html.includes("How to get a referral at Cedarworks"), "missing company h1/title");
    assert(html.includes("Software engineer"), "missing checked-source job");
    assert(html.includes('href="/assets/index-current.css"') && html.includes('src="/assets/index-current.js"'), "current Pages asset URLs were not preserved");
    assert(html.includes('id="skipwait-company-seo-data"') && html.includes('<meta name="robots" content="index,follow">'), "missing bootstrap or metadata");
    assert(html.split("<title>").length - 1 === 1, "expected a single title");
    assert(containerSeen.length === 1 && containerSeen[0].path === "/api/company-seo/directory/cedarworks", "container did not receive one document read");
    assert(containerSeen[0].cookie === undefined && containerSeen[0].authorization === undefined, "container request leaked credentials");
    assert(pagesSeen.length === 1 && pagesSeen[0].path === "/explore/cedarworks" && pagesSeen[0].method === "GET", "origin did not receive one Pages template read (recursion check)");
    assert(pagesSeen[0].cookie === undefined && pagesSeen[0].authorization === undefined, "origin template request leaked credentials");
    console.log("PASS enabled edge door: container=1 pages=1 (no recursion), credentials stripped, assets/CSP preserved, h1/jobs/canonical/metadata present");

    containerSeen.length = 0;
    pagesSeen.length = 0;
    const openingResponse = await handleCompanySeoEdge(
      new Request("https://skipwait.me/explore/reviewer"),
      {
        enabled: true, now: () => now, deadlineMs: 5_000,
        containerFetch: toLocal(container.url), originFetch: toLocal(pages.url),
        htmlRewriter: () => new SmokeHtmlRewriter(),
      },
    );
    assert(openingResponse.status === 200, `opening-only pass-through expected 200, got ${openingResponse.status}`);
    assert((await openingResponse.text()) === SHELL, "opening-only page must pass through to Pages unchanged");
    const openingContainerPaths = containerSeen.map(seen => seen.path);
    const openingPagePaths = pagesSeen.map(seen => seen.path);
    assert(openingContainerPaths.length === 2
      && openingContainerPaths[0] === "/api/company-seo/directory/reviewer"
      && openingContainerPaths[1] === "/api/companies/reviewer", "container must read the directory answer and then the public company gate once");
    assert(containerSeen.every(seen => seen.cookie === undefined && seen.authorization === undefined), "container requests leaked credentials");
    assert(pagesSeen.length === 1 && openingPagePaths[0] === "/explore/reviewer" && pagesSeen[0].method === "GET", "Pages must receive the opening-only page request unchanged");
    console.log("PASS unlisted opening page: directory 404 -> public company gate 200 -> Pages passthrough, credentials stripped");

    containerSeen.length = 0;
    pagesSeen.length = 0;
    const missingResponse = await handleCompanySeoEdge(
      new Request("https://skipwait.me/explore/no-such-company-zzz"),
      {
        enabled: true, now: () => now, deadlineMs: 5_000,
        containerFetch: toLocal(container.url), originFetch: toLocal(pages.url),
        htmlRewriter: () => new SmokeHtmlRewriter(),
      },
    );
    const missingHtml = await missingResponse.text();
    assert(missingResponse.status === 404, `unknown directory company expected 404, got ${missingResponse.status}`);
    assert(missingHtml.includes("Company not found") && missingHtml.includes('<meta name="robots" content="noindex,follow">'), "unknown directory company must render the real 404 page");
    assert(containerSeen.map(seen => seen.path).join(",") === "/api/company-seo/directory/no-such-company-zzz,/api/companies/no-such-company-zzz", "the public company gate must run once and find no page");
    console.log("PASS unknown directory company: container 404 + company gate 404 -> real noindex 404 page, not the 503 fallback");

    containerSeen.length = 0;
    pagesSeen.length = 0;
    const retiredResponse = await handleCompanySeoEdge(
      new Request("https://skipwait.me/explore/cedarworks-com-0123456789abcdef"),
      {
        enabled: true, now: () => now, deadlineMs: 5_000,
        containerFetch: toLocal(container.url), originFetch: toLocal(pages.url),
        htmlRewriter: () => new SmokeHtmlRewriter(),
      },
    );
    assert(retiredResponse.status === 301, `retired directory slug expected 301, got ${retiredResponse.status}`);
    assert(retiredResponse.headers.get("location") === "https://skipwait.me/explore/cedarworks", "retired directory slug must redirect to the current /explore address");
    assert(containerSeen.map(seen => seen.path).join(",")
      === "/api/company-seo/directory/cedarworks-com-0123456789abcdef,/api/companies/cedarworks-com-0123456789abcdef,/api/companies/cedarworks-com-0123456789abcdef/alias",
      "edge must read the directory answer, the renamed company gate and the alias once");
    assert(pagesSeen.length === 0, "a retired-slug redirect must not need the Pages origin");
    assert(containerSeen.every(seen => seen.cookie === undefined && seen.authorization === undefined), "retired-slug container requests leaked credentials");
    console.log("PASS retired directory slug: directory 404 -> renamed company gate -> alias 301 to the current address");

    containerSeen.length = 0;
    pagesSeen.length = 0;
    const offResponse = await handleCompanySeoEdge(
      new Request("https://skipwait.me/explore/cedarworks", { method: "HEAD" }),
      { enabled: false, containerFetch: toLocal(container.url), originFetch: toLocal(pages.url) },
    );
    assert(offResponse.status === 200, `off passthrough expected 200, got ${offResponse.status}`);
    assert(containerSeen.length === 0, "feature-off must not call the container");
    const offRequest = pagesSeen.at(-1);
    assert(pagesSeen.length === 1 && offRequest !== undefined && offRequest.method === "HEAD", "feature-off must pass the original request to Pages once");
    assert((await offResponse.text()) === "", "HEAD passthrough body must be empty");
    console.log("PASS feature-off passthrough: Pages received the original HEAD request once and the container was never called");
    console.log("NOTE Cloudflare route->origin delivery on the deployed Worker remains a separate verification; this smoke proves the handler's local origin path only.");
  } finally {
    await new Promise<void>(resolve => container.server.close(() => resolve()));
    await new Promise<void>(resolve => pages.server.close(() => resolve()));
  }
}

main().catch(error => {
  console.error("FAIL", error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
