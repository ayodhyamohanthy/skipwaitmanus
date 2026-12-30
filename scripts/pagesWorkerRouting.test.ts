import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

/**
 * DEPLOY-incident-4804 (Cloudflare 1101): the blanket `path-to-regexp` override gave Wrangler's generated Worker
 * Express's 0.1.13, which has no `match` export, so the emitted router threw `import_path_to_regexp.match is not
 * a function` on the first request to any page. This test builds the real Worker from `functions/` with the
 * installed Wrangler and routes requests through it, so the router is exercised as Cloudflare runs it, not as
 * the middleware source alone.
 */

const root = path.resolve(__dirname, "..");
const wranglerCli = path.join(root, "node_modules/wrangler/bin/wrangler.js");

type PagesWorker = { fetch: (request: Request, env: unknown, ctx: unknown) => Promise<Response> };

let worker: PagesWorker;
let work: string;

/** Build the Pages Functions Worker with the pinned Wrangler CLI, passing every argument as a fixed list (no shell). */
function buildWorker(out: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [wranglerCli, "pages", "functions", "build", "functions", "--outdir", out], {
      cwd: root,
      shell: false,
      stdio: ["ignore", "pipe", "pipe"],
      env: { ...process.env, CI: "true", WRANGLER_SEND_METRICS: "false" },
    });
    let stderr = "";
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", chunk => { stderr += chunk; });
    child.on("error", reject);
    child.on("close", code => {
      if (code === 0) resolve();
      else reject(new Error(`wrangler pages functions build failed (${String(code)}): ${stderr}`));
    });
  });
}

beforeAll(async () => {
  work = mkdtempSync(path.join(tmpdir(), "pages-worker-routing-"));
  const out = path.join(work, "out");
  await buildWorker(out);
  const emitted = path.join(out, "index.js");
  expect(existsSync(emitted)).toBe(true);
  const mod = (await import(pathToFileURL(emitted).href)) as { default: PagesWorker };
  worker = mod.default;
}, 120_000);

afterAll(() => {
  if (work) rmSync(work, { recursive: true, force: true });
});

const HTML = '<!doctype html><html><head><title>SkipWait</title></head><body><div id="root"></div></body></html>';

/** Invoke the emitted Worker with a local ASSETS binding that answers every HTML screen with the same page. */
async function call(url: string, assets: (request: Request) => Response | Promise<Response> = () => new Response(HTML, { status: 200, headers: { "content-type": "text/html; charset=utf-8" } })) {
  // API_ORIGIN points at a closed local port, so a route that reads the API fails at once instead of reaching the internet.
  const env = { API_ORIGIN: "http://127.0.0.1:1", ASSETS: { fetch: (input: Request | URL | string, init?: RequestInit) => assets(input instanceof Request ? input : new Request(input, init)) } };
  const ctx = { waitUntil: () => {}, passThroughOnException: () => {} };
  const response = await worker.fetch(new Request(url), env, ctx);
  return { response, body: await response.text() };
}

describe("the emitted Pages Worker routes requests (DEPLOY-incident-4804)", () => {
  it("answers /login with a 301 to /sign-in without reading any asset", async () => {
    let reads = 0;
    const { response } = await call("https://skipwait.me/login", () => {
      reads++;
      return new Response(HTML, { status: 200, headers: { "content-type": "text/html; charset=utf-8" } });
    });
    expect(response.status).toBe(301);
    expect(response.headers.get("location")).toBe("/sign-in");
    expect(reads).toBe(0);
  });

  it("serves / and /explore as HTML 200 with the middleware headers", async () => {
    for (const pathname of ["/", "/explore"]) {
      const { response, body } = await call(`https://skipwait.me${pathname}`);
      expect(response.status, pathname).toBe(200);
      expect(response.headers.get("content-type"), pathname).toContain("text/html");
      expect(body, pathname).toContain('<div id="root"></div>');
      expect(response.headers.get("strict-transport-security"), pathname).toBe("max-age=15552000; includeSubDomains");
      expect(response.headers.get("x-frame-options"), pathname).toBe("DENY");
      expect(response.headers.get("x-content-type-options"), pathname).toBe("nosniff");
      expect(response.headers.get("content-security-policy"), pathname).toContain("default-src 'self'");
    }
  });

  it("answers an unknown HTML route with 404 while keeping the page and its headers", async () => {
    const { response, body } = await call("https://skipwait.me/not-a-real-skipwait-screen");
    expect(response.status).toBe(404);
    expect(body).toContain('<div id="root"></div>');
    expect(response.headers.get("content-security-policy")).toContain("default-src 'self'");
  });

  it("keeps an asset error response intact when the asset binding fails", async () => {
    const failed = await call("https://skipwait.me/", () => new Response("<html><body>origin error</body></html>", { status: 500, headers: { "content-type": "text/html; charset=utf-8" } }));
    expect(failed.response.status).toBe(500);
    expect(failed.body).toContain("origin error");
    await expect(call("https://skipwait.me/", () => {
      throw new Error("asset binding unavailable");
    })).rejects.toThrow("asset binding unavailable");
  });
});
