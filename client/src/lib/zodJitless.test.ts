// BUG-3042: the browser bundle parses with Zod jitless, so no parse calls the Function constructor
// that the live CSP ('unsafe-eval' absent) refuses and reports on every page view.
import { afterEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { runInNewContext } from "node:vm";
import "./zodJitless";
import { z } from "zod";

afterEach(() => { vi.unstubAllGlobals(); });

/** How many times the global Function constructor is used while `run` parses. */
function functionConstructorCalls(run: () => void): number {
  const RealFunction = Function;
  let calls = 0;
  const watched = new Proxy(RealFunction, {
    construct(target, args, newTarget) { calls += 1; return Reflect.construct(target, args, newTarget); },
    apply(target, self, args) { calls += 1; return Reflect.apply(target, self, args); },
  });
  vi.stubGlobal("Function", watched);
  try { run(); } finally { vi.unstubAllGlobals(); }
  return calls;
}

describe("Zod in the browser bundle (BUG-3042)", () => {
  it("is configured jitless", () => {
    expect(z.config().jitless).toBe(true);
  });

  it("parses objects without the Function constructor, so the page sends no eval CSP report", () => {
    const request = z.object({ company: z.string(), roles: z.array(z.object({ title: z.string(), remote: z.boolean() })) });
    const calls = functionConstructorCalls(() => {
      for (let i = 0; i < 3; i += 1) request.parse({ company: "Wipro", roles: [{ title: "Product Designer", remote: true }] });
    });
    expect(calls).toBe(0);
  });

  it("is the first module main.tsx imports, ahead of any module that could parse", () => {
    const main = fs.readFileSync(path.join(__dirname, "..", "main.tsx"), "utf8");
    const firstImport = main.split("\n").find(line => line.startsWith("import "));
    expect(firstImport).toBe('import "./lib/zodJitless";');
  });
});

// PERF-zod-eval-csp-report (D-1370): the 26 Dec goal-common chunk constructs Zod schemas at module
// scope before main.tsx's zodJitless config call runs, so the flag has to be set in <head> by an
// external same-origin script before any module evaluates.
describe("Zod jitless head bootstrap (PERF-zod-eval-csp-report)", () => {
  const clientRoot = path.join(__dirname, "..", "..");
  type GlobalZodConfig = { jitless?: boolean; memoizer?: Record<string, never> };

  it("loads the external same-origin /zod-jitless.js in <head> before the entry module, without blocking paint", () => {
    const html = fs.readFileSync(path.join(clientRoot, "index.html"), "utf8");
    const tag = html.match(/<script\s+src="\/zod-jitless\.js"[^>]*><\/script>/);
    expect(tag, "client/index.html loads /zod-jitless.js").not.toBeNull();
    // PERF-zod-jitless-blocking (29 Dec 2026): a plain classic script in <head> blocks first paint on every
    // route. It has to be deferred - and deferred is safe for the flag, because a deferred classic script and
    // a module script both run after parsing in document order, so this one still executes before the entry
    // module that follows it. Both halves are asserted: deferred, and earlier in the document.
    expect(tag![0], "/zod-jitless.js is deferred, so it never blocks first paint").toContain("defer");
    const entry = html.indexOf('<script type="module" src="/src/main.tsx"></script>');
    expect(entry, "the entry module script is in client/index.html").toBeGreaterThan(-1);
    expect(html.indexOf(tag![0])).toBeLessThan(entry);
    // An external file, not inline: the container CSP is script-src 'self' with no 'unsafe-inline'.
    expect(tag![0]).not.toContain("__zod_globalConfig");
  });

  it("sets __zod_globalConfig.jitless before any module can probe, keeping existing keys", () => {
    const script = fs.readFileSync(path.join(clientRoot, "public", "zod-jitless.js"), "utf8");
    const withExisting: { __zod_globalConfig?: GlobalZodConfig } = { __zod_globalConfig: { memoizer: {} } };
    runInNewContext(script, { window: withExisting });
    expect(withExisting.__zod_globalConfig?.jitless).toBe(true);
    expect(withExisting.__zod_globalConfig?.memoizer).toEqual({});
    const fresh: { __zod_globalConfig?: GlobalZodConfig } = {};
    runInNewContext(script, { window: fresh });
    expect(fresh.__zod_globalConfig?.jitless).toBe(true);
  });
});
