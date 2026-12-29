import { describe, expect, it } from "vitest";
import { buildFlagValue, readRuntimeFlag, RUNTIME_FLAG_NAMES, runtimeFlag, serverFlagValue } from "./runtimeFlag";

describe("runtime flag override", () => {
  it.each([
    ["true", true], ["1", true], ["on", true], ["TRUE", true], [" On ", true],
    ["false", false], ["0", false], ["off", false], ["OFF", false],
  ])("reads %s as %s regardless of the default", (raw, expected) => {
    expect(readRuntimeFlag(!expected, raw)).toBe(expected);
  });

  it.each([undefined, null, "", "   ", "yes", "enabled"])("falls back to the default for %s", raw => {
    expect(readRuntimeFlag(true, raw)).toBe(true);
    expect(readRuntimeFlag(false, raw)).toBe(false);
  });

  it("reads the environment on the server and nothing in a browser bundle", () => {
    const original = process.env.SKIPWAIT_TEST_FLAG;
    process.env.SKIPWAIT_TEST_FLAG = "true";
    try {
      expect(serverFlagValue("SKIPWAIT_TEST_FLAG")).toBe("true");
      expect(runtimeFlag("SKIPWAIT_TEST_FLAG", false)).toBe(true);
      // A name the static map does not carry is a programming error, not a false: silently defaulting
      // is what let six switches report "on" while their modules were folded out of the bundle.
      expect(() => runtimeFlag("SKIPWAIT_TEST_FLAG_ABSENT", true)).toThrow(/no static VITE_ entry/);
    } finally {
      if (original === undefined) delete process.env.SKIPWAIT_TEST_FLAG;
      else process.env.SKIPWAIT_TEST_FLAG = original;
    }
  });

  it("falls back to the build's VITE_ value when the server has none", () => {
    (globalThis as { __viteFlagEnv?: Record<string, string> }).__viteFlagEnv = { VITE_SKIPWAIT_BUILD_FLAG: "true" };
    try {
      expect(buildFlagValue("SKIPWAIT_BUILD_FLAG")).toBe("true");
      expect(runtimeFlag("SKIPWAIT_BUILD_FLAG", false)).toBe(true);
      expect(runtimeFlag("SKIPWAIT_BUILD_FLAG_ABSENT", false)).toBe(false);
    } finally {
      delete (globalThis as { __viteFlagEnv?: Record<string, string> }).__viteFlagEnv;
    }
  });

  it("lets the server's environment beat the build's value", () => {
    (globalThis as { __viteFlagEnv?: Record<string, string> }).__viteFlagEnv = { VITE_SKIPWAIT_BOTH: "true" };
    process.env.SKIPWAIT_BOTH = "false";
    try {
      expect(runtimeFlag("SKIPWAIT_BOTH", true)).toBe(false);
    } finally {
      delete process.env.SKIPWAIT_BOTH;
      delete (globalThis as { __viteFlagEnv?: Record<string, string> }).__viteFlagEnv;
    }
  });
});

describe("the static build map", () => {
  // Slow by nature, not by accident: this case walks every .ts and .tsx under shared/ and client/src and reads each
  // file, so it costs one full pass over the source. On a cold page cache that is tens of seconds - measured 29 Dec
  // 2026, 79 s cold against 319 ms warm for the same case - and it can blow vitest's default 5 s timeout. Raising the
  // timeout here is the workaround, not the fix: run it where the tree is already in memory. Do not narrow the walk to
  // make it fast, because the names it finds are the whole point.
  it("carries every name the source asks runtimeFlag for, so none can be added without one", async () => {
    const { readdirSync, readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const walk = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) return entry.name === "node_modules" ? [] : walk(path);
      return /\.(ts|tsx)$/.test(entry.name) && !/\.test\./.test(entry.name) ? [path] : [];
    });
    const names = new Set<string>();
    for (const file of [...walk("shared"), ...walk("client/src")]) {
      for (const match of readFileSync(file, "utf8").matchAll(/runtimeFlag\("([A-Z0-9_]+)"/g)) names.add(match[1] as string);
    }
    expect(names.size).toBeGreaterThan(0);
    expect([...names].sort()).toEqual([...RUNTIME_FLAG_NAMES].sort());
  });
});

describe("the container environment allowlist", () => {
  it("forwards every runtime flag to the container, so a Worker var reaches runtimeFlag", async () => {
    const { readFileSync } = await import("node:fs");
    const source = readFileSync("src/worker.ts", "utf8");
    const body = source.match(/const CONTAINER_ENV_KEYS = \[([\s\S]*?)\] as const;/)?.[1] ?? "";
    const forwarded = new Set([...body.matchAll(/"([A-Z0-9_]+)"/g)].map(match => match[1] ?? ""));
    expect(RUNTIME_FLAG_NAMES.length).toBeGreaterThan(0);
    expect(RUNTIME_FLAG_NAMES.filter(name => !forwarded.has(name))).toEqual([]);
  });
});
