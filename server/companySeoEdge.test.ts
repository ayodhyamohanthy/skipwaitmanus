// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  companySeoMetadata, createCompanySeoDocumentSchema,
  type CompanySeoDocument, type CompanySeoLookup,
} from "../shared/companySeo";
import { COMPANY_SEO_CRITICAL_CSS } from "../shared/companySeoCriticalCss";
import { inLayerBase } from "../shared/criticalCssInjection";
import {
  COMPANY_SEO_EDGE_FETCH_DEADLINE_MS, handleCompanySeoEdge,
  isCompanySeoEdgePath, parseCompanySeoRoute,
  type CompanySeoEdgeDeps, type CompanySeoHtmlRewriter, type CompanySeoHtmlRewriterElement,
} from "../src/companySeoEdge";

const NOW = Date.parse("2026-12-16T10:00:00.000Z");
const CHECKED = "2026-12-16T09:55:00.000Z";
const GENERATED = "2026-12-16T10:00:00.000Z";
const EXPIRES = "2026-12-16T15:55:00.000Z";
const SERIALIZED_NOW = new Date(NOW).toISOString();

const TEMPLATE = `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>Search jobs and ask a verified employee for a referral — skipwait.me</title>
  <meta name="description" content="Generic skipwait description" />
  <link rel="canonical" href="https://skipwait.me/" />
  <meta name="robots" content="index,follow" />
  <meta property="og:title" content="Generic title" />
  <meta property="og:description" content="Generic description" />
  <meta property="og:url" content="https://skipwait.me/" />
  <meta name="twitter:title" content="Generic title" />
  <meta name="twitter:description" content="Generic description" />
  <link rel="stylesheet" href="/assets/index-abc123.css" />
  <script type="module" src="/assets/index-def456.js"></script>
</head>
<body>
  <div id="root"></div>
  <script id="app-boot" src="/assets/boot.js"></script>
</body>
</html>`;

const TEMPLATE_HEADERS: Record<string, string> = {
  "content-type": "text/html; charset=utf-8",
  "content-security-policy": "default-src 'self'; script-src 'self' 'unsafe-inline'",
  "strict-transport-security": "max-age=15552000; includeSubDomains",
  "x-frame-options": "DENY",
  "x-content-type-options": "nosniff",
  "referrer-policy": "strict-origin-when-cross-origin",
  "set-cookie": "session=must-not-leak",
  "content-encoding": "gzip",
  "content-length": "999999",
  etag: '"origin-etag"',
  "x-robots-tag": "noindex, follow",
};

type IdentifiedDocument = Exclude<CompanySeoDocument, { state: "not_found" }>;

function ready(overrides: Partial<IdentifiedDocument> = {}): IdentifiedDocument {
  return {
    version: 1, state: "ready",
    identity: { kind: "directory", slug: "cedarworks", domain: "cedarworks.com" },
    canonicalPath: "/explore/cedarworks", name: "Cedarworks", officialWebsite: "https://cedarworks.com/",
    jobs: [{
      id: "role-1", sourceKey: "board-1", title: "Software engineer", locations: ["London", "Remote"],
      level: 4, jobFunction: null, publishedAt: "2026-12-15T09:00:00.000Z",
      applyUrl: "https://boards.greenhouse.io/cedarworks/jobs/1",
    }],
    sources: [{
      key: "board-1", provider: "greenhouse",
      boardUrl: "https://boards.greenhouse.io/cedarworks", checkedAt: CHECKED,
    }],
    checkedAt: CHECKED, total: 1, truncated: false,
    generatedAt: GENERATED, validUntil: EXPIRES, digest: "a".repeat(64),
    indexable: true, presence: "present", demand: { state: "count", people: 5 },
    ...overrides,
  } as IdentifiedDocument;
}

function notFound(nowMs = NOW): CompanySeoDocument {
  return createCompanySeoDocumentSchema(() => nowMs).parse({
    version: 1, state: "not_found", generatedAt: new Date(nowMs).toISOString(),
    validUntil: new Date(nowMs + 60_000).toISOString(), digest: "0".repeat(64), indexable: false,
  });
}

function unavailable(nowMs = NOW): IdentifiedDocument {
  return ready({
    state: "unavailable", jobs: [], sources: [], checkedAt: null,
    total: null, truncated: false, indexable: false, demand: undefined,
  } as Partial<IdentifiedDocument>);
}

/** A small jsdom-backed implementation of the exact HTMLRewriter surface the edge uses.
 * Handlers match the supplied CSS selectors in registration order; inserted content is not re-processed. */
class TestHtmlRewriter implements CompanySeoHtmlRewriter {
  private handlers: Array<{ selector: string; element?: (element: CompanySeoHtmlRewriterElement) => void }> = [];

  on(selector: string, handlers: { element?: (element: CompanySeoHtmlRewriterElement) => void }): CompanySeoHtmlRewriter {
    this.handlers.push({ selector, element: handlers.element });
    return this;
  }

  transform(response: Response): Response {
    const stream = new ReadableStream<Uint8Array>({
      start: async controller => {
        const text = await response.text();
        const dom = new DOMParser().parseFromString(text, "text/html");
        for (const handler of this.handlers) {
          if (!handler.element) continue;
          for (const node of Array.from(dom.querySelectorAll(handler.selector))) {
            if (!(node instanceof Element)) continue;
            handler.element({
              remove() { node.remove(); },
              setInnerContent(content, options) {
                if (options?.html) node.innerHTML = content;
                else node.textContent = content;
              },
              append(content, options) {
                if (options?.html) (node as HTMLElement).insertAdjacentHTML("beforeend", content);
                else node.appendChild(node.ownerDocument.createTextNode(content));
              },
            });
          }
        }
        const doctype = dom.doctype ? `<!doctype ${dom.doctype.name}>\n` : "";
        controller.enqueue(new TextEncoder().encode(doctype + dom.documentElement.outerHTML));
        controller.close();
      },
    });
    return new Response(stream, { status: response.status, headers: response.headers });
  }
}

function jsonResponse(document: CompanySeoDocument, status = 200): Response {
  return new Response(JSON.stringify(document), {
    status, headers: { "content-type": "application/json; charset=utf-8" },
  });
}

function templateResponse(): Response {
  return new Response(TEMPLATE, { status: 200, headers: TEMPLATE_HEADERS });
}

function makeDeps(overrides: Partial<CompanySeoEdgeDeps> = {}) {
  const containerFetch = overrides.containerFetch ?? vi.fn(async (_request: Request) => jsonResponse(ready()));
  const originFetch = overrides.originFetch ?? vi.fn(async (_request: Request) => templateResponse());
  const deps: CompanySeoEdgeDeps = {
    enabled: true, now: () => NOW, deadlineMs: 1_000,
    htmlRewriter: () => new TestHtmlRewriter(),
    lastGoodDocuments: new Map(),
    ...overrides, containerFetch, originFetch,
  };
  return { deps, containerFetch: containerFetch as ReturnType<typeof vi.fn>, originFetch: originFetch as ReturnType<typeof vi.fn> };
}

function parse(html: string): Document {
  return new DOMParser().parseFromString(html, "text/html");
}

function singleMetadata(dom: Document) {
  return {
    titles: dom.querySelectorAll("title").length,
    descriptions: dom.querySelectorAll('meta[name="description"]'),
    robots: dom.querySelectorAll('meta[name="robots"]'),
    canonicals: dom.querySelectorAll('link[rel="canonical"]'),
    ogTitles: dom.querySelectorAll('meta[property="og:title"]'),
    ogDescriptions: dom.querySelectorAll('meta[property="og:description"]'),
    ogUrls: dom.querySelectorAll('meta[property="og:url"]'),
    twitterTitles: dom.querySelectorAll('meta[name="twitter:title"]'),
    twitterDescriptions: dom.querySelectorAll('meta[name="twitter:description"]'),
    bootstraps: dom.querySelectorAll("script#skipwait-company-seo-data"),
    jsonLd: dom.querySelectorAll("script[data-skipwait-jsonld]"),
  };
}

const requestUrl = "https://skipwait.me/explore/cedarworks";
const directoryLookup: CompanySeoLookup = { version: 1, kind: "directory", slug: "cedarworks" };

describe("company SEO route parsing and boundary", () => {
  it("recognizes only the bounded company route families", () => {
    expect(isCompanySeoEdgePath("/explore/cedarworks")).toBe(true);
    expect(isCompanySeoEdgePath("/companies/cedarworks.com")).toBe(true);
    // The Worker route family admits the bare index too; the handler passes it straight to Pages.
    expect(isCompanySeoEdgePath("/explore")).toBe(true);
    expect(isCompanySeoEdgePath("/companies")).toBe(true);
    expect(isCompanySeoEdgePath("/about")).toBe(false);
    expect(isCompanySeoEdgePath("/api/company-seo/directory/cedarworks")).toBe(false);
    expect(isCompanySeoEdgePath("/jobs")).toBe(false);
  });

  it("parses canonical directory slugs and normalized worldwide hosts", () => {
    expect(parseCompanySeoRoute("/explore/cedarworks")).toEqual({ kind: "lookup", lookup: directoryLookup });
    expect(parseCompanySeoRoute("/companies/CedarWorks.com")).toEqual({
      kind: "lookup", lookup: { version: 1, kind: "worldwide", domain: "cedarworks.com" },
    });
    expect(parseCompanySeoRoute("/companies/cedarworks.com/")).toEqual({ kind: "none" });
    expect(parseCompanySeoRoute("/explore/cedarworks/extra")).toEqual({ kind: "none" });
    expect(parseCompanySeoRoute("/explore/")).toEqual({ kind: "none" });
  });

  it.each([
    "/explore/BAD_SLUG", "/explore/cedar%2Fworks", "/explore/%2e%2e", "/explore/%E0%A4%A",
    "/companies/127.0.0.1", "/companies/gmail.com", "/companies/bad%2Fdomain.com", "/companies/%E0%A4%A",
  ])("marks malformed company identities without trusting them: %s", pathname => {
    expect(parseCompanySeoRoute(pathname)).toEqual({ kind: "malformed" });
  });

  it("rejects non-company paths and noncanonical hosts before any subrequest", async () => {
    const { deps, containerFetch, originFetch } = makeDeps();
    for (const pathname of ["/api/internal/jobs/tick", "/about", "/jobs", "/"]) {
      const response = await handleCompanySeoEdge(new Request(`https://skipwait.me${pathname}`), deps);
      expect(response.status).toBe(404);
      expect(response.headers.get("cache-control")).toBe("no-store");
    }
    for (const url of ["https://skipwait.tech/explore/cedarworks", "https://www.skipwait.me/explore/cedarworks", "http://skipwait.me/explore/cedarworks", "https://evil.example/explore/cedarworks"]) {
      const response = await handleCompanySeoEdge(new Request(url), deps);
      expect(response.status).toBe(404);
      expect(response.headers.get("cache-control")).toBe("no-store");
    }
    expect(containerFetch).not.toHaveBeenCalled();
    expect(originFetch).not.toHaveBeenCalled();
  });
});

describe("feature-off passthrough", () => {
  it("passes directory and worldwide traffic to Pages unchanged and never calls the container", async () => {
    const passthrough = new Response("origin response", { status: 200, headers: { "content-type": "text/html", "x-origin": "pages" } });
    const { deps, containerFetch, originFetch } = makeDeps({
      enabled: false, originFetch: vi.fn(async () => passthrough),
    });
    for (const url of [requestUrl, "https://skipwait.me/companies/cedarworks.com"]) {
      const request = new Request(url, { headers: { cookie: "keep=1" } });
      const response = await handleCompanySeoEdge(request, deps);
      expect(response).toBe(passthrough);
      expect(originFetch).toHaveBeenCalledWith(request);
    }
    expect(containerFetch).not.toHaveBeenCalled();
    expect(COMPANY_SEO_EDGE_FETCH_DEADLINE_MS).toBeGreaterThan(0);
  });

  it("leaves non-company shapes and non-GET/HEAD methods on the origin path", async () => {
    const { deps, containerFetch, originFetch } = makeDeps();
    const sentinel = new Response("pages", { status: 404 });
    originFetch.mockResolvedValue(sentinel);
    for (const url of ["https://skipwait.me/explore/cedarworks/", "https://skipwait.me/explore/a/b", "https://skipwait.me/explore"]) {
      expect(await handleCompanySeoEdge(new Request(url), deps)).toBe(sentinel);
    }
    const post = new Request(requestUrl, { method: "POST", body: "x" });
    expect(await handleCompanySeoEdge(post, deps)).toBe(sentinel);
    expect(originFetch).toHaveBeenCalledWith(post);
    expect(containerFetch).not.toHaveBeenCalled();
  });
});

describe("directory company door with the feature on", () => {
  it("reads the strict document from the container and renders canonical HTML without JavaScript", async () => {
    const { deps, containerFetch, originFetch } = makeDeps();
    const response = await handleCompanySeoEdge(new Request(requestUrl, { headers: { cookie: "session=secret", authorization: "Bearer secret" } }), deps);
    expect(response.status).toBe(200);
    const [documentRequest] = containerFetch.mock.calls[0];
    expect(documentRequest.url).toBe("https://skipwait.me/api/company-seo/directory/cedarworks");
    expect(documentRequest.method).toBe("GET");
    expect(documentRequest.headers.get("accept")).toBe("application/json");
    expect(documentRequest.headers.get("cookie")).toBeNull();
    expect(documentRequest.headers.get("authorization")).toBeNull();
    const [templateRequest] = originFetch.mock.calls[0];
    expect(templateRequest.url).toBe("https://skipwait.me/explore/cedarworks");
    expect(templateRequest.method).toBe("GET");
    expect(templateRequest.headers.get("cookie")).toBeNull();
    expect(templateRequest.headers.get("authorization")).toBeNull();
    // D-925: the edge rewrites the company door itself, so its template read asks Pages for the
    // pristine shell only instead of waiting for a full company render.
    expect(templateRequest.headers.get("x-skipwait-company-shell")).toBe("1");

    const html = await response.text();
    const dom = parse(html);
    const metadata = companySeoMetadata(ready(), NOW);
    expect(metadata.canonicalUrl).toBe("https://skipwait.me/explore/cedarworks");
    expect(dom.querySelector("h1")?.textContent).toBe(metadata.h1);
    expect(dom.querySelector("h2#company-seo-jobs")?.textContent).toBe("Jobs at Cedarworks");
    expect(dom.querySelector('[aria-label="Careers-site jobs"] a')?.getAttribute("href")).toBe(ready().jobs[0].applyUrl);
    expect(dom.body.textContent).toContain("London · Remote");
    expect(dom.body.textContent).toContain("Source 1: greenhouse careers source");
    // COMPANY-presence-label-consistent (D-10000000): the edge-rendered company page uses the company-page presence line.
    expect(dom.body.textContent).toContain("Verified referrers have joined");
    expect(dom.body.textContent).not.toContain("Referrers here");
    expect(dom.body.textContent).toContain("5 people");
    expect(dom.querySelector('[data-company-seo-primary]')?.getAttribute("href")).toBe("/explore/cedarworks?open=1");
    expect(dom.querySelector('[data-company-seo-invitation]')?.getAttribute("href")).toBe("/refer");

    const meta = singleMetadata(dom);
    expect(meta.titles).toBe(1);
    expect(dom.title).toBe(metadata.title);
    expect(meta.descriptions).toHaveLength(1);
    expect(meta.descriptions[0].getAttribute("content")).toBe(metadata.description);
    expect(meta.robots).toHaveLength(1);
    expect(meta.robots[0].getAttribute("content")).toBe("index,follow");
    expect(meta.canonicals).toHaveLength(1);
    expect(meta.canonicals[0].getAttribute("href")).toBe("https://skipwait.me/explore/cedarworks");
    expect(meta.ogTitles).toHaveLength(1);
    expect(meta.ogDescriptions).toHaveLength(1);
    expect(meta.ogUrls[0].getAttribute("content")).toBe("https://skipwait.me/explore/cedarworks");
    expect(meta.twitterTitles).toHaveLength(1);
    expect(meta.twitterDescriptions).toHaveLength(1);
    expect(meta.bootstraps).toHaveLength(1);
    expect(meta.bootstraps[0].getAttribute("type")).toBe("application/json");
    expect(JSON.parse(meta.bootstraps[0].textContent ?? "")).toEqual(ready());
    expect(meta.jsonLd).toHaveLength(1);
    expect(JSON.parse(meta.jsonLd[0].textContent ?? "")["@graph"][0]["@type"]).toBe("CollectionPage");
    expect(meta.descriptions[0].getAttribute("content")).not.toContain("5 people");

    // Current Pages assets, inline shell and security headers survive unchanged.
    expect(dom.querySelector('link[rel="stylesheet"]')?.getAttribute("href")).toBe("/assets/index-abc123.css");
    expect(dom.querySelector('script[type="module"]')?.getAttribute("src")).toBe("/assets/index-def456.js");
    expect(dom.querySelector("#app-boot")?.getAttribute("src")).toBe("/assets/boot.js");
    expect(response.headers.get("content-security-policy")).toBe(TEMPLATE_HEADERS["content-security-policy"]);
    expect(response.headers.get("strict-transport-security")).toBe(TEMPLATE_HEADERS["strict-transport-security"]);
    expect(response.headers.get("x-frame-options")).toBe(TEMPLATE_HEADERS["x-frame-options"]);
    expect(response.headers.get("x-content-type-options")).toBe(TEMPLATE_HEADERS["x-content-type-options"]);
    expect(response.headers.get("referrer-policy")).toBe(TEMPLATE_HEADERS["referrer-policy"]);

    // No session-dependent material, reconciled validators, bounded shared cache.
    expect(response.headers.get("set-cookie")).toBeNull();
    expect(response.headers.get("content-encoding")).toBeNull();
    expect(response.headers.get("x-robots-tag")).toBeNull();
    expect(response.headers.get("etag")).not.toBe('"origin-etag"');
    const etag = response.headers.get("etag") ?? "";
    expect(etag).toMatch(/^"[a-f0-9]{64}"$/);
    expect(response.headers.get("content-length")).toBe(String(new TextEncoder().encode(html).byteLength));
    expect(response.headers.get("cache-control")).toBe("public, max-age=60, s-maxage=60");
  });

  it("caps the shared lifetime at the remaining source validity and never exceeds sixty seconds", async () => {
    const soon = ready({ validUntil: new Date(NOW + 25_000).toISOString() });
    const { deps } = makeDeps({ containerFetch: vi.fn(async () => jsonResponse(soon)) });
    const response = await handleCompanySeoEdge(new Request(requestUrl), deps);
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("public, max-age=25, s-maxage=25");

    const later = makeDeps({ now: () => NOW + 20_000, containerFetch: vi.fn(async () => jsonResponse(soon)) });
    const responseLater = await handleCompanySeoEdge(new Request(requestUrl), later.deps);
    expect(responseLater.headers.get("cache-control")).toBe("public, max-age=5, s-maxage=5");
  });

  it("revalidates with ETag and keeps HEAD semantics identical to GET", async () => {
    const { deps, originFetch } = makeDeps();
    const getResponse = await handleCompanySeoEdge(new Request(requestUrl), deps);
    const body = await getResponse.text();
    const etag = getResponse.headers.get("etag") ?? "";
    const head = await handleCompanySeoEdge(new Request(requestUrl, { method: "HEAD" }), makeDeps().deps);
    expect(head.status).toBe(200);
    expect(await head.text()).toBe("");
    expect(head.headers.get("etag")).toBe(etag);
    expect(head.headers.get("content-length")).toBe(String(new TextEncoder().encode(body).byteLength));
    expect(head.headers.get("cache-control")).toBe(getResponse.headers.get("cache-control"));
    expect(originFetch.mock.calls[0][0].method).toBe("GET");

    const cached = await handleCompanySeoEdge(new Request(requestUrl, { headers: { "if-none-match": etag } }), deps);
    expect(cached.status).toBe(304);
    expect(await cached.text()).toBe("");
    expect(cached.headers.get("etag")).toBe(etag);
    expect(cached.headers.get("cache-control")).toBe(getResponse.headers.get("cache-control"));
  });

  it("renders an honest empty worldwide door and an unavailable retry page with explicit statuses", async () => {
    const emptyWorldwide = ready({
      state: "empty", jobs: [], sources: [], total: 0, truncated: false, indexable: false,
      identity: { kind: "worldwide", domain: "cedarworks.com" }, canonicalPath: "/companies/cedarworks.com",
      presence: "unknown", demand: undefined,
    } as Partial<IdentifiedDocument>);
    const empty = makeDeps({ containerFetch: vi.fn(async () => jsonResponse(emptyWorldwide)) });
    const response = await handleCompanySeoEdge(new Request("https://skipwait.me/companies/cedarworks.com"), empty.deps);
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toMatch(/^public, max-age=\d+, s-maxage=\d+$/);
    const dom = parse(await response.text());
    expect(dom.querySelector('meta[name="robots"]')?.getAttribute("content")).toBe("noindex,follow");
    expect(dom.querySelector("h1")?.textContent).toBe("How to get a referral at Cedarworks");
    expect(dom.querySelector('[data-company-seo-primary]')?.getAttribute("href")).toBe("/explore?q=cedarworks.com");
    expect(dom.querySelector('link[rel="canonical"]')?.getAttribute("href")).toBe("https://skipwait.me/companies/cedarworks.com");
    expect(dom.body.textContent).toContain("We can’t read Cedarworks’ job list yet. Its jobs may be on its own careers site.");
    expect(dom.body.textContent).not.toContain("successful careers check");
    expect(empty.containerFetch.mock.calls[0][0].url).toBe("https://skipwait.me/api/company-seo/worldwide/cedarworks.com");

    // COMPANY-seo-thin-page (owner, 22 Dec 2026): an unavailable document is the company's own thin page, not the
    // "Company information unavailable" error page. It answers 200 no-store and keeps the action on it.
    const unavailableDeps = makeDeps({ containerFetch: vi.fn(async () => jsonResponse(unavailable(), 503)) });
    const unavailableResponse = await handleCompanySeoEdge(new Request(requestUrl), unavailableDeps.deps);
    expect(unavailableResponse.status).toBe(200);
    expect(unavailableResponse.headers.get("cache-control")).toBe("no-store");
    expect(unavailableResponse.headers.get("retry-after")).toBeNull();
    const unavailableDom = parse(await unavailableResponse.text());
    expect(unavailableDom.querySelector('meta[name="robots"]')?.getAttribute("content")).toBe("noindex,follow");
    expect(unavailableDom.querySelector('[role="alert"]')?.textContent).toContain("We couldn’t reach Cedarworks’s careers board just now, so we can’t say yet which jobs it lists.");
    expect(unavailableDom.body.textContent).not.toContain("Check your connection");
    expect(unavailableDom.querySelector('[role="alert"] a')?.getAttribute("href")).toBe("/explore/cedarworks");
    expect(unavailableDom.querySelector("h1")?.textContent).toBe("How to get a referral at Cedarworks");
  });

  // The live defect of 22 Dec: /explore/deel answered 503 "Company information unavailable" for hours. The container
  // had already changed to answer a known-but-ungathered company with its own thin page on a 200, and the edge still
  // treated that 200 as a mismatched document and replaced it with the error page.
  it("renders the container's thin page when the unavailable document arrives on a 200", async () => {
    const { deps } = makeDeps({ containerFetch: vi.fn(async () => jsonResponse(unavailable(), 200)) });
    const response = await handleCompanySeoEdge(new Request(requestUrl), deps);
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("retry-after")).toBeNull();
    const dom = parse(await response.text());
    expect(dom.querySelector("h1")?.textContent).toBe("How to get a referral at Cedarworks");
    expect(dom.querySelector('[data-company-seo-state="unavailable"]')).not.toBeNull();
    expect(dom.querySelector('meta[name="robots"]')?.getAttribute("content")).toBe("noindex,follow");
    expect(dom.body.textContent).toContain("We couldn’t reach Cedarworks’s careers board just now");
    expect(dom.body.textContent).not.toContain("We couldn’t load this company’s current jobs.");
  });

  it("renders a hidden/unknown company as a real 404 with noindex, not home-page HTML", async () => {
    const { deps } = makeDeps({ containerFetch: vi.fn(async () => jsonResponse(notFound(), 404)) });
    const response = await handleCompanySeoEdge(new Request(requestUrl), deps);
    expect(response.status).toBe(404);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const dom = parse(await response.text());
    expect(dom.querySelector("h1")?.textContent).toBe("Company not found");
    expect(dom.querySelector('meta[name="robots"]')?.getAttribute("content")).toBe("noindex,follow");
    expect(dom.querySelector('link[rel="canonical"]')).toBeNull();
    expect(dom.querySelector('meta[property="og:url"]')).toBeNull();
    expect(dom.querySelector('[data-company-seo-primary]')?.getAttribute("href")).toBe("/explore");
    expect(singleMetadata(dom).canonicals).toHaveLength(0);
    expect(singleMetadata(dom).ogUrls).toHaveLength(0);
  });

  it("handles malformed company paths as 404 without calling the container", async () => {
    const { deps, containerFetch } = makeDeps();
    const response = await handleCompanySeoEdge(new Request("https://skipwait.me/explore/BAD_SLUG"), deps);
    expect(response.status).toBe(404);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const dom = parse(await response.text());
    expect(dom.querySelector("h1")?.textContent).toBe("Company not found");
    expect(dom.querySelector('meta[name="robots"]')?.getAttribute("content")).toBe("noindex,follow");
    expect(containerFetch).not.toHaveBeenCalled();
  });

  it("renders a container not_found document generated during the request as a real 404, not the 503 fallback", async () => {
    let clock = NOW;
    const { deps } = makeDeps({
      now: () => clock,
      containerFetch: vi.fn(async () => {
        // The container builds its document after receiving the request, a few milliseconds after the edge started waiting.
        clock += 25;
        return jsonResponse(notFound(clock), 404);
      }),
    });
    const response = await handleCompanySeoEdge(new Request(requestUrl), deps);
    expect(response.status).toBe(404);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const dom = parse(await response.text());
    expect(dom.querySelector("h1")?.textContent).toBe("Company not found");
    expect(dom.querySelector('[data-company-seo-state="not_found"]')).not.toBeNull();
  });

  it("tolerates a small Worker/container clock skew on a container document and fails closed beyond it", async () => {
    const withinSkew = makeDeps({ containerFetch: vi.fn(async () => jsonResponse(notFound(NOW + 1_000), 404)) });
    const accepted = await handleCompanySeoEdge(new Request(requestUrl), withinSkew.deps);
    expect(accepted.status).toBe(404);
    expect(parse(await accepted.text()).querySelector("h1")?.textContent).toBe("Company not found");

    const farFuture = makeDeps({ containerFetch: vi.fn(async () => jsonResponse(notFound(NOW + 120_000), 404)) });
    const rejected = await handleCompanySeoEdge(new Request(requestUrl), farFuture.deps);
    expect(rejected.status).toBe(503);
    expect(rejected.headers.get("cache-control")).toBe("no-store");
    expect(parse(await rejected.text()).querySelector("h1")?.textContent).toBe("We couldn’t load this company’s current jobs.");
  });

  it("renders a container unavailable document generated during the request with its state page", async () => {
    let clock = NOW;
    const { deps } = makeDeps({
      now: () => clock,
      containerFetch: vi.fn(async () => {
        clock += 25;
        return jsonResponse({
          ...unavailable(),
          generatedAt: new Date(clock).toISOString(),
          validUntil: new Date(clock + 60_000).toISOString(),
        }, 503);
      }),
    });
    const response = await handleCompanySeoEdge(new Request(requestUrl), deps);
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("retry-after")).toBeNull();
    const dom = parse(await response.text());
    expect(dom.querySelector('[data-company-seo-state="unavailable"]')).not.toBeNull();
    expect(dom.querySelector('[role="alert"]')?.textContent).toContain("We couldn’t reach Cedarworks’s careers board just now, so we can’t say yet which jobs it lists.");
    expect(dom.body.textContent).not.toContain("Check your connection");
  });

  it("passes a D-536 opening-only company page through to Pages instead of rendering a 404", async () => {
    const openingCompany = {
      slug: "reviewer", name: "reviewer.skipwait.me", initials: "RS",
      industry: "", location: "", functions: [], blurb: "",
      domains: ["reviewer.skipwait.me"], referrerPresence: "none",
    };
    const pages = new Response("<!doctype html><html><body><div id=\"root\"></div></body></html>", {
      status: 200, headers: { "content-type": "text/html; charset=utf-8", "x-origin": "pages" },
    });
    const containerFetch = vi.fn(async (request: Request) => {
      if (request.url === "https://skipwait.me/api/company-seo/directory/reviewer") return jsonResponse(notFound(), 404);
      if (request.url === "https://skipwait.me/api/companies/reviewer") {
        return new Response(JSON.stringify({ company: openingCompany }), {
          status: 200, headers: { "content-type": "application/json; charset=utf-8" },
        });
      }
      throw new Error(`unexpected container request: ${request.url}`);
    });
    const originFetch = vi.fn(async (_request: Request) => pages);
    const { deps } = makeDeps({ containerFetch, originFetch });
    const request = new Request("https://skipwait.me/explore/reviewer", {
      headers: { cookie: "session=keep", authorization: "Bearer keep" },
    });
    const response = await handleCompanySeoEdge(request, deps);
    expect(response).toBe(pages);
    expect(originFetch).toHaveBeenCalledTimes(1);
    expect(originFetch).toHaveBeenCalledWith(request);
    expect(containerFetch).toHaveBeenCalledTimes(2);
    const pageRequest = containerFetch.mock.calls[1][0] as Request;
    expect(pageRequest.method).toBe("GET");
    expect(pageRequest.headers.get("accept")).toBe("application/json");
    expect(pageRequest.headers.get("cookie")).toBeNull();
    expect(pageRequest.headers.get("authorization")).toBeNull();
  });

  it("renders the edge's real 404 page for an unknown directory slug when no unlisted opening page exists", async () => {
    const containerFetch = vi.fn(async (request: Request) => {
      if (request.url === "https://skipwait.me/api/companies/no-such-company-zzz") {
        return new Response(JSON.stringify({ error: "This door doesn't lead anywhere" }), {
          status: 404, headers: { "content-type": "application/json; charset=utf-8" },
        });
      }
      return jsonResponse(notFound(), 404);
    });
    const { deps, originFetch } = makeDeps({ containerFetch });
    const response = await handleCompanySeoEdge(new Request("https://skipwait.me/explore/no-such-company-zzz"), deps);
    expect(response.status).toBe(404);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const dom = parse(await response.text());
    expect(dom.querySelector("h1")?.textContent).toBe("Company not found");
    expect(dom.querySelector('[data-company-seo-state="not_found"]')).not.toBeNull();
    expect(containerFetch).toHaveBeenCalledTimes(2);
    const [seoRequest, pageRequest] = containerFetch.mock.calls.map(call => call[0] as Request);
    expect(seoRequest.url).toBe("https://skipwait.me/api/company-seo/directory/no-such-company-zzz");
    expect(pageRequest.url).toBe("https://skipwait.me/api/companies/no-such-company-zzz");
    expect(pageRequest.headers.get("cookie")).toBeNull();
    expect(pageRequest.headers.get("authorization")).toBeNull();
    expect(originFetch).toHaveBeenCalledTimes(1);
    expect((originFetch.mock.calls[0][0] as Request).headers.get("cookie")).toBeNull();
  });

  it("keeps the real 404 for an unknown worldwide door without probing the company page endpoint", async () => {
    const containerFetch = vi.fn(async (_request: Request) => jsonResponse(notFound(), 404));
    const { deps } = makeDeps({ containerFetch });
    const response = await handleCompanySeoEdge(new Request("https://skipwait.me/companies/no-such-domain-zzz.com"), deps);
    expect(response.status).toBe(404);
    expect(containerFetch).toHaveBeenCalledTimes(1);
    expect((containerFetch.mock.calls[0][0] as Request).url).toBe("https://skipwait.me/api/company-seo/worldwide/no-such-domain-zzz.com");
    expect(parse(await response.text()).querySelector("h1")?.textContent).toBe("Company not found");
  });

  it("answers an honest 503 when the opening-page check cannot be read or disagrees", async () => {
    const throwing = makeDeps({
      containerFetch: vi.fn(async (request: Request) => {
        if (request.url === "https://skipwait.me/api/companies/reviewer") throw new Error("container down");
        return jsonResponse(notFound(), 404);
      }),
    });
    const failed = await handleCompanySeoEdge(new Request("https://skipwait.me/explore/reviewer"), throwing.deps);
    expect(failed.status).toBe(503);
    expect(failed.headers.get("cache-control")).toBe("no-store");
    expect(failed.headers.get("retry-after")).toBe("60");

    const wrongSlug = makeDeps({
      containerFetch: vi.fn(async (request: Request) => {
        if (request.url === "https://skipwait.me/api/companies/reviewer") {
          return new Response(JSON.stringify({ company: { slug: "other", name: "x", initials: "X", industry: "", location: "", functions: [], blurb: "", domains: ["other.com"] } }), {
            status: 200, headers: { "content-type": "application/json; charset=utf-8" },
          });
        }
        return jsonResponse(notFound(), 404);
      }),
    });
    const mismatched = await handleCompanySeoEdge(new Request("https://skipwait.me/explore/reviewer"), wrongSlug.deps);
    expect(mismatched.status).toBe(503);
    expect(mismatched.headers.get("cache-control")).toBe("no-store");
  });

  it("escapes hostile company and job text in the head, root and bootstrap script", async () => {
    const hostile = 'Cedar </script><img src=x onerror="alert(1)"> & \'quoted\' \u2028 \u2029 end';
    const doc = ready({
      name: hostile,
      jobs: [{
        ...ready().jobs[0], title: hostile, locations: [hostile],
        applyUrl: 'https://boards.greenhouse.io/cedarworks/jobs/1?q="quoted"&next=</script><svg/onload=alert(1)>',
      }],
    });
    const { deps } = makeDeps({ containerFetch: vi.fn(async () => jsonResponse(doc)) });
    const response = await handleCompanySeoEdge(new Request(requestUrl), deps);
    const html = await response.text();
    const dom = parse(html);
    // PERF-explore-company-lcp: the page now carries two elements of its own - the inlined critical style and the
    // noscript fallback sheet - so the escaping proof names them and counts them exactly, rather than excluding them
    // with a :not(). A negative selector would only prove that nothing WITHOUT the marker exists and would allow any
    // number WITH it; counting the total and then checking which one it is closes that.
    const styles = Array.from(dom.querySelectorAll("style"));
    expect(styles).toHaveLength(1);
    expect(styles[0].hasAttribute("data-skipwait-company-critical")).toBe(true);
    expect(styles[0].textContent).toBe(inLayerBase(COMPANY_SEO_CRITICAL_CSS));
    const fallbacks = Array.from(dom.querySelectorAll("link[data-skipwait-company-fallback]"));
    expect(fallbacks).toHaveLength(1);
    expect(fallbacks[0].getAttribute("rel")).toBe("stylesheet");
    expect(fallbacks[0].parentElement?.tagName.toLowerCase()).toBe("noscript");
    // Everything else in this list must be absent: a hostile company or job name cannot create an element.
    expect(dom.querySelectorAll('img, svg, iframe, [onerror], [onload]:not([data-skipwait-company-sheet]), style:not([data-skipwait-company-critical])')).toHaveLength(0);
    expect(dom.querySelector("title")?.textContent).toBe(`How to get a referral at ${hostile}`);
    expect(dom.querySelector("h1")?.textContent).toBe(`How to get a referral at ${hostile}`);
    expect(dom.querySelector("h3")?.textContent).toBe(hostile);
    const bootstrap = JSON.parse(dom.querySelector("script#skipwait-company-seo-data")?.textContent ?? "");
    expect(bootstrap).toEqual(doc);
    for (const script of Array.from(dom.querySelectorAll("script[data-skipwait-jsonld], script#skipwait-company-seo-data"))) {
      const text = script.textContent ?? "";
      for (const character of ["<", ">", "&", "\u2028", "\u2029"]) expect(text).not.toContain(character);
      expect(text).toContain("\\u003c/script\\u003e");
    }
  });
});

describe("EXPLORE-clean-slugs retired directory address at the edge (D-1195)", () => {
  const retired = "cedarworks-com-0123456789abcdef";
  const retiredUrl = `https://skipwait.me/explore/${retired}`;
  const renamed = {
    slug: "cedarworks", name: "Cedarworks", initials: "CW", industry: "", location: "",
    functions: [], blurb: "", domains: ["cedarworks.com"], referrerPresence: "none",
  };
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
    status, headers: { "content-type": "application/json; charset=utf-8" },
  });
  function retiredDeps(aliasResponse: () => Response) {
    const containerFetch = vi.fn(async (request: Request) => {
      if (request.url === `https://skipwait.me/api/companies/${retired}`) return json({ company: renamed });
      if (request.url === `https://skipwait.me/api/companies/${retired}/alias`) return aliasResponse();
      return jsonResponse(notFound(), 404);
    });
    return { ...makeDeps({ containerFetch }), containerFetch };
  }

  it("answers 301 to the renamed /explore address for a retired slug instead of 503", async () => {
    const { deps, containerFetch, originFetch } = retiredDeps(() => json({ slug: "cedarworks" }));
    const response = await handleCompanySeoEdge(new Request(retiredUrl), deps);
    expect(response.status).toBe(301);
    expect(response.headers.get("location")).toBe("https://skipwait.me/explore/cedarworks");
    expect(response.headers.get("cache-control")).toBe("public, max-age=300");
    expect(await response.text()).toBe("");
    expect(originFetch).not.toHaveBeenCalled();
    expect(containerFetch.mock.calls.map(call => (call[0] as Request).url)).toEqual([
      `https://skipwait.me/api/company-seo/directory/${retired}`,
      `https://skipwait.me/api/companies/${retired}`,
      `https://skipwait.me/api/companies/${retired}/alias`,
    ]);
    for (const [request] of containerFetch.mock.calls) {
      expect((request as Request).headers.get("cookie")).toBeNull();
      expect((request as Request).headers.get("authorization")).toBeNull();
    }
  });

  it("keeps only the safe action context on the retired-slug 301", async () => {
    const { deps } = retiredDeps(() => json({ slug: "cedarworks" }));
    const response = await handleCompanySeoEdge(new Request(`${retiredUrl}?open=1&post=42&next=https://evil.example`), deps);
    expect(response.status).toBe(301);
    expect(response.headers.get("location")).toBe("https://skipwait.me/explore/cedarworks?open=1&post=42");
  });

  it.each([
    ["answers 404", () => json({ error: "not found" }, 404)],
    ["answers 500", () => new Response("nope", { status: 500 })],
    ["answers non-JSON", () => new Response("<html>", { status: 200, headers: { "content-type": "text/html" } })],
    ["answers a malformed slug", () => json({ slug: "Cedar Works" })],
    ["answers the requested slug itself", () => json({ slug: retired })],
    ["throws", () => { throw new Error("container down"); }],
  ])("keeps the honest 503 when the alias read %s", async (_label, aliasResponse) => {
    const { deps, originFetch } = retiredDeps(aliasResponse as () => Response);
    const response = await handleCompanySeoEdge(new Request(retiredUrl), deps);
    expect(response.status).toBe(503);
    expect(response.headers.get("location")).toBeNull();
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("retry-after")).toBe("60");
    expect(originFetch).not.toHaveBeenCalled();
  });
});

describe("unsafe container answers fail closed", () => {
  it.each([
    ["wrong status", () => new Response(JSON.stringify(ready()), { status: 500, headers: { "content-type": "application/json" } })],
    ["wrong content type", () => new Response(JSON.stringify(ready()), { status: 200, headers: { "content-type": "text/html" } })],
    ["invalid JSON", () => new Response("{not json", { status: 200, headers: { "content-type": "application/json" } })],
    ["mismatched identity", () => jsonResponse(ready({ identity: { kind: "directory", slug: "other", domain: "other.com" }, canonicalPath: "/explore/other" }))],
    ["expired document", () => jsonResponse(ready({ validUntil: new Date(NOW - 1_000).toISOString() }))],
    ["stale source", () => jsonResponse(ready({ checkedAt: "2026-12-16T03:59:59.000Z", sources: [{ ...ready().sources[0], checkedAt: "2026-12-16T03:59:59.000Z" }] }))],
    ["private extra field", () => jsonResponse({ ...ready(), requesterEmail: "private@cedarworks.com" })],
    ["not-found state on 200", () => jsonResponse(notFound())],
    ["oversized declared body", () => new Response("{}", { status: 200, headers: { "content-type": "application/json", "content-length": String(300 * 1024) } })],
  ])("answers 503 no-store with retry and search for a %s", async (_label, makeResponse) => {
    const { deps } = makeDeps({ containerFetch: vi.fn(async () => makeResponse()) });
    const response = await handleCompanySeoEdge(new Request(requestUrl), deps);
    expect(response.status).toBe(503);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("retry-after")).toBe("60");
    const dom = parse(await response.text());
    expect(dom.querySelector('meta[name="robots"]')?.getAttribute("content")).toBe("noindex,follow");
    expect(dom.body.textContent).toContain("Try again");
    expect(dom.querySelector('a[href="/explore"]')).not.toBeNull();
  });

  // STYLE-company-failure-page (main's operator, 29 Dec 2026): the failure page is a document the edge builds itself, so it
  // has no shell to inherit a stylesheet from. Reported from production on 28 Dec: /explore/wipro answered the 503
  // as bare browser HTML - black serif text, blue underlined links, no product. It must paint with the product's
  // own rules and still offer both ways out.
  it("paints the failure page with the product's own rules instead of bare browser HTML", async () => {
    const { deps } = makeDeps({ containerFetch: vi.fn(async () => { throw new Error("network down"); }) });
    const response = await handleCompanySeoEdge(new Request(requestUrl), deps);
    expect(response.status).toBe(503);
    const dom = parse(await response.text());
    expect(dom.querySelector("style[data-skipwait-company-critical]")?.textContent).toBe(inLayerBase(COMPANY_SEO_CRITICAL_CSS));
    const main = dom.querySelector("main");
    expect(main?.getAttribute("class")).toContain("mx-auto max-w-[696px]");
    expect(main?.getAttribute("data-company-seo-state")).toBe("unavailable");
    expect(dom.querySelector("nav[aria-label='Breadcrumb']")).not.toBeNull();
    const retry = dom.querySelector(`a[href="${new URL(requestUrl).pathname}"]`);
    expect(retry?.textContent).toBe("Try again");
    expect(retry?.getAttribute("class")).toContain("rounded-g-control bg-g-ink");
    expect([...dom.querySelectorAll('a[href="/explore"]')].map(link => link.textContent)).toContain("Search for a company");
    // The same pin the snapshot carries: a class this page paints with must have its rule in the inlined copy, so
    // nothing on the failure page is left to the browser's own styles.
    const tokens = new Set<string>();
    for (const match of dom.body.innerHTML.matchAll(/class="([^"]*)"/g)) {
      for (const token of match[1].split(/\s+/)) if (token) tokens.add(token);
    }
    const selectorFor = (token: string) => "." + token.replace(/[:[\]()/.,%#]/g, character => `\\${character}`);
    expect([...tokens].filter(token => token !== "text-g-title" && !COMPANY_SEO_CRITICAL_CSS.includes(selectorFor(token)))).toEqual([]);
  });

  it("answers 503 no-store when the container request fails or times out", async () => {
    const failed = makeDeps({ containerFetch: vi.fn(async () => { throw new Error("network down"); }) });
    const failedResponse = await handleCompanySeoEdge(new Request(requestUrl), failed.deps);
    expect(failedResponse.status).toBe(503);
    expect(failedResponse.headers.get("cache-control")).toBe("no-store");
    expect(failedResponse.headers.get("retry-after")).toBe("60");
    expect(failed.originFetch).not.toHaveBeenCalled();

    const hanging = makeDeps({ deadlineMs: 5, containerFetch: vi.fn(() => new Promise<Response>(() => {})) });
    const timedOut = await handleCompanySeoEdge(new Request(requestUrl), hanging.deps);
    expect(timedOut.status).toBe(503);
    expect(timedOut.headers.get("cache-control")).toBe("no-store");
    expect(hanging.originFetch).not.toHaveBeenCalled();
  });

  it("answers the thin page when the Pages shell cannot be read, never the generic fallback", async () => {
    const failed = makeDeps({ originFetch: vi.fn(async () => new Response("origin error", { status: 500, headers: { "content-type": "text/plain" } })) });
    const response = await handleCompanySeoEdge(new Request(requestUrl), failed.deps);
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("x-skipwait-company-thin")).toBe("1");
    const dom = parse(await response.text());
    expect(dom.body.textContent).toContain("Cedarworks");
    expect(dom.body.textContent).not.toContain("load this company");
    // The thin page is built from the same class-based snapshot, so it needs the same rules inlined.
    expect(dom.querySelector("style[data-skipwait-company-critical]")?.textContent).toBe(inLayerBase(COMPANY_SEO_CRITICAL_CSS));
    expect(dom.querySelector('meta[name="robots"]')?.getAttribute("content")).toBe("noindex,follow");

    const hanging = makeDeps({ deadlineMs: 5, originFetch: vi.fn(() => new Promise<Response>(() => {})) });
    const timedOut = await handleCompanySeoEdge(new Request(requestUrl), hanging.deps);
    expect(timedOut.status).toBe(200);
    expect(timedOut.headers.get("cache-control")).toBe("no-store");
    expect(timedOut.headers.get("x-skipwait-company-thin")).toBe("1");
  });

  it("answers the page this isolate already rendered when the container is replaced during a cutover", async () => {
    const warm = makeDeps();
    const first = await handleCompanySeoEdge(new Request(requestUrl), warm.deps);
    expect(first.status).toBe(200);

    const cutover = makeDeps({
      lastGoodDocuments: warm.deps.lastGoodDocuments,
      containerFetch: vi.fn(async () => { throw new Error("container replaced"); }),
    });
    const response = await handleCompanySeoEdge(new Request(requestUrl), cutover.deps);
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("x-skipwait-company-stale")).toBe("1");
    expect(response.headers.get("retry-after")).toBeNull();
    const dom = parse(await response.text());
    expect(dom.body.textContent).toContain("Cedarworks");
    expect(dom.body.textContent).not.toContain("load this company");
    expect(dom.querySelector('meta[name="robots"]')?.getAttribute("content")).toBe("noindex,follow");
    // The deadline still holds: a degraded page makes no second network read.
    expect(cutover.originFetch).not.toHaveBeenCalled();
  });

  it("keeps failing closed when the container is replaced for a company this isolate never rendered", async () => {
    const { deps } = makeDeps({ containerFetch: vi.fn(async () => { throw new Error("container replaced"); }) });
    const response = await handleCompanySeoEdge(new Request(requestUrl), deps);
    expect(response.status).toBe(503);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("retry-after")).toBe("60");
    const dom = parse(await response.text());
    expect(dom.body.textContent).toContain("load this company");
  });
});

describe("directory alias redirects", () => {
  it("308s a worldwide alias to the stored directory slug with only safe action context", async () => {
    const redirect = () => new Response(null, { status: 308, headers: { location: "/explore/cedarworks" } });
    const { deps, originFetch } = makeDeps({ containerFetch: vi.fn(async () => redirect()) });
    const response = await handleCompanySeoEdge(new Request("https://skipwait.me/companies/cedarworks.com?open=1&post=88&utm_source=x&job=https://evil.example/x"), deps);
    expect(response.status).toBe(308);
    expect(response.headers.get("location")).toBe("/explore/cedarworks?open=1&post=88");
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.text()).toBe("");
    expect(originFetch).not.toHaveBeenCalled();

    const bare = await handleCompanySeoEdge(new Request("https://skipwait.me/companies/cedarworks.com?open=2&post=0&open=1"), deps);
    expect(bare.status).toBe(308);
    expect(bare.headers.get("location")).toBe("/explore/cedarworks");
  });

  it.each([
    "https://evil.example/explore/cedarworks", "//evil.example/explore/cedarworks",
    "/explore/cedarworks?next=https://evil.example", "/explore/cedarworks#frag", "/explore/a/b",
    "/companies/cedarworks.com", "/explore/../etc", "/explore/BAD",
  ])("fails closed instead of redirecting to an unsafe location: %s", async location => {
    const { deps } = makeDeps({
      containerFetch: vi.fn(async () => new Response(null, { status: 308, headers: { location } })),
    });
    const response = await handleCompanySeoEdge(new Request("https://skipwait.me/companies/cedarworks.com"), deps);
    expect(response.status).toBe(503);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("location")).toBeNull();
  });
});

// DEPLOY-window-stale-page (owner, 22 Dec 2026): a container swap makes the company read answer 5xx for a minute
// or two. The edge serves the last rendered copy for the company, marked stale and no-store, instead of the 503
// failure page; a 404 never serves a stale copy. The 5xx-versus-404 distinction is the branch that matters.
describe("deploy-window stale company page", () => {
  const cache = new Map<string, string>();
  const installCache = () => {
    const store = {
      default: {
        put: async (request: Request, response: Response) => { cache.set(request.url, await response.text()); },
        match: async (request: Request) => (cache.has(request.url) ? new Response(cache.get(request.url), { headers: { "content-type": "text/html" } }) : undefined),
      },
    };
    (globalThis as unknown as { caches?: unknown }).caches = store;
    return store;
  };
  const STALE_KEY = "https://skipwait.invalid/company-page-stale/cedarworks";
  afterEach(() => { cache.clear(); delete (globalThis as unknown as { caches?: unknown }).caches; });

  it("keeps the rendered page and serves it with a stale marker when the container read fails, and answers 503 when there is none", async () => {
    installCache();
    const first = makeDeps();
    const rendered = await handleCompanySeoEdge(new Request(requestUrl), first.deps);
    expect(rendered.status).toBe(200);
    expect(cache.has(STALE_KEY)).toBe(true);

    const failed = makeDeps({ containerFetch: vi.fn(async () => { throw new Error("network down"); }) });
    const stale = await handleCompanySeoEdge(new Request(requestUrl), failed.deps);
    expect(stale.status).toBe(200);
    expect(stale.headers.get("x-skipwait-stale")).toBe("1");
    expect(stale.headers.get("cache-control")).toBe("no-store");
    expect(await stale.text()).toContain("Cedarworks");
    expect(failed.originFetch).not.toHaveBeenCalled();

    cache.clear();
    const none = await handleCompanySeoEdge(new Request(requestUrl), failed.deps);
    expect(none.status).toBe(503);
    expect(none.headers.get("x-skipwait-stale")).toBeNull();
  });

  it("serves the stale copy when the container answers an unreadable body", async () => {
    installCache();
    cache.set(STALE_KEY, "<html>last good Cedarworks page</html>");
    const { deps } = makeDeps({ containerFetch: vi.fn(async () => new Response("{not json", { status: 200, headers: { "content-type": "application/json" } })) });
    const response = await handleCompanySeoEdge(new Request(requestUrl), deps);
    expect(response.status).toBe(200);
    expect(response.headers.get("x-skipwait-stale")).toBe("1");
    expect(await response.text()).toContain("last good Cedarworks page");
  });

  it("never serves a stale copy for a 404: a company that has gone says so", async () => {
    installCache();
    cache.set(STALE_KEY, "<html>last good Cedarworks page</html>");
    const { deps } = makeDeps({ containerFetch: vi.fn(async () => jsonResponse(notFound(), 404)) });
    const response = await handleCompanySeoEdge(new Request(requestUrl), deps);
    expect(response.status).toBe(404);
    expect(response.headers.get("x-skipwait-stale")).toBeNull();
  });
});
