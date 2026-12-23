// BUG-3042: the browser bundle parses with Zod jitless, so no parse calls the Function constructor
// that the live CSP ('unsafe-eval' absent) refuses and reports on every page view.
import { afterEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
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
