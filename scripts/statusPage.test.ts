// OPS-status-probes (D-717, D-019, D-153): the public /status page reads the home page
// from the public origin, API probes through the API binding, and POST probes carry the
// trusted Origin the login-CSRF guard asks for, so every healthy service shows up.
import { afterEach, describe, expect, it, vi } from "vitest";
import { readProbeStatus, renderStatusHtml, statusFromOutcomes } from "../functions/status";

const BASE = "https://skipwait.me";
const okLocation = "https://api.workos.com/user_management/authorize?client_id=c&provider=GoogleOAuth&redirect_uri=https%3A%2F%2Fskipwait.me%2Fapi%2Fauth%2Fworkos%2Fcallback&response_type=code&state=s";
const HOME = '<!doctype html><html><head><meta name="git-commit" content="abc" /></head><body>home</body></html>';

type Call = { url: string; method: string; headers: Headers };

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function apiBinding(calls: Call[]) {
  return {
    fetch: vi.fn(async (input: Request | URL | string, init?: RequestInit) => {
      const url = String(input);
      calls.push({ url, method: init?.method ?? "GET", headers: new Headers(init?.headers) });
      if (url.endsWith("/api/health/ready")) return json(200, { ok: true, state: "ready" });
      if (url.endsWith("/api/health/latency")) return json(200, { ok: true, dbRoundTripMs: 50 });
      if (url.endsWith("/api/health/jobs")) return json(200, { ok: true });
      if (url.endsWith("/api/plans/catalog")) return json(200, { packs: [] });
      if (url.includes("/api/auth/workos/sign-in")) return new Response("", { status: 302, headers: { location: okLocation } });
      if (url.endsWith("/api/auth/otp/send")) return json(400, { error: "Enter a valid work email address" });
      if (url.endsWith("/api/auth/workos/email-code/send")) return json(400, { error: "Enter a valid email address" });
      // The API Worker serves no page HTML: `/` answers 404 (src/worker.ts).
      return new Response("Not Found", { status: 404, headers: { "content-type": "text/plain" } });
    }),
  };
}

describe("public /status probes", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("reads the home page from the public fetch, API probes from the binding, and sends Origin on POST", async () => {
    const bindingCalls: Call[] = [];
    const publicCalls: Call[] = [];
    vi.stubGlobal("fetch", vi.fn(async (input: Request | URL | string, init?: RequestInit) => {
      const url = String(input);
      publicCalls.push({ url, method: init?.method ?? "GET", headers: new Headers(init?.headers) });
      if (url === `${BASE}/`) return new Response(HOME, { status: 200, headers: { "content-type": "text/html; charset=utf-8" } });
      return new Response("unexpected", { status: 500 });
    }));

    const outcomes = await readProbeStatus(apiBinding(bindingCalls), BASE, Date.now());

    // The home probe never goes through the API binding; it reads the public page.
    expect(bindingCalls.filter(c => c.url === `${BASE}/`)).toHaveLength(0);
    expect(publicCalls.map(c => c.url)).toEqual([`${BASE}/`]);
    expect(outcomes.find(o => o.name === "home")?.pass).toBe(true);

    // Every API probe uses the binding, and the POST probes carry the trusted Origin.
    const apiPaths = bindingCalls.map(c => new URL(c.url).pathname);
    for (const path of ["/api/health/ready", "/api/health/latency", "/api/health/jobs", "/api/plans/catalog", "/api/auth/workos/sign-in", "/api/auth/otp/send", "/api/auth/workos/email-code/send"]) {
      expect(apiPaths, path).toContain(path);
    }
    expect(apiPaths).not.toContain("/");
    for (const path of ["/api/auth/otp/send", "/api/auth/workos/email-code/send"]) {
      const call = bindingCalls.find(c => new URL(c.url).pathname === path);
      expect(call?.method).toBe("POST");
      expect(call?.headers.get("Origin")).toBe(BASE);
    }
    for (const call of bindingCalls.filter(c => c.method === "GET")) expect(call.headers.get("Origin")).toBeNull();

    expect(outcomes.every(o => o.pass), JSON.stringify(outcomes)).toBe(true);
    const services = statusFromOutcomes(outcomes, "2026-12-19T05:00:00.000Z");
    expect(services.map(s => `${s.name}:${s.state}`)).toEqual(["Search:up", "Sign-in:up", "Requests:up", "Email codes:up", "Payments:up"]);
  });

  it("serves 44px phone targets for the brand, nav, breadcrumb and footer links without changing the markup", () => {
    const html = renderStatusHtml({ checkedAt: "2026-12-29T12:00:00.000Z", services: [], incidents: [] }, Date.parse("2026-12-29T12:00:00.000Z"));
    expect(html).toContain(".brand{display:inline-flex;align-items:center}");
    expect(html).toContain('@media(max-width:1023px){.brand{min-height:44px;min-width:44px;justify-content:center}.site-nav a{min-width:44px;justify-content:center}.breadcrumb a,.site-footer a{position:relative}.breadcrumb a::after,.site-footer a::after{content:"";position:absolute;left:50%;top:50%;width:max(100%,44px);height:max(100%,44px);transform:translate(-50%,-50%)}}');
    expect(html).toContain('<a class="brand" href="/" aria-label="skipwait.me home">');
    expect(html).toContain('<nav aria-label="Breadcrumb" class="breadcrumb"><a href="/">Home</a>');
    expect(html).toMatch(/<footer class="site-footer">.*<a href="\/status">Status<\/a>/);
  });
});
