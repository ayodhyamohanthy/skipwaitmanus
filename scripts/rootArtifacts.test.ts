import { describe, expect, it } from "vitest";
import { assertNoRootScratch, rootScratchOffenders } from "./rootArtifacts.mjs";

describe("root artifacts (23 Dec 2026: two lanes committed captured 403 bodies)", () => {
  it("names a one- or two-character file at the root, with or without an extension", () => {
    expect(rootScratchOffenders(["dF", "dW.json", "e1.json", "e1", "README.md"])).toEqual(["dF", "dW.json", "e1.json", "e1"]);
  });

  it("names a root json that is not one of the repo's own config files", () => {
    expect(rootScratchOffenders(["dF.json", "capture.json", "package.json", "tsconfig.json"])).toEqual(["dF.json", "capture.json"]);
  });

  it("leaves the root's real files and everything under a directory alone", () => {
    expect(rootScratchOffenders(["AGENTS.md", "pnpm-lock.yaml", "run-openhands.sh", "ui animation guidelines.jpeg", "src/dF.json", "docs/x.json"])).toEqual([]);
  });

  it("finds nothing in this repository", () => {
    expect(assertNoRootScratch()).toEqual([]);
  });
});
