import { describe, expect, it } from "vitest";
import { GIT_TIMEOUT_MS, gitTimeoutMs, readGitOutput } from "./provenanceGitOutput.mjs";

describe("git commands are bounded in time, not only in output size", () => {
  it("bounds a git command at 120s by default, above the worst measured success (36.5s full-history clone)", () => {
    expect(GIT_TIMEOUT_MS).toBe(120_000);
    expect(gitTimeoutMs({})).toBe(120_000);
  });

  it("takes an override for tests and diagnostics, and ignores a nonsense one", () => {
    expect(gitTimeoutMs({ SKIPWAIT_GIT_TIMEOUT_MS: "3000" })).toBe(3_000);
    expect(gitTimeoutMs({ SKIPWAIT_GIT_TIMEOUT_MS: "nonsense" })).toBe(120_000);
    expect(gitTimeoutMs({ SKIPWAIT_GIT_TIMEOUT_MS: "0" })).toBe(120_000);
    expect(gitTimeoutMs({ SKIPWAIT_GIT_TIMEOUT_MS: "-5" })).toBe(120_000);
  });

  it("still reads a normal command, so the bound did not break the reader", () => {
    const head = readGitOutput(["rev-parse", "HEAD"]);
    expect(head).toMatch(/^[0-9a-f]{40}$/);
  });
});
