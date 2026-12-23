import { describe, expect, it } from "vitest";
import { buildFlagValue, readRuntimeFlag, runtimeFlag, serverFlagValue } from "./runtimeFlag";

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
      expect(runtimeFlag("SKIPWAIT_TEST_FLAG_ABSENT", true)).toBe(true);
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
